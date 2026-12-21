/**
 * Descriptive statistics of existing records and alignments. Every function states its denominator. Gaps are `-`.
 * None of these values is a biological conclusion; each describes the characters that are present.
 */
import { iupacBases } from './seq.js';

export interface Composition {
  length: number;            // residues, gaps excluded
  gaps: number;
  counts: Record<string, number>; // per upper-cased symbol, gaps excluded
  /** (G + C) / (A + C + G + T/U). Ambiguity codes and gaps are excluded from numerator and denominator. Null when the denominator is 0. */
  gcPercent: number | null;
  /** Ambiguity codes (any IUPAC code other than A C G T U) as a share of residues; null for an empty sequence. */
  ambiguousPercent: number | null;
}

export function composition(text: string): Composition {
  const counts: Record<string, number> = {};
  let length = 0;
  let gaps = 0;
  for (const ch of text) {
    if (ch === '-') { gaps++; continue; }
    const u = ch.toUpperCase();
    counts[u] = (counts[u] ?? 0) + 1;
    length++;
  }
  const a = counts['A'] ?? 0, c = counts['C'] ?? 0, g = counts['G'] ?? 0, t = (counts['T'] ?? 0) + (counts['U'] ?? 0);
  const unambiguous = a + c + g + t;
  let ambiguous = 0;
  for (const [k, v] of Object.entries(counts)) if (!'ACGTU'.includes(k) && iupacBases(k) !== null) ambiguous += v;
  return {
    length, gaps, counts,
    gcPercent: unambiguous === 0 ? null : (100 * (c + g)) / unambiguous,
    ambiguousPercent: length === 0 ? null : (100 * ambiguous) / length,
  };
}

export interface IdentityOptions {
  /**
   * `compared`: identical columns / columns where both rows have a residue (default; terminal and internal gaps are not penalised).
   * `shorter`: identical columns / residue count of the shorter row.
   * `alignment`: identical columns / all columns where at least one row has a residue (a gap against a residue counts as a difference).
   */
  denominator?: 'compared' | 'shorter' | 'alignment';
  caseSensitive?: boolean;
}

/** Percent identity of two aligned rows of the same length. Null when the denominator is 0. */
export function pairwiseIdentity(a: string, b: string, o: IdentityOptions = {}): { percent: number | null; identical: number; denominator: number } {
  if (a.length !== b.length) throw new Error('Rows must have the same length.');
  const den = o.denominator ?? 'compared';
  let identical = 0, both = 0, either = 0, ra = 0, rb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as string, y = b[i] as string;
    const gx = x === '-', gy = y === '-';
    if (!gx) ra++;
    if (!gy) rb++;
    if (!gx || !gy) either++;
    if (!gx && !gy) { both++; if (o.caseSensitive ? x === y : x.toUpperCase() === y.toUpperCase()) identical++; }
  }
  const denominator = den === 'compared' ? both : den === 'shorter' ? Math.min(ra, rb) : either;
  return { percent: denominator === 0 ? null : (100 * identical) / denominator, identical, denominator };
}

/** Matrix of pairwise identities (symmetric, diagonal 100 for rows with a residue). */
export function identityMatrix(rows: string[], o: IdentityOptions = {}): (number | null)[][] {
  const m: (number | null)[][] = rows.map(() => rows.map(() => null));
  for (let i = 0; i < rows.length; i++) for (let j = i; j < rows.length; j++) {
    const v = pairwiseIdentity(rows[i] as string, rows[j] as string, o).percent;
    (m[i] as (number | null)[])[j] = v;
    (m[j] as (number | null)[])[i] = v;
  }
  return m;
}

/** Hooks of a long computation: `check` throws to stop it, `progress` reports pairs done of the total, `yieldNow` lets other work run. */
export interface MatrixHooks { check?: () => void; progress?: (done: number, total: number) => void; yieldNow?: () => Promise<void> }

/**
 * The same matrix as `identityMatrix`, built so that it can be stopped and can report progress: `check` is called before every
 * pair, and `progress` and `yieldNow` after every row of pairs. Nothing is returned when `check` throws.
 */
export async function identityMatrixJob(rows: string[], o: IdentityOptions = {}, hooks: MatrixHooks = {}): Promise<(number | null)[][]> {
  const n = rows.length;
  const m: (number | null)[][] = rows.map(() => rows.map(() => null));
  const total = (n * (n + 1)) / 2;
  let done = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      hooks.check?.();
      const v = pairwiseIdentity(rows[i] as string, rows[j] as string, o).percent;
      (m[i] as (number | null)[])[j] = v;
      (m[j] as (number | null)[])[i] = v;
      done++;
    }
    hooks.progress?.(done, total);
    await hooks.yieldNow?.();
  }
  return m;
}

