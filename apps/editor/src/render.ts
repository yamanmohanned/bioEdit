import type { Metrics, Viewport } from './geometry';
import { visibleRange } from './geometry';
import type { TileCache } from './tiles';
import type { TrackLayout } from './feature-track';
import { GROUP_TINT_ALPHA, type GroupPaint } from './residue-groups';

export interface Palette {
  paper: string; ink: string; faint: string; grid: string; teal: string; amber: string; gap: string;
  a: string; c: string; g: string; t: string; selFill: string; band: string; dim: string; bg2: string; danger: string;
  /** The tints of residue groups, in the order of a scheme's groups. */
  groups: string[];
}

export function readPalette(root: HTMLElement = document.documentElement): Palette {
  const cs = getComputedStyle(root);
  const v = (n: string) => cs.getPropertyValue(n).trim() || '#000';
  return {
    paper: v('--paper'), ink: v('--ink'), faint: v('--faint'), grid: v('--grid'), teal: v('--teal'), amber: v('--amber'), gap: v('--gap'),
    a: v('--sym-a'), c: v('--sym-c'), g: v('--sym-g'), t: v('--sym-t'), selFill: v('--sel-fill'), band: v('--band'), dim: v('--dim'),
    bg2: v('--bg2'), danger: v('--danger'),
    groups: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => v(`--grp-${n}`)),
  };
}

export const MONO = '"DejaVu Sans Mono","Cascadia Mono","Cascadia Code",Consolas,"Liberation Mono","Menlo",monospace';

export interface Frame {
  m: Metrics;
  vp: Viewport;
  rows: number;
  cols: number;
  fontPx: number;
  dpr: number;
  pal: Palette;
  alphabet: string;
}

export function setup(canvas: HTMLCanvasElement, width: number, height: number, dpr: number): CanvasRenderingContext2D {
  const w = Math.max(1, Math.round(width * dpr));
  const h = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return ctx;
}

/** Cell advance of the monospace font at a size. Measured, not assumed. */
export function measureCell(fontPx: number, density: 'comfortable' | 'compact'): { cellW: number; cellH: number } {
  const c = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
  c.font = `${fontPx}px ${MONO}`;
  const adv = c.measureText('MMMMMMMMMM').width / 10;
  const pad = density === 'compact' ? 2 : 4;
  return { cellW: Math.round((adv + pad) * 100) / 100, cellH: Math.round(fontPx * (density === 'compact' ? 1.4 : 1.6)) };
}

function isAmbiguous(alphabet: string, ch: string): boolean {
  const u = ch.toUpperCase();
  if (alphabet === 'dna' || alphabet === 'rna') return 'RYSWKMBDHVN'.includes(u);
  if (alphabet === 'protein') return 'BZXJ'.includes(u);
  return false;
}

export interface TextOptions {
  tiles: TileCache;
  /** The reference record's row in the case (not its place on screen). */
  referenceRow: number | null;
  dim: boolean;
  diffColumns: Set<number> | null;
  /** The row to band, as a place on screen. */
  activeRow: number | null;
  pad: number;
  /**
   * With some records hidden: the record row shown at a place on screen. The frame's rows are then places on screen, and the text
   * of each is read from the tile of its own record. Without it a place on screen is the record row.
   */
  rowAt?: (display: number) => number;
  /** Tints for residue groups: a symbol in a highlighted group gets its group's colour behind it and is written in the ink colour. */
  paint?: GroupPaint | null;
}

