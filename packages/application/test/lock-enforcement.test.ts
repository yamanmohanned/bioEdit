/**
 * Independent review of protected ranges (Update 2.1, Milestone 1 A). A lock is read-only for every change, not only Find and replace.
 * Before this review an overwrite, insertion, deletion, slide or paste inside a lock was accepted (the first test failed on the old
 * build). Expected values come from the input text.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { BulkPreviewView, CaseSummary, CommitResult, ProtectionView } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });
let n = 0;
const rid = () => `lk-${(++n).toString(36)}`;

async function rows(harness: Harness, caseId: string): Promise<string[]> {
  const s = await harness.ok<CaseSummary>('cases.open', { caseId });
  return (await harness.ok<{ rows: string[] }>('case.window', { caseId, revision: s.revision, rowStart: 0, rowEnd: s.records.length, colStart: 0, colEnd: s.width })).rows;
}
async function lockOf(harness: Harness, caseId: string, revision: string, recordId: string, start: number, end: number, level: 'lock' | 'caution' = 'lock') {
  return harness.ok<ProtectionView>('protect.add', { caseId, revision, recordId, start, end, level });
}
const preview = (harness: Harness, caseId: string, revision: string, operation: Record<string, unknown>) => harness.call('edit.preview', { caseId, baseRevision: revision, operation });

describe('a locked range', () => {
  it('refuses every kind of change that writes inside it, names the columns, and writes nothing', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'm.fasta', '>a\nACGTACGTAC\n>b\nACGTACGTAC\n', { aligned: false });
    const a = summary.records[0]!.id;
    await lockOf(h, caseId, summary.revision, a, 4, 8);
    const inside: Record<string, unknown>[] = [
      { kind: 'overwrite', recordId: a, start: 5, text: 'T' },
      { kind: 'overwrite', recordId: a, start: 2, text: 'TTTT' }, // runs into the lock
      { kind: 'overwriteBlock', recordId: a, start: 6, rows: ['T', 'T'], policy: 'symbols-only' },
      { kind: 'insertSymbols', recordId: a, at: 6, text: 'GG' },
      { kind: 'deleteSymbols', recordId: a, start: 7, end: 9 },
      { kind: 'deleteSymbols', recordId: a, start: 0, end: 9 },
      { kind: 'insertSymbols', recordId: a, at: 4, text: 'GG' }, // at the left edge the text lands inside the range
    ];
    for (const op of inside) {
      const r = await preview(h, caseId, summary.revision, op);
      expect(r.ok, JSON.stringify(op)).toBe(false);
      expect(!r.ok && r.error.code, JSON.stringify(op)).toBe('PROTECTED');
      expect(!r.ok && r.error.message).toMatch(/locked range/);
    }
    expect(await rows(h, caseId)).toEqual(['ACGTACGTAC', 'ACGTACGTAC']);
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).revision).toBe(summary.revision);
  });

  it('allows changes outside it, at its edges, and in other records', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'm.fasta', '>a\nACGTACGTAC\n>b\nACGTACGTAC\n', { aligned: false });
    const [a, b] = [summary.records[0]!.id, summary.records[1]!.id];
    await lockOf(h, caseId, summary.revision, a, 4, 8);
    let rev = summary.revision;
    for (const op of [
      { kind: 'overwrite', recordId: a, start: 3, text: 'A' },
      { kind: 'overwrite', recordId: a, start: 8, text: 'T' },
      { kind: 'insertSymbols', recordId: a, at: 3, text: 'GG' }, // just before the lock
      { kind: 'insertSymbols', recordId: a, at: 10, text: 'T' }, // after it
      { kind: 'overwrite', recordId: b, start: 5, text: 'T' },
    ]) {
      const pv = await h.ok<{ previewId: string }>('edit.preview', { caseId, baseRevision: rev, operation: op });
      rev = (await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: rev, requestId: rid(), previewId: pv.previewId })).revision;
    }
    // the lock moved right with the insertion before it, and its content is untouched
    const [ra, rb] = await rows(h, caseId);
    expect(ra).toBe('ACGGGAACGTTTC');
    expect(rb).toBe('ACGTATGTAC');
    const list = await h.ok<ProtectionView[]>('protect.list', { caseId, revision: rev });
    expect(ra!.slice(list[0]!.start, list[0]!.end)).toBe('ACGT');
  });

  it('is checked again at commit: a lock drawn after the preview stops the change', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'm.fasta', '>a\nACGTACGTAC\n', { aligned: false });
    const a = summary.records[0]!.id;
    const pv = await h.ok<{ previewId: string }>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: a, start: 5, text: 'T' } });
    await lockOf(h, caseId, summary.revision, a, 4, 8);
    const r = await h.call('edit.commit', { caseId, baseRevision: summary.revision, requestId: rid(), previewId: pv.previewId });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.code).toBe('PROTECTED');
    expect(await rows(h, caseId)).toEqual(['ACGTACGTAC']);
  });

  it('does not stop a caution range (it asks for an acknowledgment in Find and replace only), and undo still works', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'm.fasta', '>a\nACGTACGTAC\n', { aligned: false });
    const a = summary.records[0]!.id;
    await lockOf(h, caseId, summary.revision, a, 4, 8, 'caution');
    const pv = await h.ok<{ previewId: string }>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: a, start: 5, text: 'T' } });
    const done = await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: rid(), previewId: pv.previewId });
    expect(await rows(h, caseId)).toEqual(['ATGTACGTAC'.replace('ATGT', 'ACGT').replace('ACGTACGTAC', 'ACGTATGTAC')]);
    // a lock drawn after that edit does not stop undo, which only goes back in the history
    await lockOf(h, caseId, done.revision, a, 4, 8);
    const undone = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: done.revision });
    expect(undone.revision).toBe(summary.revision);
    expect(await rows(h, caseId)).toEqual(['ACGTACGTAC']);
  });

  it('in an alignment, refuses a new column that cuts through a lock', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'm.fasta', '>a\nAC-GTAC\n>b\nACAG-AC\n');
    const a = summary.records[0]!.id;
    await lockOf(h, caseId, summary.revision, a, 1, 5);
    const ins = await preview(h, caseId, summary.revision, { kind: 'insertGaps', recordId: a, at: 3, count: 1, strategy: 'add-columns' });
    expect(ins.ok).toBe(false);
    expect(!ins.ok && ins.error.code).toBe('PROTECTED');
    // a gap column put at the right edge of the lock lands outside it
    const edge = await h.call('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'insertGaps', recordId: a, at: 5, count: 1, strategy: 'add-columns' } });
    expect(edge.ok).toBe(true);
  });

  it('a lock that could not be placed after an undo is treated as covering the whole record', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'm.fasta', '>a\nAAAACCGGGG\n>b\nAAAACCGGGG\n', { aligned: false });
    const a = summary.records[0]!.id;
    // CC -> TTT (a replacement of another length), then lock two columns inside the new text
    const pv = await h.ok<BulkPreviewView>('bulk.preview', {
      caseId, baseRevision: summary.revision, query: 'CC', caseSensitive: true, scope: { kind: 'records', recordIds: [a] }, action: { kind: 'replace', replacement: 'TTT' },
    });
    const done = await h.ok<CommitResult>('bulk.commit', { caseId, baseRevision: summary.revision, previewId: pv.previewId, requestId: rid(), acknowledged: pv.acknowledgments.map((x) => x.code) });
    expect((await rows(h, caseId))[0]).toBe('AAAATTTGGGG');
    await lockOf(h, caseId, done.revision, a, 5, 7);
    const undone = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: done.revision });
    const list = await h.ok<ProtectionView[]>('protect.list', { caseId, revision: undone.revision });
    expect(list[0]!.status).toBe('unresolved');
    // far from the old lock: still refused, because the lock's place is a guess
    const far = await preview(h, caseId, undone.revision, { kind: 'overwrite', recordId: a, start: 0, text: 'T' });
    expect(far.ok).toBe(false);
    expect(!far.ok && far.error.code).toBe('PROTECTED');
    // the other record is unaffected, and a bulk replacement cannot reach the unplaced lock's record either
    const other = await preview(h, caseId, undone.revision, { kind: 'overwrite', recordId: summary.records[1]!.id, start: 0, text: 'T' });
    expect(other.ok).toBe(true);
    const bulk = await h.ok<BulkPreviewView>('bulk.preview', {
      caseId, baseRevision: undone.revision, query: 'AAAA', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'replace', replacement: 'TTTT' },
    });
    expect(bulk.canApply).toBe(false);
    expect(bulk.counts?.blocked).toBe(1);
    // removing the lock releases the record
    await h.ok('protect.remove', { caseId, protectionId: list[0]!.protectionId });
    const freed = await preview(h, caseId, undone.revision, { kind: 'overwrite', recordId: a, start: 0, text: 'T' });
    expect(freed.ok).toBe(true);
  });
});
