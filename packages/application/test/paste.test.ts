/**
 * Pasting a block through the application layer: the operation is validated by the channel schema, previewed, written as one
 * revision, survives a restart, is taken back whole by Undo, and every refusal changes nothing.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, CommitResult, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const FASTA = '>a\nACGT-ACGT\n>b\nACGTTACGT\n>c\nTTTTTTTTT\n';
let n = 0;
const rowsOf = async (harness: Harness, caseId: string, s: CaseSummary) =>
  (await harness.ok<{ rows: string[] }>('case.window', { caseId, revision: s.revision, rowStart: 0, rowEnd: s.records.length, colStart: 0, colEnd: s.width })).rows;

describe('overwriteBlock through the channels', () => {
  it('previews every row, writes one revision, keeps it across a restart and takes it back whole with Undo', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'p.fasta', FASTA);
    const rec = summary.records[0]!.id;
    const p = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwriteBlock', recordId: rec, start: 1, rows: ['GG', 'CC'] } });
    expect(p.kind).toBe('overwriteBlock');
    expect(p.effects).toHaveLength(2);
    expect(p.widthDelta).toBe(0);
    expect(await rowsOf(h, caseId, summary)).toEqual(['ACGT-ACGT', 'ACGTTACGT', 'TTTTTTTTT']); // a preview writes nothing
    const c = await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: `pb-${++n}`, previewId: p.previewId });
    const after = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(after.revisionNumber).toBe(1);
    expect(c.changedRecords.map((r) => r.id)).toEqual([summary.records[0]!.id, summary.records[1]!.id]);
    expect(await rowsOf(h, caseId, after)).toEqual(['AGGT-ACGT', 'ACCTTACGT', 'TTTTTTTTT']);
    await h.restart();
    const again = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(await rowsOf(h, caseId, again)).toEqual(['AGGT-ACGT', 'ACCTTACGT', 'TTTTTTTTT']);
    await h.ok('edit.undo', { caseId, baseRevision: again.revision });
    const back = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(back.revisionNumber).toBe(0);
    expect(await rowsOf(h, caseId, back)).toEqual(['ACGT-ACGT', 'ACGTTACGT', 'TTTTTTTTT']);
  });

  it('refuses what the schema or the rules do not allow, with a reason, and writes nothing', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'p.fasta', FASTA);
    const rec = summary.records[0]!.id;
    const ask = (operation: Record<string, unknown>) => h!.call('edit.preview', { caseId, baseRevision: summary.revision, operation });
    for (const [op, re] of [
      [{ kind: 'overwriteBlock', recordId: rec, start: 0, rows: [] }, null],
      [{ kind: 'overwriteBlock', recordId: rec, start: 0, rows: [''] }, null],
      [{ kind: 'overwriteBlock', recordId: rec, start: 0, rows: Array(1001).fill('A') }, null],
      [{ kind: 'overwriteBlock', recordId: rec, start: 0, rows: ['A', 'A', 'A', 'A'] }, /4 rows but only 3 records follow/],
      [{ kind: 'overwriteBlock', recordId: rec, start: 0, rows: ['A', 'A1'] }, /Row 2 of the block/],
      [{ kind: 'overwriteBlock', recordId: rec, start: 6, rows: ['AAAA'] }, /runs past the last column/],
      [{ kind: 'overwriteBlock', recordId: 'nope', start: 0, rows: ['A'] }, /Unknown record/],
    ] as [Record<string, unknown>, RegExp | null][]) {
      const r = await ask(op);
      expect(r.ok, JSON.stringify(op).slice(0, 80)).toBe(false);
      if (!r.ok && re) expect(r.error.message).toMatch(re);
    }
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).revisionNumber).toBe(0);
  });

  it('does not apply a preview to a case that changed since (stale revision)', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'p.fasta', FASTA);
    const rec = summary.records[0]!.id;
    const p = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwriteBlock', recordId: rec, start: 0, rows: ['GG', 'GG'] } });
    const other = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: rec, start: 0, text: 'T' } });
    await h.ok('edit.commit', { caseId, baseRevision: summary.revision, requestId: `pb-${++n}`, previewId: other.previewId });
    const r = await h.call('edit.commit', { caseId, baseRevision: summary.revision, requestId: `pb-${++n}`, previewId: p.previewId });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('STALE_REVISION');
  });
});
