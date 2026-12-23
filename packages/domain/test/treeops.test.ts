/**
 * Rooting and comparing trees (Milestone 3, D2). The oracle file was written by oracle/treeops_oracle.py from random trees:
 *   - outgroup rooting by Biopython Phylo (`root_with_outgroup`) and dendropy (`reroot_at_edge`), the two halves of the cut branch
 *     set to half its length on both (the convention is the program's; the tools are the oracle for everything else);
 *   - midpoint rooting by Biopython (`root_at_midpoint`) and dendropy (`reroot_at_midpoint`). The two tools do NOT agree on every
 *     tree: each is wrong on some (Biopython leaves a branch at the root too long, so the tree gets longer; dendropy puts the root
 *     off the centre when the midpoint falls exactly on a node). So the tests decide by the definition (branch lengths add up to the
 *     same total, no leaf is farther from the root than half the longest path, and the longest path is the one measured before
 *     rooting) and compare the program with every tool that satisfies it;
 *   - Robinson-Foulds by dendropy (`symmetric_difference`) and splits counted again from Biopython's reading of the trees.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compareTrees, parseNewick, rootAtMidpoint, rootAtOutgroup, toNewick } from '../src/index';
import type { TreeNode } from '../src/index';

interface Rooted { clades: Record<string, number>; rootChildren: number }
interface OGCase { newick: string; outgroup: string[]; length: number; bio: Rooted; dendropy: Rooted; splitSupport: Record<string, number> }
interface MPCase { newick: string; diameter: number; bio: Rooted; dendropy: Rooted }
interface RFCase { a: string; b: string; dendropyRf: number; bioSplitsA: number; bioSplitsB: number; bioShared: number; bioRf: number; sharedSplits: string[][]; onlyA: string[][]; onlyB: string[][] }
const oracle = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'oracle', 'treeops_oracle.json'), 'utf8')) as {
  biopython: string; dendropy: string; cases: { outgroup: OGCase[]; midpoint: MPCase[]; rf: RFCase[] };
};
const tree = (nw: string): TreeNode => (parseNewick(nw)[0] as ReturnType<typeof parseNewick>[number]).root;

const leavesOf = (n: TreeNode): string[] => (n.children.length ? n.children.flatMap(leavesOf) : [n.name as string]);
const keyOf = (n: TreeNode): string => leavesOf(n).sort().join('|');
/** Every node but the root: leaves below it (sorted, joined) -> branch length, and support when it has one. */
function clades(root: TreeNode): { map: Map<string, { length: number; support: number | null }>; rootChildren: number } {
  const map = new Map<string, { length: number; support: number | null }>();
  const walk = (n: TreeNode, top: boolean): void => {
    if (!top) map.set(keyOf(n), { length: n.length as number, support: n.children.length && n.support !== undefined ? (n.support as number | null) : null });
    n.children.forEach((c) => walk(c, false));
  };
  walk(root, true);
  return { map, rootChildren: root.children.length };
}
/** Distance from the root to every leaf. */
function depths(root: TreeNode): Map<string, number> {
  const out = new Map<string, number>();
  const walk = (n: TreeNode, d: number): void => { if (n.children.length === 0) out.set(n.name as string, d); else n.children.forEach((c) => walk(c, d + (c.length ?? 0))); };
  walk(root, 0);
  return out;
}
/** Distance between two leaves along the branches. */
function pairDistances(root: TreeNode): Map<string, number> {
  const out = new Map<string, number>();
  const walk = (n: TreeNode): Map<string, number> => {
    if (n.children.length === 0) return new Map([[n.name as string, 0]]);
    const parts = n.children.map((c) => { const m = walk(c); for (const [k, v] of m) m.set(k, v + (c.length ?? 0)); return m; });
    for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
      for (const [a, da] of parts[i] as Map<string, number>) for (const [b, db] of parts[j] as Map<string, number>) out.set(a < b ? `${a}|${b}` : `${b}|${a}`, da + db);
    }
    const all = new Map<string, number>();
    for (const m of parts) for (const [k, v] of m) all.set(k, v);
    return all;
  };
  walk(root);
  return out;
}
const total = (root: TreeNode): number => (root.length ?? 0) + root.children.reduce((s, c) => s + total(c), 0);
const close = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol;

