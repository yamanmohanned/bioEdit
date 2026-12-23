/**
 * Operations on a finished tree: rooting it and comparing it with another tree.
 *
 * A tree from neighbour joining or from a maximum-likelihood program has no root: it is a set of splits of the leaves, drawn with
 * a three-way split at the top. Putting a root on it is a claim that is not in the data. Two ways are offered and both say what
 * they assume:
 *   - an OUTGROUP chosen by the person: the root is put on the single branch that separates the outgroup from all other leaves, in the
 *     middle of that branch (the two halves get half of its length each). The outgroup has to be one clade of the tree;
 *   - the MIDPOINT of the longest path between two leaves. This assumes the rates of change were about equal along the lineages
 *     (a molecular clock); it is an assumption of the method, not something the alignment shows.
 * Support values belong to splits, not to nodes, so they stay with their branch when the root moves; the two halves of the branch
 * that holds the root both carry the support of the split.
 *
 * Robinson-Foulds distance (Robinson and Foulds 1981): the number of splits that are in one tree and not in the other. Trees are
 * compared as unrooted trees (the root is ignored) and must have the same leaves.
 */
import { DomainError } from '../errors.js';
import type { TreeNode } from './tree.js';
import { splitsOf } from './phylo.js';

interface UEdge { a: number; b: number; length: number | null; support: number | null }
interface UGraph { names: (string | null)[]; leaf: boolean[]; edges: UEdge[]; adj: number[][]; notes: string[] }

const sumLength = (x: number | null, y: number | null): number | null => (x === null || y === null ? null : x + y);

/** The tree as an unrooted graph: a root with two children is not a node of an unrooted tree, its two branches become one. */
function toGraph(root: TreeNode): UGraph {
  const g: UGraph = { names: [], leaf: [], edges: [], adj: [], notes: [] };
  const add = (n: TreeNode): number => {
    g.names.push(n.name); g.leaf.push(n.children.length === 0); g.adj.push([]);
    return g.names.length - 1;
  };
  const link = (a: number, b: number, length: number | null, support: number | null): void => {
    g.edges.push({ a, b, length, support });
    (g.adj[a] as number[]).push(g.edges.length - 1);
    (g.adj[b] as number[]).push(g.edges.length - 1);
  };
  const supportOf = (n: TreeNode): number | null => (n.children.length > 0 && n.support !== undefined && n.support !== null ? n.support : null);
  const walk = (n: TreeNode, parent: number | null): number => {
    const id = add(n);
    if (parent !== null) link(parent, id, n.length, supportOf(n));
    for (const c of n.children) walk(c, id);
    return id;
  };
  if (root.children.length === 2) {
    const [c0, c1] = root.children as [TreeNode, TreeNode];
    const a = walk(c0, null);
    const b = walk(c1, null);
    const s0 = supportOf(c0), s1 = supportOf(c1);
    if (s0 !== null && s1 !== null && s0 !== s1) g.notes.push(`The two branches at the old root had different support values (${s0} and ${s1}); ${s0} was kept for the joined branch.`);
    link(a, b, sumLength(c0.length, c1.length), s0 ?? s1);
  } else {
    walk(root, null);
  }
  return g;
}

/** The tree as it is drawn from a chosen starting point: `from` is the node reached through `via`, or the root itself. */
function build(g: UGraph, node: number, via: number | null, length: number | null, support: number | null): TreeNode {
  const out: TreeNode = { name: g.names[node] as string | null, length, children: [] };
  if (!g.leaf[node] && support !== null) out.support = support;
  for (const ei of g.adj[node] as number[]) {
    if (ei === via) continue;
    const e = g.edges[ei] as UEdge;
    const other = e.a === node ? e.b : e.a;
    out.children.push(build(g, other, ei, e.length, e.support));
  }
  return out;
}

/** A root placed on edge `ei`: the two halves get `la` (towards the `a` end) and `lb`. */
function rootOnEdge(g: UGraph, ei: number, la: number | null, lb: number | null, first: 'a' | 'b'): TreeNode {
  const e = g.edges[ei] as UEdge;
  const ca = build(g, e.a, ei, la, e.support);
  const cb = build(g, e.b, ei, lb, e.support);
  return { name: null, length: null, children: first === 'a' ? [ca, cb] : [cb, ca] };
}

export interface Rooted { root: TreeNode; notes: string[] }

/** Number of leaves of the graph. */
function leafCount(g: UGraph): number {
  return g.leaf.filter(Boolean).length;
}

/**
 * Roots the tree on the branch that separates `outgroup` from every other leaf. The outgroup must be one or more leaves of the
 * tree, must be one clade of it (some single branch has exactly these leaves on one side) and must leave at least two leaves on the
 * other side. The branch is cut in the middle.
 */