export interface ColumnStat {
  /** Rows with a residue in this column. */
  residues: number;
  gaps: number;
  /** Most frequent residue (upper case); ties are broken alphabetically and flagged in `tie`. */
  top: string | null;
  tie: boolean;
  /** Share of the residues that are `top` (0..1); null for an all-gap column. */
  conservation: number | null;
  /** Shannon entropy in bits over the residue frequencies (log base 2). 0 = one symbol. Null for an all-gap column. */
  entropy: number | null;
}

export function columnStats(rows: string[]): ColumnStat[] {
  const width = rows[0]?.length ?? 0;
  const out: ColumnStat[] = [];
  for (let c = 0; c < width; c++) {
    const counts = new Map<string, number>();
    let gaps = 0;
    for (const r of rows) {
      const ch = r[c] as string;
      if (ch === '-') gaps++;
      else counts.set(ch.toUpperCase(), (counts.get(ch.toUpperCase()) ?? 0) + 1);
    }
    const residues = rows.length - gaps;
    if (residues === 0) { out.push({ residues: 0, gaps, top: null, tie: false, conservation: null, entropy: null }); continue; }
    const sorted = [...counts.entries()].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1));
    const [top, n] = sorted[0] as [string, number];
    let h = 0;
    for (const v of counts.values()) { const p = v / residues; h -= p * Math.log2(p); }
    out.push({ residues, gaps, top, tie: sorted.length > 1 && (sorted[1] as [string, number])[1] === n, conservation: n / residues, entropy: h + 0 });
  }
  return out;
}

const SET_TO_CODE: Record<string, string> = { A: 'A', C: 'C', G: 'G', T: 'T', AG: 'R', CT: 'Y', CG: 'S', AT: 'W', GT: 'K', AC: 'M', CGT: 'B', AGT: 'D', ACT: 'H', ACG: 'V', ACGT: 'N' };

export interface ConsensusOptions {
  /** A residue is called when its share of the residues in the column is at least this (default 0.5, strictly more than half is `> 0.5` via 0.500001). */
  threshold?: number;
  /** A column is a gap in the consensus when gaps are more than this share of all rows (default 0.5). */
  gapShare?: number;
}

/**
 * Consensus of aligned nucleotide rows. Per column: if gaps exceed `gapShare` of the rows, the consensus has a gap. Otherwise, if
 * the most frequent unambiguous base has share >= `threshold` of the rows with a residue, it is called (ties at the threshold are
 * not called). Otherwise the IUPAC code of all bases seen in the column is written (N when all four, `?` when the column holds only
 * symbols that are not nucleotides). IUPAC codes in the rows are expanded to the bases they allow before counting, each base
 * taking an equal share of that row's vote. Nothing is written back to the case.
 */
export function consensus(rows: string[], o: ConsensusOptions = {}): string {
  const threshold = o.threshold ?? 0.5;
  const gapShare = o.gapShare ?? 0.5;
  const width = rows[0]?.length ?? 0;
  let out = '';
  for (let c = 0; c < width; c++) {
    let gaps = 0, voters = 0;
    const votes: Record<string, number> = { A: 0, C: 0, G: 0, T: 0 };
    const seen = new Set<string>();
    for (const r of rows) {
      const ch = r[c] as string;
      if (ch === '-') { gaps++; continue; }
      const set = iupacBases(ch);
      if (set === null) continue;
      voters++;
      for (const b of set) { (votes as Record<string, number>)[b] = (votes[b] ?? 0) + 1 / set.length; seen.add(b); }
    }
    if (rows.length > 0 && gaps / rows.length > gapShare) { out += '-'; continue; }
    if (voters === 0) { out += gaps === rows.length ? '-' : '?'; continue; }
    const top = (['A', 'C', 'G', 'T'] as const).map((b) => [b, votes[b] as number] as const).sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1));
    const [b0, v0] = top[0] as [string, number];
    const tied = top[1] !== undefined && Math.abs((top[1] as readonly [string, number])[1] - v0) < 1e-9;
    if (!tied && v0 / voters >= threshold) { out += b0; continue; }
    out += SET_TO_CODE[[...seen].sort().join('')] ?? 'N';
  }
  return out;
}
