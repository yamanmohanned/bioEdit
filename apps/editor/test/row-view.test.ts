import { describe, expect, it } from 'vitest';
import { buildRowView, liveHidden } from '../src/row-view';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `r${i + 1}`);

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('row view', () => {
  it('is the identity when nothing is hidden, also when the hidden ids are not in the case', () => {
    for (const v of [buildRowView(ids(5), []), buildRowView(ids(5), ['gone'])]) {
      expect(v.filtered).toBe(false);
      expect([v.total, v.count]).toEqual([5, 5]);
      expect([0, 4].map((d) => v.record(d))).toEqual([0, 4]);
      expect([v.record(-1), v.record(5), v.display(5), v.display(-1)]).toEqual([-1, -1, -1, -1]);
      expect(v.between(3, 1)).toEqual([1, 2, 3]);
      expect(v.step(4, 3)).toBe(4);
      expect(v.step(0, -3)).toBe(0);
      expect(v.nearest(9)).toBe(4);
    }
  });

  it('maps shown rows to records and back, by hand', () => {
    // r1 r2 r3 r4 r5 r6 with r2, r3 and r5 hidden → shown r1 r4 r6
    const v = buildRowView(ids(6), ['r2', 'r3', 'r5']);
    expect(v.filtered).toBe(true);
    expect([v.total, v.count]).toEqual([6, 3]);
    expect([0, 1, 2].map((d) => v.record(d))).toEqual([0, 3, 5]);
    expect([0, 1, 2, 3, 4, 5].map((r) => v.display(r))).toEqual([0, -1, -1, 1, -1, 2]);
    expect([0, 1, 3, 5].map((r) => v.isShown(r))).toEqual([true, false, true, true]);
    expect(v.record(3)).toBe(-1);
    expect(v.between(0, 5)).toEqual([0, 3, 5]);
    expect(v.between(5, 3)).toEqual([3, 5]);
    expect(v.between(1, 2)).toEqual([]);
    expect(v.step(0, 1)).toBe(3);
    expect(v.step(3, 1)).toBe(5);
    expect(v.step(5, 1)).toBe(5);
    expect(v.step(3, -1)).toBe(0);
    expect(v.step(0, 10)).toBe(5);
    expect(v.step(5, -10)).toBe(0);
    expect(v.nearest(2)).toBe(3);
    expect(v.nearest(4)).toBe(5);
    expect(v.nearest(1)).toBe(3);
  });

  it('nearest falls back to the previous shown row when none follows, and says -1 when nothing is shown', () => {
    const v = buildRowView(ids(4), ['r3', 'r4']);
    expect(v.nearest(3)).toBe(1);
    const none = buildRowView(ids(3), ids(3));
    expect([none.count, none.record(0), none.step(0, 1), none.nearest(0)]).toEqual([0, -1, -1, -1]);
    expect(buildRowView([], []).step(0, 1)).toBe(-1);
  });

  it('agrees with a plain list on 300 random cases', () => {
    const rand = rng(77);
    for (let t = 0; t < 300; t++) {
      const n = 1 + Math.floor(rand() * 40);
      const all = ids(n);
      const hidden = all.filter(() => rand() < 0.45);
      const view = buildRowView(all, hidden);
      const shown = all.map((id, r) => [id, r] as const).filter(([id]) => !hidden.includes(id)).map(([, r]) => r);
      expect(view.count).toBe(shown.length);
      shown.forEach((r, d) => { expect(view.record(d)).toBe(r); expect(view.display(r)).toBe(d); });
      for (let r = 0; r < n; r++) {
        if (!shown.includes(r)) expect(view.display(r)).toBe(-1);
        const a = Math.floor(rand() * n), b = Math.floor(rand() * n);
        expect(view.between(a, b)).toEqual(shown.filter((x) => x >= Math.min(a, b) && x <= Math.max(a, b)));
        if (shown.length > 0) {
          const by = Math.floor(rand() * 9) - 4;
          const from = view.nearest(r);
          expect(shown).toContain(from);
          const i = shown.indexOf(from);
          expect(view.step(r, by)).toBe(shown[Math.max(0, Math.min(shown.length - 1, i + by))]);
        }
      }
    }
  });

  it('keeps only hidden records that still exist, once each, in the order they were hidden', () => {
    expect(liveHidden(['r3', 'x', 'r1', 'r3'], new Set(['r1', 'r2', 'r3']))).toEqual(['r3', 'r1']);
    expect(liveHidden([], new Set(['r1']))).toEqual([]);
  });
});
