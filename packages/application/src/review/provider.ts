import { z } from 'zod';
import { isAmbiguousSymbol } from '@seqstudio/domain';

/** Versions that are written into every run so a result can be traced to the contract it was validated against. */
export const FINDING_SCHEMA_VERSION = 'review-output/1';

/**
 * What a provider is allowed to read: a copy of the case content at one revision and nothing else.
 * No paths, no file handles, no write capability.
 */
export interface ReviewSnapshot {
  readonly caseId: string;
  readonly revision: string;
  readonly alphabet: 'dna' | 'rna' | 'protein' | 'unknown';
  readonly aligned: boolean;
  readonly width: number;
  readonly records: readonly { readonly id: string; readonly header: string; readonly row: string }[];
  readonly anchors: readonly { readonly id: string; readonly recordId: string; readonly status: 'ok' | 'content-changed' | 'unresolved'; readonly note: string }[];
}

export type CheckName = 'ambiguous-symbols' | 'duplicate-labels' | 'label-whitespace' | 'unresolved-anchors';
export const CHECK_NAMES: readonly CheckName[] = ['ambiguous-symbols', 'duplicate-labels', 'label-whitespace', 'unresolved-anchors'];

/** Only two reversible, well-defined actions may be proposed: replace symbols, or change a display label. */
const proposalSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('overwrite'), recordId: z.string().min(1), start: z.number().int().min(0), text: z.string().min(1).max(200), policy: z.literal('symbols-only').optional() }).strict(),
  z.object({ kind: z.literal('renameRecord'), recordId: z.string().min(1), header: z.string().max(4000) }).strict(),
]);

export const findingSchema = z.object({
  recordId: z.string().min(1),
  space: z.enum(['alignment', 'header']),
  /** Half-open range in alignment columns (or header characters). */
  start: z.number().int().min(0),
  end: z.number().int().min(0),
  title: z.string().min(1).max(160),
  observation: z.string().min(1).max(600),
  explanation: z.string().min(1).max(600),
  limitations: z.string().max(600),
  action: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('flag') }).strict(),
    z.object({ kind: z.literal('abstain') }).strict(),
    z.object({ kind: z.literal('propose'), operation: proposalSchema }).strict(),
  ]),
  /** A number is accepted only with a stated meaning and calibration version. Otherwise omit it. */
  uncertainty: z.object({ score: z.number().min(0).max(1), meaning: z.string().min(1).max(200), calibration: z.string().min(1).max(80) }).strict().optional(),
}).strict();

export const providerOutputSchema = z.object({
  schema: z.literal(FINDING_SCHEMA_VERSION),
  findings: z.array(findingSchema).max(2000),
}).strict();

export type Finding = z.infer<typeof findingSchema>;
export type ProviderOutput = z.infer<typeof providerOutputSchema>;

export interface ReviewProvider {
  readonly id: 'deterministic' | 'test-fixture';
  readonly kind: 'deterministic-check' | 'test-fixture';
  readonly label: string;
  readonly version: string;
  readonly note: string;
  /** Returns the raw output. The application validates it; the provider is never trusted. */
  run(snapshot: ReviewSnapshot, checks: readonly CheckName[], signal: AbortSignal): Promise<unknown>;
}

const MAX_PER_CHECK = 500;

/** Local, deterministic checks. They describe what is recorded; they never claim a biological error. */
export const deterministicProvider: ReviewProvider = {
  id: 'deterministic',
  kind: 'deterministic-check',
  label: 'Local checks',
  version: '1.0.0',
  note: 'Runs on this computer. No model, no network.',
  async run(snap, checks, signal) {
    const findings: Finding[] = [];
    const want = new Set(checks);
    const cancelled = () => { if (signal.aborted) throw new Error('cancelled'); };
    if (want.has('ambiguous-symbols')) {
      let n = 0;
      outer: for (const rec of snap.records) {
        for (let c = 0; c < rec.row.length; c++) {
          const ch = rec.row[c] as string;
          if (ch === '-' || !isAmbiguousSymbol(snap.alphabet, ch)) continue;
          if (++n > MAX_PER_CHECK) break outer;
          findings.push({
            recordId: rec.id, space: 'alignment', start: c, end: c + 1,
            title: `${ch.toUpperCase()} is recorded at alignment column ${c + 1}`,
            observation: `${ch.toUpperCase()} is recorded here. The source file has no quality scores. Keep it or inspect the original.`,
            explanation: 'This symbol stands for more than one possible base, or for an unknown base. It was requested as a category to look at.',
            limitations: 'Nothing here says the symbol is wrong. No replacement is suggested, and other rows are not used to guess one.',
            action: { kind: 'flag' },
          });
        }
        cancelled();
      }
    }
    if (want.has('duplicate-labels')) {
      const seen = new Map<string, string[]>();
      for (const rec of snap.records) {
        const list = seen.get(rec.header) ?? [];
        list.push(rec.id);
        seen.set(rec.header, list);
      }
      for (const rec of snap.records) {
        const same = seen.get(rec.header) ?? [];
        if (same.length < 2 || rec.header.trim() === '') continue;
        findings.push({
          recordId: rec.id, space: 'header', start: 0, end: rec.header.length,
          title: 'This name is used by more than one record',
          observation: `${same.length} records are named the same. Their order in the file tells them apart.`,
          explanation: 'Some tools identify rows by name, so identical names can be confused when files are merged or exported.',
          limitations: 'Duplicate names are allowed. Nothing is changed unless you rename a record yourself.',
          action: { kind: 'flag' },
        });
      }
    }
    if (want.has('label-whitespace')) {
      for (const rec of snap.records) {
        const trimmed = rec.header.replace(/^\s+|\s+$/g, '');
        if (trimmed === rec.header) continue;
        findings.push({
          recordId: rec.id, space: 'header', start: 0, end: rec.header.length,
          title: 'The name has spaces at its start or end',
          observation: 'Leading or trailing spaces are part of this display name.',
          explanation: 'Trailing spaces are easy to miss and can make otherwise identical names compare as different.',
          limitations: 'Only the display name changes. The original header stays in the stored source file.',
          action: { kind: 'propose', operation: { kind: 'renameRecord', recordId: rec.id, header: trimmed } },
        });
      }
    }
    if (want.has('unresolved-anchors')) {
      for (const a of snap.anchors) {
        if (a.status !== 'unresolved') continue;
        const rec = snap.records.find((r) => r.id === a.recordId);
        if (!rec) continue;
        findings.push({
          recordId: rec.id, space: 'header', start: 0, end: rec.header.length,
          title: 'A bookmark could not follow its symbol',
          observation: a.note ? `The bookmark “${a.note.slice(0, 80)}” lost its place after an edit.` : 'A bookmark lost its place after an edit.',
          explanation: 'The symbol it pointed to was removed or changed in a way that does not allow a certain mapping.',
          limitations: 'The program does not guess a new place. Open the bookmark list and place it again.',
          action: { kind: 'flag' },
        });
      }
    }
    return { schema: FINDING_SCHEMA_VERSION, findings };
  },
};