function sameClades(mine: ReturnType<typeof clades>, theirs: Rooted, what: string): void {
  expect(mine.rootChildren, `${what}: children of the root`).toBe(theirs.rootChildren);
  expect([...mine.map.keys()].sort(), `${what}: clades`).toEqual(Object.keys(theirs.clades).sort());
  for (const [k, v] of mine.map) expect(close(v.length, theirs.clades[k] as number), `${what}: length of ${k}: ${v.length} vs ${theirs.clades[k]}`).toBe(true);
}

describe('outgroup rooting', () => {
  it(`equals Biopython and dendropy on ${oracle.cases.outgroup.length} rootings of random trees (every clade and every branch length), and keeps each support with its split`, () => {
    let both = 0;
    for (const c of oracle.cases.outgroup) {
      const r = rootAtOutgroup(tree(c.newick), c.outgroup);
      const mine = clades(r.root);
      sameClades(mine, c.bio, `Biopython ${c.newick} outgroup ${c.outgroup.join(',')}`);
      sameClades(mine, c.dendropy, `dendropy ${c.newick} outgroup ${c.outgroup.join(',')}`);
      both++;
      // the root has two children, the first is the outgroup, and the cut branch was cut in half
      expect(r.root.children).toHaveLength(2);
      expect(keyOf(r.root.children[0] as TreeNode)).toBe([...c.outgroup].sort().join('|'));
      expect(close((r.root.children[0] as TreeNode).length as number, c.length / 2) && close((r.root.children[1] as TreeNode).length as number, c.length / 2)).toBe(true);
      // supports: every inner node (but the root) carries the support of its split as the input gave it
      const all = leavesOf(r.root).sort();
      const first = all[0] as string;
      const walk = (n: TreeNode, top: boolean): void => {
        if (!top && n.children.length > 0) {
          const below = new Set(leavesOf(n));
          const side = below.has(first) ? all.filter((x) => !below.has(x)) : [...below];
          const key = side.sort().join('|');
          const expected = c.splitSupport[key];
          if (expected !== undefined) expect(n.support, `support of ${key}`).toBe(expected);
          else if (below.size <= all.length - 2) expect(n.support ?? null, `no support for ${key}`).toBeNull();
        }
        n.children.forEach((x) => walk(x, false));
      };
      walk(r.root, true);
      // the unrooted tree is the same tree: every distance between two leaves is as before, and so is the total length
      const before = pairDistances(tree(c.newick)), after = pairDistances(r.root);
      for (const [k, v] of before) expect(close(after.get(k) as number, v, 1e-9), `distance ${k}`).toBe(true);
      expect(close(total(r.root), total(tree(c.newick)), 1e-9)).toBe(true);
    }
    expect(both).toBe(oracle.cases.outgroup.length);
    expect(oracle.cases.outgroup.length).toBeGreaterThanOrEqual(200);
  });

  it('puts the root in the middle of the branch, with the outgroup first (hand worked)', () => {
    const t = tree('((a:1,b:2):3,(c:4,d:5):6,e:7);');
    expect(toNewick(rootAtOutgroup(t, ['e']).root)).toBe('(e:3.5,((a:1,b:2):3,(c:4,d:5):6):3.5);');
    expect(toNewick(rootAtOutgroup(t, ['c', 'd']).root)).toBe('((c:4,d:5):3,((a:1,b:2):3,e:7):3);');
    // the same tree seen from the other side: rooting on the complement gives the same rooted tree, written with the other side first
    expect(toNewick(rootAtOutgroup(t, ['a', 'b', 'e']).root)).toBe('(((a:1,b:2):3,e:7):3,(c:4,d:5):3);');
  });

  it('treats the two branches of an old root as one branch of the unrooted tree', () => {
    // root with two children: 3 + 1 = 4 is one branch between (a,b) and (c,d); rooting on it again puts the root in its middle
    const t = tree('((a:1,b:2)90:3,(c:4,d:5)90:1);');
    expect(toNewick(rootAtOutgroup(t, ['a', 'b']).root)).toBe('((a:1,b:2)90:2,(c:4,d:5)90:2);');
    expect(toNewick(rootAtOutgroup(t, ['a']).root)).toBe('(a:0.5,(b:2,(c:4,d:5)90:4):0.5);');
  });

  it('keeps a support with its split when the root moves over it (hand worked)', () => {
    const t = tree('(((a:1,b:1)60:1,c:1)80:1,d:1,e:1);');
    // root on the branch above (a,b): the node that was above it now hangs from the new root and carries 60; the old 80 is untouched
    const r = rootAtOutgroup(t, ['a', 'b']).root;
    expect(toNewick(r)).toBe('((a:1,b:1)60:0.5,((d:1,e:1)80:1,c:1)60:0.5);');
  });

  it('refuses what is not an outgroup, naming why', () => {
    const t = tree('((a:1,b:2):3,(c:4,d:5):6,e:7);');
    const msg = (f: () => unknown): string => { try { f(); } catch (e) { return (e as Error).message; } return ''; };
    expect(msg(() => rootAtOutgroup(t, ['a', 'c']))).toBe('These leaves are not one clade of this tree: no single branch separates them from all the other leaves.');
    expect(msg(() => rootAtOutgroup(t, ['zzz']))).toBe('“zzz” is not a leaf of this tree.');
    expect(msg(() => rootAtOutgroup(t, ['a', 'a']))).toBe('“a” was chosen twice.');
    expect(msg(() => rootAtOutgroup(t, []))).toBe('Choose at least one leaf as the outgroup.');
    expect(msg(() => rootAtOutgroup(t, ['a', 'b', 'c', 'd']))).toBe('The outgroup must leave at least two leaves on the other side.');
    expect(msg(() => rootAtOutgroup(tree('(a:1,b:1);'), ['a']))).toBe('A tree needs at least three leaves to be rooted.');
    expect(msg(() => rootAtOutgroup(t, ['a', 'b', 'c']))).toBe('These leaves are not one clade of this tree: no single branch separates them from all the other leaves.');
  });

  it('rooting on the other side of the same branch gives the same rooted tree', () => {
    let n = 0;
    for (const c of oracle.cases.outgroup.slice(0, 120)) {
      const t = tree(c.newick);
      const all = leavesOf(t).sort();
      const complement = all.filter((x) => !c.outgroup.includes(x));
      if (complement.length < 2 || c.outgroup.length < 2) continue; // both sides of the branch need two leaves to be an outgroup
      const a = clades(rootAtOutgroup(t, c.outgroup).root);
      const b = clades(rootAtOutgroup(t, complement).root);
      expect([...a.map.keys()].sort()).toEqual([...b.map.keys()].sort());
      for (const [k, v] of a.map) expect(close(v.length, (b.map.get(k) as { length: number }).length)).toBe(true);
      n++;
    }
    expect(n).toBeGreaterThan(40);
  });
});

