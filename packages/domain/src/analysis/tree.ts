/**
 * Distance trees from a distance matrix: neighbour joining and UPGMA, and the Newick text of a tree.
 *
 * Neighbour joining follows Saitou and Nei (1987) as Biopython's DistanceTreeConstructor.nj does, including the order in which
 * ties are broken (the first pair found in row order) and the way the last three nodes are joined, so that the same matrix gives
 * the same tree, branch for branch. UPGMA here is the real UPGMA: the distance to a joined cluster is the mean over the
 * original members (weighted by cluster size). Biopython's `upgma` takes the unweighted mean of the two distances (which is
 * WPGMA), so it is NOT the oracle for this function; scipy's average linkage is.
 *
 * Branch lengths are what the algorithm computes. Neighbour joining can produce a negative length for noisy distances; it is kept
 * as computed (and listed by `negativeBranches`), never clamped or hidden.
 */
import { DomainError } from '../errors.js';

export interface TreeNode {
  /** Leaf name; null for an inner node. */
  name: string | null;
  /** Length of the branch above this node; null at the root. */
  length: number | null;
  children: TreeNode[];
  /** Support of the split above an inner node, as written or computed (a percentage for a bootstrap); absent when there is none. */
  support?: number | null;
}

export type TreeMethod = 'nj' | 'upgma';

export function checkDistances(names: readonly string[], d: readonly (readonly number[])[]): void {
  const n = names.length;
  if (n < 2) throw new DomainError('OUT_OF_RANGE', 'A tree needs at least two records.');
  if (d.length !== n || d.some((r) => r.length !== n)) throw new DomainError('INVARIANT', 'The distance matrix is not square.');
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const v = (d[i] as readonly number[])[j] as number;
    if (!Number.isFinite(v) || v < 0) throw new DomainError('INVARIANT', 'Distances must be finite and not negative.');
    if (Math.abs(v - ((d[j] as readonly number[])[i] as number)) > 1e-9) throw new DomainError('INVARIANT', 'The distance matrix is not symmetric.');
  }
  for (let i = 0; i < n; i++) if ((d[i] as readonly number[])[i] !== 0) throw new DomainError('INVARIANT', 'The diagonal of the distance matrix must be 0.');
}

const copy = (d: readonly (readonly number[])[]): number[][] => d.map((r) => [...r]);

/** Remove row and column `k` of a square matrix. */
function drop(m: number[][], k: number): void {
  m.splice(k, 1);
  for (const r of m) r.splice(k, 1);
}

export function neighborJoining(names: readonly string[], dist: readonly (readonly number[])[]): TreeNode {
  checkDistances(names, dist);
  const dm = copy(dist);
  const clades: TreeNode[] = names.map((name) => ({ name, length: null, children: [] }));
  if (names.length === 2) {
    const half = (dm[1] as number[])[0] as number / 2;
    const a = clades[1] as TreeNode, b = clades[0] as TreeNode;
    a.length = half;
    b.length = ((dm[1] as number[])[0] as number) - half;
    return { name: null, length: null, children: [a, b] };
  }
  let last: TreeNode | null = null;
  while (dm.length > 2) {
    const n = dm.length;
    const nodeDist = dm.map((row) => row.reduce((s, v) => s + v, 0) / (n - 2));
    let minDist = (dm[1] as number[])[0] as number - (nodeDist[1] as number) - (nodeDist[0] as number);
    let mi = 0, mj = 1;
    for (let i = 1; i < n; i++) for (let j = 0; j < i; j++) {
      const t = (dm[i] as number[])[j] as number - (nodeDist[i] as number) - (nodeDist[j] as number);
      if (minDist > t) { minDist = t; mi = i; mj = j; }
    }
    const c1 = clades[mi] as TreeNode, c2 = clades[mj] as TreeNode;
    const dij = (dm[mi] as number[])[mj] as number;
    c1.length = (dij + (nodeDist[mi] as number) - (nodeDist[mj] as number)) / 2;
    c2.length = dij - c1.length;
    const inner: TreeNode = { name: null, length: null, children: [c1, c2] };
    clades[mj] = inner;
    clades.splice(mi, 1);
    for (let k = 0; k < n; k++) {
      if (k !== mi && k !== mj) {
        const v = (((dm[mi] as number[])[k] as number) + ((dm[mj] as number[])[k] as number) - dij) / 2;
        (dm[mj] as number[])[k] = v;
        (dm[k] as number[])[mj] = v;
      }
    }
    drop(dm, mi);
    last = inner;
  }
  // Two nodes are left, one of them the last inner node: it becomes the root with the other node as its third child.
  const [a, b] = clades as [TreeNode, TreeNode];
  const d = (dm[1] as number[])[0] as number;
  if (a === last) { a.length = null; b.length = d; a.children.push(b); return a; }
  b.length = null; a.length = d; b.children.push(a);
  return b;
}

