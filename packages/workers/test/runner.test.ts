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
