import { flushSync } from 'react-dom';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { clampScroll, hitTest, scrollToCenter, scrollToReveal, visibleRange } from '../geometry';
import type { Metrics, Viewport } from '../geometry';
import { drawDeletionMarks, drawEvidence, drawMatches, drawProtections, drawRuler, drawSelection, drawText, setup } from '../render';
import type { DeletionMarkDraw, EvidenceMark, Frame, MatchDraw, Palette, ProtectionDraw } from '../render';
import { extendBlock, groupPaintOf, requestMarks, rowViewOf, select, setScroll, setSplit, store } from '../store';
import type { Session, SplitState } from '../store';
import { registerPane, syncColumns } from '../scroll-sync';
import { Gutter } from './Gutter';

export interface SplitLayers {
  evidence: EvidenceMark[];
  deletions: DeletionMarkDraw[];
  matches: MatchDraw[];
  protections: ProtectionDraw[];
}

interface Props {
  s: Session;
  m: Metrics;
  fontPx: number;
  dpr: number;
  pal: Palette;
  rv: ReturnType<typeof rowViewOf>;
  paint: ReturnType<typeof groupPaintOf>;
  refRow: number;
  selDisp: number;
  blockDisp: { first: number; count: number } | null;
  gutterWidth: number;
  rulerH: number;
  textScale: number;
  rows: number;
  cols: number;
  split: SplitState;
  layers: SplitLayers;
  activeCellText: string;
  /** This view is the one the keyboard is in. */
  activeHere: boolean;
}

/**
 * The second view of the same alignment, below the first. It reads the same text, selection, marks and colours; it has its own
 * vertical position, so two distant rows can be compared, and its columns follow the first view (when linked) so the same
 * alignment column is always above the other.
 */
