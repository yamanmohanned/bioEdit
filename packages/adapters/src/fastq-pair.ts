import type { FastqRead } from './fastq.js';
import { trimReads, type DropReason, type TrimParams, type TrimResult, type TrimmedRead } from './fastq-qc.js';

/**
 * Paired-end reads: two FASTQ files that hold the two reads of every fragment, the first read of each pair in one file and the second
 * in the other, in the same order. Everything that works on one file at a time can break the pairing (a read that is dropped from one
 * file leaves its mate without a partner), so a pair is checked before anything is done with it and is trimmed as one thing.
 *
 * What counts as "the same pair": the read names are equal once the mate number is taken off. The mate number is either a suffix of
 * the name ("/1", "/2", older Illumina and many repositories) or the first field of the description ("1:N:0:ACGT", "2:N:0:ACGT",
 * Casava 1.8 and later). Names that carry no mate number in either file are accepted when they are equal and in the same order. The
 * files are never matched by sorting or by guessing: the n-th read of one file is the mate of the n-th read of the other, and anything
 * else is refused with the first read where it stops being true.
 */
export class PairError extends Error {
  constructor(message: string, /** Zero-based position of the first read that does not fit, or null when the problem is not at a read. */ readonly position: number | null = null) {
    super(message);
    this.name = 'PairError';
  }
}

export type PairNaming = 'slash' | 'casava' | 'same';
export interface PairCheck {
  pairs: number;
  /** How the mate is told in the names: "/1" and "/2", "1:" and "2:" at the start of the description, or not at all (equal names). */
  naming: PairNaming;
}

interface Mate { key: string; mate: 1 | 2 | null; naming: PairNaming }

function mateOf(r: FastqRead): Mate {
  const m = /^(.*)\/([12])$/.exec(r.id);
  if (m && (m[1] as string).length > 0) return { key: m[1] as string, mate: m[2] === '1' ? 1 : 2, naming: 'slash' };
  const d = /^([12]):/.exec(r.description);
  if (d) return { key: r.id, mate: d[1] === '1' ? 1 : 2, naming: 'casava' };
  return { key: r.id, mate: null, naming: 'same' };
}

const shown = (s: string): string => (s.length > 60 ? `${s.slice(0, 57)}...` : s);

/** Checks that two files are the two sides of one set of pairs. Returns what was found, or throws a `PairError` that says where it stops. */
export function checkPair(first: readonly FastqRead[], second: readonly FastqRead[]): PairCheck {
  const n = Math.min(first.length, second.length);
  if (n === 0) throw new PairError('One of the two files has no reads.');
  const head = mateOf(first[0] as FastqRead);
  const numbered = head.mate !== null;
  for (let i = 0; i < n; i++) {
    const a = first[i] as FastqRead;
    const b = second[i] as FastqRead;
    const x = mateOf(a);
    const y = mateOf(b);
    if (x.key !== y.key) {
      throw new PairError(`Read ${i + 1} is "${shown(a.id)}" in the first file and "${shown(b.id)}" in the second. The two files must hold the two reads of the same pairs, in the same order.`, i);
    }
    if (numbered) {
      if (x.mate === 2 && y.mate === 1) {
        throw new PairError('The first file holds the second read of each pair and the second file the first read. Choose the files the other way round.', i);
      }
      if (x.mate !== 1 || y.mate !== 2) {
        throw new PairError(`Read ${i + 1} (${shown(a.id)}): the first file must hold mate 1 and the second file mate 2, but their names say ${x.mate ?? 'no mate'} and ${y.mate ?? 'no mate'}.`, i);
      }
    } else if (x.mate !== null || y.mate !== null) {
      throw new PairError(`Read ${i + 1} (${shown(a.id)}): the names of the earlier reads carry no mate number and these do, so the two files cannot be matched in one way.`, i);
    }
  }
  if (first.length !== second.length) {
    const longer = first.length > second.length ? 'first' : 'second';
    throw new PairError(`The first file has ${first.length.toLocaleString('en-US')} reads and the second ${second.length.toLocaleString('en-US')}. The first ${n.toLocaleString('en-US')} reads match; the ${longer} file has ${Math.abs(first.length - second.length).toLocaleString('en-US')} more.`, n);
  }
  return { pairs: n, naming: head.naming };
}

export type PairReason = DropReason | 'mate';
export interface PairSide {
  reads: (Omit<TrimmedRead, 'reason'> & { reason: PairReason | null })[];
  summary: TrimResult['summary'] & {
    /** Reads this file's settings keep that were dropped only because their mate was dropped. */
    droppedByMate: number;
  };
}
export interface PairTrimResult {
  first: PairSide;
  second: PairSide;
  pairs: number;
  pairsKept: number;
  /** Pairs that were lost: only read 1 was dropped, only read 2 was dropped, or both were. */
  lost: { first: number; second: number; both: number };
}

/**
 * Trim both files with the same settings, each read on its own, and keep a pair only when both of its reads are kept: a read whose
 * mate is dropped is dropped too, so the two files stay in step (same reads, same order). The cut of a kept read is its own.
 */
export function trimPair(first: readonly FastqRead[], second: readonly FastqRead[], p: TrimParams): PairTrimResult {
  checkPair(first, second);
  const a = trimReads(first, p);
  const b = trimReads(second, p);
  const lost = { first: 0, second: 0, both: 0 };
  const sideOf = (r: TrimResult, other: TrimResult, reads: readonly FastqRead[]): PairSide => {
    let kept = 0, trimmed = 0, basesKept = 0, byMate = 0;
    const out = r.reads.map((t, i) => {
      if (!t.kept) return { ...t };
      if (!(other.reads[i] as TrimmedRead).kept) { byMate++; return { ...t, kept: false, reason: 'mate' as const }; }
      kept++;
      basesKept += t.end - t.start;
      if (t.end - t.start < (reads[i] as FastqRead).sequence.length) trimmed++;
      return { ...t };
    });
    return { reads: out, summary: { ...r.summary, readsKept: kept, readsTrimmed: trimmed, basesKept, droppedByMate: byMate } };
  };
  for (let i = 0; i < a.reads.length; i++) {
    const ka = (a.reads[i] as TrimmedRead).kept;
    const kb = (b.reads[i] as TrimmedRead).kept;
    if (!ka && !kb) lost.both++;
    else if (!ka) lost.first++;
    else if (!kb) lost.second++;
  }
  const sa = sideOf(a, b, first);
  const sb = sideOf(b, a, second);
  return { first: sa, second: sb, pairs: first.length, pairsKept: sa.summary.readsKept, lost };
}
