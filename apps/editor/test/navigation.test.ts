import { describe, expect, it } from 'vitest';
import { stepColumn } from '../src/navigation';

describe('stepping through a set of columns', () => {
  const cols = new Set([5, 2, 9]);
  it('goes forward and back in column order and says where it is', () => {
    expect(stepColumn(cols, -1, 1)).toEqual({ col: 2, wrapped: false, index: 1, total: 3 });
    expect(stepColumn(cols, 2, 1)).toEqual({ col: 5, wrapped: false, index: 2, total: 3 });
    expect(stepColumn(cols, 4, -1)).toEqual({ col: 2, wrapped: false, index: 1, total: 3 });
    expect(stepColumn(cols, 5, -1)?.col).toBe(2);
  });
  it('wraps round at either end and reports it', () => {
    expect(stepColumn(cols, 9, 1)).toEqual({ col: 2, wrapped: true, index: 1, total: 3 });
    expect(stepColumn(cols, 2, -1)).toEqual({ col: 9, wrapped: true, index: 3, total: 3 });
    expect(stepColumn(cols, 0, -1)).toEqual({ col: 9, wrapped: true, index: 3, total: 3 });
  });
  it('is null for an empty set', () => { expect(stepColumn([], 3, 1)).toBeNull(); });
});
