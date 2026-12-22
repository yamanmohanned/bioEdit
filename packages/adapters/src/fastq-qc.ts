import type { FastqEncoding, FastqRead } from './fastq.js';

/**
 * Quality control and trimming for FASTQ reads. Everything here is a pure function of the reads and the settings; nothing is read or
 * written, no read is ever changed in place, and every dropped read is counted with its reason.
 *
 * Trimming order (the same as cutadapt's): cut low-quality ends, then cut at the first low-quality window (the rule of fastp's `--cut_right`, except that the last window of a read is tested too), then drop reads that are
 * too short or hold too many "N" symbols. The end cut is the "BWA" rule that cutadapt `-q` uses (a running sum of how far each base is
 * below the cut-off, taken from the end; the cut is where that sum is largest), so it removes an isolated good base inside a bad end
 * but keeps a single bad base inside a good read.
 */
export interface TrimParams {
  /** Quality cut-off for the 5' (start) end; 0 leaves the start alone. */
  cut5: number;
  /** Quality cut-off for the 3' (end); 0 leaves the end alone. */
  cut3: number;
  /** Optional: in the first window (from the 5' end) whose mean quality is below `minMean`, cut the read at that window's first base that is itself below `minMean`. */
  window: { size: number; minMean: number } | null;
  /** Reads shorter than this after trimming are dropped (at least 1, so an empty read is always dropped). */
  minLength: number;
  /** Reads with more than this many "N" symbols after trimming are dropped; null keeps them. */
  maxN: number | null;
}

export type DropReason = 'short' | 'too-many-n';
export interface TrimmedRead {
  /** Index of the read in the input. */
  index: number;
  /** Zero-based half-open range of the input read that was kept (start = end for a read that is dropped for length). */
  start: number;
  end: number;
  kept: boolean;
  reason: DropReason | null;
}
export interface TrimResult {
  reads: TrimmedRead[];
  summary: {
    readsIn: number;
    readsKept: number;
    dropped: Record<DropReason, number>;
    /** Reads whose length was reduced but that were kept. */
    readsTrimmed: number;
    basesIn: number;
    basesKept: number;
    basesCut5: number;
    basesCut3: number;
    basesCutWindow: number;
  };
}

export class TrimSettingsError extends Error {
  constructor(message: string) { super(message); this.name = 'TrimSettingsError'; }
}

export function checkTrimParams(p: TrimParams): void {
  const int = (v: number) => Number.isInteger(v);
  if (!int(p.cut5) || p.cut5 < 0 || p.cut5 > 93) throw new TrimSettingsError('The 5\u2032 quality cut-off must be a whole number from 0 to 93.');
  if (!int(p.cut3) || p.cut3 < 0 || p.cut3 > 93) throw new TrimSettingsError('The 3\u2032 quality cut-off must be a whole number from 0 to 93.');
  if (p.window) {
    if (!int(p.window.size) || p.window.size < 1 || p.window.size > 1000) throw new TrimSettingsError('The window size must be a whole number from 1 to 1,000.');
    if (!(p.window.minMean >= 0 && p.window.minMean <= 93)) throw new TrimSettingsError('The window mean quality must be from 0 to 93.');
  }
  if (!int(p.minLength) || p.minLength < 1) throw new TrimSettingsError('The minimum length must be a whole number of at least 1.');
  if (p.maxN !== null && (!int(p.maxN) || p.maxN < 0)) throw new TrimSettingsError('The most N symbols allowed must be a whole number of at least 0.');
}

/** The start index that cutadapt's quality trimming keeps from the 5' side (0 when nothing is cut). */
export function cutIndex5(q: readonly number[], cutoff: number): number {
  let s = 0, best = 0, at = 0;
  for (let i = 0; i < q.length; i++) {
    s += cutoff - (q[i] as number);
    if (s < 0) break;
    if (s > best) { best = s; at = i + 1; }
  }
  return at;
}

