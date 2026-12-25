/**
 * Pairwise alignment of two existing sequences: Needleman-Wunsch (global) and Smith-Waterman (local) with affine gap costs
 * (Gotoh's three-state recurrence).
 *
 * Scoring: a pair of residues scores `match` when the two symbols are equal after upper-casing, otherwise `mismatch`. Ambiguity
 * codes are ordinary symbols here, so N against N is a match and N against A a mismatch; use a custom `score` to change that.
 * A gap of length k costs `gapOpen + (k - 1) * gapExtend` (so `gapOpen === gapExtend` is a linear gap cost). Penalties are given
 * as positive numbers and subtracted. Global alignment charges end gaps like any other gap.
 *
 * Ties are broken in a fixed order (diagonal, then a gap in B, then a gap in A) so the same input always gives the same
 * alignment; other alignments with the same score may exist, and the result says nothing about which is biologically right.
 */
import { MATRICES, MATRIX_ALPHABET, type MatrixName } from './matrices.js';

/**
 * The score of two protein residues in a substitution matrix: both symbols are upper-cased, and a symbol the table does not list
 * (U, O, J and anything else) is scored as X, the table's own "any residue" row. The table is symmetric.
 */
export function matrixScorer(name: MatrixName): (a: string, b: string) => number {
  const table = MATRICES[name];
  const x = MATRIX_ALPHABET.indexOf('X');
  const at = (c: string): number => { const i = MATRIX_ALPHABET.indexOf(c); return i < 0 ? x : i; };
  return (a, b) => (table[at(a)] as readonly number[])[at(b)] as number;
}

export interface PairwiseOptions {
  mode: 'global' | 'local';
  match?: number;
  mismatch?: number;
  gapOpen?: number;
  gapExtend?: number;
  score?: (a: string, b: string) => number;
  /** A substitution matrix for protein: it replaces `match` and `mismatch`. A custom `score` takes precedence over it. */
  matrix?: MatrixName;
  /** Refuse inputs whose matrix would exceed this many cells (default 25,000,000). */
  maxCells?: number;
  /**
   * Called about a hundred times while the matrix is filled, with the rows done and the rows in all. It may throw to stop the
   * work (a cancelled job): nothing is returned then, and nothing has been written anywhere.
   */
  onProgress?: (done: number, total: number) => void;
}

export interface PairwiseResult {
  mode: 'global' | 'local';
  score: number;
  /** Zero-based half-open intervals on the ungapped inputs. For a global alignment they cover both sequences. */
  aStart: number; aEnd: number; bStart: number; bEnd: number;
  alignedA: string;
  alignedB: string;
  /** Columns where both rows hold a residue and the two are equal / all alignment columns. */
  identities: number;
  columns: number;
  /** Columns where both rows hold a residue and the matrix score is above zero (only with a matrix; otherwise equal to `identities`). */
  positives: number;
  params: { match: number; mismatch: number; gapOpen: number; gapExtend: number; customScore: boolean; matrix: MatrixName | null };
}

const NEG = -1_000_000_000;

