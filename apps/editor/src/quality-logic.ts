/**
 * The settings of the two changes decided by measured quality, turned into the operations the application layer previews, and the
 * report it sends back turned into plain sentences. No quality is looked at here and nothing is decided: the application layer works
 * out which bases and which reads, from the quality of the revision on screen.
 */
import type { OperationInput, QualityOpReport } from '@seqstudio/contracts';

type TrimOp = Extract<OperationInput, { kind: 'qualityTrim' }>;
type RemoveOp = Extract<OperationInput, { kind: 'qualityRemove' }>;

export interface TrimForm { cut5: string; cut3: string; window: boolean; windowSize: string; windowMean: string }
export interface RemoveForm { mean: boolean; meanBelow: string; short: boolean; shorter: string; n: boolean; moreN: string }

/** The cut-offs the FASTQ trimming tool starts with. */
export const DEFAULT_TRIM_FORM: TrimForm = { cut5: '0', cut3: '20', window: false, windowSize: '4', windowMean: '20' };
export const DEFAULT_REMOVE_FORM: RemoveForm = { mean: true, meanBelow: '20', short: false, shorter: '30', n: false, moreN: '2' };

export type Built<T> = { ok: true; op: T } | { ok: false; problem: string };

function whole(text: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const v = Number(text.trim());
  return v >= min && v <= max ? v : null;
}
function decimal(text: string, min: number, max: number): number | null {
  if (!/^\d+(\.\d+)?$/.test(text.trim())) return null;
  const v = Number(text.trim());
  return v >= min && v <= max ? v : null;
}

export function trimOperation(f: TrimForm): Built<TrimOp> {
  const cut5 = whole(f.cut5, 0, 93);
  if (cut5 === null) return { ok: false, problem: 'The cut-off for the start must be a whole number from 0 to 93.' };
  const cut3 = whole(f.cut3, 0, 93);
  if (cut3 === null) return { ok: false, problem: 'The cut-off for the end must be a whole number from 0 to 93.' };
  let window: TrimOp['window'] = null;
  if (f.window) {
    const size = whole(f.windowSize, 1, 1000);
    if (size === null) return { ok: false, problem: 'The length of the stretch must be a whole number from 1 to 1,000.' };
    const minMean = decimal(f.windowMean, 0, 93);
    if (minMean === null) return { ok: false, problem: 'The average quality of the stretch must be a number from 0 to 93.' };
    window = { size, minMean };
  }
  if (cut5 === 0 && cut3 === 0 && window === null) return { ok: false, problem: 'Choose at least one rule: a cut-off for the start, a cut-off for the end, or a low-quality stretch.' };
  return { ok: true, op: { kind: 'qualityTrim', cut5, cut3, window } };
}

export function removeOperation(f: RemoveForm): Built<RemoveOp> {
  let belowMean: number | null = null;
  let shorterThan: number | null = null;
  let moreN: number | null = null;
  if (f.mean) {
    belowMean = decimal(f.meanBelow, 0, 93);
    if (belowMean === null) return { ok: false, problem: 'The mean quality must be a number from 0 to 93.' };
  }
  if (f.short) {
    shorterThan = whole(f.shorter, 1, 100_000_000);
    if (shorterThan === null) return { ok: false, problem: 'The length must be a whole number of at least 1.' };
  }
  if (f.n) {
    moreN = whole(f.moreN, 0, 100_000_000);
    if (moreN === null) return { ok: false, problem: 'The number of N must be a whole number of at least 0.' };
  }
  if (belowMean === null && shorterThan === null && moreN === null) return { ok: false, problem: 'Choose at least one rule.' };
  return { ok: true, op: { kind: 'qualityRemove', belowMean, shorterThan, moreN } };
}

const n = (v: number): string => v.toLocaleString('en-US');
const reads = (v: number): string => `${n(v)} read${v === 1 ? '' : 's'}`;

/** The sentences under the settings: what the change would do, and which reads it leaves alone and why. */
export function reportLines(r: QualityOpReport, op: Pick<RemoveOp, 'belowMean' | 'shorterThan' | 'moreN'> | null): string[] {
  const out: string[] = [];
  if (r.kind === 'trim') {
    out.push(`${reads(r.affected)} of ${n(r.reads)} would be cut: ${n(r.basesCut5)} base${r.basesCut5 === 1 ? '' : 's'} at the start and ${n(r.basesCut3 + r.basesCutWindow)} at the end${r.basesCutWindow > 0 ? ` (${n(r.basesCutWindow)} of them cut off by the low-quality stretch)` : ''}.`);
    if (r.notJudged > 0) out.push(`${reads(r.notJudged)} not judged: a base of ${r.notJudged === 1 ? 'it has' : 'each has'} no measured quality because an edit changed or added it. ${r.notJudged === 1 ? 'It is' : 'They are'} left as ${r.notJudged === 1 ? 'it is' : 'they are'}.`);
    if (r.wouldBeEmpty > 0) out.push(`${reads(r.wouldBeEmpty)} would have no base left, so ${r.wouldBeEmpty === 1 ? 'it is' : 'they are'} left as ${r.wouldBeEmpty === 1 ? 'it is' : 'they are'}. Remove ${r.wouldBeEmpty === 1 ? 'it' : 'them'} with “Remove reads by quality, length or N”.`);
    return out;
  }
  out.push(`${reads(r.affected)} of ${n(r.reads)} would be removed.`);
  if (op) {
    const parts: string[] = [];
    if (op.belowMean !== null) parts.push(`${n(r.failMean)} below the mean quality`);
    if (op.shorterThan !== null) parts.push(`${n(r.failLength)} shorter than ${n(op.shorterThan)} base${op.shorterThan === 1 ? '' : 's'}`);
    if (op.moreN !== null) parts.push(`${n(r.failN)} with more than ${n(op.moreN)} N`);
    if (parts.length > 1) out.push(`${parts.join('; ')}. A read can fail more than one rule.`);
  }
  if (op && op.belowMean !== null && r.notJudged > 0) out.push(`${reads(r.notJudged)} not judged by the mean quality: a base of ${r.notJudged === 1 ? 'it has' : 'each has'} no measured quality because an edit changed or added it. The length and N rules still apply to ${r.notJudged === 1 ? 'it' : 'them'}.`);
  return out;
}
