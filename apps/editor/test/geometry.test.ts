import { describe, expect, it } from 'vitest';
import { cellCenter, cellRect, clampScroll, fullyVisibleColumns, hitTest, scrollToReveal, visibleRange } from '../src/geometry';

// Fractional metrics model 125% and 150% display scaling and measured font advances.
const cases = [
  { cellW: 9.6, cellH: 24 },
  { cellW: 10.4, cellH: 25.6 },
  { cellW: 12, cellH: 30 },
  { cellW: 8.8125, cellH: 22.5 },
];

describe('geometry (V03)', () => {
  for (const m of cases) {
    it(`a pointer at a cell centre selects the drawn cell (cell ${m.cellW}×${m.cellH}), scrolled and unscrolled`, () => {
      for (const scroll of [{ l: 0, t: 0 }, { l: 123.4, t: 77.7 }, { l: 5000.25, t: 311 }]) {
        const vp = { scrollLeft: scroll.l, scrollTop: scroll.t, width: 900, height: 500 };
        const v = visibleRange(m, vp, 1000, 60000);
        for (let row = v.r0; row < v.r1; row += 3) {
          for (let col = v.c0; col < v.c1; col += 7) {
            const c = cellCenter(m, vp, row, col);
            if (c.x < 0 || c.y < 0 || c.x >= vp.width || c.y >= vp.height) continue;
            expect(hitTest(m, vp, c.x, c.y, 1000, 60000)).toEqual({ row, col });
          }
        }
      }
    });
  }
  it('cell edges belong to exactly one cell', () => {
    const m = { cellW: 10.4, cellH: 25.6 };
    const vp = { scrollLeft: 33.3, scrollTop: 0, width: 600, height: 300 };
    const r = cellRect(m, vp, 2, 9);
    expect(hitTest(m, vp, r.x, r.y, 10, 100)).toEqual({ row: 2, col: 9 });
    expect(hitTest(m, vp, r.x - 0.001, r.y, 10, 100)).toEqual({ row: 2, col: 8 });
  });
  it('rejects points outside the viewport or the data', () => {
    const m = { cellW: 10, cellH: 20 };
    const vp = { scrollLeft: 0, scrollTop: 0, width: 100, height: 100 };
    expect(hitTest(m, vp, -1, 5, 10, 10)).toBeNull();
    expect(hitTest(m, vp, 5, 95, 3, 10)).toBeNull();
    expect(hitTest(m, vp, 95, 5, 10, 5)).toBeNull();
  });
  it('reveals a cell with the least movement and keeps the scroll inside the content', () => {
    const m = { cellW: 10, cellH: 20 };
    const vp = { scrollLeft: 0, scrollTop: 0, width: 200, height: 100 };
    expect(scrollToReveal(m, vp, 0, 5, 10, 100)).toEqual({ scrollLeft: 0, scrollTop: 0 });
    expect(scrollToReveal(m, vp, 0, 30, 10, 100).scrollLeft).toBe(320 - 200);
    expect(clampScroll(m, { ...vp, scrollLeft: 99999, scrollTop: 99999 }, 10, 100)).toEqual({ scrollLeft: 800, scrollTop: 100 });
  });
  it('counts fully readable columns', () => {
    expect(fullyVisibleColumns({ cellW: 9.6, cellH: 24 }, 1366 - 184 - 17)).toBe(121);
  });
});
