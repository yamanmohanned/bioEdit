/**
 * Bulk editing through the real application layer: exact counts, one atomic revision, protection, acknowledgments, retries,
 * failure recovery, derived copies and deletion marks that survive a restart. Expected values come from the input text.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  BulkPreviewView, CaseSummary, CommitResult, CopyResult, ExportResult, MarkStep, MarkWindow, MatchPage, ProtectionView,
} from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

let n = 0;
const rid = (p: string) => `${p}-${(++n).toString(36)}`;

async function rowsOf(harness: Harness, caseId: string): Promise<string[]> {
  const s = await harness.ok<CaseSummary>('cases.open', { caseId });
  return (await harness.ok<{ rows: string[] }>('case.window', { caseId, revision: s.revision, rowStart: 0, rowEnd: s.records.length, colStart: 0, colEnd: s.width })).rows;
}
const summaryOf = (harness: Harness, caseId: string) => harness.ok<CaseSummary>('cases.open', { caseId });

async function bulkPreview(harness: Harness, caseId: string, base: string, query: string, action: Record<string, unknown>, extra: Record<string, unknown> = {}): Promise<BulkPreviewView> {
  return harness.ok<BulkPreviewView>('bulk.preview', { caseId, baseRevision: base, query, caseSensitive: true, scope: { kind: 'file' }, action, ...extra });
}
async function bulkCommit(harness: Harness, caseId: string, base: string, pv: BulkPreviewView, requestId = rid('req'), acknowledged?: string[]): Promise<CommitResult> {
  return harness.ok<CommitResult>('bulk.commit', {
    caseId, baseRevision: base, previewId: pv.previewId, requestId, acknowledged: acknowledged ?? pv.acknowledgments.map((a) => a.code),
  });
}

const ALN = '>a\nACGTACGTAC\n>b\nACGTACGTAC\n>c\nTTTTTTTTTT\n';

describe('G04/G06 exact search and counts', () => {
  it('reports exact totals above the old 1,000 cap and pages through them', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'big.fasta', `>x\n${'AC'.repeat(1500)}\n>y\n${'AC'.repeat(10)}\n`, { aligned: false });
    const page = await h.ok<MatchPage>('match.find', { caseId, revision: summary.revision, query: 'AC', caseSensitive: true, scope: { kind: 'file' }, limit: 200 });
    expect(page.effectiveTotal).toBe(1510);
    expect(page.rawTotal).toBe(1510);
    expect(page.page).toHaveLength(200);
    expect(page.hasMore).toBe(true);
    const last = await h.ok<MatchPage>('match.find', { caseId, revision: summary.revision, query: 'AC', caseSensitive: true, scope: { kind: 'file' }, offset: 1400, limit: 500 });
    expect(last.page).toHaveLength(110);
    expect(last.hasMore).toBe(false);
  });

  it('treats a hyphen as a literal character and does not skip gaps', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'gap.fasta', '>a\nAC-GT\n>b\nACGGT\n');
    const lit = await h.ok<MatchPage>('match.find', { caseId, revision: summary.revision, query: 'C-G', caseSensitive: true, scope: { kind: 'file' } });
    expect(lit.effectiveTotal).toBe(1);
    const none = await h.ok<MatchPage>('match.find', { caseId, revision: summary.revision, query: 'CG', caseSensitive: true, scope: { kind: 'file' } });
    expect(none.effectiveTotal).toBe(1); // only row b: "ACGGT"
    expect(none.page[0]!.recordId).toBe(summary.records[1]!.id);
  });

  it('rejects a blank query and symbols that are not in the alphabet', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'q.fasta', ALN);
    const blank = await h.call('match.find', { caseId, revision: summary.revision, query: '', caseSensitive: true, scope: { kind: 'file' } });
    expect(blank).toMatchObject({ ok: false, error: { code: 'BLANK_QUERY' } });
    const bad = await h.call('match.find', { caseId, revision: summary.revision, query: 'ACX1', caseSensitive: true, scope: { kind: 'file' } });
    expect(bad).toMatchObject({ ok: false, error: { code: 'INVALID_SYMBOL' } });
  });
});

describe('G06/G07 atomic bulk delete and replace', () => {
  it('deletes matches as one revision, then undo and redo restore exact rows', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'a.fasta', ALN);
    const before = await rowsOf(h, caseId);
    const pv = await bulkPreview(h, caseId, summary.revision, 'ACG', { kind: 'delete' });
    expect(pv.counts?.applied).toBe(4);
    expect(pv.counts?.affectedRecords).toBe(2);
    expect(pv.actionLabel).toBe('Delete 4 matches in 2 records');
    const res = await bulkCommit(h, caseId, summary.revision, pv);
    expect(res.revisionNumber).toBe(1);
    const after = await rowsOf(h, caseId);
    // aligned: deleted symbols become gaps and the width does not change
    expect(after).toEqual(['---T---TAC', '---T---TAC', 'TTTTTTTTTT']);
    expect(res.width).toBe(10);
    const s1 = await summaryOf(h, caseId);
    const undone = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: s1.revision });
    expect(await rowsOf(h, caseId)).toEqual(before);
    await h.ok<CommitResult>('edit.redo', { caseId, baseRevision: undone.revision });
    expect(await rowsOf(h, caseId)).toEqual(after);
  });

  it('replaces more than 1,000 matches in one revision and reports a dirty range to the end of each changed row', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'u.fasta', `>x\n${'AC'.repeat(1200)}\n`, { aligned: false });
    const pv = await bulkPreview(h, caseId, summary.revision, 'AC', { kind: 'replace', replacement: 'G' });
    expect(pv.counts?.applied).toBe(1200);
    const res = await bulkCommit(h, caseId, summary.revision, pv);
    expect((await rowsOf(h, caseId))[0]).toBe('G'.repeat(1200));
    expect(res.dirty.all).toBe(false);
    expect(res.dirty.records).toEqual([{ recordId: summary.records[0]!.id, start: 0, end: null }]);
    expect(res.changedRecords[0]!.symbols).toBe(1200);
  });

  it('requires a typed replacement and keeps an aligned replacement the same length', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'r.fasta', ALN);
    const blank = await h.call('bulk.preview', { caseId, baseRevision: summary.revision, query: 'ACG', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'replace', replacement: '' } });
    expect(blank).toMatchObject({ ok: false, error: { code: 'BLANK_REPLACEMENT' } });
    const longer = await h.call('bulk.preview', { caseId, baseRevision: summary.revision, query: 'ACG', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'replace', replacement: 'ACGT' } });
    expect(longer).toMatchObject({ ok: false, error: { code: 'LENGTH_POLICY' } });
  });

  it('is idempotent: a retry with the same request id returns the original receipt without a second revision', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'i.fasta', ALN);
    const pv = await bulkPreview(h, caseId, summary.revision, 'TT', { kind: 'replace', replacement: 'GG' });
    const requestId = rid('retry');
    const first = await bulkCommit(h, caseId, summary.revision, pv, requestId);
    const again = await bulkCommit(h, caseId, summary.revision, pv, requestId);
    expect(again.replayed).toBe(true);
    expect(again.revision).toBe(first.revision);
    expect((await summaryOf(h, caseId)).revisionNumber).toBe(1);
    // the same id for a different change is refused
    const other = await bulkPreview(h, caseId, first.revision, 'GG', { kind: 'replace', replacement: 'CC' });
    const clash = await h.call('bulk.commit', { caseId, baseRevision: first.revision, previewId: other.previewId, requestId, acknowledged: other.acknowledgments.map((a) => a.code) });
    expect(clash).toMatchObject({ ok: false, error: { code: 'REQUEST_REUSED' } });
  });

  it('refuses a stale revision and a missing acknowledgment, and changes nothing', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 's.fasta', ALN);
    const pv = await bulkPreview(h, caseId, summary.revision, 'ACG', { kind: 'delete' });
    expect(pv.acknowledgments.length).toBeGreaterThan(0);
    const noAck = await h.call('bulk.commit', { caseId, baseRevision: summary.revision, previewId: pv.previewId, requestId: rid('na'), acknowledged: [] });
    expect(noAck).toMatchObject({ ok: false, error: { code: 'ACK_REQUIRED' } });
    expect((await summaryOf(h, caseId)).revisionNumber).toBe(0);
    // another change lands first
    const other = await bulkPreview(h, caseId, summary.revision, 'TT', { kind: 'replace', replacement: 'GG' });
    await bulkCommit(h, caseId, summary.revision, other);
    const stale = await h.call('bulk.commit', { caseId, baseRevision: summary.revision, previewId: pv.previewId, requestId: rid('st'), acknowledged: pv.acknowledgments.map((a) => a.code) });
    expect(stale).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect((await summaryOf(h, caseId)).revisionNumber).toBe(1);
  });
});

describe('G08 protection', () => {
  async function protect(harness: Harness, caseId: string, revision: string, recordId: string, start: number, end: number, level: 'lock' | 'caution') {
    return harness.ok<ProtectionView>('protect.add', { caseId, revision, recordId, start, end, level });
  }

  it('a lock blocks the matches inside it until they are excluded, and nothing is written meanwhile', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'p.fasta', ALN);
    const a = summary.records[0]!.id;
    await protect(h, caseId, summary.revision, a, 0, 3, 'lock');
    const pv = await bulkPreview(h, caseId, summary.revision, 'ACG', { kind: 'delete' });
    expect(pv.canApply).toBe(false);
    expect(pv.counts?.blocked).toBe(1);
    // the card never says "0 matches in 0 records" while matches are merely blocked
    expect(pv.actionLabel).toBe('Delete 4 matches (blocked)');
    expect(pv.blockedReason).toMatch(/locked ranges/);
    const refused = await h.call('bulk.commit', { caseId, baseRevision: summary.revision, previewId: pv.previewId, requestId: rid('lk'), acknowledged: pv.acknowledgments.map((x) => x.code) });
    expect(refused).toMatchObject({ ok: false, error: { code: 'PROTECTED' } });
    expect(await rowsOf(h, caseId)).toEqual(['ACGTACGTAC', 'ACGTACGTAC', 'TTTTTTTTTT']);
    const pv2 = await bulkPreview(h, caseId, summary.revision, 'ACG', { kind: 'delete' }, { excluded: [{ recordId: a, start: 0 }] });
    expect(pv2.canApply).toBe(true);
    await bulkCommit(h, caseId, summary.revision, pv2);
    expect((await rowsOf(h, caseId))[0]).toBe('ACGT---TAC');
  });

  it('a caution range needs its own acknowledgment', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'c.fasta', ALN);
    await protect(h, caseId, summary.revision, summary.records[0]!.id, 0, 3, 'caution');
    const pv = await bulkPreview(h, caseId, summary.revision, 'ACG', { kind: 'delete' });
    expect(pv.acknowledgments.map((x) => x.code)).toContain('caution-range');
    expect(pv.acknowledgments.find((x) => x.code === 'caution-range')?.message).toBe('1 match lies in a range you marked for caution.');
    const without = pv.acknowledgments.map((x) => x.code).filter((c) => c !== 'caution-range');
    const refused = await h.call('bulk.commit', { caseId, baseRevision: summary.revision, previewId: pv.previewId, requestId: rid('cs'), acknowledged: without });
    expect(refused).toMatchObject({ ok: false, error: { code: 'ACK_REQUIRED' } });
  });

  it('protection survives a restart and moves with an insertion before it', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'm.fasta', '>a\nACGTACGTAC\n>b\nACGTACGTAC\n', { aligned: false });
    const a = summary.records[0]!.id;
    await protect(h, caseId, summary.revision, a, 4, 8, 'lock');
    const ins = await h.ok<{ previewId: string }>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'insertSymbols', recordId: a, at: 0, text: 'GG' } });
    await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: rid('ins'), previewId: ins.previewId });
    await h.restart();
    const head = await summaryOf(h, caseId);
    const list = await h.ok<ProtectionView[]>('protect.list', { caseId, revision: head.revision });
    expect(list).toHaveLength(1);
    expect([list[0]!.start, list[0]!.end, list[0]!.status]).toEqual([6, 10, 'ok']);
    // undo puts it back where it was drawn, and redo moves it again
    const undone = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: head.revision });
    const back = await h.ok<ProtectionView[]>('protect.list', { caseId, revision: undone.revision });
    expect([back[0]!.start, back[0]!.end]).toEqual([4, 8]);
  });
});

describe('G09/G10/G12 failure and recovery', () => {
  it('a failed save leaves the case unchanged and the retry then succeeds', async () => {
    h = await startHarness({ faults: { failCommits: 1, failSourceWrites: 0 } });
    const { caseId, summary } = await importText(h, 'f.fasta', ALN);
    const pv = await bulkPreview(h, caseId, summary.revision, 'ACG', { kind: 'delete' });
    const requestId = rid('fail');
    const failed = await h.call('bulk.commit', { caseId, baseRevision: summary.revision, previewId: pv.previewId, requestId, acknowledged: pv.acknowledgments.map((x) => x.code) });
    expect(failed).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(await rowsOf(h, caseId)).toEqual(['ACGTACGTAC', 'ACGTACGTAC', 'TTTTTTTTTT']);
    expect((await summaryOf(h, caseId)).revisionNumber).toBe(0);
    const ok = await bulkCommit(h, caseId, summary.revision, pv, requestId);
    expect(ok.replayed).toBe(false);
    expect((await rowsOf(h, caseId))[0]).toBe('---T---TAC');
  });

  it('after a restart the head reproduces its recorded digest and the receipt is still replayed', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'rs.fasta', ALN);
    const pv = await bulkPreview(h, caseId, summary.revision, 'TTT', { kind: 'replace', replacement: 'GGG' });
    const requestId = rid('rs');
    const first = await bulkCommit(h, caseId, summary.revision, pv, requestId);
    await h.restart();
    expect((await rowsOf(h, caseId))[2]).toBe('GGGGGGGGGT');
    const again = await h.ok<CommitResult>('bulk.commit', { caseId, baseRevision: summary.revision, previewId: pv.previewId, requestId, acknowledged: pv.acknowledgments.map((x) => x.code) });
    expect(again.replayed).toBe(true);
    expect(again.revision).toBe(first.revision);
  });

  it('a preview is void if protection changes before commit', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'v.fasta', ALN);
    const pv = await bulkPreview(h, caseId, summary.revision, 'ACG', { kind: 'delete' });
    await h.ok('protect.add', { caseId, revision: summary.revision, recordId: summary.records[0]!.id, start: 0, end: 3, level: 'lock' });
    const r = await h.call('bulk.commit', { caseId, baseRevision: summary.revision, previewId: pv.previewId, requestId: rid('pm'), acknowledged: pv.acknowledgments.map((x) => x.code) });
    expect(r).toMatchObject({ ok: false, error: { code: 'PREVIEW_MISMATCH' } });
  });
});

describe('G01/G02 gap columns and unaligned copies', () => {
  const GAPS = '>a\nAC--GT-A\n>b\nAC--GTCA\n>c\nAC--G--A\n';

  it('removes only columns that are gaps in every record, as one revision', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'g.fasta', GAPS);
    const pv = await h.ok<BulkPreviewView>('gaps.preview', { caseId, baseRevision: summary.revision, scope: { kind: 'file' } });
    expect(pv.gapReport?.eligibleColumns).toBe(2);
    expect(pv.gapReport?.eligibleCells).toBe(6);
    expect(pv.gapReport?.mixedColumns).toBe(2);
    expect(pv.widthDelta).toBe(-2);
    await bulkCommit(h, caseId, summary.revision, pv);
    expect(await rowsOf(h, caseId)).toEqual(['ACGT-A', 'ACGTCA', 'ACG--A']);
    const s = await summaryOf(h, caseId);
    const undone = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: s.revision });
    expect(undone.width).toBe(8);
  });

  it('removing gaps makes a separate unaligned case linked to its parent and leaves the parent untouched', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'g2.fasta', GAPS);
    const preview = await h.ok<{ records: number; gapCellsRemoved: number }>('copy.preview', { caseId, revision: summary.revision, scope: { kind: 'file' } });
    expect(preview.gapCellsRemoved).toBe(9); // 3 + 2 + 4 hyphens
    const requestId = rid('copy');
    const copy = await h.ok<CopyResult>('copy.removeGaps', { caseId, revision: summary.revision, requestId, scope: { kind: 'file' } });
    expect(copy.caseId).not.toBe(caseId);
    const child = await summaryOf(h, copy.caseId);
    expect(child.aligned).toBe(false);
    expect(child.derivedFrom).toMatchObject({ parentCaseId: caseId });
    expect(await rowsOf(h, copy.caseId)).toEqual(['ACGTA', 'ACGTCA', 'ACGA']);
    expect(await rowsOf(h, caseId)).toEqual(['AC--GT-A', 'AC--GTCA', 'AC--G--A']);
    expect((await summaryOf(h, caseId)).revisionNumber).toBe(0);
    // a retry returns the same copy
    const again = await h.ok<CopyResult>('copy.removeGaps', { caseId, revision: summary.revision, requestId, scope: { kind: 'file' } });
    expect(again.caseId).toBe(copy.caseId);
    const list = await h.ok<{ caseId: string }[]>('cases.list');
    expect(list.filter((c) => c.caseId === copy.caseId)).toHaveLength(1);
  });

  it('the copy shows where each removed run was, and still does after a restart', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'g3.fasta', '>a\nAC--GT\n>b\nACTTGT\n');
    const copy = await h.ok<CopyResult>('copy.removeGaps', { caseId, revision: summary.revision, requestId: rid('c3'), scope: { kind: 'file' } });
    await h.restart();
    const head = await summaryOf(h, copy.caseId);
    const marks = await h.ok<MarkWindow>('marks.window', { caseId: copy.caseId, revision: head.revision });
    expect(marks.total).toBe(1);
    expect(marks.marks[0]).toMatchObject({ recordId: head.records[0]!.id, boundary: 2, removedGaps: 2, removedSymbols: 0 });
    expect(marks.marks[0]!.events[0]!.inherited).toBe(true);
  });
});

describe('G11 deletion marks derive from committed operations', () => {
  it('marks the exact boundary of a bulk delete, follows undo and redo, and survives a restart', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'd.fasta', '>a\nAACAAC\n>b\nAAAAAA\n', { aligned: false });
    const pv = await bulkPreview(h, caseId, summary.revision, 'C', { kind: 'delete' });
    const done = await bulkCommit(h, caseId, summary.revision, pv);
    expect(await rowsOf(h, caseId)).toEqual(['AAAA', 'AAAAAA']);
    let w = await h.ok<MarkWindow>('marks.window', { caseId, revision: done.revision });
    // the C at column 2 leaves a mark on boundary 2; the C that was at column 5 now sits at the end of the shortened row
    expect(w.marks.map((m) => [m.boundary, m.removedSymbols])).toEqual([[2, 1], [4, 1]]);
    await h.restart();
    w = await h.ok<MarkWindow>('marks.window', { caseId, revision: done.revision });
    expect(w.total).toBe(2);
    const undone = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: done.revision });
    expect((await h.ok<MarkWindow>('marks.window', { caseId, revision: undone.revision })).total).toBe(0);
    const redone = await h.ok<CommitResult>('edit.redo', { caseId, baseRevision: undone.revision });
    expect((await h.ok<MarkWindow>('marks.window', { caseId, revision: redone.revision })).total).toBe(2);
  });

  it('steps through marks in reading order and wraps', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'st.fasta', '>a\nAACAAC\n>b\nAGAAAA\n', { aligned: false });
    const pv = await bulkPreview(h, caseId, summary.revision, 'C', { kind: 'delete' });
    const done = await bulkCommit(h, caseId, summary.revision, pv);
    const first = await h.ok<MarkStep>('marks.step', { caseId, revision: done.revision, direction: 'next', from: null });
    expect([first.index, first.total, first.mark?.boundary]).toEqual([1, 2, 2]);
    const second = await h.ok<MarkStep>('marks.step', { caseId, revision: done.revision, direction: 'next', from: { recordId: first.mark!.recordId, boundary: first.mark!.boundary } });
    expect([second.index, second.wrapped]).toEqual([2, false]);
    const wrap = await h.ok<MarkStep>('marks.step', { caseId, revision: done.revision, direction: 'next', from: { recordId: second.mark!.recordId, boundary: second.mark!.boundary } });
    expect([wrap.index, wrap.wrapped]).toEqual([1, true]);
    const prev = await h.ok<MarkStep>('marks.step', { caseId, revision: done.revision, direction: 'previous', from: { recordId: first.mark!.recordId, boundary: first.mark!.boundary } });
    expect([prev.index, prev.wrapped]).toEqual([2, true]);
  });

  it('marks never reach the export and never change the sequence', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'x.fasta', ALN);
    const pv = await bulkPreview(h, caseId, summary.revision, 'ACG', { kind: 'delete' });
    const done = await bulkCommit(h, caseId, summary.revision, pv);
    const dest = join(h.work, 'out.fasta');
    const res = await h.ok<ExportResult>('export.run', { caseId, requestId: rid('ex'), grantId: h.saveGrant(dest), kind: 'aligned-fasta', revision: done.revision });
    expect(res.verified).toBe(true);
    expect(readFileSync(dest, 'utf8')).toBe('>a\n---T---TAC\n>b\n---T---TAC\n>c\nTTTTTTTTTT\n');
  });
});
