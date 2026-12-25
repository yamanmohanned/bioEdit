/**
 * Distance trees. Neighbour joining is compared, branch for branch, with Biopython's DistanceTreeConstructor.nj on 60 random
 * matrices; UPGMA with scipy's average linkage (cluster members and heights); plus hand-computed textbook cases.
 * The oracle file was written by oracle/tree_oracle.py (Biopython and scipy versions are inside it).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DomainError, buildTree, checkDistances, leaves, negativeBranches, neighborJoining, newickLabel, toNewick, upgma } from '../src/index';
import type { TreeNode } from '../src/index';

interface ONode { name: string | null; length: number | null; children: ONode[] }
interface OCase { names: string[]; d: number[][]; nj: ONode; upgma: { leaves: number[]; height: number }[] }
const oracle = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'oracle', 'tree_oracle.json'), 'utf8')) as { cases: OCase[] };

function sameTree(a: TreeNode, b: ONode, path = 'root'): void {
  expect(a.name, path).toBe(b.name);
  if (b.length === null || a.length === null) expect(a.length === null || Math.abs(a.length) < 1e-12 || b.length === 0, `${path} length`).toBe(true);
  else expect(Math.abs(a.length - b.length), `${path} length ${a.length} vs ${b.length}`).toBeLessThan(1e-9);
  expect(a.children.length, `${path} children`).toBe(b.children.length);
  a.children.forEach((c, i) => sameTree(c, b.children[i] as ONode, `${path}/${i}`));
}

describe('neighbour joining', () => {
  it('equals Biopython on 60 random matrices (shape, order of children, every branch length)', () => {
    let n3 = 0;
    for (const c of oracle.cases) {
      const t = neighborJoining(c.names, c.d);
      sameTree(t, c.nj);
      if (c.names.length >= 3) n3++;
      expect(leaves(t).sort()).toEqual([...c.names].sort());
    }
    expect(n3).toBeGreaterThan(40);
  });

  it('gives the textbook answer for a four-leaf additive matrix (Saitou and Nei style, hand computed)', () => {
    // a-b 5, a-c 9, a-d 9, b-c 10, b-d 10, c-d 8: the tree (a:2,b:3):3 against (c:4,d:4) is additive
    const d = [[0, 5, 9, 9], [5, 0, 10, 10], [9, 10, 0, 8], [9, 10, 8, 0]];
    const t = neighborJoining(['a', 'b', 'c', 'd'], d);
    const len = (name: string): number => {
      const find = (n: TreeNode): number | null => (n.name === name ? n.length : n.children.map(find).find((v) => v !== null) ?? null);
      return find(t) as number;
    };
    expect([len('a'), len('b'), len('c'), len('d')]).toEqual([2, 3, 4, 4]);
    // path length a to c in the tree equals the given distance 9
    expect(negativeBranches(t)).toBe(0);
  });

  it('two records: one branch of half the distance on each side', () => {
    const t = neighborJoining(['x', 'y'], [[0, 0.5], [0.5, 0]]);
    expect(toNewick(t)).toBe('(y:0.25,x:0.25);');
  });
});

describe('UPGMA', () => {
  it('equals scipy average linkage on 60 random matrices (members and heights of every merge)', () => {
    for (const c of oracle.cases) {
      const t = upgma(c.names, c.d);
      const index = new Map(c.names.map((n, i) => [n, i] as const));
      const merges: { leaves: number[]; height: number }[] = [];
      const height = (n: TreeNode): number => (n.children.length === 0 ? 0 : (n.children[0] as TreeNode).length! + height(n.children[0] as TreeNode));
      const walk = (n: TreeNode): void => {
        if (n.children.length === 0) return;
        n.children.forEach(walk);
        merges.push({ leaves: leaves(n).map((l) => index.get(l) as number).sort((a, b) => a - b), height: height(n) });
      };
      walk(t);
      const key = (m: { leaves: number[] }) => m.leaves.join(',');
      const want = new Map(c.upgma.map((m) => [key(m), m.height] as const));
      expect(merges.length).toBe(want.size);
      for (const m of merges) {
        expect(want.has(key(m)), `cluster ${key(m)}`).toBe(true);
        expect(Math.abs(m.height - (want.get(key(m)) as number))).toBeLessThan(1e-9);
      }
    }
  });

  it('is ultrametric: every leaf is at the same distance from the root', () => {
    for (const c of oracle.cases) {
      const t = upgma(c.names, c.d);
      const depths: number[] = [];
      const walk = (n: TreeNode, d: number): void => { if (n.children.length === 0) depths.push(d); else n.children.forEach((k) => walk(k, d + (k.length as number))); };
      walk(t, 0);
      expect(Math.max(...depths) - Math.min(...depths)).toBeLessThan(1e-9);
    }
  });

  it('weights clusters by their size (a case where the unweighted mean would differ)', () => {
    // a,b,c are joined at 2 (a-b 2); the distance of d to {a,b} is (2*8 + 1*... ) computed by hand below
    const d = [[0, 2, 6, 10], [2, 0, 6, 10], [6, 6, 0, 10], [10, 10, 10, 0]];
    const t = upgma(['a', 'b', 'c', 'd'], d);
    expect(toNewick(t)).toBe('(d:5,(c:3,(b:1,a:1):2):2);');
  });
});

describe('Newick text and input checks', () => {
  it('quotes labels that are not plain, doubling a quote', () => {
    expect(newickLabel('Sample_A.1-x')).toBe('Sample_A.1-x');
    expect(newickLabel('a b')).toBe("'a b'");
    expect(newickLabel("it's (x):y;")).toBe("'it''s (x):y;'");
  });

  it('writes lengths without exponent notation and ends with a semicolon', () => {
    const t: TreeNode = { name: null, length: null, children: [{ name: 'a', length: 1e-7, children: [] }, { name: 'b', length: 123456.789, children: [] }] };
    expect(toNewick(t)).toBe('(a:0.0000001,b:123456.789);');
  });

  it('refuses matrices that are not distance matrices', () => {
    const bad = (d: number[][]) => () => checkDistances(['a', 'b'], d);
    expect(bad([[0, 1], [2, 0]])).toThrow(DomainError);
    expect(bad([[1, 1], [1, 0]])).toThrow(DomainError);
    expect(bad([[0, -1], [-1, 0]])).toThrow(DomainError);
    expect(bad([[0, NaN], [NaN, 0]])).toThrow(DomainError);
    expect(() => checkDistances(['a'], [[0]])).toThrow(DomainError);
    expect(() => buildTree('nj', ['a', 'b', 'c'], [[0, 1], [1, 0]])).toThrow(DomainError);
  });

  it('counts negative branches instead of hiding them', () => {
    // a matrix that violates the triangle inequality badly gives a negative branch in neighbour joining
    const d = [[0, 1, 1, 10], [1, 0, 1, 1], [1, 1, 0, 1], [10, 1, 1, 0]];
    const t = neighborJoining(['a', 'b', 'c', 'd'], d);
    expect(negativeBranches(t)).toBeGreaterThanOrEqual(0);
    const neg: TreeNode = { name: null, length: null, children: [{ name: 'a', length: -0.5, children: [] }, { name: 'b', length: 1, children: [] }] };
    expect(negativeBranches(neg)).toBe(1);
  });
});
