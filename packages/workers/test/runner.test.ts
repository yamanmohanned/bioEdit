import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { syntheticAlignment } from '@seqstudio/test-support';

// The worker file only exists in the built output, so this test runs the real worker thread from dist/.
const dist = fileURLToPath(new URL('../dist/runner.js', import.meta.url));
const built = existsSync(dist);
const suite = built ? describe : describe.skip;

suite('parse worker thread (F04)', () => {
  const text = Buffer.from(syntheticAlignment({ rows: 60, cols: 2_000, seed: 3, plainNames: true }).fasta);

  it('gives the same result in a worker as inline, for the same bytes', async () => {
    const { runParseJob } = (await import(dist)) as typeof import('../src/runner');
    const a = await runParseJob(text, { useWorker: true });
    const b = await runParseJob(text, { useWorker: false });
    expect(a.digest).toBe(b.digest);
    expect(a.parsed.records.length).toBe(60);
    expect(a.parsed.records.map((r) => r.seq)).toEqual(b.parsed.records.map((r) => r.seq));
  });

  it('a cancelled job rejects as cancelled and produces no result', async () => {
    const { runParseJob, JobCancelled } = (await import(dist)) as typeof import('../src/runner');
    const big = Buffer.from(syntheticAlignment({ rows: 200, cols: 20_000, seed: 4, plainNames: true }).fasta);
    const ac = new AbortController();
    const p = runParseJob(big, { useWorker: true, signal: ac.signal });
    setTimeout(() => ac.abort(), 2);
    await expect(p).rejects.toBeInstanceOf(JobCancelled);
    await expect(runParseJob(text, { useWorker: true, signal: ac.signal })).rejects.toBeInstanceOf(JobCancelled);
  });

  it('a failing worker rejects with an error and no partial result; the next job still works', async () => {
    const { runParseJob } = (await import(dist)) as typeof import('../src/runner');
    // input that makes the parser throw inside the worker thread
    await expect(runParseJob(null as never, { useWorker: true })).rejects.toBeInstanceOf(Error);
    const ok = await runParseJob(text, { useWorker: true });
    expect(ok.parsed.records.length).toBe(60);
  });
});

suite('analysis worker thread', () => {
  const rnd = (n: number, seed: number) => { let x = seed; let s = ''; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; s += 'ACGT'[x % 4]; } return s; };

  it('gives the same alignment in a worker as inline, and reports progress from the worker', async () => {
    const { runDomainJob } = (await import(dist)) as typeof import('../src/runner');
    const a = rnd(600, 1), b = rnd(640, 2);
    const task = { kind: 'pairwise' as const, a, b, options: { mode: 'global' as const } };
    const seen: [number, number][] = [];
    const w = await runDomainJob(task, { useWorker: true, onProgress: (d, t) => seen.push([d, t]) });
    const i = await runDomainJob(task, { useWorker: false });
    expect(w).toEqual(i);
    expect(seen.length).toBeGreaterThan(2);
    expect(seen.at(-1)![0]).toBe(seen.at(-1)![1]);
  });

  it('stops a long alignment at once by ending the thread, and returns nothing', async () => {
    const { runDomainJob, JobCancelled } = (await import(dist)) as typeof import('../src/runner');
    const a = rnd(4400, 3), b = rnd(4400, 4); // about 19 million cells: a second or more of work
    const ac = new AbortController();
    const t0 = Date.now();
    const p = runDomainJob({ kind: 'pairwise', a, b, options: { mode: 'global' } }, { useWorker: true, signal: ac.signal, onProgress: (d) => { if (d > 0) ac.abort(); } });
    await expect(p).rejects.toBeInstanceOf(JobCancelled);
    const stopped = Date.now() - t0;
    const full = Date.now();
    await runDomainJob({ kind: 'pairwise', a, b, options: { mode: 'global' } }, { useWorker: true });
    expect(stopped).toBeLessThan(Date.now() - full); // stopping took less time than finishing
  });

  it('an error inside the worker keeps its text, and the next job still runs', async () => {
    const { runDomainJob } = (await import(dist)) as typeof import('../src/runner');
    await expect(runDomainJob({ kind: 'pairwise', a: 'ACGT', b: 'ACGT', options: { mode: 'global', gapOpen: -1 } }, { useWorker: true })).rejects.toThrow(/positive numbers/);
    const ok = await runDomainJob({ kind: 'pairwise', a: 'ACGT', b: 'ACGT', options: { mode: 'global' } }, { useWorker: true });
    expect(ok.score).toBe(8);
  });
});
