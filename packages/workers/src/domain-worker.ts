import { parentPort, workerData } from 'node:worker_threads';
import { runDomainTask, type DomainTask } from './domain-task.js';

/** Runs one analysis task off the interaction thread. Progress and the outcome are posted as messages; an error keeps its text. */
const input = workerData as { task: DomainTask };
try {
  const result = runDomainTask(input.task, (done, total) => parentPort?.postMessage({ type: 'progress', done, total }));
  parentPort?.postMessage({ type: 'result', result });
} catch (e) {
  parentPort?.postMessage({ type: 'error', message: e instanceof Error ? e.message : 'The task failed.' });
}
