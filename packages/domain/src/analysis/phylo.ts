/**
 * Evolutionary distances from an alignment, and bootstrap support for a distance tree.
 *
 * Models (each written out where it is used, so a result says what it is):
 *  - `p`       proportion of differing sites among the sites compared. Any alphabet.
 *  - `jc`      Jukes and Cantor (1969), nucleotides: d = -3/4 ln(1 - 4p/3).
 *  - `k2p`     Kimura (1980) two-parameter, nucleotides: d = -1/2 ln(1 - 2P - Q) - 1/4 ln(1 - 2Q), P = transitions and Q = transversions per site.
 *  - `poisson` Poisson correction, protein: d = -ln(1 - p).
 *  - `jtt`, `wag` protein: the maximum-likelihood distance under the JTT (Jones, Taylor and Thornton 1992) or WAG (Whelan and Goldman 2001)
 *              substitution model, worked out pair by pair from the counts of aligned residue pairs (see protein-models.ts).
 *
 * A distance that does not exist (no site compared, or the logarithm's argument is not positive: the sequences are saturated for
 * the model) is `null`. It is never replaced by a number. Which sites are compared: a site counts for a pair only when both rows
 * hold an unambiguous residue (A C G T/U for nucleotides, the twenty amino acids for protein); a gap or an ambiguity code takes the
 * site out for that pair (`pairwise` deletion) or for every pair (`complete` deletion: the column is dropped when any chosen row has one).
 *
 * Bootstrap (Felsenstein 1985): columns are drawn with replacement, the same number as the alignment has, the distances and the tree
 * are made again, and the support of a split of the first tree is the share of valid replicates that contain the same split.
 * The random numbers come from a small generator (mulberry32) seeded by the caller, so the same seed gives the same replicates on
 * every computer. A replicate in which some distance does not exist is counted as failed and left out of the share.
 */
import { DomainError } from '../errors.js';
import { mlDistance } from './protein-models.js';
import { buildTree, type TreeMethod, type TreeNode } from './tree.js';

export type DistanceModel = 'p' | 'jc' | 'k2p' | 'poisson' | 'jtt' | 'wag';
export type Molecule = 'nucleotide' | 'protein';
export type Deletion = 'pairwise' | 'complete';

const NUC = 'ACGT';
const AMINO = 'ACDEFGHIKLMNPQRSTVWY';

export interface SiteTable {
  molecule: Molecule;
  /** One array per row: 0 for a gap or an ambiguity code, else the 1-based index of the residue. */
  codes: Uint8Array[];
  /** The columns that can be used at all (all columns, or those free of gaps and ambiguity under complete deletion). */
  columns: number[];
  width: number;
}

export function modelsFor(m: Molecule): DistanceModel[] { return m === 'nucleotide' ? ['p', 'jc', 'k2p'] : ['p', 'poisson', 'jtt', 'wag']; }

export function siteTable(rows: readonly string[], molecule: Molecule, deletion: Deletion): SiteTable {
  const width = rows[0]?.length ?? 0;
  if (rows.some((r) => r.length !== width)) throw new DomainError('INVARIANT', 'The rows are not the same length.');
  const alphabet = molecule === 'nucleotide' ? NUC : AMINO;
  const codes = rows.map((r) => {
    const a = new Uint8Array(width);
    for (let i = 0; i < width; i++) {
      let c = (r[i] as string).toUpperCase();
      if (molecule === 'nucleotide' && c === 'U') c = 'T';
      const k = alphabet.indexOf(c);
      a[i] = k < 0 ? 0 : k + 1;
    }
    return a;
  });
  const columns: number[] = [];
  for (let i = 0; i < width; i++) {
    if (deletion === 'pairwise' || codes.every((a) => (a[i] as number) !== 0)) columns.push(i);
  }
  return { molecule, codes, columns, width };
}

export interface PairCounts {
  compared: number; different: number; transitions: number; transversions: number;
  /** For the maximum-likelihood protein models: the number of sites with residue x in the first row and y in the second, at (x - 1) * 20 + (y - 1). */
  cells?: Uint32Array;
}

export function pairCounts(a: Uint8Array, b: Uint8Array, cols: ArrayLike<number>, molecule: Molecule, withCells = false): PairCounts {
  let compared = 0, different = 0, ts = 0;
  const cells = withCells ? new Uint32Array(400) : null;
  for (let k = 0; k < cols.length; k++) {
    const i = cols[k] as number;
    const x = a[i] as number, y = b[i] as number;
    if (x === 0 || y === 0) continue;
    compared++;
    if (cells) { const at = (x - 1) * 20 + (y - 1); cells[at] = (cells[at] as number) + 1; }
    if (x !== y) { different++; if (molecule === 'nucleotide' && Math.abs(x - y) === 2) ts++; }
  }
  return { compared, different, transitions: ts, transversions: different - ts, ...(cells ? { cells } : {}) };
}

