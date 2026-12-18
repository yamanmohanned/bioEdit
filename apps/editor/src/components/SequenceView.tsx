import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { clampScroll, fullyVisibleColumns, hitTest, scrollToCenter, scrollToReveal, visibleRange } from '../geometry';
import type { Viewport } from '../geometry';
import {
  drawEvidence, drawOverview, drawRuler, drawSelection, drawText, measureCell, readPalette, setup,
} from '../render';
import type { EvidenceMark, Frame } from '../render';
import { gotoMark, marksOf, pushNav, rowIndexOf, select, setScroll, store, useStore } from '../store';
import type { Session } from '../store';

const RULER_BASE = 26;
const OVERVIEW_H = 28;

export interface ViewHandle {
  columns: number;
}

function evidenceOf(s: Session): EvidenceMark[] {
  const out: EvidenceMark[] = [];
  const rows = new Map(s.summary.records.map((r, i) => [r.id, i] as const));
  for (const rec of s.compare?.records ?? []) {
    const row = rows.get(rec.recordId);
    if (row === undefined) continue;
    for (const e of rec.edits) out.push({ row, kind: e.type, c0: e.workingColumns.start, c1: e.workingColumns.end });
  }
  for (const r of s.review) {
    if ((r.status !== 'pending' && r.status !== 'deferred') || !r.alignment || r.stale) continue;
    const row = rows.get(r.recordId);
    if (row !== undefined) out.push({ row, kind: r.status === 'pending' ? 'review' : 'deferred', c0: r.alignment.start, c1: r.alignment.end });
  }
  for (const b of s.bookmarks) {
    if (b.column === null || !b.resolved) continue;
    const row = rows.get(b.recordId);
    if (row !== undefined) out.push({ row, kind: 'bookmark', c0: b.column, c1: b.column + 1 });
  }
  return out;
}

