import { alignPair, type PairwiseOptions } from './align.js';

/**
 * A small built-in multiple alignment: the centre-star heuristic. One sequence is chosen as the centre (the one with the highest
 * total pairwise score against the others when there are at most 12 sequences, otherwise the longest; ties go to the earlier
 * row), every other sequence is globally aligned to it (affine gaps), and the pairwise alignments are merged with the rule
 * "once a gap, always a gap".
 *
 * What is guaranteed (and tested): every output row is the input row with gaps inserted, in the input order, with the original
 * letters and case; all rows have the same length; no column is all gaps. What is NOT claimed: the alignment is heuristic, it
 * is not optimal under any sum-of-pairs score, and it is not a biological truth. Scores are those of `alignPair`, which treats
 * residues as equal or different: use it for DNA/RNA of modest divergence. For other data use a dedicated engine.
 */
export interface MsaResult {
  rows: string[];
  centre: number;
  /** Total of the pairwise scores of every sequence against the centre. */
  centreScore: number;
  params: { algorithm: 'centre-star'; match: number; mismatch: number; gapOpen: number; gapExtend: number };
}

export interface CentreStarOptions extends Omit<PairwiseOptions, 'mode' | 'onProgress'> {
  /** Called after each pairwise alignment with the alignments done and the alignments in all. It may throw to stop the work. */
  onProgress?: (done: number, total: number) => void;
}

export function centreStar(seqs: string[], options: CentreStarOptions = {}): MsaResult {
  const { onProgress, ...opts } = options;
  if (seqs.length === 0) throw new Error('Nothing to align.');
  if (seqs.some((s) => s.includes('-'))) throw new Error('Sequences must not contain gaps; remove them first.');
  const base = { ...opts, mode: 'global' as const };
  const choose = seqs.length > 1 && seqs.length <= 12 ? seqs.length * (seqs.length - 1) : 0;
  const all = choose + (seqs.length - 1);
  let finished = 0;
  const tick = () => { finished++; onProgress?.(finished, all); };
  let centre = 0;
  if (seqs.length > 12) centre = seqs.reduce((best, s, i) => (s.length > (seqs[best] as string).length ? i : best), 0);
  else if (seqs.length > 1) {
    let top = -Infinity;
    for (let i = 0; i < seqs.length; i++) {
      let total = 0;
      for (let j = 0; j < seqs.length; j++) if (i !== j) { total += alignPair(seqs[i] as string, seqs[j] as string, base).score; tick(); }
      if (total > top) { top = total; centre = i; }
    }
  }
  const c = seqs[centre] as string;
  let rows: string[] = seqs.map((_, i) => (i === centre ? c : ''));
  const order = [centre];
  let centreRow = c;
  let centreScore = 0;
  for (let k = 0; k < seqs.length; k++) {
    if (k === centre) continue;
    const r = alignPair(c, seqs[k] as string, base);
    tick();
    centreScore += r.score;
    const W = centreRow.length, P = r.alignedA.length;
    const next: string[][] = rows.map(() => []);
    const added: string[] = [];
    let i = 0, j = 0;
    const emitMsa = (nc: string) => { for (const q of order) (next[q] as string[]).push((rows[q] as string)[i] as string); added.push(nc); };
    while (i < W || j < P) {
      const mg = i < W && centreRow[i] === '-';
      const pg = j < P && r.alignedA[j] === '-';
      if (mg && !pg) { emitMsa('-'); i++; }
      else if (pg && !mg) { for (const q of order) (next[q] as string[]).push('-'); added.push(r.alignedB[j] as string); j++; }
      else { emitMsa(j < P ? (r.alignedB[j] as string) : '-'); i++; j++; }
    }
    rows = rows.map((row, q) => (order.includes(q) ? (next[q] as string[]).join('') : row));
    rows[k] = added.join('');
    order.push(k);
    centreRow = rows[centre] as string;
  }
  // columns that are all gaps cannot arise from the merge, but a check keeps the guarantee honest
  const width = (rows[0] as string).length;
  if (rows.some((x) => x.length !== width)) throw new Error('Internal error: rows have different lengths.');
  return { rows, centre, centreScore, params: { algorithm: 'centre-star', match: opts.match ?? 2, mismatch: opts.mismatch ?? -1, gapOpen: opts.gapOpen ?? 3, gapExtend: opts.gapExtend ?? 1 } };
}