export function upgma(names: readonly string[], dist: readonly (readonly number[])[]): TreeNode {
  checkDistances(names, dist);
  const dm = copy(dist);
  const clades: TreeNode[] = names.map((name) => ({ name, length: null, children: [] }));
  const size: number[] = names.map(() => 1);
  const height: number[] = names.map(() => 0);
  while (dm.length > 1) {
    const n = dm.length;
    let min = (dm[1] as number[])[0] as number;
    let mi = 1, mj = 0;
    for (let i = 1; i < n; i++) for (let j = 0; j < i; j++) {
      const v = (dm[i] as number[])[j] as number;
      if (v < min) { min = v; mi = i; mj = j; }
    }
    const c1 = clades[mi] as TreeNode, c2 = clades[mj] as TreeNode;
    const h = min / 2;
    c1.length = h - (height[mi] as number);
    c2.length = h - (height[mj] as number);
    const wi = size[mi] as number, wj = size[mj] as number;
    const inner: TreeNode = { name: null, length: null, children: [c1, c2] };
    for (let k = 0; k < n; k++) {
      if (k !== mi && k !== mj) {
        const v = (wi * ((dm[mi] as number[])[k] as number) + wj * ((dm[mj] as number[])[k] as number)) / (wi + wj);
        (dm[mj] as number[])[k] = v;
        (dm[k] as number[])[mj] = v;
      }
    }
    clades[mj] = inner;
    size[mj] = wi + wj;
    height[mj] = h;
    clades.splice(mi, 1); size.splice(mi, 1); height.splice(mi, 1);
    drop(dm, mi);
  }
  return clades[0] as TreeNode;
}

export function buildTree(method: TreeMethod, names: readonly string[], dist: readonly (readonly number[])[]): TreeNode {
  return method === 'nj' ? neighborJoining(names, dist) : upgma(names, dist);
}

/** A label is written as it is when it holds only letters, digits and . _ - ; otherwise it is quoted ('' for a quote inside). */
export function newickLabel(name: string): string {
  return /^[A-Za-z0-9._-]+$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
}

/** A branch length smaller than this in absolute value is rounding noise of the arithmetic, not a length. */
export const NEGLIGIBLE = 1e-12;

const num = (v: number): string => {
  if (Math.abs(v) < NEGLIGIBLE) return '0'; // rounding noise (and -0) is written as 0, never as "-0" or "-1e-17"
  const s = Number(v.toPrecision(10)).toString();
  return /e/i.test(s) ? Number(v.toPrecision(10)).toFixed(12).replace(/0+$/, '').replace(/\.$/, '') : s;
};

export function toNewick(root: TreeNode): string {
  const w = (n: TreeNode): string => {
    const label = n.children.length && n.support !== undefined && n.support !== null ? num(Math.round(n.support * 10) / 10) : n.name === null ? '' : newickLabel(n.name);
    const body = n.children.length ? `(${n.children.map(w).join(',')})` : '';
    return `${body}${label}${n.length === null ? '' : `:${num(n.length)}`}`;
  };
  return `${w(root)};`;
}

export function leaves(root: TreeNode): string[] {
  return root.children.length ? root.children.flatMap(leaves) : [root.name as string];
}

/** Branches with a negative length (neighbour joining on noisy distances). */
export function negativeBranches(root: TreeNode): number {
  return (root.length !== null && root.length < -NEGLIGIBLE ? 1 : 0) + root.children.reduce((s, c) => s + negativeBranches(c), 0);
}

/** The tree as an indented outline, one node per line: inner nodes as `+`, leaves as `-`, each with the length of its branch. */
export function outline(root: TreeNode): string {
  const lines: string[] = [];
  const w = (n: TreeNode, depth: number): void => {
    const len = n.length === null ? '' : ` (${num(n.length)})`;
    lines.push(`${'  '.repeat(depth)}${n.children.length ? '+' : '-'} ${n.name ?? ''}${len}`.replace(/ +$/, ''));
    n.children.forEach((c) => w(c, depth + 1));
  };
  w(root, 0);
  return lines.join('\n');
}