export function SplitPane(p: Props) {
  const { s, m, fontPx, dpr, pal, rv, paint, refRow, selDisp, blockDisp, gutterWidth, rulerH, rows, cols, split, layers } = p;
  const scroller = useRef<HTMLDivElement>(null);
  const textCv = useRef<HTMLCanvasElement>(null);
  const selCv = useRef<HTMLCanvasElement>(null);
  const evCv = useRef<HTMLCanvasElement>(null);
  const rulerCv = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 600, h: 200 });
  const [vpPos, setVpPos] = useState({ left: s.scroll.left, top: s.scroll.top });
  const [focused, setFocused] = useState(false);
  const rowAt = rv.filtered ? rv.record : undefined;
  const vp: Viewport = { scrollLeft: vpPos.left, scrollTop: vpPos.top, width: size.w, height: size.h };
  const frame: Frame = { m, vp, rows, cols, fontPx, dpr, pal, alphabet: s.summary.alphabet };
  const total = { w: Math.max(1, cols * m.cellW), h: Math.max(1, rows * m.cellH) };
  const v = visibleRange(m, vp, rows, cols);
  const sel = s.sel;

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    const measure = () => setSize((q) => (q.w === el.clientWidth && q.h === el.clientHeight ? q : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(() => flushSync(measure));
    ro.observe(el);
    const off = registerPane('split', el);
    // The view opens where the first one is (columns and rows); the person scrolls either one from there.
    const c = clampScroll(m, { scrollLeft: s.scroll.left, scrollTop: s.scroll.top, width: el.clientWidth, height: el.clientHeight }, rows, cols);
    el.scrollLeft = c.scrollLeft;
    el.scrollTop = c.scrollTop;
    setVpPos({ left: el.scrollLeft, top: el.scrollTop });
    return () => {
      ro.disconnect();
      off();
      requestMarks(s.caseId, 'split', null, false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.caseId]);

  // Linking the columns again brings this view to the columns of the first one.
  useLayoutEffect(() => {
    if (!split.sync) return;
    const main = document.querySelector<HTMLElement>('[data-testid="sequence-grid"]');
    const el = scroller.current;
    if (main && el && el.scrollLeft !== main.scrollLeft) el.scrollLeft = main.scrollLeft;
  }, [split.sync]);

  const raf = useRef(0);
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    syncColumns('split', store.state.split.sync);
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      setVpPos({ left: el.scrollLeft, top: el.scrollTop });
      // The first view owns the saved scroll position of the case; a view of its own only moves it when the keyboard is in it.
      if (store.state.split.focus === 'split') setScroll(s.caseId, el.scrollLeft, el.scrollTop);
    });
  };

  // Requests to scroll (go to, next difference, next mark…) are answered by the view the keyboard is in.
  const lastReq = useRef(s.scrollReq?.n ?? 0);
  useLayoutEffect(() => {
    const req = s.scrollReq;
    const el = scroller.current;
    if (!req || !el || req.n === lastReq.current) return;
    lastReq.current = req.n;
    if (!p.activeHere) return;
    const cur: Viewport = { scrollLeft: el.scrollLeft, scrollTop: el.scrollTop, width: el.clientWidth, height: el.clientHeight };
    let next = { scrollLeft: cur.scrollLeft, scrollTop: cur.scrollTop };
    if (req.kind === 'exact') next = clampScroll(m, { ...cur, scrollLeft: req.left ?? 0, scrollTop: req.top ?? 0 }, rows, cols);
    else if (s.sel && selDisp >= 0) {
      next = req.kind === 'center' ? scrollToCenter(m, cur, selDisp, s.sel.col, rows, cols) : scrollToReveal(m, cur, selDisp, s.sel.col, rows, cols, 1);
    }
    el.scrollLeft = next.scrollLeft;
    el.scrollTop = next.scrollTop;
    setVpPos({ left: el.scrollLeft, top: el.scrollTop });
    setScroll(s.caseId, el.scrollLeft, el.scrollTop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.scrollReq, m, rows, cols, s.sel, selDisp, s.caseId, p.activeHere]);

  // Marks for the part of the alignment this view shows.
  useLayoutEffect(() => {
    const t = setTimeout(() => {
      const lo = rv.record(Math.max(0, v.r0 - 4));
      const hi = rv.record(Math.min(rows - 1, v.r1 + 3));
      requestMarks(s.caseId, 'split', { rowStart: Math.max(0, lo), rowEnd: Math.max(0, hi) + 1, colStart: Math.max(0, v.c0 - 40), colEnd: v.c1 + 40 });
    }, 140);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.caseId, s.summary.revision, v.r0, v.r1, v.c0, v.c1, rv]);

  useLayoutEffect(() => {
    if (textCv.current) {
      const ctx = setup(textCv.current, size.w, size.h, dpr);
      textCv.current.style.width = `${size.w}px`;
      textCv.current.style.height = `${size.h}px`;
      drawText(ctx, frame, { tiles: s.tiles, referenceRow: refRow >= 0 ? refRow : null, dim: s.dim, diffColumns: s.diffColumns, activeRow: selDisp >= 0 ? selDisp : null, pad: 0, paint, ...(rowAt ? { rowAt } : {}) });
    }
    if (selCv.current) {
      const ctx = setup(selCv.current, size.w, size.h, dpr);
      selCv.current.style.width = `${size.w}px`;
      selCv.current.style.height = `${size.h}px`;
      drawSelection(ctx, frame, sel && selDisp >= 0 ? { rowIndex: blockDisp?.first ?? selDisp, rowCount: blockDisp?.count ?? 1, col: sel.col, colEnd: sel.colEnd, focusCol: sel.focus, focused } : null);
    }
    if (evCv.current) {
      const ctx = setup(evCv.current, size.w, size.h, dpr);
      evCv.current.style.width = `${size.w}px`;
      evCv.current.style.height = `${size.h}px`;
      drawProtections(ctx, frame, layers.protections);
      drawMatches(ctx, frame, layers.matches);
      drawDeletionMarks(ctx, frame, layers.deletions);
      drawEvidence(ctx, frame, layers.evidence);
    }
    if (rulerCv.current) {
      const ctx = setup(rulerCv.current, size.w, rulerH, dpr);
      rulerCv.current.style.width = `${size.w}px`;
      rulerCv.current.style.height = `${rulerH}px`;
      drawRuler(ctx, frame, rulerH, p.textScale);
    }
  });

  // ------------------------------------------------------------- pointer: the same selection as in the first view
  const dragging = useRef<{ recordId: string } | null>(null);
  const cellAt = (e: { clientX: number; clientY: number }) => {
    const el = scroller.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cur: Viewport = { scrollLeft: el.scrollLeft, scrollTop: el.scrollTop, width: el.clientWidth, height: el.clientHeight };
    const hit = hitTest(m, cur, e.clientX - r.left - el.clientLeft, e.clientY - r.top - el.clientTop, rows, cols);
    return hit ? { row: rv.record(hit.row), col: hit.col } : null;
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const hit = cellAt(e);
    if (!hit) return;
    const rec = s.summary.records[hit.row];
    if (!rec) return;
    if (e.shiftKey && s.sel && s.sel.recordId !== rec.id) extendBlock(s.caseId, rec.id, hit.col);
    else select(s.caseId, rec.id, hit.col, e.shiftKey);
    dragging.current = { recordId: rec.id };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    scroller.current?.focus({ preventScroll: true });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragging.current || !(e.buttons & 1)) return;
    const hit = cellAt(e);
    if (!hit) return;
    const cur = store.state.sessions[s.caseId];
    if (!cur?.sel) return;
    const rec = s.summary.records[hit.row];
    if (rec && rec.id !== dragging.current.recordId) extendBlock(s.caseId, rec.id, hit.col);
    else if (cur.sel.rowAnchor !== undefined) extendBlock(s.caseId, dragging.current.recordId, hit.col);
    else select(s.caseId, dragging.current.recordId, hit.col, true);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    dragging.current = null;
    try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* not captured */ }
  };

  // The divider between the two views: drag it, or press Up and Down when it has the focus.
  const wrap = useRef<HTMLDivElement>(null);
  const onDividerDown = (e: React.PointerEvent) => {
    const parent = wrap.current?.parentElement;
    if (!parent) return;
    const total = parent.getBoundingClientRect().height;
    const startY = e.clientY;
    const start = split.frac;
    const move = (ev: PointerEvent) => setSplit({ frac: start - (ev.clientY - startY) / Math.max(1, total) });
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const onDividerKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowUp') { e.preventDefault(); setSplit({ frac: split.frac + 0.05 }); }
    if (e.key === 'ArrowDown') { e.preventDefault(); setSplit({ frac: split.frac - 0.05 }); }
  };
  const shown = useMemo(() => (rv.filtered ? `${rows} of ${s.summary.records.length}` : String(rows)), [rv, rows, s.summary.records.length]);

  return (
    <div ref={wrap} className="splitpane" style={{ flexBasis: `${Math.round(split.frac * 100)}%` }} role="group" aria-label="Second view of the alignment" data-testid="split-pane" data-linked={split.sync ? 'true' : 'false'}>
      <div
        className="splitsep"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize the second view"
        aria-valuenow={Math.round(split.frac * 100)}
        aria-valuemin={20}
        aria-valuemax={80}
        tabIndex={0}
        onPointerDown={onDividerDown}
        onKeyDown={onDividerKey}
        data-testid="split-divider"
      />
      <div className="splitbar">
        <strong>Second view</strong>
        <span className="sub">First row shown: {Math.max(1, v.r0 + 1)} of {shown}. Columns {Math.min(cols, v.c0 + 1)}–{v.c1}.</span>
        <span className="grow" />
        <label className="row"><input type="checkbox" checked={split.sync} onChange={(e) => setSplit({ sync: e.target.checked })} data-testid="split-sync" /> Scroll columns together</label>
        <button type="button" onClick={() => { setSplit({ open: false, focus: 'main' }); document.querySelector<HTMLElement>('[data-testid="sequence-grid"]')?.focus(); }} data-testid="split-close">Close the second view</button>
      </div>
      <div className="editor-main">
        <Gutter s={s} m={m} top={vpPos.top} first={v.r0} last={v.r1} width={gutterWidth} testid="split-gutter" />
        <div className="canvas-col">
          <div className="ruler" aria-hidden="true"><canvas ref={rulerCv} /></div>
          <div
            ref={scroller}
            className="scroller"
            tabIndex={0}
            role="grid"
            aria-label={`Second view of the sequence grid, ${rv.filtered ? `${rows} of ${s.summary.records.length} records shown` : `${rows} records`}, ${cols} alignment columns. ${split.sync ? 'Columns scroll together with the first view.' : 'Columns scroll on their own.'}`}
            aria-rowcount={rows}
            aria-colcount={cols}
            aria-activedescendant={sel && selDisp >= 0 && p.activeHere ? 'active-cell' : undefined}
            data-testid="split-grid"
            data-cell-w={m.cellW}
            data-cell-h={m.cellH}
            data-first-row={v.r0 + 1}
            data-first-col={v.c0 + 1}
            data-last-col={v.c1}
            onScroll={onScroll}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onFocus={() => { setFocused(true); if (store.state.split.focus !== 'split') setSplit({ focus: 'split' }); }}
            onBlur={() => setFocused(false)}
          >
            <div className="layers" style={{ width: size.w, height: size.h, marginBottom: -size.h }} aria-hidden="true">
              <canvas ref={textCv} data-layer="text" />
              <canvas ref={selCv} data-layer="selection" style={{ pointerEvents: 'none' }} />
              <canvas ref={evCv} data-layer="evidence" style={{ pointerEvents: 'none' }} />
            </div>
            <div style={{ width: total.w, height: total.h }} />
            {sel && selDisp >= 0 && p.activeHere ? (
              <div role="row" aria-rowindex={selDisp + 1} className="sr">
                <div role="gridcell" id="active-cell" aria-colindex={sel.col + 1} aria-selected="true" data-testid="active-cell">{p.activeCellText}</div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