export function rootAtOutgroup(root: TreeNode, outgroup: readonly string[]): Rooted {
  const g = toGraph(root);
  const n = leafCount(g);
  if (n < 3) throw new DomainError('OUT_OF_RANGE', 'A tree needs at least three leaves to be rooted.');
  const byName = new Map<string, number>();
  g.names.forEach((name, i) => { if (g.leaf[i] && name !== null) byName.set(name, i); });
  const chosen = new Set<number>();
  for (const name of outgroup) {
    const i = byName.get(name);
    if (i === undefined) throw new DomainError('INVARIANT', `“${name}” is not a leaf of this tree.`);
    if (chosen.has(i)) throw new DomainError('INVARIANT', `“${name}” was chosen twice.`);
    chosen.add(i);
  }
  if (chosen.size === 0) throw new DomainError('OUT_OF_RANGE', 'Choose at least one leaf as the outgroup.');
  if (n - chosen.size < 2) throw new DomainError('OUT_OF_RANGE', 'The outgroup must leave at least two leaves on the other side.');

  // count, for every edge seen from node 0, the leaves below it and how many of them are in the outgroup
  const total = new Array<number>(g.edges.length).fill(0);
  const inside = new Array<number>(g.edges.length).fill(0);
  const below = new Array<number>(g.edges.length).fill(-1); // the node of the edge that is farther from node 0
  const count = (node: number, via: number | null): [number, number] => {
    let t = g.leaf[node] ? 1 : 0, s = chosen.has(node) ? 1 : 0;
    for (const ei of g.adj[node] as number[]) {
      if (ei === via) continue;
      const e = g.edges[ei] as UEdge;
      const other = e.a === node ? e.b : e.a;
      const [ct, cs] = count(other, ei);
      total[ei] = ct; inside[ei] = cs; below[ei] = other;
      t += ct; s += cs;
    }
    return [t, s];
  };
  count(0, null);
  let found = -1;
  let outgroupBelow = true;
  for (let ei = 0; ei < g.edges.length; ei++) {
    if (inside[ei] === chosen.size && total[ei] === chosen.size) { found = ei; outgroupBelow = true; break; }
    if (inside[ei] === 0 && total[ei] === n - chosen.size) { found = ei; outgroupBelow = false; break; }
  }
  if (found < 0) {
    throw new DomainError('INVARIANT', 'These leaves are not one clade of this tree: no single branch separates them from all the other leaves.');
  }
  const e = g.edges[found] as UEdge;
  const half = e.length === null ? null : e.length / 2;
  const outgroupEnd: 'a' | 'b' = (below[found] === e.b) === outgroupBelow ? 'b' : 'a';
  const out = rootOnEdge(g, found, half, half, outgroupEnd);
  return { root: out, notes: g.notes };
}

/** Distances from `start` to every node along the branches, and the way back. */
function sweep(g: UGraph, start: number): { dist: number[]; via: (number | null)[] } {
  const dist = new Array<number>(g.names.length).fill(-1);
  const via = new Array<number | null>(g.names.length).fill(null);
  dist[start] = 0;
  const stack = [start];
  while (stack.length > 0) {
    const node = stack.pop() as number;
    for (const ei of g.adj[node] as number[]) {
      const e = g.edges[ei] as UEdge;
      const other = e.a === node ? e.b : e.a;
      if (dist[other] !== -1) continue;
      dist[other] = (dist[node] as number) + (e.length as number);
      via[other] = ei;
      stack.push(other);
    }
  }
  return { dist, via };
}

/**
 * Roots the tree at the midpoint of the longest path between two leaves. Needs branch lengths, none of them negative, and some
 * length above zero. All longest paths of a tree with non-negative lengths cross the same point, so the answer does not depend on
 * which pair of leaves is found first. The root is a node of the tree when the midpoint falls on one.
 */
