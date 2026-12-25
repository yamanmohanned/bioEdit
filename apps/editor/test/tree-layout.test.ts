import { describe, expect, it } from 'vitest';
import type { TreeView } from '@seqstudio/contracts';
import { layoutTree, niceLength } from '../src/tree-layout';

const leaf = (name: string, length: number): TreeView => ({ name, length, children: [] });

describe('tree layout', () => {
  const t: TreeView = { name: null, length: null, children: [{ name: null, length: 0.1, children: [leaf('a', 0.2), leaf('b', 0.3)] }, leaf('c', 0.6)] };
  it('puts leaves in rows in the given order, distances from the root along x, inner nodes at the middle of their children', () => {
    const l = layoutTree(t);
    const by = (n: string) => l.nodes.find((x) => x.name === n)!;
    expect([by('a').y, by('b').y, by('c').y]).toEqual([0, 1, 2]);
    expect(by('a').x).toBeCloseTo(0.3, 12);
    expect(by('b').x).toBeCloseTo(0.4, 12);
    expect(by('c').x).toBeCloseTo(0.6, 12);
    expect(l.leaves).toBe(3);
    expect(l.depth).toBeCloseTo(0.6, 12);
    const inner = l.nodes[1]!;
    expect(inner.y).toBeCloseTo(0.5, 12);
    expect(l.nodes[0]!.y).toBeCloseTo((0.5 + 2) / 2, 12);
    expect(l.nodes.map((n) => n.parent)).toEqual([null, 0, 1, 1, 0]);
  });
  it('draws a negative branch with zero length and counts it', () => {
    const l = layoutTree({ name: null, length: null, children: [leaf('a', -0.1), leaf('b', 0.2)] });
    expect(l.negative).toBe(1);
    expect(l.nodes.find((n) => n.name === 'a')!.x).toBe(0);
    expect(l.nodes.find((n) => n.name === 'a')!.length).toBe(-0.1); // the computed value is kept
  });
  it('falls back to the number of branches when every length is zero', () => {
    const l = layoutTree({ name: null, length: null, children: [leaf('a', 0), { name: null, length: 0, children: [leaf('b', 0), leaf('c', 0)] }] });
    expect(l.topologyOnly).toBe(true);
    expect(l.nodes.find((n) => n.name === 'b')!.x).toBe(2);
    expect(l.depth).toBe(2);
  });
  it('a single leaf is one row', () => {
    const l = layoutTree(leaf('only', 0));
    expect(l.leaves).toBe(1);
    expect(l.topologyOnly).toBe(false);
  });
  it('scale bars are round numbers that fit', () => {
    expect(niceLength(0.23)).toBe(0.2);
    expect(niceLength(0.05)).toBe(0.05);
    expect(niceLength(0.9)).toBe(0.5);
    expect(niceLength(1)).toBe(1);
    expect(niceLength(0)).toBeNull();
    expect(niceLength(Number.NaN)).toBeNull();
  });
});