/** The end index (exclusive) that cutadapt's quality trimming keeps from the 3' side (the read length when nothing is cut). */
export function cutIndex3(q: readonly number[], cutoff: number): number {
  let s = 0, best = 0, at = q.length;
  for (let i = q.length - 1; i >= 0; i--) {
    s += cutoff - (q[i] as number);
    if (s < 0) break;
    if (s > best) { best = s; at = i; }
  }
  return at;
}

export function trimReads(reads: readonly FastqRead[], p: TrimParams): TrimResult {
  checkTrimParams(p);
  const out: TrimmedRead[] = [];
  const dropped: Record<DropReason, number> = { short: 0, 'too-many-n': 0 };
  let kept = 0, trimmed = 0, basesIn = 0, basesKept = 0, c5 = 0, c3 = 0, cw = 0;
  reads.forEach((r, index) => {
    const n = r.sequence.length;
    basesIn += n;
    let start = cutIndex5(r.quality, p.cut5);
    let end = cutIndex3(r.quality, p.cut3);
    if (start >= end) { start = 0; end = 0; } // same rule as cutadapt: nothing is left
    const afterEnds = end - start;
    c5 += start;
    c3 += n - end;
    if (p.window && end > start) {
      const size = Math.min(p.window.size, end - start);
      let sum = 0;
      for (let i = start; i < start + size; i++) sum += r.quality[i] as number;
      let at = -1;
      for (let i = start; ; i++) {
        if (sum < p.window.minMean * size) { at = i; break; }
        if (i + size >= end) break;
        sum += (r.quality[i + size] as number) - (r.quality[i] as number);
      }
      if (at >= 0) {
        // cut at the first base of that window that is itself below the cut-off (one always exists when the mean is below it)
        let cut = at;
        while (cut < at + size && (r.quality[cut] as number) >= p.window.minMean) cut++;
        end = cut;
      }
    }
    cw += afterEnds - (end - start);
    const len = end - start;
    let reason: DropReason | null = null;
    if (len < p.minLength) reason = 'short';
    else if (p.maxN !== null) {
      let nn = 0;
      for (let i = start; i < end; i++) { const c = r.sequence.charCodeAt(i); if (c === 78 || c === 110) nn++; }
      if (nn > p.maxN) reason = 'too-many-n';
    }
    if (reason) dropped[reason]++;
    else { kept++; basesKept += len; if (len < n) trimmed++; }
    out.push({ index, start: reason === 'short' ? end : start, end, kept: reason === null, reason });
  });
  return {
    reads: out,
    summary: { readsIn: reads.length, readsKept: kept, dropped, readsTrimmed: trimmed, basesIn, basesKept, basesCut5: c5, basesCut3: c3, basesCutWindow: cw },
  };
}

/** The reads that survive, cut to their kept range. The input is not changed. */
export function applyTrim(reads: readonly FastqRead[], result: { reads: readonly Pick<TrimmedRead, 'index' | 'start' | 'end' | 'kept'>[] }): FastqRead[] {
  const out: FastqRead[] = [];
  for (const t of result.reads) {
    if (!t.kept) continue;
    const r = reads[t.index] as FastqRead;
    out.push({ id: r.id, description: r.description, sequence: r.sequence.slice(t.start, t.end), quality: r.quality.slice(t.start, t.end) });
  }
  return out;
}

export interface FastqQc {
  reads: number;
  bases: number;
  minLength: number;
  maxLength: number;
  meanLength: number;
  /** [length, reads] pairs in increasing length; lengths are grouped in equal steps when there are more than 400 distinct lengths. */
  lengthHistogram: [number, number][];
  lengthStep: number;
  /** Mean quality at each base position (1-based position = index + 1) over the reads that reach it, for at most the first 2,000 positions. */
  positionMeanQuality: number[];
  positionReads: number[];
  positionsShown: number;
  /** Reads with a mean quality of 0, 1, 2, ... (whole numbers, rounded down). */
  readMeanQualityHistogram: number[];
  gcPercent: number;
  /** Symbols counted for GC: A, C, G, T, U (either case). */
  gcBases: number;
  nCount: number;
  readsWithN: number;
  /** Reads whose sequence (case-insensitive) equals an earlier read's. */
  duplicateReads: number;
  distinctSequences: number;
  q20: number;
  q30: number;
}