export function alignPair(a: string, b: string, opts: PairwiseOptions): PairwiseResult {
  const match = opts.match ?? 2, mismatch = opts.mismatch ?? -1, open = opts.gapOpen ?? 3, ext = opts.gapExtend ?? 1;
  if (open < 0 || ext < 0) throw new Error('Gap penalties are given as positive numbers.');
  const n = a.length, m = b.length, w = m + 1;
  if ((n + 1) * (m + 1) > (opts.maxCells ?? 25_000_000)) throw new Error('These sequences are too long for a pairwise alignment in memory.');
  const A = a.toUpperCase(), B = b.toUpperCase();
  const scorer = opts.matrix ? matrixScorer(opts.matrix) : null;
  const sc = opts.score ?? scorer ?? ((x: string, y: string) => (x === y ? match : mismatch));
  const local = opts.mode === 'local';
  const M = new Int32Array((n + 1) * w).fill(NEG), X = new Int32Array((n + 1) * w).fill(NEG), Y = new Int32Array((n + 1) * w).fill(NEG);
  if (local) { for (let j = 0; j <= m; j++) M[j] = 0; for (let i = 0; i <= n; i++) M[i * w] = 0; } else {
    M[0] = 0;
    for (let i = 1; i <= n; i++) X[i * w] = -(open + (i - 1) * ext);
    for (let j = 1; j <= m; j++) Y[j] = -(open + (j - 1) * ext);
  }
  let best = 0, bi = 0, bj = 0;
  const every = Math.max(1, Math.floor(n / 100));
  for (let i = 1; i <= n; i++) {
    if (opts.onProgress && (i % every === 0 || i === n)) opts.onProgress(i, n);
    for (let j = 1; j <= m; j++) {
      const k = i * w + j, d = (i - 1) * w + j - 1, u = (i - 1) * w + j, l = i * w + j - 1;
      const s = sc(A[i - 1] as string, B[j - 1] as string);
      let prev = Math.max(M[d] as number, X[d] as number, Y[d] as number);
      if (local && prev < 0) prev = 0;
      M[k] = prev <= NEG / 2 ? NEG : prev + s;
      if (local && (M[k] as number) < 0) M[k] = 0;
      X[k] = Math.max((M[u] as number) - open, (X[u] as number) - ext, (Y[u] as number) - open);
      Y[k] = Math.max((M[l] as number) - open, (Y[l] as number) - ext, (X[l] as number) - open);
      if (local && (M[k] as number) > best) { best = M[k] as number; bi = i; bj = j; }
    }
  }
  let i: number, j: number, state: 'M' | 'X' | 'Y', score: number;
  if (local) { i = bi; j = bj; state = 'M'; score = best; } else {
    i = n; j = m;
    const e = [M[n * w + m] as number, X[n * w + m] as number, Y[n * w + m] as number];
    const top = Math.max(...e);
    state = e[0] === top ? 'M' : e[1] === top ? 'X' : 'Y';
    score = top;
  }
  const endI = i, endJ = j;
  let ra = '', rb = '';
  while (i > 0 || j > 0) {
    const k = i * w + j;
    if (state === 'M') {
      if (i === 0 || j === 0) break;
      const d = (i - 1) * w + j - 1;
      const s = sc(A[i - 1] as string, B[j - 1] as string);
      const here = M[k] as number;
      ra += a[i - 1]; rb += b[j - 1];
      const pm = M[d] as number, px = X[d] as number, py = Y[d] as number;
      i--; j--;
      if (local && (here === s && Math.max(pm, px, py) <= 0)) break; // the alignment starts here
      state = here === s + pm ? 'M' : here === s + px ? 'X' : 'Y';
    } else if (state === 'X') {
      if (i === 0) break;
      const u = (i - 1) * w + j;
      const here = X[k] as number;
      ra += a[i - 1]; rb += '-';
      state = here === (M[u] as number) - open ? 'M' : here === (X[u] as number) - ext ? 'X' : 'Y';
      i--;
    } else {
      if (j === 0) break;
      const l = i * w + j - 1;
      const here = Y[k] as number;
      ra += '-'; rb += b[j - 1];
      state = here === (M[l] as number) - open ? 'M' : here === (Y[l] as number) - ext ? 'Y' : 'X';
      j--;
    }
  }
  const alignedA = [...ra].reverse().join(''), alignedB = [...rb].reverse().join('');
  let identities = 0, positives = 0;
  for (let c = 0; c < alignedA.length; c++) {
    const x = alignedA[c] as string, y = alignedB[c] as string;
    if (x === '-' || y === '-') continue;
    if (x.toUpperCase() === y.toUpperCase()) identities++;
    if (scorer ? scorer(x.toUpperCase(), y.toUpperCase()) > 0 : x.toUpperCase() === y.toUpperCase()) positives++;
  }
  return {
    mode: opts.mode, score, aStart: i, aEnd: endI, bStart: j, bEnd: endJ, alignedA, alignedB, identities, positives, columns: alignedA.length,
    params: { match, mismatch, gapOpen: open, gapExtend: ext, customScore: !!opts.score, matrix: opts.matrix ?? null },
  };
}

/** Re-score an alignment (two equal-length gapped strings) with the same scheme. Used to verify a result independently. */
export function scoreAlignment(alignedA: string, alignedB: string, p: { match: number; mismatch: number; gapOpen: number; gapExtend: number; score?: (a: string, b: string) => number }): number {
  if (alignedA.length !== alignedB.length) throw new Error('Rows must have the same length.');
  let total = 0;
  let run: 'a' | 'b' | null = null; // which row is gapped in the current run
  for (let c = 0; c < alignedA.length; c++) {
    const x = alignedA[c] as string, y = alignedB[c] as string;
    if (x === '-' && y === '-') throw new Error('A column of two gaps.');
    if (x === '-' || y === '-') {
      const which = x === '-' ? 'a' : 'b';
      total -= run === which ? p.gapExtend : p.gapOpen;
      run = which;
    } else {
      run = null;
      total += p.score ? p.score(x.toUpperCase(), y.toUpperCase()) : x.toUpperCase() === y.toUpperCase() ? p.match : p.mismatch;
    }
  }
  return total;
}
