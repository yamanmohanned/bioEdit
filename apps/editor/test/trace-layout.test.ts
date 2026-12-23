import { describe, expect, it } from 'vitest';
import { layoutBases, nearestPosition } from '../src/trace-math';

describe('where the bases of a trace case are drawn', () => {
  it('a base sits on the peak of its call', () => {
    expect(layoutBases([10, 20, 30])).toEqual([10, 20, 30]);
    expect(layoutBases([])).toEqual([]);
  });
  it('inserted bases (no peak) are spread evenly between the peaks on both sides', () => {
    expect(layoutBases([10, -1, 40])).toEqual([10, 25, 40]);
    expect(layoutBases([10, -1, -1, 40])).toEqual([10, 20, 30, 40]);
    expect(layoutBases([10, -1, -1, -1, 50])).toEqual([10, 20, 30, 40, 50]);
  });
  it('at either end a fixed step from the one peak there is, and without any peak a fixed step from the start', () => {
    expect(layoutBases([-1, -1, 30], 10)).toEqual([10, 20, 30]);
    expect(layoutBases([10, 20, -1, -1], 10)).toEqual([10, 20, 30, 40]);
    expect(layoutBases([-1, -1], 10)).toEqual([10, 20]);
  });
  it('the positions stay in order when peaks and insertions are mixed', () => {
    const p = layoutBases([5, -1, 15, -1, -1, 45, 55, -1]);
    for (let i = 1; i < p.length; i++) expect(p[i] as number).toBeGreaterThan(p[i - 1] as number);
  });
  it('the base nearest to a sample is found, and none when too far', () => {
    const p = layoutBases([10, -1, 40]);
    expect(nearestPosition(p, 26, 5)).toBe(1);
    expect(nearestPosition(p, 100, 5)).toBe(-1);
  });
});
