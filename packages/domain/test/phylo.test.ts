/**
 * Evolutionary distances, bootstrap support and Newick reading. The oracle file was written by oracle/phylo_oracle.py, which
 * computes the distances itself (not with the program's formulas), builds neighbour-joining trees with Biopython, UPGMA merges with
 * scipy, repeats the bootstrap from the same mulberry32 random numbers, and reads a set of Newick strings with Biopython.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  applySupport, bootstrap, buildTree, distanceOf, distances, mulberry32, neighborJoining, parseNewick, resample, siteTable, splitsOf, toNewick, upgma,
  type DistanceModel, type TreeNode,
} from '../src/index';

interface ONode { name: string | null; length: number | null; children: ONode[] }
interface OEntry { d: number[][] | null; columns: number; nj?: ONode; upgma?: { leaves: number[]; height: number }[] }
interface OCase { mol: 'nuc' | 'prot'; names: string[]; rows: string[]; models: Record<string, OEntry> }
interface OBoot { mol: 'nuc' | 'prot'; names: string[]; rows: string[]; model: DistanceModel; deletion: 'pairwise' | 'complete'; seed: number; replicates: number; valid: number; failed: number; support: Record<string, number>; replicates_detail: ({ splits: string[]; unstable: boolean } | null)[] }
interface ONewick { text: string; error?: string; tree?: { name: string | null; inner: string | null; length: number | null; support: number | null; children: ONewick['tree'][] } }
const oracle = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'oracle', 'phylo_oracle.json'), 'utf8')) as { cases: OCase[]; bootstrap: OBoot[]; newick: ONewick[] };
const molecule = (m: 'nuc' | 'prot') => (m === 'nuc' ? 'nucleotide' as const : 'protein' as const);

function sameTree(a: TreeNode, b: ONode, path = 'root'): void {
  expect(a.name, path).toBe(b.name);
  if (b.length === null || a.length === null) expect(a.length === null || Math.abs(a.length) < 1e-12 || b.length === 0, `${path} length`).toBe(true);
  else expect(Math.abs(a.length - b.length), `${path} length`).toBeLessThan(1e-9);
  expect(a.children.length, `${path} children`).toBe(b.children.length);
  a.children.forEach((c, i) => sameTree(c, b.children[i] as ONode, `${path}/${i}`));
}

describe('distance models against an independent computation', () => {
  it('gives the same distances, or none, for 220 combinations of alignment, model and deletion', () => {
    let defined = 0, none = 0;
    for (const c of oracle.cases) {
      for (const [key, e] of Object.entries(c.models)) {
        const [model, deletion] = key.split('/') as [DistanceModel, 'pairwise' | 'complete'];
        const t = siteTable(c.rows, molecule(c.mol), deletion);
        expect(t.columns.length, key).toBe(e.columns);
        const m = distances(t, t.columns, model);
        if (e.d === null) { expect(m.undefinedPair, `${key} should have an undefined pair`).not.toBeNull(); none++; continue; }
        expect(m.undefinedPair, key).toBeNull();
        defined++;
        m.d.forEach((row, i) => row.forEach((v, j) => expect(Math.abs(v - (e.d as number[][])[i]![j]!), `${key} [${i}][${j}]`).toBeLessThan(1e-9)));
      }
    }
    expect(defined).toBeGreaterThan(150);
    expect(none).toBeGreaterThan(5); // saturated or empty pairs are part of the test, not avoided
  });

  it('builds the same neighbour-joining tree as Biopython and the same UPGMA merges as scipy from those distances', () => {
    let trees = 0;
    for (const c of oracle.cases) {
      for (const [key, e] of Object.entries(c.models)) {
        if (!e.nj || !e.d) continue;
        const nj = neighborJoining(c.names, e.d);
        sameTree(nj, e.nj, key);
        const flat = e.d.flatMap((row, i) => row.slice(0, i));
        if (new Set(flat.map((v) => v.toFixed(12))).size !== flat.length) continue; // equal distances: scipy and this program may merge the equal pairs in a different order
        const u = upgma(c.names, e.d);
        const merges: { leaves: number[]; height: number }[] = [];
        const idx = new Map(c.names.map((n, i) => [n, i] as const));
        const walk = (n: TreeNode, h: number): number[] => {
          if (!n.children.length) return [idx.get(n.name as string) as number];
          const ls = n.children.flatMap((k) => walk(k, h));
          return ls;
        };
        const height = (n: TreeNode): number => (n.children.length === 0 ? 0 : (n.children[0] as TreeNode).length! + height(n.children[0] as TreeNode));
        const visit = (n: TreeNode): void => { if (n.children.length) { merges.push({ leaves: walk(n, 0).sort((a, b) => a - b), height: height(n) }); n.children.forEach(visit); } };
        visit(u);
        for (const m of e.upgma ?? []) {
          const mine = merges.find((x) => x.leaves.join() === m.leaves.join());
          expect(mine, `${key} cluster ${m.leaves}`).toBeDefined();
          expect(Math.abs((mine as { height: number }).height - m.height), `${key} height`).toBeLessThan(1e-9);
        }
        trees++;
      }
    }
    expect(trees).toBeGreaterThan(50);
  });

  it('matches values worked out by hand', () => {
    const c = (different: number, ts: number, compared = 10) => ({ compared, different, transitions: ts, transversions: different - ts });
    const v = (r: ReturnType<typeof distanceOf>) => ('d' in r ? r.d : r.reason);
    expect(v(distanceOf(c(1, 1), 'p'))).toBeCloseTo(0.1, 12);
    expect(v(distanceOf(c(1, 1), 'jc'))).toBeCloseTo(-0.75 * Math.log(1 - 0.4 / 3), 12); // 0.107326
    expect(v(distanceOf(c(1, 1), 'jc')) as number).toBeCloseTo(0.1073256, 6);
    expect(v(distanceOf(c(1, 1), 'k2p')) as number).toBeCloseTo(-0.5 * Math.log(0.8), 12); // one transition: P = 0.1, Q = 0
    expect(v(distanceOf(c(1, 0), 'k2p')) as number).toBeCloseTo(-0.5 * Math.log(0.9) - 0.25 * Math.log(0.8), 12); // one transversion
    expect(v(distanceOf(c(1, 0), 'poisson')) as number).toBeCloseTo(-Math.log(0.9), 12);
    // saturation and empty comparisons have no distance, and say why
    expect(v(distanceOf(c(8, 4, 10), 'jc'))).toMatch(/too many for the Jukes-Cantor/);
    expect(v(distanceOf(c(10, 5, 10), 'poisson'))).toMatch(/every compared site/);
    expect(v(distanceOf(c(0, 0, 0), 'p'))).toMatch(/no site where both rows/);
    expect(v(distanceOf(c(5, 5, 10), 'k2p'))).toMatch(/Kimura/); // half the sites changed by transitions: 1 - 2P - Q = 0
  });

  it('uses only unambiguous residues, treats U as T and ignores case, and refuses a model for the wrong molecule', () => {
    const t = siteTable(['ACGTACGT', 'acgtNCGU', 'ACG-ACGT'], 'nucleotide', 'pairwise');
    expect(distances(t, t.columns, 'p').compared[0]).toEqual([0, 7, 7]); // N in row 2 and the gap in row 3 leave the pair out at that site
    expect(distances(t, t.columns, 'p').d[0]![1]).toBe(0); // U equals T, lower case equals upper case
    const complete = siteTable(['ACGTACGT', 'acgtNCGU', 'ACG-ACGT'], 'nucleotide', 'complete');
    expect(complete.columns).toEqual([0, 1, 2, 5, 6, 7]);
    expect(() => distances(t, t.columns, 'poisson')).toThrow(/does not apply/);
    const p = siteTable(['ACDEF', 'ACDXF'], 'protein', 'pairwise');
    expect(() => distances(p, p.columns, 'k2p')).toThrow(/does not apply/);
    expect(distances(p, p.columns, 'p').compared[0]![1]).toBe(4);
  });
});

describe('bootstrap', () => {
  it('draws the same columns and builds the same trees as the independent repetition, replicate by replicate (8 alignments x 60 replicates)', async () => {
    let compared = 0, unstable = 0, total = 0;
    for (const b of oracle.bootstrap) {
      const t = siteTable(b.rows, molecule(b.mol), b.deletion);
      const ref = neighborJoining(b.names, distances(t, t.columns, b.model).d);
      const g = mulberry32(b.seed);
      const mine = new Map<string, number>([...splitsOf(ref, b.names).keys()].map((k) => [k, 0] as const));
      b.replicates_detail.forEach((o, r) => {
        total++;
        const m = distances(t, resample(g, t.columns), b.model);
        if (o === null) { expect(m.undefinedPair, `replicate ${r} should have no distance`).not.toBeNull(); return; }
        expect(m.undefinedPair, `replicate ${r}`).toBeNull();
        const s = [...splitsOf(neighborJoining(b.names, m.d), b.names).keys()].sort();
        for (const k of s) if (mine.has(k)) mine.set(k, (mine.get(k) as number) + 1);
        if (o.unstable) { unstable++; return; }
        expect(s, `replicate ${r} of seed ${b.seed}`).toEqual([...o.splits].sort());
        compared++;
      });
      // the program's own bootstrap gives the counts of that loop
      const r = await bootstrap(t, b.model, 'nj', b.names, ref, b.replicates, b.seed);
      expect(Object.fromEntries(r.support)).toEqual(Object.fromEntries(mine));
      expect({ valid: r.valid, failed: r.failed }).toEqual({ valid: b.valid, failed: b.failed });
    }
    // replicates whose tree a last-digit change can alter (ties) are not compared, and they are the minority
    expect(compared).toBeGreaterThan(0.5 * total);
    expect(unstable + compared + oracle.bootstrap.reduce((s, b) => s + b.failed, 0)).toBe(total);
  });

  it('is the same for the same seed, different for another, and writes percentages on the inner nodes', async () => {
    const rows = ['ACGTACGTACGTACGTACGTAAGT', 'ACGTACGTACGTACGTACGTAAGA', 'ACGTACGAACGTACCTACGTAAGT', 'ACGAACGAACGTTCCTACGTAAGT', 'TCGAACGAACGTTCCTACGAAAGT'];
    const names = ['a', 'b', 'c', 'd', 'e'];
    const t = siteTable(rows, 'nucleotide', 'pairwise');
    const ref = neighborJoining(names, distances(t, t.columns, 'jc').d);
    const a = await bootstrap(t, 'jc', 'nj', names, ref, 40, 7);
    const b = await bootstrap(t, 'jc', 'nj', names, ref, 40, 7);
    const c = await bootstrap(t, 'jc', 'nj', names, ref, 40, 8);
    expect([...a.support]).toEqual([...b.support]);
    expect(a.valid + a.failed).toBe(40);
    expect([...resample(mulberry32(7), t.columns)]).not.toEqual([...resample(mulberry32(8), t.columns)]);
    expect(c.valid + c.failed).toBe(40);
    const n = applySupport(ref, names, a);
    expect(n).toBe(a.support.size);
    expect(toNewick(ref)).toMatch(/\)\d+(\.\d)?:/);
    // the generator is fixed: these first values must never change, or old seeds would mean something new
    const g = mulberry32(1);
    expect([g(), g(), g()].map((x) => x.toFixed(6))).toEqual(['0.627074', '0.002736', '0.527447']);
  });

  it('counts a replicate in which a distance does not exist as failed and leaves it out of the share', async () => {
    // two rows are identical except for one column, so a resample without that column makes their distance 0 (fine); rows that share no
    // residue anywhere cannot be compared at all under complete deletion of a gapped column: here every replicate fails
    const rows = ['AC--', '--GT', 'ACGT'];
    const t = siteTable(rows, 'nucleotide', 'pairwise');
    const ref = buildTree('nj', ['a', 'b', 'c'], [[0, 1, 0.5], [1, 0, 0.5], [0.5, 0.5, 0]]);
    const r = await bootstrap(t, 'p', 'nj', ['a', 'b', 'c'], ref, 20, 3);
    expect(r.valid + r.failed).toBe(20);
    expect(r.failed).toBeGreaterThan(0);
  });
});

describe('splits', () => {
  it('lists a split once, on the side without the first leaf, and leaves out the ones that cut off a single leaf (also under a rooted tree)', () => {
    const rooted = parseNewick('(((a,b),(c,d)),e);')[0]!.root; // UPGMA-style: the root's child {a,b,c,d} cuts off only e
    expect([...splitsOf(rooted, ['a', 'b', 'c', 'd', 'e']).keys()].sort()).toEqual(['2,3', '2,3,4']); // not '1,2,3,4' (= a,b,c,d | e)
    const six = parseNewick('((a,b),(c,(d,e)),f);')[0]!.root;
    expect([...splitsOf(six, ['a', 'b', 'c', 'd', 'e', 'f']).keys()].sort()).toEqual(['2,3,4', '2,3,4,5', '3,4']);
  });
});

describe('Newick reading', () => {
  it('reads the strings Biopython reads as the same trees (names, lengths, support, shape)', () => {
    let n = 0;
    const same = (a: TreeNode, b: NonNullable<ONewick['tree']>, path: string): void => {
      if (b.children.length === 0) expect(a.name, path).toBe(b.name);
      else { expect(a.name, `${path} inner name`).toBe(b.inner); expect(a.support ?? null, `${path} support`).toBe(b.support); }
      expect(a.length, `${path} length`).toBe(b.length);
      expect(a.children.length, path).toBe(b.children.length);
      a.children.forEach((c, i) => same(c, b.children[i] as NonNullable<ONewick['tree']>, `${path}/${i}`));
    };
    for (const o of oracle.newick) {
      if (!o.tree) continue;
      const [t] = parseNewick(o.text);
      same((t as { root: TreeNode }).root, o.tree, o.text);
      n++;
    }
    expect(n).toBeGreaterThanOrEqual(7);
  });

  it('keeps comments out, quotes in, negative lengths as they are, and several trees in order', () => {
    const [a] = parseNewick("(A[&note]:0.1,'B c':-0.2 [x [nested] y],(C,D)90:1e-2); ");
    expect(a!.leaves).toEqual(['A', 'B c', 'C', 'D']);
    expect(a!.negativeLengths).toBe(1);
    expect(a!.hasSupport).toBe(true);
    expect(a!.polytomies).toBe(1);
    expect(a!.root.children[2]!.support).toBe(90);
    expect(a!.root.children[2]!.length).toBe(0.01);
    const two = parseNewick('(A,B);\n(C,(D,E));');
    expect(two.map((t) => t.leaves)).toEqual([['A', 'B'], ['C', 'D', 'E']]);
    expect(two[1]!.hasLengths).toBe(false);
    // writing and reading again gives the same tree
    const text = toNewick(parseNewick("('x y':0.5,('it''s':1,z:2)80:3,w:4);")[0]!.root);
    expect(parseNewick(text)[0]!.leaves).toEqual(['x y', "it's", 'z', 'w']);
    expect(toNewick(parseNewick(text)[0]!.root)).toBe(text);
  });

  it('refuses text that is not a tree, naming the place', () => {
    const bad: [string, RegExp][] = [
      ['', /holds no tree/],
      ['(A,B)', /does not end with ";"/],
      ['(A,B;', /expected "," or "\)"/],
      ['((A,B);', /found ";"/],
      ['((A,B)', /never closed/],
      ['(A,B));', /expected ";"/],
      ['(A,,B);', /a leaf has no name/],
      ['(A:x,B);', /"x" is not a branch length/],
      ['(A:,B);', /branch length is missing/],
      ['(A,A);', /used twice/],
      ['(A);', /single child/],
      ['A;', /at least two leaves/],
      ["('A,B);", /not closed/],
      ['(A[x,B);', /comment is not closed/],
      ['(A,B);junk', /expected ";"|has no name|does not end/],
      ['(A:1e999,B);', /finite/],
    ];
    for (const [text, re] of bad) expect(() => parseNewick(text), JSON.stringify(text)).toThrow(re);
    expect(() => parseNewick('(A,\n  B,,C);')).toThrow(/line 2, column 5/);
  });
});
