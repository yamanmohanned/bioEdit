/**
 * Per-base quality that follows the edits of a case.
 *
 * A case made from sequencing reads keeps the quality the instrument measured for the first revision (the root). The quality of
 * any other revision is not stored: it is worked out by walking the sequence edits of the revisions from the root to it, which is
 * what bookmarks and features do as well, so undo, redo and a branch never need a second copy that could disagree.
 *
 * The rules are those of the FASTQ viewer (`fastq-edit.ts`), and the tests compare the two:
 *  - a base that was never touched keeps the quality measured for it;
 *  - a base that was changed to another base has unknown quality, and puts the measured quality back only when it is changed
 *    back to the base the instrument called;
 *  - a base that was inserted has unknown quality;
 *  - a base that was deleted takes its quality with it;
 *  - an edit that replaces text by text of another length gives the new bases an unknown quality and drops the old ones: which old
 *    base became which new one is a guess, so none is made.
 * Quality is never worked out from the neighbours, never copied from another base and never estimated.
 */
import { DomainError } from './errors.js';
import type { SeqEdit } from './patch.js';

/** `-1` in a source list: this base has no measured origin (it was inserted or its origin is unknown). */
export const NO_SOURCE = -1;

/**
 * For every base of a sequence, the position it has in the root sequence, or `NO_SOURCE`. `edits` are the sequence edits of one
 * record from the root on, oldest first; each edit is applied to the sequence as the edits before it left it, the convention
 * of `applySeqEdits`.
 */
export function trackSources(rootLength: number, edits: readonly SeqEdit[]): Int32Array {
  let src: Int32Array = Int32Array.from({ length: rootLength }, (_, i) => i);
  for (const e of edits) {
    const end = e.start + e.before.length;
    if (!Number.isInteger(e.start) || e.start < 0 || end > src.length) {
      throw new DomainError('INVARIANT', 'A sequence edit lies outside the sequence it was made on, so the quality cannot be followed.', { recordId: e.recordId });
    }
    if (e.before.length === e.after.length) continue; // a substitution: the bases stay where they are, their identity is checked later
    const next = new Int32Array(src.length - e.before.length + e.after.length);
    next.set(src.subarray(0, e.start), 0);
    next.fill(NO_SOURCE, e.start, e.start + e.after.length);
    next.set(src.subarray(end), e.start + e.after.length);
    src = next;
  }
  return src;
}

const upper = (c: string): string => c.toUpperCase();

/**
 * The quality of every base of `sequence`: the measured value, or null when it is unknown. A base has its measured quality only
 * when it descends from a base of the root and is still the base the instrument called there.
 */
export function qualityTrack(sequence: string, root: { sequence: string; quality: ArrayLike<number> }, sources: ArrayLike<number>): (number | null)[] {
  if (root.sequence.length !== root.quality.length) throw new DomainError('INVARIANT', 'The stored quality has a different length from the sequence it belongs to.');
  if (sources.length !== sequence.length) throw new DomainError('INVARIANT', 'The edits do not lead to this sequence, so the quality cannot be followed.');
  const out: (number | null)[] = new Array<number | null>(sequence.length);
  for (let i = 0; i < sequence.length; i++) {
    const s = sources[i] as number;
    out[i] = s >= 0 && s < root.sequence.length && upper(sequence[i] as string) === upper(root.sequence[s] as string) ? (root.quality[s] as number) : null;
  }
  return out;
}

export interface QualitySummary {
  length: number;
  measured: number;
  unknown: number;
  /** Mean of the measured Phred values (the plain mean of the numbers, not of the error probabilities); null when none is measured. */
  mean: number | null;
  min: number | null;
  max: number | null;
}

export function summariseQuality(track: readonly (number | null)[]): QualitySummary {
  let measured = 0, sum = 0, min = Infinity, max = -Infinity;
  for (const q of track) if (q !== null) { measured++; sum += q; if (q < min) min = q; if (q > max) max = q; }
  return { length: track.length, measured, unknown: track.length - measured, mean: measured === 0 ? null : sum / measured, min: measured === 0 ? null : min, max: measured === 0 ? null : max };
}