describe('midpoint rooting', () => {
  it('satisfies the definition on every tree and equals every tool that satisfies it', () => {
    let agree = 0, bioWrong = 0, denWrong = 0, contracted = 0;
    for (const c of oracle.cases.midpoint) {
      const t = tree(c.newick);
      const r = rootAtMidpoint(t);
      const half = c.diameter / 2;
      // the definition, worked out here and not by the program
      const d = depths(r.root);
      expect(close(Math.max(...d.values()), half, 1e-9), `deepest leaf ${Math.max(...d.values())} vs half the longest path ${half}`).toBe(true);
      expect(close(total(r.root), total(t), 1e-9)).toBe(true);
      const before = pairDistances(t), after = pairDistances(r.root);
      for (const [k, v] of before) expect(close(after.get(k) as number, v, 1e-9), `distance ${k}`).toBe(true);
      expect(close(r.diameter, c.diameter, 1e-9)).toBe(true);
      const mine = clades(r.root);
      const valid = (x: Rooted): boolean => {
        const sum = Object.values(x.clades).reduce((s, v) => s + v, 0);
        const leafDepth = new Map<string, number>();
        for (const [k, v] of Object.entries(x.clades)) for (const leaf of k.split('|')) leafDepth.set(leaf, (leafDepth.get(leaf) ?? 0) + v);
        return close(sum, total(t), 1e-7) && close(Math.max(...leafDepth.values()), half, 1e-7);
      };
      const bioOk = valid(c.bio), denOk = valid(c.dendropy);
      expect(bioOk || denOk, `at least one tool is right for ${c.newick}`).toBe(true);
      if (denOk) { sameClades(mine, c.dendropy, `dendropy ${c.newick}`); }
      if (bioOk && !denOk) {
        // Biopython right, dendropy wrong: the only such trees are those whose midpoint is a node; Biopython writes the root on a zero-length branch there
        const zeroKeys = Object.entries(c.bio.clades).filter(([, v]) => v === 0).map(([k]) => k);
        expect(zeroKeys.length, `a zero-length branch at the root for ${c.newick}`).toBe(1);
        contracted++;
        expect(mine.rootChildren).toBeGreaterThanOrEqual(3);
        const rest = Object.fromEntries(Object.entries(c.bio.clades).filter(([k]) => k !== zeroKeys[0]));
        expect([...mine.map.keys()].sort()).toEqual(Object.keys(rest).sort());
        for (const [k, v] of mine.map) expect(close(v.length, rest[k] as number), `Biopython (zero branch removed) ${k}`).toBe(true);
      }
      if (bioOk && denOk) { agree++; if (c.bio.rootChildren === mine.rootChildren) sameClades(mine, c.bio, `Biopython ${c.newick}`); }
      if (!bioOk) bioWrong++;
      if (!denOk) denWrong++;
    }
    // the counts are facts about the oracle file: they are written down so that a different file is noticed
    expect({ agree, bioWrong, denWrong, contracted }).toEqual({ agree: 68, bioWrong: 7, denWrong: 5, contracted: 5 });
  });

  it('hand worked: the longest path is d to e (5 + 6 + 7 = 18), so the root is 4 into the 6-long branch', () => {
    const t = tree('((a:1,b:2):3,(c:4,d:5):6,e:7);');
    const r = rootAtMidpoint(t);
    expect(r.diameter).toBe(18);
    expect(r.between.slice().sort()).toEqual(['d', 'e']);
    const m = clades(r.root);
    expect(m.rootChildren).toBe(2);
    expect(m.map.get('c|d')?.length).toBe(4);
    expect(m.map.get('a|b|e')?.length).toBe(2);
  });

  it('a midpoint on a node makes that node the root', () => {
    const r = rootAtMidpoint(tree('((a:1,b:1):1,(c:1,d:1):1,e:2);'));
    expect(toNewick(r.root)).toBe('((a:1,b:1):1,(c:1,d:1):1,e:2);');
    expect(r.diameter).toBe(4);
  });

  it('a binary root is not a node of the unrooted tree: the midpoint is found over the joined branch', () => {
    // (t0:2.6031,(t2:0.6369,t1:0.2073):2.8663): longest path t0 to t2 = 6.1063, midpoint 3.05315 from t0, inside the joined branch
    const r = rootAtMidpoint(tree('(t0:2.6031,(t2:0.6369,t1:0.2073):2.8663);'));
    const m = clades(r.root);
    expect(close(m.map.get('t0')?.length as number, 3.05315)).toBe(true);
    expect(close(m.map.get('t1|t2')?.length as number, 2.41625)).toBe(true);
  });

  it('refuses a tree without lengths, with a negative length, with only zero lengths, or with fewer than three leaves', () => {
    const msg = (nw: string): string => { try { rootAtMidpoint(tree(nw)); } catch (e) { return (e as Error).message; } return ''; };
    expect(msg('((a,b),c,d);')).toBe('The midpoint is found from the branch lengths, and this tree has none.');
    expect(msg('((a:1,b:-0.1):1,c:1,d:1);')).toMatch(/negative branch length/);
    expect(msg('((a:0,b:0):0,c:0,d:0);')).toBe('Every branch of this tree has length 0, so it has no midpoint.');
    expect(msg('(a:1,b:1);')).toBe('A tree needs at least three leaves to be rooted.');
  });

  it('is idempotent: the midpoint of a tree rooted at its midpoint is the same rooted tree', () => {
    for (const c of oracle.cases.midpoint.slice(0, 40)) {
      const once = rootAtMidpoint(tree(c.newick)).root;
      const twice = rootAtMidpoint(once).root;
      const a = clades(once), b = clades(twice);
      expect([...a.map.keys()].sort()).toEqual([...b.map.keys()].sort());
      for (const [k, v] of a.map) expect(close(v.length, (b.map.get(k) as { length: number }).length, 1e-9)).toBe(true);
    }
  });
});

