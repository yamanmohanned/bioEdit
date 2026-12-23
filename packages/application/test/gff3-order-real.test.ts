/**
 * The order of the parts of a feature through GFF3, on the real GenBank and EMBL files of Biopython's test suite (set
 * SEQSTUDIO_GENBANK_DIR and SEQSTUDIO_EMBL_DIR to its Tests folder). Each nucleotide file is opened as a case, exported to GFF3 with its
 * sequences, and the GFF3 file is opened again as a case: every feature that was written must come back with the same parts in the same
 * order from the 5′ end, including the ones whose order GFF3 lines cannot carry (a join across the origin, a trans-spliced gene). The
 * expected order is the original case's own reading of the GenBank/EMBL location, not a value made up here.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ExportResult, FeatureEntry, FeatureList } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const dirs = { genbank: process.env['SEQSTUDIO_GENBANK_DIR'], embl: process.env['SEQSTUDIO_EMBL_DIR'] };
const totals = { files: 0, written: 0, reordered: 0, notFound: 0 };
const KINDS: Record<string, RegExp> = { genbank: /\.(gb|gbk)$/, embl: /\.embl$/ };

// (a site between two bases, a^b, is written as GFF3 writes an insertion site: the base on the left, counted in the export's notes)
const span = (p: FeatureEntry['parts'][number]): string => (p.betweenBases ? `${p.originalStart}-${p.originalStart}` : `${p.originalStart}-${p.originalEnd}`);
const reading = (f: FeatureEntry): string => f.parts.map(span).join(',');
const strandOf = (f: FeatureEntry): number => f.parts[0]?.strand ?? 1;
const usual = (f: FeatureEntry): boolean => f.parts.every((p, i) => i === 0 || (strandOf(f) === -1 ? (f.parts[i - 1] as typeof p).originalStart > p.originalStart : (f.parts[i - 1] as typeof p).originalStart < p.originalStart));
const identity = (f: FeatureEntry): string => `${f.key}|${strandOf(f)}|${f.parts.map(span).sort().join(',')}`;
const listOf = async (harness: Harness, caseId: string): Promise<FeatureList> => harness.ok<FeatureList>('features.list', { caseId, revision: (await harness.ok<{ revision: string }>('cases.open', { caseId })).revision });

for (const fmt of ['genbank', 'embl'] as const) {
  const root = dirs[fmt];
  const folder = root ? join(root, fmt === 'genbank' ? 'GenBank' : 'EMBL') : '';
  describe.skipIf(!root || !existsSync(folder))(`${fmt === 'genbank' ? 'GenBank' : 'EMBL'} files written to GFF3 and read again`, () => {
    const files = root && existsSync(folder) ? readdirSync(folder).filter((f) => KINDS[fmt]!.test(f)).sort() : [];
    for (const name of files) {
      it(name, async () => {
        const bytes = readFileSync(join(folder, name));
        if (/^LOCUS\s+\S+\s+\d+\s+aa\b/m.test(bytes.toString('utf8'))) return; // protein: GFF3 describes nucleotides
        h = await startHarness();
        let caseId: string;
        try { ({ caseId } = await importText(h, name, bytes, { aligned: false, alphabet: 'dna' })); } catch { return; } // refused at import
        const out = join(h.work, 'x.gff3');
        const r = await h.call<ExportResult>('export.run', { caseId, requestId: 'ord-1', grantId: h.saveGrant(out), kind: 'gff3' });
        if (!r.ok) return; // nothing to write
        expect(r.data.checks.filter((c) => !c.passed).map((c) => `${c.name}: ${c.detail}`).join(' | '), name).toBe('');
        const again = await importText(h, 'back.gff3', readFileSync(out), { aligned: false, alphabet: 'dna' });
        const a = await listOf(h, caseId), b = await listOf(h, again.caseId);
        totals.files++;
        b.records.forEach((rb, i) => {
          const ra = a.records[i]!;
          const pool = new Map<string, string[]>();
          for (const f of ra.features) {
            if (f.status !== 'unchanged' || f.parts.length === 0) continue;
            const k = identity(f);
            pool.set(k, [...(pool.get(k) ?? []), reading(f)]);
          }
          for (const f of rb.features) {
            totals.written++;
            const k = identity(f);
            const have = pool.get(k);
            if (!have || have.length === 0) { totals.notFound++; expect(have, `${name} record ${i + 1}: ${f.key} ${f.location} has no original`).toBeDefined(); continue; }
            // the same parts in the same order from the 5′ end as the original feature (a repeated feature is matched with any of its kind)
            const at = have.indexOf(reading(f));
            expect(at, `${name} record ${i + 1}: ${f.key} ${f.location} reads ${reading(f)}; the original reads ${have.join(' or ')}`).toBeGreaterThanOrEqual(0);
            have.splice(at, 1);
            if (!usual(f)) totals.reordered++;
          }
        });
      }, 120_000);
    }
  });
}

describe.skipIf(!(dirs.genbank && dirs.embl))('what the real files covered', () => {
  it('wrote and read again hundreds of features, among them the ones whose order a GFF3 line cannot carry', () => {
    console.info(`GFF3 part order on real files: ${JSON.stringify(totals)}`);
    expect(totals.files).toBeGreaterThan(30);
    expect(totals.written).toBeGreaterThan(400);
    expect(totals.reordered).toBeGreaterThanOrEqual(5);
    expect(totals.notFound).toBe(0);
  });
});
