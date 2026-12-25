import { alignPair, centreStar, type PairwiseOptions, type PairwiseResult, type MsaResult, type CentreStarOptions } from '@seqstudio/domain';

/** The analysis tasks that can run off the interaction thread. Each is a pure function of its input. */
export type DomainTask =
  | { kind: 'pairwise'; a: string; b: string; options: Omit<PairwiseOptions, 'onProgress' | 'score'> }
  | { kind: 'centreStar'; seqs: string[]; options: Omit<CentreStarOptions, 'onProgress'> };

export type DomainResult<T extends DomainTask> = T extends { kind: 'pairwise' } ? PairwiseResult : MsaResult;

/** The one place that turns a task description into a call, shared by the worker thread and the inline path. */
export function runDomainTask<T extends DomainTask>(task: T, onProgress: (done: number, total: number) => void): DomainResult<T> {
  switch (task.kind) {
    case 'pairwise': return alignPair(task.a, task.b, { ...task.options, onProgress }) as DomainResult<T>;
    case 'centreStar': return centreStar(task.seqs, { ...task.options, onProgress }) as DomainResult<T>;
  }
}