describe('Robinson-Foulds comparison', () => {
  it(`equals dendropy's symmetric difference and the splits counted from Biopython's reading on ${oracle.cases.rf.length} pairs of trees`, () => {
    let identical = 0, zero = 0;
    for (const c of oracle.cases.rf) {
      const r = compareTrees(tree(c.a), tree(c.b));
      expect(r.rf, `${c.a} vs ${c.b}`).toBe(c.dendropyRf);
      expect(r.rf).toBe(c.bioRf);
      expect(r.splitsA).toBe(c.bioSplitsA);
      expect(r.splitsB).toBe(c.bioSplitsB);
      expect(r.shared).toHaveLength(c.bioShared);
      const norm = (xs: string[][]) => xs.map((x) => [...x].sort().join('|')).sort();
      expect(norm(r.shared)).toEqual(norm(c.sharedSplits));
      expect(norm(r.onlyA)).toEqual(norm(c.onlyA));
      expect(norm(r.onlyB)).toEqual(norm(c.onlyB));
      expect(r.maxRf).toBe(c.bioSplitsA + c.bioSplitsB);
      expect(r.normalised).toBe(r.maxRf === 0 ? null : r.rf / r.maxRf);
      if (c.a === c.b) identical++;
      if (r.rf === 0) zero++;
    }
    expect(identical).toBeGreaterThanOrEqual(10);
    expect(zero).toBeGreaterThanOrEqual(identical);
    expect(oracle.cases.rf.some((c) => c.dendropyRf > 0)).toBe(true);
  });

  it('is symmetric, and does not depend on where the trees are rooted', () => {
    for (const c of oracle.cases.rf.slice(0, 40)) {
      const a = tree(c.a), b = tree(c.b);
      const ab = compareTrees(a, b), ba = compareTrees(b, a);
      expect(ab.rf).toBe(ba.rf);
      expect(ab.shared).toHaveLength(ba.shared.length);
      const lv = leavesOf(a).sort();
      // root A at the outgroup made of its first leaf and compare again: nothing changes
      const rooted = rootAtOutgroup(a, [lv[0] as string]).root;
      expect(compareTrees(rooted, b).rf).toBe(ab.rf);
      expect(compareTrees(a, rooted).rf).toBe(0);
    }
  });

  it('hand worked: two five-leaf trees that share one of two splits', () => {
    const r = compareTrees(tree('((a,b),c,(d,e));'), tree('((a,c),b,(d,e));'));
    expect({ rf: r.rf, max: r.maxRf, norm: r.normalised, shared: r.shared, onlyA: r.onlyA, onlyB: r.onlyB, splitsA: r.splitsA, splitsB: r.splitsB }).toEqual({
      rf: 2, max: 4, norm: 0.5, shared: [['d', 'e']], onlyA: [['c', 'd', 'e']], onlyB: [['b', 'd', 'e']], splitsA: 2, splitsB: 2, // each split is written as the side without the first leaf, a
    });
    // a rooted tree and the same tree unrooted are the same tree
    expect(compareTrees(tree('((a,b),(c,(d,e)));'), tree('((a,b),c,(d,e));')).rf).toBe(0);
    // a star and a tree with one split on four leaves
    const star = compareTrees(tree('(a,b,c,d);'), tree('((a,b),c,d);'));
    expect({ rf: star.rf, max: star.maxRf, norm: star.normalised }).toEqual({ rf: 1, max: 1, norm: 1 });
    // no split in either tree: nothing to compare, and no ratio
    const none = compareTrees(tree('(a,b,c);'), tree('(c,a,b);'));
    expect({ rf: none.rf, max: none.maxRf, norm: none.normalised }).toEqual({ rf: 0, max: 0, norm: null });
  });

  it('refuses trees that do not have the same leaves, naming the leaves that differ', () => {
    const msg = (a: string, b: string): string => { try { compareTrees(tree(a), tree(b)); } catch (e) { return (e as Error).message; } return ''; };
    expect(msg('((a,b),c,d);', '((a,b),c,e);')).toBe('The trees do not have the same leaves: only the first tree has “d”; only the second tree has “e”.');
    expect(msg('((a,b),c,d);', '(a,b,c);')).toBe('The trees do not have the same leaves: only the first tree has “d”.');
  });
});
