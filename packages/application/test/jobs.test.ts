/**
 * Long tasks report progress and can be stopped. A stopped task leaves nothing behind: no case, no preview, no revision.
 * In these tests the tasks run inline (there is no built worker), so a stop is requested from inside a progress report,
 * which is the deterministic equivalent of the person pressing Stop while the task runs.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { AlignResult, AnalysisResult, CaseSummary, ImportPreview } from '@seqstudio/contracts';
import { startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

function rnd(n: number, seed: number): string { let x = seed; let s = ''; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; s += 'ACGT'[(x >> 12) % 4]; } return s; }
const fa = (seqs: string[]) => seqs.map((s, i) => `>seq ${i + 1}\n${s}\n`).join('');

async function open(harness: Harness, text: string, aligned: boolean): Promise<{ caseId: string; summary: CaseSummary }> {
  const path = writeFixture(harness.work, `in-${aligned}-${Math.random().toString(36).slice(2)}.fasta`, text);
  const p = await harness.ok<ImportPreview>('import.preview', { grantId: harness.openGrant(path) });
  const { caseId } = await harness.ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned, alphabet: 'dna' });
  return { caseId, summary: await harness.ok<CaseSummary>('cases.open', { caseId }) };
}

function listen(harness: Harness, on?: (e: { jobId: string; done: number; total: number }) => void) {
  const seen: { jobId: string; label: string; done: number; total: number }[] = [];
  harness.studio.events.on((e) => {
    if (e.channel !== 'job.progress') return;
    const p = e.payload as { jobId: string; label: string; done: number; total: number };
    seen.push(p);
    on?.(p);
  });
  return seen;
}

describe('jobs: progress', () => {
  it('an alignment reports its progress under the job id it was given, ending at done = total', async () => {
    h = await startHarness();
    const { caseId, summary } = await open(h, fa(Array.from({ length: 6 }, (_, i) => rnd(900, i + 1))), false);
    const seen = listen(h);
    await h.ok<AlignResult>('analysis.align', { caseId, revision: summary.revision, requestId: 'r1', jobId: 'job-align-1', engine: 'centre-star' });
    const mine = seen.filter((e) => e.jobId === 'job-align-1');
    expect(mine.length).toBeGreaterThanOrEqual(2);
    expect(mine[0]).toMatchObject({ done: 0, total: 1, label: 'Aligning' });
    expect(mine.at(-1)!.done).toBe(mine.at(-1)!.total);
    expect(mine.every((e) => e.done <= e.total)).toBe(true);
  });

  it('opening a file reports its stages', async () => {
    h = await startHarness();
    const path = writeFixture(h.work, 'p.fasta', fa([rnd(100, 1), rnd(100, 2)]));
    const seen = listen(h);
    await h.ok('import.preview', { grantId: h.openGrant(path), jobId: 'job-open-1' });
    const mine = seen.filter((e) => e.jobId === 'job-open-1');
    expect(mine.map((e) => e.label)[0]).toBe('Reading the file');
    expect(mine.at(-1)).toMatchObject({ done: 3, total: 3 });
  });
});

describe('jobs: stopping', () => {
  it('a stopped alignment returns CANCELLED, creates no case, leaves the parent unchanged, and the same request can be run again', async () => {
    h = await startHarness();
    const { caseId, summary } = await open(h, fa(Array.from({ length: 8 }, (_, i) => rnd(700, i + 10))), false);
    let stopped = false;
    listen(h, (e) => { if (e.jobId === 'job-stop-1' && e.done > 0 && !stopped) { stopped = true; void h!.studio.facade.handle('job.cancel', { jobId: 'job-stop-1' }); } });
    const r = await h.call('analysis.align', { caseId, revision: summary.revision, requestId: 'stop-1', jobId: 'job-stop-1', engine: 'centre-star' });
    expect(stopped).toBe(true);
    expect(r).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(await h.ok<unknown[]>('cases.list')).toHaveLength(1);
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).revision).toBe(summary.revision);
    const again = await h.ok<AlignResult>('analysis.align', { caseId, revision: summary.revision, requestId: 'stop-1', jobId: 'job-stop-2', engine: 'centre-star' });
    expect(again.records).toBe(8);
    expect(await h.ok<unknown[]>('cases.list')).toHaveLength(2);
  });

  it('a stopped pairwise analysis returns CANCELLED and no result', async () => {
    h = await startHarness();
    const { caseId, summary } = await open(h, fa([rnd(1500, 5), rnd(1500, 6)]), false);
    listen(h, (e) => { if (e.jobId === 'job-pw' && e.done > 0) void h!.studio.facade.handle('job.cancel', { jobId: 'job-pw' }); });
    const ids = summary.records.map((x) => x.id);
    const r = await h.call<AnalysisResult>('analysis.run', { caseId, revision: summary.revision, jobId: 'job-pw', request: { task: 'pairwise', aRecordId: ids[0], bRecordId: ids[1], mode: 'global', match: 2, mismatch: -1, gapOpen: 3, gapExtend: 1 } });
    expect(r).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
  });

  it('a stopped file read keeps nothing: no preview to commit, no case, and the file can be read again', async () => {
    h = await startHarness();
    const path = writeFixture(h.work, 'big.fasta', fa(Array.from({ length: 20 }, (_, i) => rnd(2000, i + 40))));
    const grant = h.openGrant(path);
    listen(h, (e) => { if (e.jobId === 'job-read-1') void h!.studio.facade.handle('job.cancel', { jobId: 'job-read-1' }); });
    const r = await h.call<ImportPreview>('import.preview', { grantId: grant, jobId: 'job-read-1' });
    expect(r).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(await h.ok<unknown[]>('cases.list')).toHaveLength(0);
    const second = await h.ok<ImportPreview>('import.preview', { grantId: grant, jobId: 'job-read-2' });
    expect(second.recordCount).toBe(20);
    expect(await h.ok<unknown[]>('cases.list')).toHaveLength(0); // a preview is not a case
  });

  it('cancelling a job that is not running says so, and a reused job id is refused while it runs', async () => {
    h = await startHarness();
    expect(await h.ok('job.cancel', { jobId: 'nothing-here' })).toEqual({ cancelled: false });
    const path = writeFixture(h.work, 'x.fasta', fa([rnd(80, 1), rnd(80, 2)]));
    let second: unknown = null;
    listen(h, (e) => { if (e.jobId === 'dup' && e.done === 0) second = h!.studio.facade.handle('import.preview', { grantId: h!.openGrant(path), jobId: 'dup' }); });
    await h.ok('import.preview', { grantId: h.openGrant(path), jobId: 'dup' });
    expect(await second).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
  });
});
