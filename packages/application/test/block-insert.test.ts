/**
 * Block insert through the application layer: the three block operations are accepted by the channel schema, previewed, written
 * as one revision that survives a restart, taken back whole by Undo and put back by Redo; every refusal changes nothing; and the
 * things that hang on sequence positions (exports, bookmarks, annotation) follow the change.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, CommitResult, ExportResult, FeatureList, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const FASTA = '>a\nAC-GTACG--\n>b\nACGTTA--GT\n>c\nA--CGTACGT\n>d\nTTTTTTTTTT\n';
const ORIGINAL = ['AC-GTACG--', 'ACGTTA--GT', 'A--CGTACGT', 'TTTTTTTTTT'];
let n = 0;
const rowsOf = async (harness: Harness, caseId: string, s: Pick<CaseSummary, 'revision' | 'records' | 'width'>) =>
  (await harness.ok<{ rows: string[] }>('case.window', { caseId, revision: s.revision, rowStart: 0, rowEnd: s.records.length, colStart: 0, colEnd: s.width })).rows;
const preview = (harness: Harness, caseId: string, s: CaseSummary, operation: Record<string, unknown>) =>
  harness.ok<PreviewResult>('edit.preview', { caseId, baseRevision: s.revision, operation });
const commit = (harness: Harness, caseId: string, s: CaseSummary, p: PreviewResult) =>
  harness.ok<CommitResult>('edit.commit', { caseId, baseRevision: s.revision, requestId: `bi-${++n}`, previewId: p.previewId });

const CASES: { name: string; op: (ids: string[]) => Record<string, unknown>; after: string[]; width: number; kind: string; effects: number }[] = [
  { name: 'insertBlock, using the gaps to the right', op: (ids) => ({ kind: 'insertBlock', recordId: ids[0], at: 3, rows: ['TT', 'GG'], strategy: 'consume-gaps' }), after: ['AC-TTGTACG', 'ACGGGTTAGT', 'A--CGTACGT', 'TTTTTTTTTT'], width: 10, kind: 'insertBlock', effects: 2 },
  { name: 'insertBlock, adding columns', op: (ids) => ({ kind: 'insertBlock', recordId: ids[1], at: 3, rows: ['TT', 'GG'], strategy: 'add-columns' }), after: ['AC---GTACG--', 'ACGTTTTA--GT', 'A--GGCGTACGT', 'TTT--TTTTTTT'], width: 12, kind: 'insertBlock', effects: 2 },
  { name: 'insertBlockGaps, widening', op: (ids) => ({ kind: 'insertBlockGaps', recordId: ids[0], rowCount: 2, at: 3, count: 2, strategy: 'widen' }), after: ['AC---GTACG--', 'ACG--TTA--GT', 'A--CGTACGT--', 'TTTTTTTTTT--'], width: 12, kind: 'insertBlockGaps', effects: 2 },
  { name: 'insertBlockGaps, using the gaps to the right', op: (ids) => ({ kind: 'insertBlockGaps', recordId: ids[0], rowCount: 2, at: 3, count: 2, strategy: 'consume-gaps' }), after: ['AC---GTACG', 'ACG--TTAGT', 'A--CGTACGT', 'TTTTTTTTTT'], width: 10, kind: 'insertBlockGaps', effects: 2 },
  { name: 'removeBlockGaps', op: (ids) => ({ kind: 'removeBlockGaps', recordId: ids[0], rowCount: 3, start: 0, end: 10 }), after: ['ACGTACG---', 'ACGTTAGT--', 'ACGTACGT--', 'TTTTTTTTTT'], width: 10, kind: 'removeBlockGaps', effects: 3 },
];

describe('block operations through the channels', () => {
  for (const c of CASES) {
    it(`${c.name}: previewed without writing, one revision, kept over a restart, Undo and Redo move it whole`, async () => {
      h = await startHarness();
      const { caseId, summary } = await importText(h, 'b.fasta', FASTA);
      expect(await rowsOf(h, caseId, summary)).toEqual(ORIGINAL);
      const ids = summary.records.map((r) => r.id);
      const p = await preview(h, caseId, summary, c.op(ids));
      expect(p.kind).toBe(c.kind);
      expect(p.effects).toHaveLength(c.effects);
      expect(p.widthDelta).toBe(c.width - 10);
      expect(await rowsOf(h, caseId, summary)).toEqual(ORIGINAL); // a preview writes nothing
      const done = await commit(h, caseId, summary, p);
      const after = await h.ok<CaseSummary>('cases.open', { caseId });
      expect(after.revisionNumber).toBe(1);
      expect(after.width).toBe(c.width);
      expect(done.width).toBe(c.width);
      expect(await rowsOf(h, caseId, after)).toEqual(c.after);
      await h.restart();
      const again = await h.ok<CaseSummary>('cases.open', { caseId });
      expect(await rowsOf(h, caseId, again)).toEqual(c.after);
      await h.ok('edit.undo', { caseId, baseRevision: again.revision });
      const back = await h.ok<CaseSummary>('cases.open', { caseId });
      expect(back.revisionNumber).toBe(0);
      expect(await rowsOf(h, caseId, back)).toEqual(ORIGINAL);
      await h.ok('edit.redo', { caseId, baseRevision: back.revision });
      const redone = await h.ok<CaseSummary>('cases.open', { caseId });
      expect(await rowsOf(h, caseId, redone)).toEqual(c.after);
    });
  }

  it('refuses what the schema or the rules do not allow, with a reason, and writes nothing', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b.fasta', FASTA);
    const [a, , c] = summary.records.map((r) => r.id) as [string, string, string];
    const ask = (operation: Record<string, unknown>) => h!.call('edit.preview', { caseId, baseRevision: summary.revision, operation });
    for (const [op, re] of [
      [{ kind: 'insertBlock', recordId: a, at: 3, rows: [], strategy: 'add-columns' }, null],
      [{ kind: 'insertBlock', recordId: a, at: 3, rows: [''], strategy: 'add-columns' }, null],
      [{ kind: 'insertBlock', recordId: a, at: 3, rows: Array(1001).fill('A'), strategy: 'add-columns' }, null],
      [{ kind: 'insertBlock', recordId: a, at: 3, rows: ['A'], strategy: 'widen' }, null],
      [{ kind: 'insertBlock', recordId: a, at: 3, rows: ['A'] }, /Choose how to keep it aligned/],
      [{ kind: 'insertBlock', recordId: c, at: 3, rows: ['A', 'A'], strategy: 'consume-gaps' }, /Row 1 of the block: Only 0 gaps follow column 3/],
      [{ kind: 'insertBlock', recordId: a, at: 3, rows: ['A', 'A1'], strategy: 'add-columns' }, /Row 2 of the block: .*'1'/],
      [{ kind: 'insertBlock', recordId: c, at: 3, rows: ['A', 'A', 'A'], strategy: 'add-columns' }, /3 rows but only 2 records follow/],
      [{ kind: 'insertBlockGaps', recordId: a, rowCount: 0, at: 3, count: 1, strategy: 'widen' }, null],
      [{ kind: 'insertBlockGaps', recordId: a, rowCount: 2, at: 3, count: 0, strategy: 'widen' }, null],
      [{ kind: 'insertBlockGaps', recordId: a, rowCount: 2, at: 3, count: 1, strategy: 'add-columns' }, null],
      [{ kind: 'insertBlockGaps', recordId: a, rowCount: 4, at: 3, count: 1, strategy: 'consume-gaps' }, /Row 3 of the block: Only 0 gaps follow column 3/],
      [{ kind: 'removeBlockGaps', recordId: 'nope', rowCount: 1, start: 0, end: 2 }, /Unknown record/],
      [{ kind: 'removeBlockGaps', recordId: a, rowCount: 1, start: 5, end: 5 }, /outside 6\.\.10/],
    ] as [Record<string, unknown>, RegExp | null][]) {
      const r = await ask(op);
      expect(r.ok, JSON.stringify(op).slice(0, 90)).toBe(false);
      if (!r.ok && re) expect(r.error.message).toMatch(re);
    }
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).revisionNumber).toBe(0);
    expect(await rowsOf(h, caseId, summary)).toEqual(ORIGINAL);
  });

  it('does not apply a preview to a case that changed since (stale revision)', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b.fasta', FASTA);
    const a = summary.records[0]!.id;
    const p = await preview(h, caseId, summary, { kind: 'insertBlockGaps', recordId: a, rowCount: 2, at: 3, count: 1, strategy: 'widen' });
    const other = await preview(h, caseId, summary, { kind: 'overwrite', recordId: a, start: 0, text: 'T' });
    await commit(h, caseId, summary, other);
    const r = await h.call('edit.commit', { caseId, baseRevision: summary.revision, requestId: `bi-${++n}`, previewId: p.previewId });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('STALE_REVISION');
  });
});

describe('what hangs on the sequence follows a block operation', () => {
  it('an exported aligned FASTA holds exactly the rows on screen, and the change list names the rows that changed', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b.fasta', FASTA);
    const ids = summary.records.map((r) => r.id);
    const p = await preview(h, caseId, summary, { kind: 'insertBlock', recordId: ids[1], at: 3, rows: ['TT', 'GG'], strategy: 'add-columns' });
    await commit(h, caseId, summary, p);
    const out = join(h.work, 'out.fasta');
    await h.ok<ExportResult>('export.run', { caseId, requestId: `bi-${++n}`, grantId: h.saveGrant(out), kind: 'aligned-fasta' });
    expect(readFileSync(out, 'utf8')).toBe('>a\nAC---GTACG--\n>b\nACGTTTTA--GT\n>c\nA--GGCGTACGT\n>d\nTTT--TTTTTTT\n');
    const report = join(h.work, 'report.tsv');
    await h.ok<ExportResult>('export.run', { caseId, requestId: `bi-${++n}`, grantId: h.saveGrant(report), kind: 'change-report' });
    const lines = readFileSync(report, 'utf8').trim().split('\n').slice(1).map((l) => l.split('\t'));
    // One line per record the block touched or padded; the summary column names the operation and what it did to the sequence.
    expect(lines.map((c) => [c[4], c[13]])).toEqual([
      ['Record 1', 'Insert block: 2 gaps added'],
      ['Record 2', 'Insert block: 2 symbols added'],
      ['Record 3', 'Insert block: 2 symbols added'],
      ['Record 4', 'Insert block: 2 gaps added'],
    ]);
  });

  it('a bookmark stays on its symbol: the column moves with added columns and with closed gaps, and Undo puts both back', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b.fasta', FASTA);
    const ids = summary.records.map((r) => r.id);
    // Row b, column 8 (zero-based) holds the G of "GT".
    const bm = await h.ok<{ bookmarkId: string; column: number | null }>('bookmarks.add', { caseId, revision: summary.revision, recordId: ids[1], column: 8, note: 'the G' });
    expect(bm.column).toBe(8);
    const at = async () => (await h!.ok<{ bookmarkId: string; column: number | null }[]>('bookmarks.list', { caseId })).find((b) => b.bookmarkId === bm.bookmarkId)?.column;
    const p1 = await preview(h, caseId, summary, { kind: 'insertBlock', recordId: ids[1], at: 3, rows: ['TT', 'GG'], strategy: 'add-columns' });
    expect(p1.anchors).toMatchObject({ total: 1, unresolved: 0 });
    await commit(h, caseId, summary, p1);
    expect(await at()).toBe(10); // ACGTTTTA--GT: two symbols went in before it and no gap was used
    const s1 = await h.ok<CaseSummary>('cases.open', { caseId });
    const p2 = await preview(h, caseId, s1, { kind: 'removeBlockGaps', recordId: ids[0], rowCount: 4, start: 0, end: 12 });
    expect(p2.anchors).toMatchObject({ unresolved: 0 });
    await commit(h, caseId, s1, p2);
    const s2 = await h.ok<CaseSummary>('cases.open', { caseId });
    expect((await rowsOf(h, caseId, s2))[1]).toBe('ACGTTTTAGT--');
    expect(await at()).toBe(8); // the two gaps in front of it were closed
    await h.ok('edit.undo', { caseId, baseRevision: s2.revision });
    expect(await at()).toBe(10);
    await h.ok('edit.undo', { caseId, baseRevision: (await h.ok<CaseSummary>('cases.open', { caseId })).revision });
    expect(await at()).toBe(8);
  });

  it('annotation follows an inserted block: a feature after the insertion moves by the inserted length, one before it stays', async () => {
    h = await startHarness();
    const seqA = 'acgtacgtacgtacgtacgt'; // 20
    const gb = (name: string) => `LOCUS       ${name}                 20 bp    DNA     linear   SYN 01-JAN-2000
DEFINITION  ${name}.
ACCESSION   ${name}
VERSION     ${name}.1
FEATURES             Location/Qualifiers
     gene            3..6
                     /gene="before"
     gene            13..18
                     /gene="after"
ORIGIN
        1 ${seqA.slice(0, 10)} ${seqA.slice(10, 20)}
//
`;
    const { caseId, summary } = await importText(h, 'two.gb', gb('AAA001') + gb('BBB001'));
    expect(summary.records).toHaveLength(2);
    const ids = summary.records.map((r) => r.id);
    const p = await preview(h, caseId, summary, { kind: 'insertBlock', recordId: ids[0], at: 10, rows: ['TTT', 'GG'], strategy: 'add-columns' });
    await commit(h, caseId, summary, p);
    const after = await h.ok<CaseSummary>('cases.open', { caseId });
    const list = await h.ok<FeatureList>('features.list', { caseId, revision: after.revision });
    const place = (r: number) => Object.fromEntries(list.records[r]!.features.map((f) => [f.qualifiers[0]?.value, [f.parts[0]!.start, f.parts[0]!.end, f.status]]));
    expect(place(0)).toEqual({ before: [2, 6, 'unchanged'], after: [15, 21, 'moved'] }); // 3 symbols inserted before 13..18
    expect(place(1)).toEqual({ before: [2, 6, 'unchanged'], after: [14, 20, 'moved'] }); // 2 symbols inserted before 13..18, the third column is a gap
  });
});
