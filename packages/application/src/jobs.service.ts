import { Inject, Injectable } from '@nestjs/common';
import { JobCancelled } from '@seqstudio/workers';
import { AppFailure } from './errors.js';
import { EVENTS, EventBus } from './tokens.js';

/** What a long task receives: the signal to stop on, and a way to say how far it is. */
export interface JobContext {
  signal: AbortSignal;
  /** `done` of `total` steps. The meaning of a step is the task's own; the page only shows the fraction. Sent at most ten times a second. */
  progress(done: number, total: number): void;
  /** Throws the cancellation if the job was stopped. For code that does not otherwise see the signal. */
  check(): void;
  /**
   * The point of no return: a task calls this just before it writes. A stop that arrived before it wins (this throws); after it
   * a stop is refused (`job.cancel` answers that it was too late) and the finished write is never reported as stopped.
   */
  commitPoint(): void;
  /** Let the event loop run (and so receive a Stop) before the task goes on. */
  yieldNow(): Promise<void>;
}

export interface RunOptions {
  /** The task reads `signal` itself and reports what it did before stopping; a stop never discards its result. */
  reportsStop?: boolean;
}

const PROGRESS_INTERVAL_MS = 100;
const COARSE_STEPS = 50;

/**
 * Long tasks (reading a large file, aligning, an analysis) run through here, so each can report its progress and be stopped. The
 * page names the job with an id of its own before it asks, and stops it by that id. Stopping is all or nothing: a task that was
 * stopped has produced no result and has written nothing, because every task builds its result before it writes anything and
 * checks the signal before the write. A job that finishes, fails or is stopped is forgotten.
 */
@Injectable()
export class JobService {
  private readonly active = new Map<string, { controller: AbortController; label: string; committed: boolean }>();

  constructor(@Inject(EVENTS) private readonly events: EventBus) {}

  async run<T>(jobId: string | undefined, label: string, task: (job: JobContext) => Promise<T>, opts: RunOptions = {}): Promise<T> {
    const id = jobId ?? `job-${Math.random().toString(36).slice(2)}`;
    if (this.active.has(id)) throw new AppFailure('BAD_REQUEST', 'That job is already running.');
    const controller = new AbortController();
    const entry = { controller, label, committed: false };
    this.active.set(id, entry);
    let last = 0;
    const emit = (done: number, total: number) => this.events.emit({ channel: 'job.progress', payload: { jobId: id, label, done, total } });
    const ctx: JobContext = {
      signal: controller.signal,
      progress: (done, total) => {
        if (controller.signal.aborted && !entry.committed && !opts.reportsStop) throw new JobCancelled();
        const now = Date.now();
        // A job of a few coarse steps (files of a batch, stages of a write) reports each of them; only fine-grained progress is thinned.
        if (total > COARSE_STEPS && now - last < PROGRESS_INTERVAL_MS && done < total) return;
        last = now;
        emit(done, total);
      },
      check: () => { if (controller.signal.aborted && !entry.committed && !opts.reportsStop) throw new JobCancelled(); },
      commitPoint: () => {
        if (controller.signal.aborted) throw new JobCancelled();
        entry.committed = true;
      },
      yieldNow: () => new Promise<void>((resolve) => setImmediate(resolve)),
    };
    try {
      emit(0, 1);
      const out = await task(ctx);
      // a stop that arrived while the last step ran still wins: the caller is told the job was stopped and gets no result
      ctx.check();
      return out;
    } catch (e) {
      if (entry.committed || opts.reportsStop) throw e;
      if (e instanceof JobCancelled || controller.signal.aborted) throw new AppFailure('CANCELLED', 'Stopped. Nothing was changed.');
      throw e;
    } finally {
      this.active.delete(id);
    }
  }

  /** Stop a running job. Returns false when there is none by that id (it may just have finished). */
  cancel(jobId: string): boolean {
    const j = this.active.get(jobId);
    if (!j || j.committed) return false;
    j.controller.abort();
    return true;
  }

  running(): { jobId: string; label: string }[] {
    return [...this.active].map(([jobId, j]) => ({ jobId, label: j.label }));
  }
}
