import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { parseFasta, sha256, type FastaLimits, type ParsedFasta, DEFAULT_FASTA_LIMITS } from '@seqstudio/adapters';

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