export function rootAtMidpoint(root: TreeNode): Rooted & { diameter: number; between: [string, string] } {
  const g = toGraph(root);
  const n = leafCount(g);
  if (n < 3) throw new DomainError('OUT_OF_RANGE', 'A tree needs at least three leaves to be rooted.');
  if (g.edges.some((e) => e.length === null)) throw new DomainError('UNSUPPORTED', 'The midpoint is found from the branch lengths, and this tree has none.');
  if (g.edges.some((e) => (e.length as number) < 0)) throw new DomainError('UNSUPPORTED', 'This tree has a negative branch length (it can happen with neighbour joining), so its longest path is not defined.');
  const leafIds = g.leaf.map((l, i) => (l ? i : -1)).filter((i) => i >= 0);
  const far = (s: { dist: number[] }): number => leafIds.reduce((best, i) => ((s.dist[i] as number) > (s.dist[best] as number) ? i : best), leafIds[0] as number);
  const s0 = sweep(g, leafIds[0] as number);
  const u = far(s0);
  const su = sweep(g, u);
  const v = far(su);
  const diameter = su.dist[v] as number;
  if (!(diameter > 0)) throw new DomainError('UNSUPPORTED', 'Every branch of this tree has length 0, so it has no midpoint.');
  const between: [string, string] = [g.names[u] as string, g.names[v] as string];
  // walk from v back to u along the path until the distance from u drops to half the diameter
  const half = diameter / 2;
  const eps = 1e-12 * diameter;
  let node = v;
  for (;;) {
    const ei = su.via[node] as number;
    const e = g.edges[ei] as UEdge;
    const prev = e.a === node ? e.b : e.a;
    const dPrev = su.dist[prev] as number;
    const dNode = su.dist[node] as number;
    if (Math.abs(dNode - half) <= eps) return { root: nodeAsRoot(g, node), notes: g.notes, diameter, between };
    if (dPrev < half - eps) {
      // the midpoint is inside this edge: `half - dPrev` from `prev`, `dNode - half` from `node`
      const towardsPrev = half - dPrev;
      const towardsNode = dNode - half;
      const prevIsA = e.a === prev;
      return { root: rootOnEdge(g, ei, prevIsA ? towardsPrev : towardsNode, prevIsA ? towardsNode : towardsPrev, prevIsA ? 'a' : 'b'), notes: g.notes, diameter, between };
    }
    if (Math.abs(dPrev - half) <= eps) return { root: nodeAsRoot(g, prev), notes: g.notes, diameter, between };
    node = prev;
  }
}

function nodeAsRoot(g: UGraph, node: number): TreeNode {
  const r = build(g, node, null, null, null);
  return r;
}

// ---------------------------------------------------------------------------------------------------------------- comparison

export interface TreeComparison {
  /** The leaves both trees have, sorted. */
  leaves: string[];
  splitsA: number;
  splitsB: number;
  /** Splits in both trees, in one tree only. Each split is written as the leaves of its side that does not hold the first leaf. */
  shared: string[][];
  onlyA: string[][];
  onlyB: string[][];
  /** Robinson-Foulds distance: splits in only one of the two trees. */
  rf: number;
  /** The most it could be for these trees: every split of both trees in only one of them. */
  maxRf: number;
  /** rf / maxRf, or null when neither tree has a split. */
  normalised: number | null;
}

/** Leaf names of a tree, refusing a tree that names a leaf twice (a split would not be defined). */
function leafNames(root: TreeNode): string[] {
  const out: string[] = [];
  const walk = (n: TreeNode): void => { if (n.children.length === 0) out.push(n.name as string); else n.children.forEach(walk); };
  walk(root);
  return out;
}

export function compareTrees(a: TreeNode, b: TreeNode): TreeComparison {
  const la = leafNames(a), lb = leafNames(b);
  if (new Set(la).size !== la.length || new Set(lb).size !== lb.length) throw new DomainError('INVARIANT', 'A tree names the same leaf twice, so its splits are not defined.');
  const sa = new Set(la), sb = new Set(lb);
  const onlyInA = la.filter((x) => !sb.has(x)), onlyInB = lb.filter((x) => !sa.has(x));
  if (onlyInA.length > 0 || onlyInB.length > 0) {
    const show = (xs: string[]) => `${xs.slice(0, 5).map((x) => `“${x}”`).join(', ')}${xs.length > 5 ? `, and ${xs.length - 5} more` : ''}`;
    const parts: string[] = [];
    if (onlyInA.length > 0) parts.push(`only the first tree has ${show(onlyInA)}`);
    if (onlyInB.length > 0) parts.push(`only the second tree has ${show(onlyInB)}`);
    throw new DomainError('INVARIANT', `The trees do not have the same leaves: ${parts.join('; ')}.`);
  }
  const labels = [...la].sort();
  const ma = splitsOf(a, labels), mb = splitsOf(b, labels);
  const names = (key: string): string[] => key.split(',').map((i) => labels[Number(i)] as string);
  const shared: string[][] = [], onlyA: string[][] = [], onlyB: string[][] = [];
  for (const k of ma.keys()) (mb.has(k) ? shared : onlyA).push(names(k));
  for (const k of mb.keys()) if (!ma.has(k)) onlyB.push(names(k));
  const rf = onlyA.length + onlyB.length;
  const maxRf = ma.size + mb.size;
  return { leaves: labels, splitsA: ma.size, splitsB: mb.size, shared, onlyA, onlyB, rf, maxRf, normalised: maxRf === 0 ? null : rf / maxRf };
}
