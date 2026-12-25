/**
 * Progress and Stop for the paths that write: bulk replace, export and batch import. A stop is heard before the point of no return
 * and then nothing has been written (no revision, no file, no case); after it a stop is refused and the finished write is reported.
 * As in jobs.test.ts, the stop is requested from inside a progress report, the deterministic equivalent of pressing Stop at that moment.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BatchItem, BulkPreviewView, CaseSummary, CommitResult, ExportResult } from '@seqstudio/contracts';
import { importText, startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

type Ev = { jobId: string; label: string; done: number; total: number };
function listen(harness: Harness, on: (e: Ev) => void): Ev[] {
  const seen: Ev[] = [];
  harness.studio.events.on((e) => {
    if (e.channel !== 'job.progress') return;
    const p = e.payload as Ev;
    seen.push(p);
    on(p);
  });
  return seen;
}
const cancel = (harness: Harness, jobId: string) => harness.studio.facade.handle('job.cancel', { jobId });
const FASTA = '>a\nACGTACGTAC\n>b\nACGTACGTAC\n>c\nACGTACGTAC\n';
const rowsOf = async (harness: Harness, caseId: string) => {
  const s = await harness.ok<CaseSummary>('cases.open', { caseId });
  return (await harness.ok<{ rows: string[] }>('case.window', { caseId, revision: s.revision, rowStart: 0, rowEnd: s.records.length, colStart: 0, colEnd: s.width })).rows;
};
const previewArgs = (caseId: string, base: string, extra: Record<string, unknown> = {}) => ({
  caseId, baseRevision: base, query: 'CG', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'replace', replacement: 'TT' }, ...extra,
});

describe('bulk replace: progress and Stop', () => {
  it('the preview reports records planned under its job id and ends at the total', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b.fasta', FASTA, { aligned: false });
    const seen = listen(h, () => undefined);
    const pv = await h.ok<BulkPreviewView>('bulk.preview', previewArgs(caseId, summary.revision, { jobId: 'job-bp-1' }));
    expect(pv.canApply).toBe(true);
    const mine = seen.filter((e) => e.jobId === 'job-bp-1');
    expect(mine[0]).toMatchObject({ label: 'Finding the matches', done: 0, total: 1 });
    expect(mine.some((e) => e.total === 3)).toBe(true);
    expect(mine.some((e) => e.done === 2 && e.total === 3)).toBe(true);
    const dones = mine.filter((e) => e.total === 3).map((e) => e.done);
    expect(dones).toEqual([...dones].sort((a, b) => a - b));
  });

  it('a stopped preview returns CANCELLED, keeps no preview and changes nothing; a new preview works', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b.fasta', FASTA, { aligned: false });
    listen(h, (e) => { if (e.jobId === 'job-bp-2' && e.total === 3) void cancel(h!, 'job-bp-2'); });
    const r = await h.call('bulk.preview', previewArgs(caseId, summary.revision, { jobId: 'job-bp-2' }));
    expect(r).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).revision).toBe(summary.revision);
    const pv = await h.ok<BulkPreviewView>('bulk.preview', previewArgs(caseId, summary.revision));
    expect(pv.counts?.applied).toBe(6);
  });

  it('a commit stopped while it checks writes nothing, keeps the preview, and the same request then succeeds once', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b.fasta', FASTA, { aligned: false });
    const pv = await h.ok<BulkPreviewView>('bulk.preview', previewArgs(caseId, summary.revision));
    const ack = pv.acknowledgments.map((a) => a.code);
    listen(h, (e) => { if (e.jobId === 'job-bc-1' && e.total === 3) void cancel(h!, 'job-bc-1'); });
    const args = { caseId, baseRevision: summary.revision, previewId: pv.previewId, requestId: 'bulk-req-1', acknowledged: ack };
    const stopped = await h.call('bulk.commit', { ...args, jobId: 'job-bc-1' });
    expect(stopped).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).revision).toBe(summary.revision);
    expect(await rowsOf(h, caseId)).toEqual(['ACGTACGTAC', 'ACGTACGTAC', 'ACGTACGTAC']);
    const done = await h.ok<CommitResult>('bulk.commit', args);
    expect(done.replayed).toBe(false);
    expect(await rowsOf(h, caseId)).toEqual(['ATTTATTTAC', 'ATTTATTTAC', 'ATTTATTTAC']);
    const again = await h.ok<CommitResult>('bulk.commit', args);
    expect(again.replayed).toBe(true);
    expect(again.revision).toBe(done.revision);
  });

  it('a Stop that arrives after the write started is refused, and the write is reported as done', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b.fasta', FASTA, { aligned: false });
    const pv = await h.ok<BulkPreviewView>('bulk.preview', previewArgs(caseId, summary.revision));
    let answer: unknown = null;
    listen(h, (e) => { if (e.jobId === 'job-bc-2' && e.done === 2 && e.total === 2) void cancel(h!, 'job-bc-2').then((r) => { answer = r; }); });
    const done = await h.ok<CommitResult>('bulk.commit', { caseId, baseRevision: summary.revision, previewId: pv.previewId, requestId: 'bulk-req-2', acknowledged: pv.acknowledgments.map((a) => a.code), jobId: 'job-bc-2' });
    expect(done.summary).toMatch(/Replace/);
    expect(answer).toMatchObject({ ok: true, data: { cancelled: false } });
    expect(await rowsOf(h, caseId)).toEqual(['ATTTATTTAC', 'ATTTATTTAC', 'ATTTATTTAC']);
  });

  it('the same request sent twice while the first is being planned runs once and both get the answer', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b.fasta', FASTA, { aligned: false });
    const pv = await h.ok<BulkPreviewView>('bulk.preview', previewArgs(caseId, summary.revision));
    const args = { caseId, baseRevision: summary.revision, previewId: pv.previewId, requestId: 'bulk-req-3', acknowledged: pv.acknowledgments.map((a) => a.code) };
    const [a, b] = await Promise.all([h.call('bulk.commit', args), h.call('bulk.commit', args)]);
    expect(a.ok && b.ok).toBe(true);
    const revs = [a, b].map((x) => (x.ok ? (x.data as CommitResult).revision : ''));
    expect(revs[0]).toBe(revs[1]);
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).canUndo).toBe(true);
    // one revision only: a single Undo returns to the original
    await h.ok('edit.undo', { caseId, baseRevision: revs[0] });
    expect(await rowsOf(h, caseId)).toEqual(['ACGTACGTAC', 'ACGTACGTAC', 'ACGTACGTAC']);
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).canUndo).toBe(false);
  });
});

describe('export: progress and Stop', () => {
  it('a Stop before the write leaves no file and no temporary file, records nothing, and a retry writes the file', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'e.fasta', FASTA, { aligned: true });
    const dest = join(h.work, 'out.fasta');
    listen(h, (e) => { if (e.jobId === 'job-ex-1' && e.done === 1 && e.total === 4) void cancel(h!, 'job-ex-1'); });
    const grant = h.saveGrant(dest);
    const stopped = await h.call('export.run', { caseId, requestId: 'ex-req-1', grantId: grant, kind: 'aligned-fasta', jobId: 'job-ex-1' });
    expect(stopped).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(existsSync(dest)).toBe(false);
    expect(readdirSync(h.work).filter((f) => f.includes('out.fasta'))).toEqual([]);
    const res = await h.ok<ExportResult>('export.run', { caseId, requestId: 'ex-req-1', grantId: h.saveGrant(dest), kind: 'aligned-fasta' });
    expect(res.verified).toBe(true);
    expect(existsSync(dest)).toBe(true);
  });

  it('a Stop after the file was written is refused and the export still reports its checks', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'e.fasta', FASTA, { aligned: true });
    let answer: unknown = null;
    const seen = listen(h, (e) => { if (e.jobId === 'job-ex-2' && e.done === 2 && e.total === 4) void cancel(h!, 'job-ex-2').then((r) => { answer = r; }); });
    const res = await h.ok<ExportResult>('export.run', { caseId, requestId: 'ex-req-2', grantId: h.saveGrant(join(h.work, 'out2.fasta')), kind: 'aligned-fasta', jobId: 'job-ex-2' });
    expect(res.verified).toBe(true);
    expect(answer).toMatchObject({ ok: true, data: { cancelled: false } });
    expect(seen.filter((e) => e.jobId === 'job-ex-2').map((e) => e.done)).toEqual([0, 1, 2, 3]);
  });
});

describe('batch import: progress and Stop', () => {
  async function files(harness: Harness, n: number): Promise<string[]> {
    return Array.from({ length: n }, (_, i) => harness.openGrant(writeFixture(harness.work, `f${i}.fasta`, `>s${i}\nACGT${'A'.repeat(i + 1)}\n`)));
  }

  it('reports one step per file', async () => {
    h = await startHarness();
    const grants = await files(h, 3);
    const seen = listen(h, () => undefined);
    const items = await h.ok<BatchItem[]>('import.batch', { grantIds: grants, commit: false, assumeAlphabet: 'dna', jobId: 'job-ba-1' });
    expect(items.map((i) => i.status)).toEqual(['ready', 'ready', 'ready']);
    expect(seen.filter((e) => e.jobId === 'job-ba-1').map((e) => `${e.done}/${e.total}`)).toEqual(['0/1', '0/3', '1/3', '2/3']);
  });

  it('a Stop between files keeps the cases already made, lists the others as not processed, and creates nothing from them', async () => {
    h = await startHarness();
    const grants = await files(h, 4);
    listen(h, (e) => { if (e.jobId === 'job-ba-2' && e.done === 2 && e.total === 4) void cancel(h!, 'job-ba-2'); });
    const items = await h.ok<BatchItem[]>('import.batch', { grantIds: grants, commit: true, assumeAlphabet: 'dna', jobId: 'job-ba-2' });
    expect(items.map((i) => i.status)).toEqual(['opened', 'opened', 'skipped', 'skipped']);
    expect(items[2]!.message).toMatch(/stopped the batch/);
    expect(await h.ok<unknown[]>('cases.list')).toHaveLength(2);
  });
});
