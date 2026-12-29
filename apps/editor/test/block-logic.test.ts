import { describe, expect, it } from 'vitest';
import { MAX_BLOCK_GAPS, blockRefusal, checkGapCount, defaultGapCount, describeRows } from '../src/block-logic';

const ok = { mode: 'navigation', hasDraft: false, aligned: true, kind: 'gapBlock', hiddenInside: false } as const;

describe('blockRefusal', () => {
  it('lets a block edit start in Navigate and in Quick edit, since it is shown first in both', () => {
    expect(blockRefusal(ok)).toBeNull();
    expect(blockRefusal({ ...ok, mode: 'quick' })).toBeNull();
    expect(blockRefusal({ ...ok, kind: 'closeBlock' })).toBeNull();
  });
  it('refuses, with a next step, in Review mode, with an unfinished edit, in an unaligned case and over hidden rows', () => {
    const cases = [
      [{ ...ok, mode: 'review' }, /Review mode does not edit/],
      [{ ...ok, hasDraft: true }, /unfinished/],
      [{ ...ok, aligned: false }, /only in aligned cases/],
      [{ ...ok, hiddenInside: true }, /hidden.*gaps would also go into rows you cannot see/],
      [{ ...ok, kind: 'closeBlock', hiddenInside: true }, /hidden.*gaps would also be closed in rows you cannot see/],
      [{ ...ok, kind: 'deleteBlock', hiddenInside: true }, /hidden.*symbols would also be deleted in rows you cannot see/],
      [{ ...ok, kind: 'fillBlock', hiddenInside: true }, /hidden.*symbols would also be replaced in rows you cannot see/],
      [{ ...ok, kind: 'deleteBlock', mode: 'review' }, /Review mode does not edit/],
      [{ ...ok, kind: 'fillBlock', hasDraft: true }, /unfinished/],
    ] as const;
    for (const [input, re] of cases) {
      const r = blockRefusal(input);
      expect(r, JSON.stringify(input)).not.toBeNull();
      expect(r!.message).toMatch(re);
      expect(r!.action.length).toBeGreaterThan(10);
    }
  });
  it('lets delete and fill start in an unaligned case, which has no gaps to put in or close', () => {
    expect(blockRefusal({ ...ok, aligned: false, kind: 'deleteBlock' })).toBeNull();
    expect(blockRefusal({ ...ok, aligned: false, kind: 'fillBlock' })).toBeNull();
    expect(blockRefusal({ ...ok, aligned: false, kind: 'gapBlock' })!.message).toMatch(/only in aligned cases/);
    expect(blockRefusal({ ...ok, aligned: false, kind: 'closeBlock' })!.message).toMatch(/only in aligned cases/);
  });
  it('names the first thing that is wrong', () => {
    expect(blockRefusal({ ...ok, mode: 'review', hasDraft: true, aligned: false })!.message).toMatch(/Review mode/);
    expect(blockRefusal({ ...ok, hasDraft: true, aligned: false })!.message).toMatch(/unfinished/);
  });
});

describe('defaultGapCount', () => {
  it('is the width of the block, at least one and never more than the core takes', () => {
    expect(defaultGapCount(4, 4)).toBe(1);
    expect(defaultGapCount(4, 9)).toBe(6);
    expect(defaultGapCount(0, 50_000)).toBe(MAX_BLOCK_GAPS);
  });
});

describe('describeRows and checkGapCount', () => {
  it('names one record or a run of rows, counting from one', () => {
    expect(describeRows(0, 1)).toBe('record 1');
    expect(describeRows(2, 3)).toBe('records 3–5 (3 rows)');
  });
  it('accepts a whole number of gaps from 1 to the limit and says what is expected otherwise', () => {
    expect(checkGapCount(1)).toBeNull();
    expect(checkGapCount(MAX_BLOCK_GAPS)).toBeNull();
    for (const bad of [0, -2, 1.5, Number.NaN, MAX_BLOCK_GAPS + 1]) expect(checkGapCount(bad), String(bad)).toMatch(/from 1 to 10,000/);
  });
});
