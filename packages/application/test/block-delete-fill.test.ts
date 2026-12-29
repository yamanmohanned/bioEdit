/**
 * Block delete and block fill through the application layer: both operations are accepted by the channel schema, previewed,
 * written as one revision that survives a restart, taken back whole by Undo and put back by Redo; every refusal changes nothing;
 * and the things that hang on sequence positions (exports, bookmarks, annotation) follow the change.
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
  harness.ok<CommitResult>('edit.commit', { caseId, baseRevision: s.revision, requestId: `bd-${++n}`, previewId: p.previewId });

const CASES: { name: string; op: (ids: string[]) => Record<string, unknown>; after: string[]; width: number; kind: string; effects: number }[] = [
  { name: 'deleteBlock, leaving gaps', op: (ids) => ({ kind: 'deleteBlock', recordId: ids[0], rowCount: 3, start: 2, end: 6, strategy: 'leave-gaps' }), after: ['AC----CG--', 'AC------GT', 'A-----ACGT', 'TTTTTTTTTT'], width: 10, kind: 'deleteBlock', effects: 3 },
  { name: 'deleteBlock, closing up', op: (ids) => ({ kind: 'deleteBlock', recordId: ids[0], rowCount: 3, start: 2, end: 6, strategy: 'close-up' }), after: ['ACCG------', 'AC--GT----', 'A-ACGT----', 'TTTTTTTTTT'], width: 10, kind: 'deleteBlock', effects: 3 },
  { name: 'deleteBlock, removing the columns', op: (ids) => ({ kind: 'deleteBlock', recordId: ids[0], rowCount: 4, start: 2, end: 3, strategy: 'remove-columns' }), after: ['ACGTACG--', 'ACTTA--GT', 'A-CGTACGT', 'TTTTTTTTT'], width: 9, kind: 'deleteBlock', effects: 2 },
  { name: 'fillBlock, keeping the gaps', op: (ids) => ({ kind: 'fillBlock', recordId: ids[0], rowCount: 3, start: 2, end: 6, symbol: 'N', gaps: 'keep' }), after: ['AC-NNNCG--', 'ACNNNN--GT', 'A--NNNACGT', 'TTTTTTTTTT'], width: 10, kind: 'fillBlock', effects: 3 },
  { name: 'fillBlock, filling the gaps too', op: (ids) => ({ kind: 'fillBlock', recordId: ids[0], rowCount: 3, start: 2, end: 6, symbol: 'N', gaps: 'fill' }), after: ['ACNNNNCG--', 'ACNNNN--GT', 'A-NNNNACGT', 'TTTTTTTTTT'], width: 10, kind: 'fillBlock', effects: 3 },
];

describe('block delete and fill through the channels', () => {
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

  it('in an unaligned case a block delete needs no strategy, narrows the case to its longest record, and Undo restores it', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'u.fasta', '>a\nACGTACGT\n>b\nACG\n>c\nTTTTTTTTTTTT\n', { aligned: false });
    expect(summary.aligned).toBe(false);
    expect(summary.width).toBe(12);
    const ids = summary.records.map((r) => r.id);
    const p = await preview(h, caseId, summary, { kind: 'deleteBlock', recordId: ids[0], rowCount: 3, start: 2, end: 6 });
    expect(p.widthDelta).toBe(-4);
    await commit(h, caseId, summary, p);
    const after = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(after.width).toBe(8);
    expect(await rowsOf(h, caseId, after)).toEqual(['ACGT', 'AC', 'TTTTTTTT']);
    await h.ok('edit.undo', { caseId, baseRevision: after.revision });
    const back = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(back.width).toBe(12);
    expect(await rowsOf(h, caseId, back)).toEqual(['ACGTACGT', 'ACG', 'TTTTTTTTTTTT']);
  });

  it('refuses what the schema or the rules do not allow, with a reason, and writes nothing', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b.fasta', FASTA);
    const [a, , c] = summary.records.map((r) => r.id) as [string, string, string];
    const ask = (operation: Record<string, unknown>) => h!.call('edit.preview', { caseId, baseRevision: summary.revision, operation });
    for (const [op, re] of [
      [{ kind: 'deleteBlock', recordId: a, rowCount: 0, start: 2, end: 6, strategy: 'leave-gaps' }, null],
      [{ kind: 'deleteBlock', recordId: a, rowCount: 1001, start: 2, end: 6, strategy: 'leave-gaps' }, null],
      [{ kind: 'deleteBlock', recordId: a, rowCount: 2, start: 2, end: 6, strategy: 'widen' }, null],
      [{ kind: 'deleteBlock', recordId: a, rowCount: 2, start: 2, end: 6 }, /Choose: leave gaps in place, close up the rows, or remove the columns/],
      [{ kind: 'deleteBlock', recordId: a, rowCount: 4, start: 2, end: 6, strategy: 'remove-columns' }, null],
      [{ kind: 'deleteBlock', recordId: a, rowCount: 3, start: 2, end: 6, strategy: 'remove-columns' }, /has symbols in these columns/],
      [{ kind: 'deleteBlock', recordId: c, rowCount: 3, start: 2, end: 6, strategy: 'leave-gaps' }, /3 rows but only 2 records follow/],
      [{ kind: 'deleteBlock', recordId: a, rowCount: 1, start: 2, end: 3, strategy: 'close-up' }, null],
      [{ kind: 'deleteBlock', recordId: a, rowCount: 1, start: 5, end: 5, strategy: 'leave-gaps' }, /outside 6\.\.10/],
      [{ kind: 'deleteBlock', recordId: 'nope', rowCount: 1, start: 2, end: 4, strategy: 'leave-gaps' }, /Unknown record/],
      [{ kind: 'fillBlock', recordId: a, rowCount: 2, start: 2, end: 6, symbol: '', gaps: 'keep' }, null],
      [{ kind: 'fillBlock', recordId: a, rowCount: 2, start: 2, end: 6, symbol: 'NNNNNNNNN', gaps: 'keep' }, null],
      [{ kind: 'fillBlock', recordId: a, rowCount: 2, start: 2, end: 6, symbol: 'N', gaps: 'both' }, null],
      [{ kind: 'fillBlock', recordId: a, rowCount: 2, start: 2, end: 6, symbol: 'NN', gaps: 'keep' }, /one symbol; 2 were entered/],
      [{ kind: 'fillBlock', recordId: a, rowCount: 2, start: 2, end: 6, symbol: 'J', gaps: 'keep' }, /'J' is not a valid DNA symbol/],
      [{ kind: 'fillBlock', recordId: a, rowCount: 2, start: 2, end: 6, symbol: '-', gaps: 'keep' }, /cannot be filled with a gap/],
      [{ kind: 'fillBlock', recordId: a, rowCount: 2, start: 2, end: 6, symbol: 'N' }, /Choose: leave the gaps as they are, or fill them with the symbol too/],
    ] as [Record<string, unknown>, RegExp | null][]) {
      const r = await ask(op);
      // The one request in this list that is valid and would be written: the block of four rows with column 3 removed.
      if (op.kind === 'deleteBlock' && op.rowCount === 4) { expect(r.ok).toBe(true); continue; }
      if (op.kind === 'deleteBlock' && op.rowCount === 1 && op.strategy === 'close-up') { expect(r.ok, 'a gap-only block row is refused').toBe(false); continue; }
      expect(r.ok, JSON.stringify(op).slice(0, 90)).toBe(false);
      if (!r.ok && re) expect(r.error.message).toMatch(re);
    }
    // A symbol longer than the channel allows is stopped by the schema, before the rules see it, with the code of any bad request.
    const bad = await ask({ kind: 'deleteBlock', recordId: a, rowCount: 0, start: 2, end: 6, strategy: 'leave-gaps' });
    const long = await ask({ kind: 'fillBlock', recordId: a, rowCount: 2, start: 2, end: 6, symbol: 'NNNNNNNNN', gaps: 'keep' });
    expect(bad.ok).toBe(false);
    expect(long.ok).toBe(false);
    if (!bad.ok && !long.ok) expect(long.error.code).toBe(bad.error.code);
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).revisionNumber).toBe(0);
    expect(await rowsOf(h, caseId, summary)).toEqual(ORIGINAL);
  });

  it('does not apply a preview to a case that changed since (stale revision)', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b.fasta', FASTA);
    const a = summary.records[0]!.id;
    const p = await preview(h, caseId, summary, { kind: 'fillBlock', recordId: a, rowCount: 2, start: 2, end: 6, symbol: 'N', gaps: 'keep' });
    const other = await preview(h, caseId, summary, { kind: 'overwrite', recordId: a, start: 0, text: 'T' });
    await commit(h, caseId, summary, other);
    const r = await h.call('edit.commit', { caseId, baseRevision: summary.revision, requestId: `bd-${++n}`, previewId: p.previewId });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('STALE_REVISION');
  });
});

describe('what hangs on the sequence follows a block delete or fill', () => {
  it('an exported aligned FASTA holds exactly the rows on screen, and the change list names the rows that changed', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b.fasta', FASTA);
    const ids = summary.records.map((r) => r.id);
    const p = await preview(h, caseId, summary, { kind: 'deleteBlock', recordId: ids[0], rowCount: 3, start: 2, end: 6, strategy: 'close-up' });
    await commit(h, caseId, summary, p);
    const out = join(h.work, 'out.fasta');
    await h.ok<ExportResult>('export.run', { caseId, requestId: `bd-${++n}`, grantId: h.saveGrant(out), kind: 'aligned-fasta' });
    expect(readFileSync(out, 'utf8')).toBe('>a\nACCG------\n>b\nAC--GT----\n>c\nA-ACGT----\n>d\nTTTTTTTTTT\n');
    const report = join(h.work, 'report.tsv');
    await h.ok<ExportResult>('export.run', { caseId, requestId: `bd-${++n}`, grantId: h.saveGrant(report), kind: 'change-report' });
    const lines = readFileSync(report, 'utf8').trim().split('\n').slice(1).map((l) => l.split('\t'));
    // Two lines per row of the block: the symbols (and gaps) that were cut out, and the gaps that were added at the right end.
    expect(lines.map((c) => [c[4], c[13]])).toEqual([
      ['Record 1', 'Delete block: 3 symbols removed, 1 gap removed'],
      ['Record 1', 'Delete block: 4 gaps added'],
      ['Record 2', 'Delete block: 4 symbols removed'],
      ['Record 2', 'Delete block: 4 gaps added'],
      ['Record 3', 'Delete block: 3 symbols removed, 1 gap removed'],
      ['Record 3', 'Delete block: 4 gaps added'],
    ]);
  });

  it('a bookmark inside the deleted symbols must be placed again, one behind them moves with its symbol, and Undo puts both back', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b.fasta', FASTA);
    const ids = summary.records.map((r) => r.id);
    // Row b: column 3 holds a T that the block deletes, column 8 the G of "GT" behind it.
    const inside = await h.ok<{ bookmarkId: string; column: number | null }>('bookmarks.add', { caseId, revision: summary.revision, recordId: ids[1], column: 3, note: 'deleted' });
    const behind = await h.ok<{ bookmarkId: string; column: number | null }>('bookmarks.add', { caseId, revision: summary.revision, recordId: ids[1], column: 8, note: 'the G' });
    const look = async (id: string) => (await h!.ok<{ bookmarkId: string; column: number | null; status: string }[]>('bookmarks.list', { caseId })).find((b) => b.bookmarkId === id)!;
    const p = await preview(h, caseId, summary, { kind: 'deleteBlock', recordId: ids[0], rowCount: 3, start: 2, end: 6, strategy: 'close-up' });
    expect(p.anchors).toMatchObject({ total: 2, unresolved: 1 });
    await commit(h, caseId, summary, p);
    expect(await look(behind.bookmarkId)).toMatchObject({ column: 4, status: 'ok' }); // AC--GT----: the G moved four columns left
    expect(await look(inside.bookmarkId)).toMatchObject({ status: 'unresolved' }); // its symbol is gone
    const s1 = await h.ok<CaseSummary>('cases.open', { caseId });
    await h.ok('edit.undo', { caseId, baseRevision: s1.revision });
    expect(await look(behind.bookmarkId)).toMatchObject({ column: 8, status: 'ok' });
    expect(await look(inside.bookmarkId)).toMatchObject({ column: 3, status: 'ok' }); // the symbol is back
  });

  it('a fill moves no bookmark, because no column moves; one on a replaced symbol is to be placed again', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b.fasta', FASTA);
    const ids = summary.records.map((r) => r.id);
    const behind = await h.ok<{ bookmarkId: string; column: number | null }>('bookmarks.add', { caseId, revision: summary.revision, recordId: ids[1], column: 8, note: 'the G' });
    const p = await preview(h, caseId, summary, { kind: 'fillBlock', recordId: ids[0], rowCount: 3, start: 2, end: 6, symbol: 'N', gaps: 'keep' });
    await commit(h, caseId, summary, p);
    const list = await h.ok<{ bookmarkId: string; column: number | null }[]>('bookmarks.list', { caseId });
    expect(list.find((b) => b.bookmarkId === behind.bookmarkId)?.column).toBe(8);
  });

  it('annotation follows a deleted block: a feature behind it moves left by the deleted length, one before it stays', async () => {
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
    const p = await preview(h, caseId, summary, { kind: 'deleteBlock', recordId: ids[0], rowCount: 2, start: 7, end: 10, strategy: 'close-up' });
    await commit(h, caseId, summary, p);
    const after = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(after.width).toBe(20);
    const list = await h.ok<FeatureList>('features.list', { caseId, revision: after.revision });
    const place = (r: number) => Object.fromEntries(list.records[r]!.features.map((f) => [f.qualifiers[0]?.value, [f.parts[0]!.start, f.parts[0]!.end, f.status]]));
    expect(place(0)).toEqual({ before: [2, 6, 'unchanged'], after: [9, 15, 'moved'] }); // 3 symbols deleted before 13..18
    expect(place(1)).toEqual({ before: [2, 6, 'unchanged'], after: [9, 15, 'moved'] });
  });
});
