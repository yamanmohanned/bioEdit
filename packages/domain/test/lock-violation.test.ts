/**
 * findLockViolation against a brute-force oracle: a plan violates a lock exactly when the old text inside the lock differs from the new
 * text at some column that the plan removes or replaces, or when it inserts strictly inside the lock. The oracle works on whole rows.
 */
import { describe, expect, it } from 'vitest';
import { findLockViolation, type ProtectedRange } from '../src/bulk.js';
import type { Patch } from '../src/patch.js';

const lock = (start: number, end: number, level: 'lock' | 'caution' = 'lock', recordId = 'r1'): ProtectedRange => ({ id: `p${start}-${end}`, recordId, start, end, level });
const row = (start: number, removed: string, inserted: string, recordId = 'r1'): Patch => ({ t: 'row', recordId, start, removed, inserted });

describe('findLockViolation', () => {
  it('refuses a replacement of a column inside a lock and allows the columns around it', () => {
    const l = [lock(4, 8)];
    expect(findLockViolation({ patches: [row(5, 'C', 'T')] }, l)).toMatchObject({ start: 5, end: 6 });
    expect(findLockViolation({ patches: [row(3, 'T', 'A')] }, l)).toBeNull();
    expect(findLockViolation({ patches: [row(8, 'T', 'A')] }, l)).toBeNull();
    expect(findLockViolation({ patches: [row(7, 'C', 'T')] }, l)).not.toBeNull();
    expect(findLockViolation({ patches: [row(4, 'C', 'T')] }, l)).not.toBeNull();
  });
  it('treats an insertion inside, or at the left edge (it lands inside), as a violation and one at the right edge as outside', () => {
    const l = [lock(4, 8)];
    expect(findLockViolation({ patches: [row(4, '', 'GG')] }, l)).not.toBeNull();
    expect(findLockViolation({ patches: [row(3, '', 'GG')] }, l)).toBeNull();
    expect(findLockViolation({ patches: [row(8, '', 'GG')] }, l)).toBeNull();
    expect(findLockViolation({ patches: [row(5, '', 'GG')] }, l)).toMatchObject({ start: 5, end: 5 });
    expect(findLockViolation({ patches: [row(7, '', 'GG')] }, l)).not.toBeNull();
  });
  it('counts only the columns that differ when the text has the same length', () => {
    const l = [lock(4, 8)];
    expect(findLockViolation({ patches: [row(2, 'ACGTAC', 'ACGTAC')] }, l)).toBeNull();
    expect(findLockViolation({ patches: [row(2, 'AAGTAC', 'TAGTAC')] }, l)).toBeNull(); // only column 2 differs
    expect(findLockViolation({ patches: [row(2, 'AAGTAC', 'AAGTAA')] }, l)).toMatchObject({ start: 7, end: 8 }); // column 7 is in the lock
    expect(findLockViolation({ patches: [row(0, 'AAGTAC', 'ATGTAC')] }, l)).toBeNull(); // column 1 only
  });
  it('ignores caution ranges, other records and patches that change no column', () => {
    expect(findLockViolation({ patches: [row(5, 'C', 'T')] }, [lock(4, 8, 'caution')])).toBeNull();
    expect(findLockViolation({ patches: [row(5, 'C', 'T', 'r2')] }, [lock(4, 8)])).toBeNull();
    expect(findLockViolation({ patches: [{ t: 'header', recordId: 'r1', before: 'a', after: 'b' }, { t: 'order', before: ['r1'], after: ['r1'] }] }, [lock(0, 99)])).toBeNull();
  });
  it('checks every span of a span patch', () => {
    const l = [lock(10, 12)];
    const edits = [{ at: 1, removed: 'A', inserted: 'T' }, { at: 11, removed: 'G', inserted: '-' }];
    expect(findLockViolation({ patches: [{ t: 'spans', recordId: 'r1', edits }] }, l)).toMatchObject({ start: 11, end: 12 });
    expect(findLockViolation({ patches: [{ t: 'spans', recordId: 'r1', edits: edits.slice(0, 1) }] }, l)).toBeNull();
  });
  it('agrees with a brute-force oracle on 3000 random single patches', () => {
    let seed = 12345;
    const rnd = (n: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed >>> 8) % n; };
    const text = 'ACGTACGTACGTACGTACGT';
    for (let i = 0; i < 3000; i++) {
      const ls = rnd(15);
      const le = ls + 1 + rnd(5);
      const at = rnd(18);
      const rl = rnd(4);
      const removed = text.slice(at, at + rl);
      const insLen = rnd(3) === 0 ? removed.length : rnd(4);
      let inserted = '';
      for (let k = 0; k < insLen; k++) inserted += 'ACGT'[rnd(4)];
      // oracle: build the new row and compare column by column in the old row's frame
      let expected: boolean;
      if (removed.length === 0) expected = inserted.length > 0 && ls <= at && at < le;
      else if (removed.length === inserted.length) {
        expected = false;
        for (let k = 0; k < removed.length; k++) if (removed[k] !== inserted[k] && at + k >= ls && at + k < le) expected = true;
      } else expected = at < le && at + removed.length > ls;
      const got = findLockViolation({ patches: [row(at, removed, inserted)] }, [lock(ls, le)]) !== null;
      expect(got, `lock ${ls}..${le}, replace ${at} '${removed}' -> '${inserted}'`).toBe(expected);
    }
  });
});