/** Layer 1: symbols, row band, column grouping. Gaps are a bar, ambiguous symbols carry a dotted underline. */
export function drawText(ctx: CanvasRenderingContext2D, f: Frame, o: TextOptions): void {
  const { m, vp, pal } = f;
  const v = visibleRange(m, vp, f.rows, f.cols);
  const c0 = Math.max(0, v.c0 - 16), c1 = Math.min(f.cols, v.c1 + 16);
  if (o.rowAt) for (let d = v.r0; d < v.r1; d++) { const rr = o.rowAt(d); if (rr >= 0) o.tiles.ensure(rr, rr + 1, c0, c1); }
  else o.tiles.ensure(v.r0, v.r1, c0, c1);
  if (o.activeRow !== null && o.activeRow >= v.r0 && o.activeRow < v.r1) {
    ctx.fillStyle = pal.band;
    ctx.fillRect(0, o.activeRow * m.cellH - vp.scrollTop, vp.width, m.cellH);
  }
  // group lines every ten columns (view only; data is unchanged)
  ctx.strokeStyle = pal.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let c = Math.ceil(v.c0 / 10) * 10; c < v.c1; c += 10) {
    if (c === 0) continue;
    const x = Math.round(c * m.cellW - vp.scrollLeft) + 0.5;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, vp.height);
  }
  ctx.stroke();
  const showGlyph = m.cellW >= 6.5;
  ctx.font = `${f.fontPx}px ${MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const base = Math.round(m.cellH / 2 + f.fontPx * 0.34);
  const ref = o.referenceRow !== null ? o.tiles.slice(o.referenceRow, v.c0, v.c1) : null;
  for (let r = v.r0; r < v.r1; r++) {
    const rec = o.rowAt ? o.rowAt(r) : r;
    if (rec < 0) continue;
    const line = o.tiles.slice(rec, v.c0, v.c1);
    if (line === null) {
      ctx.fillStyle = pal.grid;
      ctx.fillRect(0, r * m.cellH - vp.scrollTop + m.cellH / 2 - 1, vp.width, 2);
      continue;
    }
    const y = r * m.cellH - vp.scrollTop;
    const paint = o.paint ?? null;
    if (paint && showGlyph) {
      // behind the letters, one wash per cell; a lighter wash than the letters' own colour so that the letters keep their contrast
      ctx.globalAlpha = GROUP_TINT_ALPHA;
      let washed = -2;
      for (let i = 0; i < line.length; i++) {
        const code = (line[i] as string).charCodeAt(0);
        const gi = code < 128 ? (paint.index[code] as number) : -1;
        if (gi < 0) continue;
        if (gi !== washed) { ctx.fillStyle = pal.groups[gi] as string; washed = gi; }
        ctx.fillRect(Math.floor((v.c0 + i) * m.cellW - vp.scrollLeft), y + 1, Math.ceil(m.cellW), m.cellH - 2);
      }
      ctx.globalAlpha = 1;
    }
    let last = '';
    for (let i = 0; i < line.length; i++) {
      const ch = line[i] as string;
      const col = v.c0 + i;
      const x = col * m.cellW - vp.scrollLeft;
      if (ch === '-') {
        ctx.fillStyle = pal.gap;
        last = pal.gap; // the fill colour changed, so the next letter must set its own even if it matches the one before the gap
        ctx.fillRect(Math.round(x + m.cellW * 0.28), Math.round(y + m.cellH / 2), Math.max(2, Math.round(m.cellW * 0.44)), 2);
        continue;
      }
      let color: string;
      const u = ch.toUpperCase();
      color = u === 'A' ? pal.a : u === 'C' ? pal.c : u === 'G' ? pal.g : u === 'T' || u === 'U' ? pal.t : pal.ink;
      if (f.alphabet === 'protein') color = pal.ink;
      if (paint) {
        const code = ch.charCodeAt(0);
        const gi = code < 128 ? (paint.index[code] as number) : -1;
        // painted: the letter is plain ink on the wash; zoomed out, where no letters are drawn, the cell takes the group's colour itself
        if (gi >= 0) color = showGlyph ? pal.ink : (pal.groups[gi] as string);
      }
      let matchesRef = false;
      if (o.dim && ref !== null && rec !== o.referenceRow && ref[i] === ch && !(o.diffColumns?.has(col))) matchesRef = true;
      if (matchesRef) color = pal.dim;
      if (color !== last) {
        ctx.fillStyle = color;
        last = color;
      }
      if (showGlyph) ctx.fillText(ch, x + m.cellW / 2, y + base);
      else ctx.fillRect(Math.round(x), Math.round(y + 2), Math.max(1, Math.ceil(m.cellW) - 1), Math.max(2, m.cellH - 4));
      if (showGlyph && isAmbiguous(f.alphabet, ch)) {
        ctx.fillStyle = pal.amber;
        for (let dx = 0.22; dx < 0.8; dx += 0.18) ctx.fillRect(Math.round(x + m.cellW * dx), Math.round(y + base + 3), 2, 2);
        last = '';
      }
    }
  }
}

export interface SelectionOptions {
  rowIndex: number;
  /** Rows covered, one for an ordinary selection. */
  rowCount?: number;
  col: number;
  colEnd: number;
  /** The moving end of the range; drawn as a heavier edge so the direction of a selection is visible. */
  focusCol?: number;
  focused: boolean;
}

/** Layer 2: selection fill and an outlined focus ring (never colour alone: the ring is a shape). */
export function drawSelection(ctx: CanvasRenderingContext2D, f: Frame, s: SelectionOptions | null): void {
  if (!s) return;
  const { m, vp, pal } = f;
  const x = s.col * m.cellW - vp.scrollLeft;
  const w = (s.colEnd - s.col + 1) * m.cellW;
  const y = s.rowIndex * m.cellH - vp.scrollTop;
  const h = (s.rowCount ?? 1) * m.cellH;
  if (x + w < 0 || x > vp.width || y + h < 0 || y > vp.height) return;
  ctx.fillStyle = pal.selFill;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = pal.teal;
  ctx.lineWidth = s.focused ? 2.5 : 1.5;
  ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
  if (!s.focused) {
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = pal.paper;
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
    ctx.setLineDash([]);
  }
  if (s.focusCol !== undefined && s.colEnd > s.col && (s.rowCount ?? 1) === 1) {
    // The focus edge: a heavier bar on the end that Shift+arrow moves.
    const fx = (s.focusCol === s.col ? s.col : s.colEnd + 1) * m.cellW - vp.scrollLeft;
    ctx.fillStyle = pal.teal;
    ctx.fillRect(Math.round(fx) - (s.focusCol === s.col ? 0 : 3), y, 3, m.cellH);
  }
}

export interface EvidenceMark {
  row: number;
  kind: 'substitution' | 'insertion' | 'deletion' | 'review' | 'deferred' | 'bookmark' | 'gaps' | 'gapcut';
  c0: number;
  c1: number;
}

/**
 * Layer 3: committed changes and review marks. Solid underline = committed substitution; a cap above = insertion;
 * a boundary tick = deletion; a hollow diamond = a place to review; a flag = bookmark.
 */
export function drawEvidence(ctx: CanvasRenderingContext2D, f: Frame, marks: EvidenceMark[]): void {
  const { m, vp, pal } = f;
  for (const k of marks) {
    const y = k.row * m.cellH - vp.scrollTop;
    if (y + m.cellH < 0 || y > vp.height) continue;
    const x0 = k.c0 * m.cellW - vp.scrollLeft;
    const x1 = Math.max(k.c1, k.c0 + 1) * m.cellW - vp.scrollLeft;
    if (x1 < 0 || x0 > vp.width) continue;
    switch (k.kind) {
      case 'substitution':
        ctx.fillStyle = pal.teal;
        ctx.fillRect(x0 + 1, y + m.cellH - 3, x1 - x0 - 2, 3);
        break;
      case 'insertion':
        ctx.fillStyle = pal.teal;
        ctx.fillRect(x0 + 1, y + m.cellH - 3, x1 - x0 - 2, 3);
        ctx.fillRect(x0 + 1, y + 1, x1 - x0 - 2, 2);
        ctx.fillRect(x0 + 1, y + 1, 2, 6);
        ctx.fillRect(x1 - 3, y + 1, 2, 6);
        break;
      case 'deletion':
        ctx.fillStyle = pal.teal;
        ctx.fillRect(Math.round(x0) - 1, y + 2, 3, m.cellH - 4);
        ctx.fillRect(Math.round(x0) - 4, y + 2, 9, 2);
        ctx.fillRect(Math.round(x0) - 4, y + m.cellH - 4, 9, 2);
        break;
      case 'gaps':
        ctx.fillStyle = pal.teal;
        ctx.fillRect(x0 + 1, y + m.cellH - 2, x1 - x0 - 2, 1);
        break;
      case 'gapcut': {
        // A run of gaps that was taken out of this row: a dashed tick on the boundary where it used to be.
        ctx.strokeStyle = pal.teal;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(Math.round(x0) + 0.5, y + 2);
        ctx.lineTo(Math.round(x0) + 0.5, y + m.cellH - 2);
        ctx.stroke();
        ctx.setLineDash([]);
        break;
      }
      case 'review':
      case 'deferred': {
        const cx = (x0 + x1) / 2;
        const cy = y + 6;
        ctx.strokeStyle = pal.amber;
        ctx.lineWidth = 2;
        if (k.kind === 'deferred') ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(cx, cy - 5);
        ctx.lineTo(cx + 5, cy);
        ctx.lineTo(cx, cy + 5);
        ctx.lineTo(cx - 5, cy);
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);
        break;
      }
      case 'bookmark':
        ctx.fillStyle = pal.teal;
        ctx.beginPath();
        ctx.moveTo(x0 + 1, y + 1);
        ctx.lineTo(x0 + 9, y + 1);
        ctx.lineTo(x0 + 1, y + 9);
        ctx.closePath();
        ctx.fill();
        break;
    }
  }
}

export function drawRuler(ctx: CanvasRenderingContext2D, f: Frame, height: number, scale = 1): void {
  const { m, vp, pal } = f;
  ctx.fillStyle = pal.bg2;
  ctx.fillRect(0, 0, vp.width, height);
  ctx.font = `${Math.round(12 * scale)}px ${MONO}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = pal.faint;
  ctx.strokeStyle = pal.faint;
  ctx.lineWidth = 1;
  const v = visibleRange(m, vp, f.rows, f.cols);
  ctx.beginPath();
  for (let c = v.c0; c < v.c1; c++) {
    const n = c + 1;
    const x = Math.round(c * m.cellW - vp.scrollLeft) + 0.5;
    if (n % 10 === 0 || n === 1) {
      ctx.moveTo(x, height - 9 * scale);
      ctx.lineTo(x, height);
    } else if (n % 5 === 0) {
      ctx.moveTo(x, height - 5 * scale);
      ctx.lineTo(x, height);
    }
  }
  ctx.stroke();
  for (let c = v.c0; c < v.c1; c++) {
    const n = c + 1;
    if (n % 10 === 0 || n === 1) ctx.fillText(String(n), Math.round(c * m.cellW - vp.scrollLeft) + 3, height - 12 * scale);
  }
  ctx.fillStyle = pal.grid;
  ctx.fillRect(0, height - 1, vp.width, 1);
}