export function SequenceView({ s, ready }: { s: Session; ready: (columns: number) => void }) {
  const settings = useStore((x) => x.settings);
  const gutterWidth = useStore((x) => x.gutterWidth);
  const ovFilter = useStore((x) => x.overviewFilter);
  const scroller = useRef<HTMLDivElement>(null);
  const textCv = useRef<HTMLCanvasElement>(null);
  const selCv = useRef<HTMLCanvasElement>(null);
  const evCv = useRef<HTMLCanvasElement>(null);
  const rulerCv = useRef<HTMLCanvasElement>(null);
  const ovCv = useRef<HTMLCanvasElement>(null);
  const srcCv = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 600, h: 300, ov: 600 });
  const ovWrap = useRef<HTMLDivElement>(null);
  const [popover, setPopover] = useState<{ x: number; items: ReturnType<typeof marksOf> } | null>(null);
  const [vpPos, setVpPos] = useState({ left: s.scroll.left, top: s.scroll.top });
  const [focused, setFocused] = useState(false);
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const fontPx = Math.max(8, Math.round(16 * s.zoom * settings.textScale));
  const RULER_H = Math.round(RULER_BASE * settings.textScale);
  const m = useMemo(() => measureCell(fontPx, settings.density), [fontPx, settings.density]);
  const pal = useMemo(() => readPalette(), [settings.theme, settings.contrast]);
  const rows = s.summary.records.length;
  const cols = s.summary.width;
  const refRow = s.referenceId ? rowIndexOf(s, s.referenceId) : -1;
  const selRow = s.sel ? rowIndexOf(s, s.sel.recordId) : -1;
  const evidence = useMemo(() => evidenceOf(s), [s.compare, s.review, s.bookmarks, s.summary.records]);
  const total = { w: Math.max(1, cols * m.cellW), h: Math.max(1, rows * m.cellH) };

  const vp: Viewport = { scrollLeft: vpPos.left, scrollTop: vpPos.top, width: size.w, height: size.h };
  const frame: Frame = { m, vp, rows, cols, fontPx, dpr, pal, alphabet: s.summary.alphabet };

  // size of the sequence area
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setSize((p) => {
      const ov = el.offsetWidth;
      return p.w === el.clientWidth && p.h === el.clientHeight && p.ov === ov ? p : { w: el.clientWidth, h: el.clientHeight, ov };
    });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    ready(fullyVisibleColumns(m, size.w));
  }, [m, size.w, ready]);

  // restore the scroll position when the view appears (tab switch, restart)
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const c = clampScroll(m, { scrollLeft: s.scroll.left, scrollTop: s.scroll.top, width: el.clientWidth, height: el.clientHeight }, rows, cols);
    el.scrollLeft = c.scrollLeft;
    el.scrollTop = c.scrollTop;
    setVpPos({ left: el.scrollLeft, top: el.scrollTop });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.caseId, m.cellW, m.cellH]);

  const raf = useRef(0);
  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      setVpPos({ left: el.scrollLeft, top: el.scrollTop });
      setScroll(s.caseId, el.scrollLeft, el.scrollTop);
    });
  }, [s.caseId]);

  // programmatic scrolling requests
  const lastReq = useRef(0);
  useLayoutEffect(() => {
    const req = s.scrollReq;
    const el = scroller.current;
    if (!req || !el || req.n === lastReq.current) return;
    lastReq.current = req.n;
    const cur: Viewport = { scrollLeft: el.scrollLeft, scrollTop: el.scrollTop, width: el.clientWidth, height: el.clientHeight };
    let next = { scrollLeft: cur.scrollLeft, scrollTop: cur.scrollTop };
    if (req.kind === 'exact') next = clampScroll(m, { ...cur, scrollLeft: req.left ?? 0, scrollTop: req.top ?? 0 }, rows, cols);
    else if (s.sel && selRow >= 0) {
      next = req.kind === 'center'
        ? scrollToCenter(m, cur, selRow, s.sel.col, rows, cols)
        : scrollToReveal(m, cur, selRow, s.sel.col, rows, cols, 1);
    }
    el.scrollLeft = next.scrollLeft;
    el.scrollTop = next.scrollTop;
    setVpPos({ left: el.scrollLeft, top: el.scrollTop });
    setScroll(s.caseId, el.scrollLeft, el.scrollTop);
  }, [s.scrollReq, m, rows, cols, s.sel, selRow, s.caseId]);

  // ------------------------------------------------------------- drawing
  const t0 = useRef(0);
  useLayoutEffect(() => {
    const start = performance.now();
    if (textCv.current) {
      const ctx = setup(textCv.current, size.w, size.h, dpr);
      textCv.current.style.width = `${size.w}px`;
      textCv.current.style.height = `${size.h}px`;
      drawText(ctx, frame, { tiles: s.tiles, referenceRow: refRow >= 0 ? refRow : null, dim: s.dim, diffColumns: s.diffColumns, activeRow: selRow >= 0 ? selRow : null, pad: 0 });
    }
    if (selCv.current) {
      const ctx = setup(selCv.current, size.w, size.h, dpr);
      selCv.current.style.width = `${size.w}px`;
      selCv.current.style.height = `${size.h}px`;
      drawSelection(ctx, frame, s.sel && selRow >= 0 ? { rowIndex: selRow, col: s.sel.col, colEnd: s.sel.colEnd, focused } : null);
    }
    if (evCv.current) {
      const ctx = setup(evCv.current, size.w, size.h, dpr);
      evCv.current.style.width = `${size.w}px`;
      evCv.current.style.height = `${size.h}px`;
      drawEvidence(ctx, frame, evidence);
    }
    if (rulerCv.current) {
      const ctx = setup(rulerCv.current, size.w, RULER_H, dpr);
      rulerCv.current.style.width = `${size.w}px`;
      rulerCv.current.style.height = `${RULER_H}px`;
      drawRuler(ctx, frame, RULER_H, settings.textScale);
    }
    if (ovCv.current) {
      const w = size.ov;
      const ctx = setup(ovCv.current, w, OVERVIEW_H, dpr);
      ovCv.current.style.width = `${w}px`;
      ovCv.current.style.height = `${OVERVIEW_H}px`;
      drawOverview(ctx, w, OVERVIEW_H, pal, s.overview ? { bins: s.overview.bins, width: s.overview.width } : null, { left: vpPos.left, width: size.w, total: total.w }, ovFilter);
    }
    if (srcCv.current && s.pinSource && selRow >= 0) {
      const sv: Viewport = { scrollLeft: vpPos.left, scrollTop: selRow * m.cellH, width: size.w, height: m.cellH };
      const ctx = setup(srcCv.current, size.w, m.cellH, dpr);
      srcCv.current.style.width = `${size.w}px`;
      srcCv.current.style.height = `${m.cellH}px`;
      drawText(ctx, { ...frame, vp: sv }, { tiles: s.sourceTiles, referenceRow: null, dim: false, diffColumns: null, activeRow: null, pad: 0 });
    }
    t0.current = performance.now() - start;
    (window as unknown as { __lastPaintMs?: number }).__lastPaintMs = t0.current;
  });

  // ------------------------------------------------------------- pointer
  const dragging = useRef<{ recordId: string } | null>(null);
  const cellAt = (e: { clientX: number; clientY: number }) => {
    const el = scroller.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cur: Viewport = { scrollLeft: el.scrollLeft, scrollTop: el.scrollTop, width: el.clientWidth, height: el.clientHeight };
    return hitTest(m, cur, e.clientX - r.left - el.clientLeft, e.clientY - r.top - el.clientTop, rows, cols);
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const hit = cellAt(e);
    if (!hit) return;
    const rec = s.summary.records[hit.row];
    if (!rec) return;
    select(s.caseId, rec.id, hit.col, e.shiftKey);
    dragging.current = { recordId: rec.id };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    scroller.current?.focus({ preventScroll: true });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragging.current || !(e.buttons & 1)) return;
    const hit = cellAt(e);
    if (!hit) return;
    const cur = store.state.sessions[s.caseId];
    if (cur?.sel && cur.sel.recordId === dragging.current.recordId) select(s.caseId, dragging.current.recordId, hit.col, true);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    dragging.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* not captured */
    }
  };

  const onOverviewClick = (e: React.MouseEvent) => {
    const el = scroller.current;
    if (!el) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const frac = (e.clientX - r.left) / r.width;
    const col = Math.floor(frac * cols);
    const bin = s.overview?.bins.find((b) => col >= b.start && col < b.end);
    if (bin && (bin.changes || bin.pending || bin.deferred || bin.bookmarks)) {
      const items = marksOf(s).filter((mk) => mk.col >= bin.start && mk.col < Math.max(bin.end, bin.start + 1));
      if (items.length > 0) {
        setPopover({ x: e.clientX - r.left, items });
        return;
      }
    }
    setPopover(null);
    const left = frac * total.w - size.w / 2;
    const c = clampScroll(m, { scrollLeft: left, scrollTop: el.scrollTop, width: el.clientWidth, height: el.clientHeight }, rows, cols);
    el.scrollLeft = c.scrollLeft;
  };

  const v = visibleRange(m, vp, rows, cols);
  const sel = s.sel;
  const marks = marksOf(s);
  const readText = s.readout?.text ?? '';
  // What assistive technology hears for the active cell: record, column, ungapped position, value, selection, review state.
  const activeCellText = (() => {
    if (!sel || selRow < 0) return '';
    const rec = s.summary.records[selRow];
    const parts = [`Record ${selRow + 1} of ${rows}, ${rec?.header ?? ''}`, readText];
    if (sel.colEnd > sel.col) parts.push(`Selection covers alignment columns ${sel.col + 1} to ${sel.colEnd + 1}`);
    if (s.readout?.ambiguous) parts.push('Ambiguous symbol, kept as it is');
    for (const it of s.review) {
      if (it.recordId !== sel.recordId || !it.alignment) continue;
      if (sel.col >= it.alignment.start && sel.col < Math.max(it.alignment.end, it.alignment.start + 1)) parts.push(`Review: ${it.title}, ${it.status}`);
    }
    return parts.join('. ');
  })();

  const markCount = marks.length;
  return (
    <>
      <div className="overview-row" data-testid="overview-row">
        <div className="ov-label" style={{ width: gutterWidth }}>Overview</div>
        <div
          ref={ovWrap}
          className="overview"
          onClick={onOverviewClick}
          role="img"
          aria-label={`Overview of ${cols} alignment columns. ${markCount} ${markCount === 1 ? 'mark' : 'marks'}: changes, places to review and bookmarks. Click a mark to see its list.`}
          data-testid="overview"
        >
          <canvas ref={ovCv} />
          {popover && (
            <div className="ov-pop" style={{ left: Math.max(0, Math.min(popover.x - 20, size.ov - 260)) }} role="listbox" aria-label="Marks in this part of the overview" data-testid="overview-popover">
              <div className="sub">{popover.items.length} {popover.items.length === 1 ? 'mark' : 'marks'} here</div>
              {popover.items.slice(0, 12).map((mk) => (
                <button key={mk.id} type="button" role="option" aria-selected="false" onClick={(ev) => { ev.stopPropagation(); setPopover(null); pushNav(s.caseId); gotoMark(s.caseId, mk, false); }}>
                  <span>{mk.kind === 'change' ? '▬' : mk.kind === 'review' ? '◇' : '⚑'} {mk.label}</span><span className="sub">col {mk.col + 1}</span>
                </button>
              ))}
              <button type="button" className="quiet" onClick={(ev) => { ev.stopPropagation(); setPopover(null); }}>Close</button>
            </div>
          )}
        </div>
      </div>
      {s.pinSource && selRow >= 0 ? (
        <div className="srcrow" data-testid="source-strip">
          <div className="ov-label" style={{ width: gutterWidth }} title={s.summary.records[selRow]?.header}>Original · <bdi dir="auto">{s.summary.records[selRow]?.header}</bdi></div>
          <div className="srcpin"><canvas ref={srcCv} /></div>
        </div>
      ) : null}
      <div className="editor-main">
        <Gutter s={s} m={m} top={vpPos.top} height={size.h} first={v.r0} last={v.r1} width={gutterWidth} />
        <div className="canvas-col">
          <div className="ruler" aria-hidden="true"><canvas ref={rulerCv} /></div>
          <div
            ref={scroller}
            className="scroller"
            tabIndex={0}
            role="grid"
            aria-label={`Sequence grid, ${rows} records, ${cols} alignment columns`}
            aria-rowcount={rows}
            aria-colcount={cols}
            aria-activedescendant={sel && selRow >= 0 ? 'active-cell' : undefined}
            data-testid="sequence-grid"
            data-cell-w={m.cellW}
            data-cell-h={m.cellH}
            data-first-col={v.c0 + 1}
            data-last-col={v.c1}
            onScroll={onScroll}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          >
            <div className="layers" style={{ width: size.w, height: size.h, marginBottom: -size.h }} aria-hidden="true">
              <canvas ref={textCv} data-layer="text" />
              <canvas ref={selCv} data-layer="selection" style={{ pointerEvents: 'none' }} />
              <canvas ref={evCv} data-layer="evidence" style={{ pointerEvents: 'none' }} />
            </div>
            <div style={{ width: total.w, height: total.h }} />
            {/* The focused cell, exposed to assistive technology without mirroring the whole grid. */}
            {sel && selRow >= 0 ? (
              <div role="row" aria-rowindex={selRow + 1} className="sr">
                <div role="gridcell" id="active-cell" aria-colindex={sel.col + 1} aria-selected="true" data-testid="active-cell">{activeCellText}</div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
      <div className="sr" role="status" aria-live="polite" data-testid="live">{readText}</div>
    </>
  );
}

function Gutter({ s, m, top, height, first, last, width }: { s: Session; m: { cellH: number }; top: number; height: number; first: number; last: number; width: number }) {
  const items = [];
  for (let r = Math.max(0, first - 1); r < Math.min(s.summary.records.length, last + 1); r++) {
    const rec = s.summary.records[r];
    if (!rec) continue;
    const active = s.sel?.recordId === rec.id;
    const isRef = s.referenceId === rec.id;
    items.push(
      <button
        key={rec.id}
        type="button"
        tabIndex={-1}
        className={`glabel${active ? ' active' : ''}`}
        style={{ top: r * m.cellH - top, height: m.cellH }}
        title={rec.header}
        data-record={rec.id}
        onClick={() => select(s.caseId, rec.id, s.sel?.col ?? 0)}
      >
        <span className="name"><bdi dir="auto">{rec.header}</bdi></span>
        {isRef ? <span className="tag">ref</span> : null}
        <span className="n mono">{rec.symbols}</span>
      </button>,
    );
  }
  void height;
  return (
    <div className="gutter" style={{ width }} data-testid="gutter">
      <div className="gh"><span>Records · {s.summary.records.length}</span><span>length</span></div>
      <div className="rows">{items}</div>
      <GutterResize />
    </div>
  );
}

function GutterResize() {
  const gw = useStore((x) => x.gutterWidth);
  return (
    <div
      className="gresize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize record list"
      aria-valuenow={gw}
      aria-valuemin={96}
      aria-valuemax={480}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') store.set({ gutterWidth: Math.max(96, gw - 16) });
        if (e.key === 'ArrowRight') store.set({ gutterWidth: Math.min(480, gw + 16) });
      }}
      onPointerDown={(e) => {
        const startX = e.clientX;
        const start = gw;
        const move = (ev: PointerEvent) => store.set({ gutterWidth: Math.max(96, Math.min(480, start + ev.clientX - startX)) });
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }}
    />
  );
}
