/**
 * Base calls of a sequencing trace that were changed in a case: which call every base of the text descends from, which base changed
 * it and in which revision, and which calls were deleted.
 *
 * A case made from a trace starts with the calls the base caller made (the first revision). Every later revision is the first one
 * plus recorded sequence edits, so what became of each call is worked out from those edits and is never stored a second time; Undo,
 * Redo, a restored case and a branch all give the answer that belongs to their own text. The rules are the ones `quality.ts` uses
 * (`trackSources`), and the tests compare the two:
 *  - an edit that replaces text by text of the same length leaves every base where it is: a base whose letter changed is "changed";
 *  - an edit that replaces text by text of another length deletes the old bases and inserts the new ones, because which old base
 *    became which new one would be a guess;
 *  - a base that is changed back to the call the base caller made is "unchanged" again, whatever happened in between.
 */
import { DomainError } from './errors.js';
import { NO_SOURCE } from './quality.js';
import type { SeqEdit } from './patch.js';

/** The edits one revision made to one record, with the position of that revision in the list that is followed. */
export interface BaseEditStep {
  readonly step: number;
  readonly edits: readonly SeqEdit[];
}

export interface BaseProvenance {
  /** For every base of the text: the position of the call it descends from in the first revision, or `NO_SOURCE` (inserted). */
  readonly sources: Int32Array;
  /** For every base of the text: the step that last wrote it (a changed or an inserted base), or -1 when no step wrote it. */
  readonly touched: Int32Array;
  /** Calls of the first revision that are no longer in the text, with the step that took each out, in the order of the calls. */
  readonly deleted: readonly { readonly source: number; readonly step: number }[];
}

/** Follows the calls of a record of `rootLength` bases through the steps, oldest first. */
export function followBases(rootLength: number, steps: readonly BaseEditStep[]): BaseProvenance {
  let sources = Int32Array.from({ length: rootLength }, (_, i) => i);
  let touched = new Int32Array(rootLength).fill(-1);
  const deleted: { source: number; step: number }[] = [];
  for (const s of steps) {
    for (const e of s.edits) {
      const end = e.start + e.before.length;
      if (!Number.isInteger(e.start) || e.start < 0 || end > sources.length) {
        throw new DomainError('INVARIANT', 'A sequence edit lies outside the sequence it was made on, so the base calls cannot be followed.', { recordId: e.recordId });
      }
      if (e.before.length === e.after.length) {
        for (let k = 0; k < e.before.length; k++) if (e.before[k] !== e.after[k]) touched[e.start + k] = s.step;
        continue;
      }
      for (let k = e.start; k < end; k++) if ((sources[k] as number) !== NO_SOURCE) deleted.push({ source: sources[k] as number, step: s.step });
      const n = sources.length - e.before.length + e.after.length;
      const nextSources = new Int32Array(n), nextTouched = new Int32Array(n);
      nextSources.set(sources.subarray(0, e.start), 0); nextTouched.set(touched.subarray(0, e.start), 0);
      nextSources.fill(NO_SOURCE, e.start, e.start + e.after.length); nextTouched.fill(s.step, e.start, e.start + e.after.length);
      nextSources.set(sources.subarray(end), e.start + e.after.length); nextTouched.set(touched.subarray(end), e.start + e.after.length);
      sources = nextSources; touched = nextTouched;
    }
  }
  deleted.sort((a, b) => a.source - b.source);
  return { sources, touched, deleted };
}

export type BaseChangeKind = 'changed' | 'inserted' | 'deleted';

export interface BaseChange {
  kind: BaseChangeKind;
  /** Zero-based position in the current text; for a deleted call, the position of the base that now stands where the call was. */
  position: number;
  /** Zero-based position of the call in the first revision (the trace's own numbering); null for an inserted base. */
  source: number | null;
  /** The call the base caller made; null for an inserted base. */
  was: string | null;
  /** The base now in the text; null for a deleted call. */
  now: string | null;
  /** The step (revision) that made the change. */
  step: number;
}

/**
 * What differs from the base caller's calls in the current text, in text order. A base that was touched and put back is not listed.
 * The letters are compared without regard to case, the way the quality of a base is kept or lost.
 */
export function baseChanges(current: string, rootSequence: string, prov: BaseProvenance): BaseChange[] {
  if (prov.sources.length !== current.length) throw new DomainError('INVARIANT', 'The edits do not lead to this sequence, so the base calls cannot be followed.');
  const out: BaseChange[] = [];
  let d = 0;
  for (let i = 0; i < current.length; i++) {
    const src = prov.sources[i] as number;
    // calls deleted before this base: those whose position in the first revision is below this base's own (or below the next surviving one)
    while (d < prov.deleted.length && (src === NO_SOURCE ? false : (prov.deleted[d] as { source: number }).source < src)) {
      const x = prov.deleted[d] as { source: number; step: number };
      out.push({ kind: 'deleted', position: i, source: x.source, was: rootSequence[x.source] as string, now: null, step: x.step });
      d++;
    }
    if (src === NO_SOURCE) out.push({ kind: 'inserted', position: i, source: null, was: null, now: current[i] as string, step: prov.touched[i] as number });
    else if ((current[i] as string).toUpperCase() !== (rootSequence[src] as string).toUpperCase()) {
      out.push({ kind: 'changed', position: i, source: src, was: rootSequence[src] as string, now: current[i] as string, step: prov.touched[i] as number });
    }
  }
  for (; d < prov.deleted.length; d++) {
    const x = prov.deleted[d] as { source: number; step: number };
    out.push({ kind: 'deleted', position: current.length, source: x.source, was: rootSequence[x.source] as string, now: null, step: x.step });
  }
  return out;
}
