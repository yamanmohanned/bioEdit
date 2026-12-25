import { describe, expect, it } from 'vitest';
import { binMeans, bucketMax, centreOn, clampStart, nearestBase, qualitySummary } from '../src/trace-math';

describe('trace helpers', () => {
  it('summarises quality exactly', () => {
    expect(qualitySummary([])).toBeNull();
    const s = qualitySummary([10, 20, 30, 40])!;
    expect(s.mean).toBe(25);
    expect(s.q20).toBe(0.75);
    expect(s.q30).toBe(0.5);
  });
  it('finds the nearest base within a distance, else none', () => {
    const p = [10, 20, 40];
    expect(nearestBase(p, 21, 5)).toBe(1);
    expect(nearestBase(p, 29, 5)).toBe(-1); // 9 from 20 and 11 from 40: outside 5 -> none
    expect(nearestBase(p, 29, 20)).toBe(1);
    expect(nearestBase(p, 31, 20)).toBe(2);
    expect(nearestBase(p, 100, 5)).toBe(-1);
    expect(nearestBase([], 5, 5)).toBe(-1);
    expect(nearestBase(p, 15, 5)).toBe(0); // a tie goes to the earlier base
  });
  it('keeps the view inside the trace', () => {
    expect(clampStart(-5, 100, 40)).toBe(0);
    expect(clampStart(90, 100, 40)).toBe(60);
    expect(clampStart(5, 30, 40)).toBe(0);
    expect(centreOn(50, 100, 40)).toBe(30);
  });
  it('a narrow peak survives when many samples share a pixel', () => {
    const s = [0, 0, 900, 0, 0, 0, 0, 0];
    expect(bucketMax(s, 0, 8)).toBe(900);
    expect(bucketMax(s, 3, 8)).toBe(0);
    expect(bucketMax(s, 7, 7)).toBe(0);
  });
  it('bin means average runs and never change short lists', () => {
    expect(binMeans([1, 2, 3], 10)).toEqual([1, 2, 3]);
    expect(binMeans([1, 3, 5, 7], 2)).toEqual([2, 6]);
  });
});
