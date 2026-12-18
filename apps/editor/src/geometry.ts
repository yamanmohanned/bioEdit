/**
 * One geometry for drawing, pointer hit testing, scrolling and keyboard focus (V03).
 * All values are CSS pixels. The canvas applies the device pixel ratio when it draws; nothing here depends on it,
 * so a pointer at a cell centre always selects the cell that was drawn, at any display scale.
 */
export interface Metrics {
  cellW: number;
  cellH: number;
}
export interface Viewport {
  scrollLeft: number;
  scrollTop: number;
  /** Size of the visible sequence area. */
  width: number;
  height: number;
}
export interface Cell {
  row: number;
  col: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function contentSize(m: Metrics, rows: number, cols: number): { width: number; height: number } {
  return { width: cols * m.cellW, height: rows * m.cellH };
}

export function cellRect(m: Metrics, vp: Viewport, row: number, col: number): Rect {
  return { x: col * m.cellW - vp.scrollLeft, y: row * m.cellH - vp.scrollTop, w: m.cellW, h: m.cellH };
}

export function cellCenter(m: Metrics, vp: Viewport, row: number, col: number): { x: number; y: number } {
  const r = cellRect(m, vp, row, col);
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/** Cell under a point given relative to the sequence area's top-left corner. */
export function hitTest(m: Metrics, vp: Viewport, x: number, y: number, rows: number, cols: number): Cell | null {
  if (x < 0 || y < 0 || x >= vp.width || y >= vp.height) return null;
  const col = Math.floor((x + vp.scrollLeft) / m.cellW);
  const row = Math.floor((y + vp.scrollTop) / m.cellH);
  if (row < 0 || col < 0 || row >= rows || col >= cols) return null;
  return { row, col };
}

export interface Visible {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

/** Visible cell window, half-open, with optional overscan. */
export function visibleRange(m: Metrics, vp: Viewport, rows: number, cols: number, overscan = 0): Visible {
  const r0 = Math.max(0, Math.floor(vp.scrollTop / m.cellH) - overscan);
  const r1 = Math.min(rows, Math.ceil((vp.scrollTop + vp.height) / m.cellH) + overscan);
  const c0 = Math.max(0, Math.floor(vp.scrollLeft / m.cellW) - overscan);
  const c1 = Math.min(cols, Math.ceil((vp.scrollLeft + vp.width) / m.cellW) + overscan);
  return { r0, r1: Math.max(r0, r1), c0, c1: Math.max(c0, c1) };
}

/** Number of columns that are fully readable in the viewport. */
export function fullyVisibleColumns(m: Metrics, width: number): number {
  return Math.floor(width / m.cellW);
}

export function clampScroll(m: Metrics, vp: Viewport, rows: number, cols: number): { scrollLeft: number; scrollTop: number } {
  const size = contentSize(m, rows, cols);
  return {
    scrollLeft: Math.max(0, Math.min(vp.scrollLeft, Math.max(0, size.width - vp.width))),
    scrollTop: Math.max(0, Math.min(vp.scrollTop, Math.max(0, size.height - vp.height))),
  };
}

/** Smallest scroll change that brings a cell fully into view, with a margin of whole cells. */
export function scrollToReveal(
  m: Metrics, vp: Viewport, row: number, col: number, rows: number, cols: number, margin = 1,
): { scrollLeft: number; scrollTop: number } {
  let { scrollLeft, scrollTop } = vp;
  const left = (col - margin) * m.cellW;
  const right = (col + 1 + margin) * m.cellW;
  const top = (row - margin) * m.cellH;
  const bottom = (row + 1 + margin) * m.cellH;
  if (left < scrollLeft) scrollLeft = left;
  else if (right > scrollLeft + vp.width) scrollLeft = right - vp.width;
  if (top < scrollTop) scrollTop = top;
  else if (bottom > scrollTop + vp.height) scrollTop = bottom - vp.height;
  return clampScroll(m, { ...vp, scrollLeft, scrollTop }, rows, cols);
}

/** Scroll so that a cell sits near the horizontal middle of the view. */
export function scrollToCenter(
  m: Metrics, vp: Viewport, row: number, col: number, rows: number, cols: number,
): { scrollLeft: number; scrollTop: number } {
  const scrollLeft = col * m.cellW + m.cellW / 2 - vp.width / 2;
  const scrollTop = Math.min(vp.scrollTop, row * m.cellH);
  const base = scrollToReveal(m, { ...vp, scrollLeft, scrollTop: vp.scrollTop }, row, col, rows, cols, 0);
  return { scrollLeft: base.scrollLeft, scrollTop: base.scrollTop };
}