export interface OverviewMarks {
  bins: { start: number; end: number; changes: number; pending: number; deferred: number; accepted: number; modified: number; reversed: number; bookmarks: number }[];
  width: number;
}

export function drawOverview(
  ctx: CanvasRenderingContext2D, w: number, h: number, pal: Palette, data: OverviewMarks | null, view: { left: number; width: number; total: number },
  show: Record<string, boolean> = {},
): void {
  ctx.fillStyle = pal.bg2;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = pal.grid;
  ctx.fillRect(0, h - 1, w, 1);
  if (!data || data.width === 0) return;
  const px = (col: number) => (col / data.width) * w;
  const on = (k: string) => show[k] !== false;
  for (const b of data.bins) {
    const x = px(b.start);
    const bw = Math.max(2, px(b.end) - x);
    if ((on('changes') && b.changes > 0) || (on('accepted') && b.accepted > 0) || (on('modified') && b.modified > 0)) {
      ctx.fillStyle = pal.teal;
      ctx.fillRect(x, h - 9, bw, 6);
      if (on('modified') && b.modified > 0) {
        ctx.fillStyle = pal.paper;
        ctx.fillRect(x + bw / 2 - 1, h - 8, 2, 4);
      }
    }
    if (on('reversed') && b.reversed > 0) {
      ctx.strokeStyle = pal.teal;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([2, 2]);
      ctx.strokeRect(x + 0.75, h - 9.25, Math.max(bw - 1.5, 2), 5.5);
      ctx.setLineDash([]);
    }
    if (on('bookmarks') && b.bookmarks > 0) {
      ctx.fillStyle = pal.faint;
      ctx.fillRect(x, 3, bw, 3);
    }
    const pend = on('pending') ? b.pending : 0;
    const def = on('deferred') ? b.deferred : 0;
    if (pend > 0 || def > 0) {
      const cx = x + bw / 2;
      ctx.strokeStyle = pal.amber;
      ctx.lineWidth = 2;
      if (pend === 0) ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(cx, 3);
      ctx.lineTo(cx + 5, 8);
      ctx.lineTo(cx, 13);
      ctx.lineTo(cx - 5, 8);
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  const vx = (view.left / view.total) * w;
  const vw = Math.max(6, (view.width / view.total) * w);
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(vx + 0.75, 0.75, Math.min(vw, w - vx) - 1.5, h - 2.5);
}

export interface DeletionMarkDraw {
  row: number;
  /** Column boundary: the mark sits on the left edge of this column. */
  boundary: number;
  /** Symbols and gaps removed here, over every change that collapsed onto this boundary. */
  symbols: number;
  gaps: number;
  focused: boolean;
}

/**
 * Deletion shadows. A faint translucent bar and a notch on the boundary where text was taken out. It never covers a symbol
 * (the bar is narrower than a cell and sits between columns), carries a solid outline so it does not depend on colour or
 * opacity alone, and is drawn on its own layer, so it cannot reach the clipboard or an export.
 */
export function drawDeletionMarks(ctx: CanvasRenderingContext2D, f: Frame, marks: readonly DeletionMarkDraw[]): void {
  const { m, vp, pal } = f;
  const barW = Math.max(3, Math.round(m.cellW * 0.28));
  for (const k of marks) {
    const y = k.row * m.cellH - vp.scrollTop;
    if (y + m.cellH < 0 || y > vp.height) continue;
    const x = Math.round(k.boundary * m.cellW - vp.scrollLeft);
    if (x < -barW || x > vp.width + barW) continue;
    ctx.globalAlpha = k.focused ? 0.34 : 0.16;
    ctx.fillStyle = pal.danger;
    ctx.fillRect(x - Math.floor(barW / 2), y, barW, m.cellH);
    ctx.globalAlpha = 1;
    // notch: a small downward triangle at the top edge, outlined for contrast
    const n = Math.max(3, Math.round(m.cellW * 0.32));
    ctx.beginPath();
    ctx.moveTo(x - n, y);
    ctx.lineTo(x + n, y);
    ctx.lineTo(x, y + n + 1);
    ctx.closePath();
    ctx.fillStyle = pal.danger;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = pal.ink;
    ctx.stroke();
    // a thin solid line down the boundary so the position is exact
    ctx.fillStyle = pal.danger;
    ctx.fillRect(x, y + n + 1, 1, m.cellH - n - 1);
    if (k.focused) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = pal.ink;
      ctx.strokeRect(x - Math.floor(barW / 2) - 1, y + 0.5, barW + 2, m.cellH - 1);
    }
    const count = k.symbols + k.gaps;
    if (count > 1 && m.cellH >= 18 && m.cellW >= 9) {
      ctx.font = `${Math.max(8, Math.round(f.fontPx * 0.55))}px ${MONO}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = pal.ink;
      ctx.fillText(count > 99 ? '99+' : String(count), x + n + 2, y + Math.round(f.fontPx * 0.6));
    }
  }
}

export interface MatchDraw {
  row: number;
  c0: number;
  c1: number;
  kind: 'match' | 'current' | 'excluded';
}

/** Highlights for search matches: a tint, plus an outline on the current one and a strike through those left out. */
export function drawMatches(ctx: CanvasRenderingContext2D, f: Frame, matches: readonly MatchDraw[]): void {
  const { m, vp, pal } = f;
  for (const k of matches) {
    const y = k.row * m.cellH - vp.scrollTop;
    if (y + m.cellH < 0 || y > vp.height) continue;
    const x0 = k.c0 * m.cellW - vp.scrollLeft;
    const x1 = Math.max(k.c1, k.c0 + 1) * m.cellW - vp.scrollLeft;
    if (x1 < 0 || x0 > vp.width) continue;
    ctx.globalAlpha = k.kind === 'excluded' ? 0.1 : k.kind === 'current' ? 0.38 : 0.24;
    ctx.fillStyle = pal.amber;
    ctx.fillRect(x0, y, x1 - x0, m.cellH);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = pal.amber;
    ctx.lineWidth = k.kind === 'current' ? 2.5 : 1;
    if (k.kind === 'excluded') ctx.setLineDash([3, 3]);
    ctx.strokeRect(x0 + 0.5, y + 0.5, x1 - x0 - 1, m.cellH - 1);
    ctx.setLineDash([]);
    if (k.kind === 'excluded') {
      ctx.strokeStyle = pal.ink;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0 + 2, y + m.cellH / 2);
      ctx.lineTo(x1 - 2, y + m.cellH / 2);
      ctx.stroke();
    }
  }
}

export interface ProtectionDraw {
  row: number;
  c0: number;
  c1: number;
  level: 'lock' | 'caution';
}

/** Protected ranges: locks are outlined solid with a hatched fill, cautions are outlined dashed. */
export function drawProtections(ctx: CanvasRenderingContext2D, f: Frame, items: readonly ProtectionDraw[]): void {
  const { m, vp, pal } = f;
  for (const k of items) {
    const y = k.row * m.cellH - vp.scrollTop;
    if (y + m.cellH < 0 || y > vp.height) continue;
    const x0 = k.c0 * m.cellW - vp.scrollLeft;
    const x1 = Math.max(k.c1, k.c0 + 1) * m.cellW - vp.scrollLeft;
    if (x1 < 0 || x0 > vp.width) continue;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y, x1 - x0, m.cellH);
    ctx.clip();
    ctx.strokeStyle = pal.ink;
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 1;
    if (k.level === 'lock') {
      for (let hx = x0 - m.cellH; hx < x1; hx += 6) {
        ctx.beginPath();
        ctx.moveTo(hx, y + m.cellH);
        ctx.lineTo(hx + m.cellH, y);
        ctx.stroke();
      }
    }
    ctx.restore();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = pal.ink;
    ctx.lineWidth = 1.5;
    if (k.level === 'caution') ctx.setLineDash([5, 3]);
    ctx.strokeRect(x0 + 0.5, y + 0.5, x1 - x0 - 1, m.cellH - 1);
    ctx.setLineDash([]);
  }
}

export interface TrackOptions {
  laneH: number;
  /** The feature under the pointer. */
  hoverId: string | null;
  /** The alignment column of the selected cell; features over it are drawn heavier. */
  activeCol: number | null;
}

/** Colour of a feature by what it is. Meaning is also in its label; colour only helps tell kinds apart. */
function trackColor(key: string, pal: Palette): string {
  const k = key.toLowerCase();
  if (k === 'cds') return pal.teal;
  if (k === 'gene') return pal.ink;
  if (k === 'exon' || k === 'mrna' || k === 'trna' || k === 'rrna' || k === 'ncrna') return pal.amber;
  return pal.faint;
}

/**
 * The feature track. One bar per placed part, a thin line across the gap between the parts of a join, a small arrow at the end
 * the strand points to, the name inside when it fits. A feature with symbols edited inside has a dashed outline. Only what is in
 * the viewport is drawn.
 */
export function drawFeatureTrack(ctx: CanvasRenderingContext2D, f: Frame, layout: TrackLayout, o: TrackOptions): void {
  const { m, vp, pal } = f;
  const barH = Math.max(6, o.laneH - 4);
  const size = Math.max(9, Math.round(barH * 0.66));
  ctx.font = `${size}px ${MONO}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const x = (c: number) => c * m.cellW - vp.scrollLeft;
  for (const it of layout.items) {
    if (it.lane < 0) continue;
    const xs = x(it.c0), xe = x(it.c1);
    if (xe < 0 || xs > vp.width) continue;
    const y = 2 + it.lane * o.laneH + 1;
    const color = trackColor(it.key, pal);
    const active = o.activeCol !== null && it.parts.some((p) => o.activeCol! >= p.c0 && o.activeCol! < p.c1);
    const hover = o.hoverId === it.id;
    // the line across the gaps of a join
    if (it.parts.length > 1) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.setLineDash(it.operator === 'order' ? [3, 3] : []);
      ctx.beginPath();
      for (let i = 1; i < it.parts.length; i++) {
        const a = x((it.parts[i - 1] as { c1: number }).c1), b = x((it.parts[i] as { c0: number }).c0);
        if (b < 0 || a > vp.width) continue;
        ctx.moveTo(Math.max(a, -2), Math.round(y + barH / 2) + 0.5);
        ctx.lineTo(Math.min(b, vp.width + 2), Math.round(y + barH / 2) + 0.5);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    let labelled = false;
    it.parts.forEach((p, i) => {
      const x0 = x(p.c0), x1 = x(p.c1);
      if (x1 < 0 || x0 > vp.width) return;
      const w = Math.max(2, x1 - x0 - 1);
      ctx.globalAlpha = hover ? 0.42 : 0.26;
      ctx.fillStyle = color;
      ctx.fillRect(x0, y, w, barH);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = color;
      ctx.lineWidth = active || hover ? 2.5 : 1.5;
      ctx.setLineDash(it.status === 'edited' ? [3, 2] : []);
      ctx.strokeRect(x0 + 0.5, y + 0.5, Math.max(1, w - 1), barH - 1);
      ctx.setLineDash([]);
      // the arrow sits at the 3' end of the last part (forward) or of the first part (reverse)
      const arrow = it.strand === 1 && i === it.parts.length - 1 ? 1 : it.strand === -1 && i === 0 ? -1 : 0;
      const aw = Math.min(7, Math.floor(w / 3));
      if (arrow !== 0 && aw >= 3) {
        ctx.fillStyle = color;
        ctx.beginPath();
        if (arrow === 1) { ctx.moveTo(x0 + w - aw, y + 2); ctx.lineTo(x0 + w - 1, y + barH / 2); ctx.lineTo(x0 + w - aw, y + barH - 2); }
        else { ctx.moveTo(x0 + aw, y + 2); ctx.lineTo(x0 + 1, y + barH / 2); ctx.lineTo(x0 + aw, y + barH - 2); }
        ctx.closePath();
        ctx.fill();
      }
      // the name goes in the first part that is wide enough, starting at the visible left edge of it
      if (!labelled && w > 36) {
        const text = `${it.key}${it.label ? ` ${it.label}` : ''}`;
        const left = Math.max(x0, 0) + 4 + (arrow === -1 ? aw : 0);
        const room = x0 + w - left - 4 - (arrow === 1 ? aw : 0);
        if (room > 14) {
          let t = text;
          while (t.length > 1 && ctx.measureText(t).width > room) t = t.slice(0, -1);
          if (t.length < text.length) t = `${t.slice(0, -1)}…`;
          if (ctx.measureText(t).width <= room) {
            ctx.fillStyle = pal.ink;
            ctx.fillText(t, left, y + barH / 2 + 0.5);
            labelled = true;
          }
        }
      }
    });
  }
}
