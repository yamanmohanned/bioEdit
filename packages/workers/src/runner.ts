import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { parseFasta, sha256, type FastaLimits, type ParsedFasta, DEFAULT_FASTA_LIMITS } from '@seqstudio/adapters';
import { runDomainTask, type DomainResult, type DomainTask } from './domain-task.js';

export class JobCancelled extends Error {
  constructor() {
    super('The job was cancelled.');
  }
}

export interface ParseJobResult {
  parsed: ParsedFasta;
  digest: string;
}

export interface ParseJobOptions {
  limits?: FastaLimits;
  signal?: AbortSignal;
  /** Parse inline below this many bytes; a worker costs more than it saves for small files. */
  inlineBelow?: number;
  /** Force or forbid the worker (tests). */
  useWorker?: boolean;
}

const workerFile = fileURLToPath(new URL('./parse-worker.js', import.meta.url));

/**
 * Parse and digest a FASTA file. Large inputs run in a worker thread that can be cancelled;
 * a cancelled or failed job never produces a partial result.
 */
export function runParseJob(bytes: Uint8Array, opts: ParseJobOptions = {}): Promise<ParseJobResult> {
  const limits = opts.limits ?? DEFAULT_FASTA_LIMITS;
  const useWorker = opts.useWorker ?? (bytes.length >= (opts.inlineBelow ?? 1_048_576) && existsSync(workerFile));
  if (opts.signal?.aborted) return Promise.reject(new JobCancelled());
  if (!useWorker) {
    return Promise.resolve().then(() => {
      const parsed = parseFasta(bytes, limits);
      if (opts.signal?.aborted) throw new JobCancelled();
      return { parsed, digest: sha256(bytes) };
    });
  }
  return new Promise<ParseJobResult>((resolve, reject) => {
    const worker = new Worker(workerFile, { workerData: { bytes, limits } });
    const onAbort = () => {
      void worker.terminate();
      reject(new JobCancelled());
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    worker.once('message', (m: ParseJobResult) => {
      opts.signal?.removeEventListener('abort', onAbort);
      void worker.terminate();
      resolve(m);
    });
    worker.once('error', (e) => {
      opts.signal?.removeEventListener('abort', onAbort);
      reject(e);
    });
  });
}

export interface DomainJobOptions {
  signal?: AbortSignal;
  /** Called with the steps done and the steps in all, from the worker's messages (or from the task itself when it runs inline). */
  onProgress?: (done: number, total: number) => void;
  /** Force or forbid the worker (tests). By default a worker is used when its file is built. */
  useWorker?: boolean;
}

const domainWorkerFile = fileURLToPath(new URL('./domain-worker.js', import.meta.url));

/**
 * Run an analysis task so that the window stays responsive and the work can be stopped. In the built program the task runs in a
 * worker thread that is terminated on cancel, so the stop is immediate whatever the task is doing. Without a built worker (the
 * unit tests) it runs inline and is stopped at its next progress report. Either way a cancelled or failed task returns nothing.
 */
export function runDomainJob<T extends DomainTask>(task: T, opts: DomainJobOptions = {}): Promise<DomainResult<T>> {
  if (opts.signal?.aborted) return Promise.reject(new JobCancelled());
  const useWorker = opts.useWorker ?? existsSync(domainWorkerFile);
  if (!useWorker) {
    return Promise.resolve().then(() => runDomainTask(task, (done, total) => {
      if (opts.signal?.aborted) throw new JobCancelled();
      opts.onProgress?.(done, total);
    }));
  }
  return new Promise<DomainResult<T>>((resolve, reject) => {
    const worker = new Worker(domainWorkerFile, { workerData: { task } });
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      opts.signal?.removeEventListener('abort', onAbort);
      void worker.terminate();
      fn();
    };
    const onAbort = () => finish(() => reject(new JobCancelled()));
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    worker.on('message', (m: { type: 'progress'; done: number; total: number } | { type: 'result'; result: DomainResult<T> } | { type: 'error'; message: string }) => {
      if (m.type === 'progress') opts.onProgress?.(m.done, m.total);
      else if (m.type === 'result') finish(() => resolve(m.result));
      else finish(() => reject(new Error(m.message)));
    });
    worker.once('error', (e) => finish(() => reject(e)));
    worker.once('exit', (code) => { if (!settled) finish(() => reject(new Error(`The analysis stopped unexpectedly (code ${code}).`))); });
  });
}