const MAX_POSITIONS = 2000;

export function fastqQc(reads: readonly FastqRead[]): FastqQc {
  let bases = 0, minLen = Infinity, maxLen = 0, gc = 0, acgtu = 0, nCount = 0, readsWithN = 0, q20 = 0, q30 = 0;
  const lens = new Map<number, number>();
  const posSum = new Array<number>(MAX_POSITIONS).fill(0);
  const posN = new Array<number>(MAX_POSITIONS).fill(0);
  const meanHist = new Array<number>(94).fill(0);
  const seen = new Set<string>();
  for (const r of reads) {
    const s = r.sequence;
    const n = s.length;
    bases += n;
    if (n < minLen) minLen = n;
    if (n > maxLen) maxLen = n;
    lens.set(n, (lens.get(n) ?? 0) + 1);
    let rs = 0, hasN = false;
    for (let i = 0; i < n; i++) {
      const q = r.quality[i] as number;
      rs += q;
      if (q >= 20) q20++;
      if (q >= 30) q30++;
      if (i < MAX_POSITIONS) { posSum[i] = (posSum[i] as number) + q; posN[i] = (posN[i] as number) + 1; }
      const c = s.charCodeAt(i) | 32; // lower case
      if (c === 103 || c === 99) { gc++; acgtu++; }
      else if (c === 97 || c === 116 || c === 117) acgtu++;
      else if (c === 110) { nCount++; hasN = true; }
    }
    if (hasN) readsWithN++;
    if (n > 0) meanHist[Math.min(93, Math.floor(rs / n))]!++;
    seen.add(s.toUpperCase());
  }
  const distinct = [...lens.keys()].sort((a, b) => a - b);
  const step = distinct.length > 400 ? Math.ceil((maxLen + 1) / 400) : 1;
  const grouped = new Map<number, number>();
  for (const [l, c] of lens) { const k = Math.floor(l / step) * step; grouped.set(k, (grouped.get(k) ?? 0) + c); }
  const shown = Math.min(maxLen, MAX_POSITIONS);
  return {
    reads: reads.length, bases, minLength: reads.length ? minLen : 0, maxLength: maxLen, meanLength: reads.length ? bases / reads.length : 0,
    lengthHistogram: [...grouped.entries()].sort((a, b) => a[0] - b[0]), lengthStep: step,
    positionMeanQuality: Array.from({ length: shown }, (_, i) => (posSum[i] as number) / (posN[i] as number)),
    positionReads: Array.from({ length: shown }, (_, i) => posN[i] as number), positionsShown: shown,
    readMeanQualityHistogram: meanHist,
    gcPercent: acgtu === 0 ? 0 : (100 * gc) / acgtu, gcBases: acgtu, nCount, readsWithN,
    duplicateReads: reads.length - seen.size, distinctSequences: seen.size,
    q20: bases === 0 ? 0 : q20 / bases, q30: bases === 0 ? 0 : q30 / bases,
  };
}

/** Writes reads as four-line FASTQ (one line of sequence, one of quality) with the stated quality encoding. */
export function serializeFastq(reads: readonly FastqRead[], encoding: FastqEncoding = 'phred33'): Buffer {
  const offset = encoding === 'phred33' ? 33 : 64;
  const parts: string[] = [];
  for (const r of reads) {
    let q = '';
    for (const v of r.quality) {
      if (!Number.isInteger(v) || v < 0 || v > 93) throw new RangeError('A quality value is outside 0 to 93.');
      q += String.fromCharCode(v + offset);
    }
    parts.push(`@${r.id}${r.description ? ` ${r.description}` : ''}\n${r.sequence}\n+\n${q}\n`);
  }
  return Buffer.from(parts.join(''), 'latin1');
}
