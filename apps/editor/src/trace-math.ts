/** Pure helpers for the trace viewer: kept apart from drawing so they can be tested without a canvas. */

/** Mean and the share of bases at or above a threshold, for the per-base quality values the file stores. */
export function qualitySummary(q: readonly number[]): { mean: number; q20: number; q30: number } | null {
  if (q.length === 0) return null;
  let sum = 0, a = 0, b = 0;
  for (const v of q) { sum += v; if (v >= 20) a++; if (v >= 30) b++; }
  return { mean: sum / q.length, q20: a / q.length, q30: b / q.length };
}

/** The index of the base whose peak is nearest to a sample position, or -1 when none is within `maxDistance` samples. */
export function nearestBase(peaks: readonly number[], sample: number, maxDistance: number): number {
  let lo = 0, hi = peaks.length - 1;
  if (hi < 0) return -1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((peaks[mid] as number) < sample) lo = mid + 1; else hi = mid;
  }
  let best = lo;
  if (lo > 0 && Math.abs((peaks[lo - 1] as number) - sample) <= Math.abs((peaks[lo] as number) - sample)) best = lo - 1;
  return Math.abs((peaks[best] as number) - sample) <= maxDistance ? best : -1;
}

/** Keep the view start inside the trace. */
export function clampStart(start: number, sampleCount: number, viewSamples: number): number {
  return Math.max(0, Math.min(Math.max(0, sampleCount - viewSamples), start));
}

/** The start that puts a sample in the middle of the view. */
export function centreOn(sample: number, sampleCount: number, viewSamples: number): number {
  return clampStart(sample - viewSamples / 2, sampleCount, viewSamples);
}

/**
 * One column of a plot for a run of samples: the largest value in the bucket, so a narrow peak is never lost when many samples
 * share a pixel.
 */
export function bucketMax(samples: readonly number[], from: number, to: number): number {
  let m = -Infinity;
  const end = Math.min(samples.length, Math.max(from + 1, to));
  for (let i = Math.max(0, from); i < end; i++) { const v = samples[i] as number; if (v > m) m = v; }
  return m === -Infinity ? 0 : m;
}

/** Reduce per-base values to at most `n` bars by averaging runs. Used only for drawing, never for the numbers shown. */
export function binMeans(values: readonly number[], n: number): number[] {
  if (values.length <= n) return [...values];
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * values.length) / n), b = Math.floor(((i + 1) * values.length) / n);
    let s = 0;
    for (let k = a; k < b; k++) s += values[k] as number;
    out.push(s / Math.max(1, b - a));
  }
  return out;
}

/**
 * Where to draw each base of a trace case, in samples. A base that descends from a call sits on that call's peak. An inserted base has no
 * peak (`-1`): a run of inserted bases is spread evenly between the peaks on its two sides (or one `fallback` step away from the only
 * one there is). This is only for drawing; the position is not a measurement and is never shown as one.
 */
export function layoutBases(peaks: readonly number[], fallback = 12): number[] {
  const n = peaks.length;
  const out = new Array<number>(n);
  let i = 0;
  while (i < n) {
    if ((peaks[i] as number) >= 0) { out[i] = peaks[i] as number; i++; continue; }
    let j = i;
    while (j < n && (peaks[j] as number) < 0) j++;
    const left = i > 0 ? (peaks[i - 1] as number) : null;
    const right = j < n ? (peaks[j] as number) : null;
    const m = j - i;
    for (let k = 0; k < m; k++) {
      if (left !== null && right !== null) out[i + k] = left + ((right - left) * (k + 1)) / (m + 1);
      else if (left !== null) out[i + k] = left + fallback * (k + 1);
      else if (right !== null) out[i + k] = right - fallback * (m - k);
      else out[i + k] = fallback * (k + 1);
    }
    i = j;
  }
  return out;
}

/** The index of the base drawn nearest to a sample position (`positions` ascending), or -1 when none is within `maxDistance`. */
export function nearestPosition(positions: readonly number[], sample: number, maxDistance: number): number {
  return nearestBase(positions, sample, maxDistance);
}
