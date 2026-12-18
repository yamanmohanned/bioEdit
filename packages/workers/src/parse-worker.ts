import { parentPort, workerData } from 'node:worker_threads';
import { parseFasta, sha256, type FastaLimits } from '@seqstudio/adapters';

/** Runs off the interaction thread. Receives the bytes, returns the parse and digest. */
interface Input {
  bytes: Uint8Array;
  limits: FastaLimits;
}
const input = workerData as Input;
const parsed = parseFasta(input.bytes, input.limits);
const digest = sha256(input.bytes);
parentPort?.postMessage({ parsed, digest });