/** The distance for counts under a model, or the reason it does not exist. */
export function distanceOf(c: PairCounts, model: DistanceModel): { d: number } | { reason: string } {
  if (c.compared === 0) return { reason: 'they have no site where both rows hold an unambiguous residue' };
  const p = c.different / c.compared;
  if (model === 'p') return { d: p };
  if (model === 'jc') {
    const w = 1 - (4 * p) / 3;
    return w > 0 ? { d: -0.75 * Math.log(w) } : { reason: `they differ at ${(100 * p).toFixed(1)}% of the sites, which is too many for the Jukes-Cantor correction (at 75% or more the distance is infinite)` };
  }
  if (model === 'jtt' || model === 'wag') {
    if (!c.cells) throw new DomainError('INVARIANT', 'The counts of residue pairs are needed for a maximum-likelihood distance.');
    return mlDistance(model, c.cells);
  }
  if (model === 'poisson') {
    return p < 1 ? { d: -Math.log(1 - p) } : { reason: 'they differ at every compared site, so the Poisson correction is infinite' };
  }
  const P = c.transitions / c.compared, Q = c.transversions / c.compared;
  const w1 = 1 - 2 * P - Q, w2 = 1 - 2 * Q;
  return w1 > 0 && w2 > 0 ? { d: -0.5 * Math.log(w1) - 0.25 * Math.log(w2) } : { reason: 'the Kimura two-parameter correction is infinite for their transitions and transversions' };
}

export interface DistanceMatrix {
  d: number[][];
  /** First pair for which no distance exists, with the reason; null when the matrix is complete. */
  undefinedPair: { i: number; j: number; reason: string } | null;
  /** Sites compared for each pair. */
  compared: number[][];
}

/** Distances over the given columns (a column may be repeated, as in a bootstrap replicate). */
export function distances(t: SiteTable, cols: ArrayLike<number>, model: DistanceModel): DistanceMatrix {
  if (!modelsFor(t.molecule).includes(model)) throw new DomainError('OUT_OF_RANGE', `The ${model} model does not apply to ${t.molecule} sequences.`);
  const n = t.codes.length;
  const d: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const compared: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  let undef: DistanceMatrix['undefinedPair'] = null;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < i; j++) {
      const c = pairCounts(t.codes[i] as Uint8Array, t.codes[j] as Uint8Array, cols, t.molecule, model === 'jtt' || model === 'wag');
      (compared[i] as number[])[j] = (compared[j] as number[])[i] = c.compared;
      const r = distanceOf(c, model);
      if ('reason' in r) { if (!undef) undef = { i, j, reason: r.reason }; continue; }
      (d[i] as number[])[j] = (d[j] as number[])[i] = r.d;
    }
  }
  return { d, undefinedPair: undef, compared };
}

/** mulberry32: the generator the bootstrap uses. 32-bit state, results in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The columns of replicate number `k` (0-based) of a run: `width` draws from the usable columns, with replacement. Replicates are drawn in order from one generator. */
export function resample(rnd: () => number, usable: readonly number[]): Int32Array {
  const out = new Int32Array(usable.length);
  for (let i = 0; i < out.length; i++) out[i] = usable[Math.floor(rnd() * usable.length)] as number;
  return out;
}

/** The splits of a tree as sorted leaf-index lists, written for the side that does not hold leaf 0. Trivial splits (one leaf on a side) are not listed. */
export function splitsOf(root: TreeNode, labels: readonly string[]): Map<string, TreeNode> {
  const index = new Map(labels.map((l, i) => [l, i] as const));
  const total = labels.length;
  const out = new Map<string, TreeNode>();
  const walk = (n: TreeNode): number[] => {
    if (n.children.length === 0) {
      const k = index.get(n.name as string);
      if (k === undefined) throw new DomainError('INVARIANT', 'A leaf of the tree is not one of the labels.');
      return [k];
    }
    const set = n.children.flatMap(walk);
    if (n !== root && set.length >= 2 && total - set.length >= 2) {
      const side = set.includes(0) ? complement(set, total) : set;
      out.set(side.sort((a, b) => a - b).join(','), n);
    }
    return set;
  };
  walk(root);
  return out;
}
function complement(set: number[], total: number): number[] {
  const s = new Set(set);
  const r: number[] = [];
  for (let i = 0; i < total; i++) if (!s.has(i)) r.push(i);
  return r;
}

export interface BootstrapResult { replicates: number; valid: number; failed: number; seed: number; support: Map<string, number> }

export interface BootstrapHooks { check?: () => void; progress?: (done: number, total: number) => void; yieldNow?: () => Promise<void> }

/** Bootstrap support for every split of `reference`. Support values are counts; divide by `valid` for a share. */
export async function bootstrap(
  t: SiteTable, model: DistanceModel, method: TreeMethod, labels: readonly string[], reference: TreeNode,
  replicates: number, seed: number, hooks: BootstrapHooks = {},
): Promise<BootstrapResult> {
  const rnd = mulberry32(seed);
  const ref = splitsOf(reference, labels);
  const support = new Map<string, number>([...ref.keys()].map((k) => [k, 0] as const));
  let valid = 0, failed = 0;
  for (let r = 0; r < replicates; r++) {
    hooks.check?.();
    const cols = resample(rnd, t.columns);
    const m = distances(t, cols, model);
    if (m.undefinedPair) { failed++; } else {
      valid++;
      const tree = buildTree(method, labels, m.d);
      for (const k of splitsOf(tree, labels).keys()) if (support.has(k)) support.set(k, (support.get(k) as number) + 1);
    }
    hooks.progress?.(r + 1, replicates);
    if ((r & 7) === 7) await hooks.yieldNow?.();
  }
  return { replicates, valid, failed, seed, support };
}

/** Write the support (percent of valid replicates) onto the inner nodes of `reference`. Returns how many nodes got one. */
export function applySupport(reference: TreeNode, labels: readonly string[], b: BootstrapResult): number {
  if (b.valid === 0) return 0;
  let n = 0;
  for (const [key, node] of splitsOf(reference, labels)) {
    node.support = (100 * (b.support.get(key) ?? 0)) / b.valid;
    n++;
  }
  return n;
}
