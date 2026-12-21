import { flushSync } from 'react-dom';
import { useDevicePixelRatio } from '../hooks';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { clampScroll, fullyVisibleColumns, hitTest, scrollToCenter, scrollToReveal, visibleRange } from '../geometry';
import type { Viewport } from '../geometry';
import {
  drawDeletionMarks, drawEvidence, drawFeatureTrack, drawMatches, drawOverview, drawProtections, drawRuler, drawSelection, drawText, measureCell, readPalette, setup,
} from '../render';
import { moveRowTo } from '../quick';
import type { DeletionMarkDraw, EvidenceMark, Frame, MatchDraw, ProtectionDraw } from '../render';
import { buildTrack, coveringAt, describeItem, itemAt } from '../feature-track';
import type { TrackHit } from '../feature-track';
import { extendBlock, gotoMark, gotoRange, groupPaintOf, groupSchemeOf, loadFeatureTrack, loadMarks, marksOf, openFeatureForm, pinnedRows, pushNav, rowIndexOf, rowViewOf, searchIsCurrent, select, selectionRows, setPanel, setScroll, showAllRows, store, togglePinRow, useStore } from '../store';
import type { Session } from '../store';
import type { DeletionMarkView } from '@seqstudio/contracts';
import { groupOfLetter } from '../residue-groups';
import { Name } from './Name';
import { describedName, displayName } from '../alias';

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
    for (const e of rec.edits) {
      // A deletion is drawn by the deletion-mark layer. Gap changes keep their own marker: a dashed tick where a run was removed.
      if (e.type === 'deletion') continue;
      const kind: EvidenceMark['kind'] = e.type === 'gap-removal' ? 'gapcut' : e.type === 'gap-insertion' || e.type === 'gap-shift' ? 'gaps' : e.type;
      out.push({ row, kind, c0: e.workingColumns.start, c1: e.workingColumns.end });
    }
  }
  for (const r of s.review) {
    if ((r.status !== 'pending' && r.status !== 'deferred') || !r.alignment || r.stale) continue;
    const row = rows.get(r.recordId);
    if (row !== undefined) out.push({ row, kind: r.status === 'pending' ? 'review' : 'deferred', c0: r.alignment.start, c1: r.alignment.end });
  }
  for (const b of s.bookmarks) {
    // An unresolved bookmark has no place in this revision, so nothing is drawn for it; a bookmark marked done is not shown either.
    if (b.column === null || b.status === 'unresolved' || b.resolved) continue;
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
  const curCv = useRef<HTMLCanvasElement>(null);
  const pinCvs = useRef<(HTMLCanvasElement | null)[]>([]);
  const trackCv = useRef<HTMLCanvasElement>(null);
  const [trackHover, setTrackHover] = useState<{ x: number; y: number; hit: TrackHit } | null>(null);
  const annotationTick = useStore((x) => x.annotationTick);
  const [size, setSize] = useState({ w: 600, h: 300, ov: 600 });
  const ovWrap = useRef<HTMLDivElement>(null);
  const [popover, setPopover] = useState<{ x: number; items: ReturnType<typeof marksOf> } | null>(null);
  const [vpPos, setVpPos] = useState({ left: s.scroll.left, top: s.scroll.top });
  const [focused, setFocused] = useState(false);
  // follows the display: moving the window to another screen, changing Windows display scaling or the page zoom changes it
  const dpr = useDevicePixelRatio();
  const fontPx = Math.max(8, Math.round(16 * s.zoom * settings.textScale));
  const RULER_H = Math.round(RULER_BASE * settings.textScale);
  const m = useMemo(() => measureCell(fontPx, settings.density), [fontPx, settings.density]);
  const pal = useMemo(() => readPalette(), [settings.theme, settings.contrast, settings.palette]);
  // `rv` says which records are shown. Everything drawn in the grid is placed by `rows` (the places on screen); everything the
  // application layer knows is placed by the record's row in the case. Pinned rows are drawn from the record's own row.
  const rv = rowViewOf(s);
  const paint = groupPaintOf(s);
  const records = s.summary.records.length;
  const rows = rv.count;
  const cols = s.summary.width;
  const refRow = s.referenceId ? rowIndexOf(s, s.referenceId) : -1;
  const selRow = s.sel ? rowIndexOf(s, s.sel.recordId) : -1;
  const selDisp = selRow >= 0 ? rv.display(selRow) : -1;
  const blockRows = selectionRows(s);
  const blockShown = blockRows ? rv.between(blockRows.first, blockRows.last) : null;
  const blockDisp = blockShown && blockShown.length > 0 ? { first: rv.display(blockShown[0] as number), count: blockShown.length } : null;
  const pins = useMemo(() => pinnedRows(s), [s.pinned, s.summary.records]);
  // The feature track follows the selected record. It is drawn only from an answer for this revision; while a newer one is on its
  // way nothing is drawn, so a feature is never shown at the place it had before an edit.
  const trackRecord = s.sel?.recordId ?? s.summary.records[0]?.id ?? null;
  const trackReady = s.showFeatures && s.featureList !== null && s.featureList.revision === s.summary.revision;
  const track = useMemo(() => buildTrack(trackReady ? s.featureList : null, trackRecord), [trackReady, s.featureList, trackRecord]);
  const lastLanes = useRef(1);
  if (trackReady) lastLanes.current = Math.max(1, track.lanes);
  const laneH = Math.max(16, Math.round(m.cellH * 0.8));
  const trackH = 4 + (trackReady ? Math.max(1, track.lanes) : lastLanes.current) * laneH;
  const trackNote = !s.showFeatures ? '' : !trackReady ? (s.featureList ? 'Updating the features…' : 'Reading the annotation…')
    : !s.featureList?.available ? `${s.featureList?.reason ?? 'There is no annotation.'} Attach a GFF3 file in Annotated features (Ctrl+Alt+G), or add a feature (Ctrl+Alt+N).`
    : track.items.length === 0 ? (track.total === 0 ? 'This record has no features.' : `No feature of this record has a place in this revision (${track.notPlaced} cannot be placed; see Annotated features).`)
    : '';
  useEffect(() => {
    if (!s.showFeatures) return undefined;
    const t = setTimeout(() => { void loadFeatureTrack(s.caseId); }, 60);
    return () => clearTimeout(t);
  }, [s.caseId, s.showFeatures, s.summary.revision, annotationTick]);
  const evidence = useMemo(() => evidenceOf(s), [s.compare, s.review, s.bookmarks, s.summary.records]);
  const total = { w: Math.max(1, cols * m.cellW), h: Math.max(1, rows * m.cellH) };
  const rowOf = useMemo(() => new Map(s.summary.records.map((r, i) => [r.id, i] as const)), [s.summary.records]);
  const deletionMarks = useMemo<DeletionMarkDraw[]>(() => {
    if (!s.showMarks || !s.marks || s.marks.revision !== s.summary.revision) return [];
    const out: DeletionMarkDraw[] = [];
    for (const k of s.marks.marks) {
      const row = rowOf.get(k.recordId);
      if (row !== undefined) out.push({ row, boundary: k.boundary, symbols: k.removedSymbols, gaps: k.removedGaps, focused: s.markFocus === k.markId });
    }
    return out;
  }, [s.marks, s.showMarks, s.markFocus, s.summary.revision, rowOf]);
  const matchDraws = useMemo<MatchDraw[]>(() => {
    const st = s.search;
    if (!searchIsCurrent(s)) return [];
    const out: MatchDraw[] = [];
    if (st.target === 'exact' && st.exact) {
      const len = st.exact.length;
      st.exact.page.forEach((mt, i) => {
        const row = rowOf.get(mt.recordId);
        if (row === undefined) return;
        const excluded = st.excluded.includes(`${mt.recordId}:${mt.start}`);
        out.push({ row, c0: mt.start, c1: mt.start + len, kind: excluded ? 'excluded' : i === st.current ? 'current' : 'match' });
      });
    } else if (st.ungapped) {
      st.ungapped.hits.slice(0, 2000).forEach((h, i) => {
        const row = rowOf.get(h.recordId);
        if (row !== undefined && h.columns) out.push({ row, c0: h.columns.start, c1: h.columns.end, kind: i === st.current ? 'current' : 'match' });
      });
    }
    return out;
  }, [s.search, s.summary.revision, rowOf]);
  const protectionDraws = useMemo<ProtectionDraw[]>(() => {
    const out: ProtectionDraw[] = [];
    for (const p of s.protections) {
      const row = rowOf.get(p.recordId);
      if (row !== undefined && p.status !== 'collapsed') out.push({ row, c0: p.start, c1: p.end, level: p.level });
    }
    return out;
  }, [s.protections, rowOf]);
  const [hoverMark, setHoverMark] = useState<{ x: number; y: number; mark: DeletionMarkView } | null>(null);
  // The layers that name a record row, moved to the place the record has on screen (hidden records draw nothing).
  const onScreen = <T extends { row: number }>(items: readonly T[]): T[] =>
    (rv.filtered ? items.flatMap((it) => { const d = rv.display(it.row); return d < 0 ? [] : [{ ...it, row: d }]; }) : (items as T[]));
  const gridEvidence = useMemo(() => onScreen(evidence), [evidence, rv]);
  const gridDeletions = useMemo(() => onScreen(deletionMarks), [deletionMarks, rv]);
  const gridMatches = useMemo(() => onScreen(matchDraws), [matchDraws, rv]);
  const gridProtections = useMemo(() => onScreen(protectionDraws), [protectionDraws, rv]);

  const vp: Viewport = { scrollLeft: vpPos.left, scrollTop: vpPos.top, width: size.w, height: size.h };
  const frame: Frame = { m, vp, rows, cols, fontPx, dpr, pal, alphabet: s.summary.alphabet };
  const rowAt = rv.filtered ? rv.record : undefined;

  // size of the sequence area
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setSize((p) => {
      const ov = el.offsetWidth;
      return p.w === el.clientWidth && p.h === el.clientHeight && p.ov === ov ? p : { w: el.clientWidth, h: el.clientHeight, ov };
    });
    measure();
    // Re-render before the frame is painted: a canvas that keeps its old size for one frame shows stretched or empty symbols.
    const ro = new ResizeObserver(() => flushSync(measure));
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
    else if (s.sel && selDisp >= 0) {
      next = req.kind === 'center'
        ? scrollToCenter(m, cur, selDisp, s.sel.col, rows, cols)
        : scrollToReveal(m, cur, selDisp, s.sel.col, rows, cols, 1);
    }
    el.scrollLeft = next.scrollLeft;
    el.scrollTop = next.scrollTop;
    setVpPos({ left: el.scrollLeft, top: el.scrollTop });
    setScroll(s.caseId, el.scrollLeft, el.scrollTop);
  }, [s.scrollReq, m, rows, cols, s.sel, selDisp, s.caseId]);

  // ------------------------------------------------------------- drawing
  const t0 = useRef(0);
  useLayoutEffect(() => {
    const start = performance.now();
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
      drawSelection(ctx, frame, s.sel && selDisp >= 0 ? { rowIndex: blockDisp?.first ?? selDisp, rowCount: blockDisp?.count ?? 1, col: s.sel.col, colEnd: s.sel.colEnd, focusCol: s.sel.focus, focused } : null);
    }
    if (evCv.current) {
      const ctx = setup(evCv.current, size.w, size.h, dpr);
      evCv.current.style.width = `${size.w}px`;
      evCv.current.style.height = `${size.h}px`;
      drawProtections(ctx, frame, gridProtections);
      drawMatches(ctx, frame, gridMatches);
      drawDeletionMarks(ctx, frame, gridDeletions);
      drawEvidence(ctx, frame, gridEvidence);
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
    if (curCv.current && s.pinSource && selRow >= 0) {
      // The same record as it is now, with its changes marked, directly under the original, at the same scroll position.
      const cv: Viewport = { scrollLeft: vpPos.left, scrollTop: selRow * m.cellH, width: size.w, height: m.cellH };
      const cf: Frame = { ...frame, rows: records, vp: cv };
      const ctx = setup(curCv.current, size.w, m.cellH, dpr);
      curCv.current.style.width = `${size.w}px`;
      curCv.current.style.height = `${m.cellH}px`;
      drawText(ctx, cf, { tiles: s.tiles, referenceRow: refRow >= 0 ? refRow : null, dim: s.dim, diffColumns: s.diffColumns, activeRow: null, pad: 0, paint });
      drawEvidence(ctx, cf, evidence.filter((e) => e.row === selRow));
    }
    if (trackCv.current && s.showFeatures) {
      const ctx = setup(trackCv.current, size.w, trackH, dpr);
      trackCv.current.style.width = `${size.w}px`;
      trackCv.current.style.height = `${trackH}px`;
      if (trackReady && !trackNote) drawFeatureTrack(ctx, frame, track, { laneH, hoverId: trackHover?.hit.item.id ?? null, activeCol: s.sel ? s.sel.col : null });
    }
    // Pinned rows: each is drawn as its own one-row view of the same text, so what it shows is always what the grid would show
    // for that row (dimming against the reference, selection, matches, protections, review marks and bookmarks included).
    pins.forEach((p, i) => {
      const cv = pinCvs.current[i];
      if (!cv) return;
      const pv: Viewport = { scrollLeft: vpPos.left, scrollTop: p.row * m.cellH, width: size.w, height: m.cellH };
      const pf: Frame = { ...frame, rows: records, vp: pv };
      const ctx = setup(cv, size.w, m.cellH, dpr);
      cv.style.width = `${size.w}px`;
      cv.style.height = `${m.cellH}px`;
      drawText(ctx, pf, { tiles: s.tiles, referenceRow: refRow >= 0 ? refRow : null, dim: s.dim, diffColumns: s.diffColumns, activeRow: selRow === p.row ? p.row : null, pad: 0, paint });
      drawProtections(ctx, pf, protectionDraws);
      drawMatches(ctx, pf, matchDraws);
      drawDeletionMarks(ctx, pf, deletionMarks);
      drawEvidence(ctx, pf, evidence);
      const inBlock = blockRows ? p.row >= blockRows.first && p.row <= blockRows.last : selRow === p.row;
      if (s.sel && inBlock) drawSelection(ctx, pf, { rowIndex: p.row, rowCount: 1, col: s.sel.col, colEnd: s.sel.colEnd, focusCol: s.sel.focus, focused });
    });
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
    const hit = hitTest(m, cur, e.clientX - r.left - el.clientLeft, e.clientY - r.top - el.clientTop, rows, cols);
    // A place on screen, turned into the record's row in the case.
    return hit ? { row: rv.record(hit.row), col: hit.col } : null;
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const hit = cellAt(e);
    if (!hit) return;
    const rec = s.summary.records[hit.row];
    if (!rec) return;
    // Shift+click grows the selection to that cell, across rows if need be.
    if (e.shiftKey && s.sel && s.sel.recordId !== rec.id) extendBlock(s.caseId, rec.id, hit.col);
    else select(s.caseId, rec.id, hit.col, e.shiftKey);
    dragging.current = { recordId: rec.id };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    scroller.current?.focus({ preventScroll: true });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragging.current && s.showMarks && s.marks) {
      const hit = cellAt(e);
      const el = scroller.current;
      if (hit && el) {
        const rec = s.summary.records[hit.row];
        const r = el.getBoundingClientRect();
        const px = e.clientX - r.left - el.clientLeft;
        const near = rec ? s.marks.marks.find((k) => k.recordId === rec.id && Math.abs(k.boundary * m.cellW - el.scrollLeft - px) <= Math.max(4, m.cellW * 0.45)) : undefined;
        if (near) setHoverMark({ x: px, y: e.clientY - r.top, mark: near });
        else if (hoverMark) setHoverMark(null);
      }
    }
    if (!dragging.current || !(e.buttons & 1)) return;
    const hit = cellAt(e);
    if (!hit) return;
    const cur = store.state.sessions[s.caseId];
    if (!cur?.sel) return;
    const rec = s.summary.records[hit.row];
    // Dragging into another row makes a rectangle; staying in the row extends the range along it.
    if (rec && rec.id !== dragging.current.recordId) extendBlock(s.caseId, rec.id, hit.col);
    else if (cur.sel.rowAnchor !== undefined) extendBlock(s.caseId, dragging.current.recordId, hit.col);
    else select(s.caseId, dragging.current.recordId, hit.col, true);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    dragging.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* not captured */
    }
  };

  // A click or drag on a pinned row selects in that row, as it does in the grid.
  const pinDrag = useRef<string | null>(null);
  const pinCol = (e: { clientX: number }, el: HTMLElement) => Math.max(0, Math.min(cols - 1, Math.floor((e.clientX - el.getBoundingClientRect().left + vpPos.left) / m.cellW)));
  const onPinDown = (e: React.PointerEvent, recordId: string) => {
    if (e.button !== 0 || cols === 0) return;
    select(s.caseId, recordId, pinCol(e, e.currentTarget as HTMLElement), e.shiftKey);
    pinDrag.current = recordId;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    scroller.current?.focus({ preventScroll: true });
  };
  const onPinMove = (e: React.PointerEvent) => {
    if (!pinDrag.current || !(e.buttons & 1)) return;
    select(s.caseId, pinDrag.current, pinCol(e, e.currentTarget as HTMLElement), true);
  };
  const onPinUp = (e: React.PointerEvent) => {
    pinDrag.current = null;
    try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* not captured */ }
  };

  // The feature track: hover names a feature, a click selects the columns of the part under the pointer.
  const trackHit = (e: { clientX: number; clientY: number }, el: HTMLElement): TrackHit | null => {
    if (!trackReady || trackNote) return null;
    const r = el.getBoundingClientRect();
    const col = Math.floor((e.clientX - r.left + vpPos.left) / m.cellW);
    const lane = Math.floor((e.clientY - r.top - 2) / laneH);
    return col < 0 || col >= cols || lane < 0 ? null : itemAt(track, col, lane);
  };
  const onTrackMove = (e: React.PointerEvent) => {
    const hit = trackHit(e, e.currentTarget as HTMLElement);
    if (!hit) { if (trackHover) setTrackHover(null); return; }
    setTrackHover({ x: e.clientX, y: e.clientY, hit });
  };
  const onTrackClick = (e: React.MouseEvent) => {
    const hit = trackHit(e, e.currentTarget as HTMLElement);
    if (!hit || !trackRecord) return;
    const p = hit.item.parts[hit.part] ?? hit.item.parts[0];
    if (p) gotoRange(s.caseId, { recordId: trackRecord, col: p.c0, colEnd: p.c1 - 1 });
    scroller.current?.focus({ preventScroll: true });
  };

  const onTrackDoubleClick = (e: React.MouseEvent) => {
    const hit = trackHit(e, e.currentTarget as HTMLElement);
    if (!hit || !trackRecord) return;
    openFeatureForm(s.caseId, hit.item.ref, trackRecord);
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
  // Marks for the part of the alignment on screen, fetched shortly after scrolling stops. The answer is checked against the
  // tab, the revision and the newest request before it is used.
  useEffect(() => {
    const t = setTimeout(() => {
      // The marks are asked for by the record's row in the case: the span from the first to the last record on screen.
      const lo = rv.record(Math.max(0, v.r0 - 4));
      const hi = rv.record(Math.min(rows - 1, v.r1 + 3));
      void loadMarks(s.caseId, { rowStart: Math.max(0, lo), rowEnd: Math.max(0, hi) + 1, colStart: Math.max(0, v.c0 - 40), colEnd: v.c1 + 40 });
    }, 140);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.caseId, s.summary.revision, v.r0, v.r1, v.c0, v.c1, rv]);
  const sel = s.sel;
  const marks = marksOf(s);
  const readText = s.readout?.text ?? '';
  // What assistive technology hears for the active cell: record, column, ungapped position, value, selection, review state.
  const activeCellText = (() => {
    if (!sel || selRow < 0) return '';
    const rec = s.summary.records[selRow];
    const parts = [`Record ${selRow + 1} of ${records}, ${describedName(rec?.header ?? '')}`, readText];
    if (rv.filtered) parts.push(`Row ${selDisp + 1} of ${rows} shown; ${records - rows} hidden`);
    if (trackReady && !trackNote) for (const f of coveringAt(track, sel.col).slice(0, 4)) parts.push(`Feature: ${describeItem(f)}`);
    if (sel.colEnd > sel.col) parts.push(`Selection covers alignment columns ${sel.col + 1} to ${sel.colEnd + 1}`);
    if (s.readout?.ambiguous) parts.push('Ambiguous symbol, kept as it is');
    const scheme = groupSchemeOf(s);
    const grp = scheme ? groupOfLetter(scheme, s.readout?.symbol ?? null) : null;
    if (scheme && grp) parts.push(`${scheme.label}: ${grp.label}`);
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
        <div className="srcpair" role="group" aria-label={`Original and current text of ${displayName(s.summary.records[selRow]?.header ?? '')}, scrolling together with the grid. Marks under the current text are the changes.`} data-testid="compare-pair">
          <div className="srcrow" data-testid="source-strip">
            <div className="ov-label" style={{ width: gutterWidth }} title={displayName(s.summary.records[selRow]?.header ?? '')}>Original · <Name text={s.summary.records[selRow]?.header ?? ''} /></div>
            <div className="srcpin"><canvas ref={srcCv} aria-hidden="true" /></div>
          </div>
          <div className="srcrow" data-testid="current-strip">
            <div className="ov-label" style={{ width: gutterWidth }} title="The same record as it is now; marks show where it differs from the original">Current · changes marked</div>
            <div className="srcpin"><canvas ref={curCv} aria-hidden="true" /></div>
          </div>
        </div>
      ) : null}
      {rv.filtered ? (
        <div className="filterbar" role="status" aria-live="polite" data-testid="row-filter-bar" data-shown={rows} data-total={records} data-hidden={records - rows}>
          <span data-testid="row-filter-count"><strong>{rows}</strong> of {records} records shown, {records - rows} hidden</span>
          <span className="sub">Hidden records are still in the case. Exports, Find and replace, analysis and changes to columns include them.</span>
          <span className="grow" />
          <button type="button" onClick={() => setPanel('filter')} data-testid="row-filter-change">Change filter…</button>
          <button type="button" onClick={() => showAllRows(s.caseId)} data-testid="show-all-rows">Show all rows</button>
        </div>
      ) : null}
      {pins.length > 0 ? (
        <div className="pinrows" role="group" aria-label={`Pinned rows, ${pins.length}`} data-testid="pinned-rows">
          {pins.map((p, i) => {
            const rec = s.summary.records[p.row];
            const name = rec?.header ?? '';
            return (
              <div key={p.id} className="pinrow" style={{ height: m.cellH }} data-testid="pinned-row" data-record={p.id} data-row={p.row + 1}>
                <div className="pinlabel" style={{ width: gutterWidth }}>
                  <button type="button" className="pinname" title={`${displayName(name)} (row ${p.row + 1}). Click to select this row.`} onClick={() => select(s.caseId, p.id, s.sel?.col ?? 0)} data-testid="pinned-name">
                    <span className="name"><Name text={name} /></span>
                    {s.referenceId === p.id ? <span className="tag">ref</span> : null}
                  </button>
                  <button type="button" className="pinoff" aria-label={`Unpin ${displayName(name)}`} title="Unpin this row" onClick={() => togglePinRow(s.caseId, p.id)} data-testid="unpin-row">×</button>
                </div>
                <div className="pinpin" onPointerDown={(e) => onPinDown(e, p.id)} onPointerMove={onPinMove} onPointerUp={onPinUp} onPointerCancel={() => { pinDrag.current = null; }} aria-hidden="true">
                  <canvas ref={(el) => { pinCvs.current[i] = el; }} data-layer="pinned" />
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
      {s.showFeatures ? (
        <div className="trackrow" role="group" aria-label={`Feature track of ${describedName(s.summary.records.find((r) => r.id === trackRecord)?.header ?? '')}${trackReady && !trackNote ? `: ${track.items.length} features${track.hidden ? `, ${track.hidden} without room` : ''}${track.notPlaced ? `, ${track.notPlaced} cannot be placed` : ''}` : ''}`} data-testid="feature-track" data-features={trackReady ? track.items.length : -1} data-hidden={track.hidden} data-not-placed={track.notPlaced}>
          <div className="tracklabel" style={{ width: gutterWidth }} title={`Features of the selected record. Click one to select it, double-click to edit it. "source" features are not drawn.${track.hidden ? ` ${track.hidden} more have no room here; see Annotated features.` : ''}${track.notPlaced ? ` ${track.notPlaced} cannot be placed in this revision.` : ''}`}>
            <span className="name">Features · <Name text={s.summary.records.find((r) => r.id === trackRecord)?.header ?? ''} /></span>
            {track.hidden > 0 ? <span className="tag" data-testid="track-hidden">+{track.hidden} hidden</span> : null}
            {track.notPlaced > 0 ? <span className="tag" data-testid="track-not-placed">{track.notPlaced} not placed</span> : null}
          </div>
          <div className="trackpin" style={{ height: trackH }} onPointerMove={onTrackMove} onPointerLeave={() => setTrackHover(null)} onClick={onTrackClick} onDoubleClick={onTrackDoubleClick}>
            <canvas ref={trackCv} data-layer="features" aria-hidden="true" />
            {trackNote ? <div className="trackmsg" data-testid="track-note">{trackNote}</div> : null}
          </div>
          {trackHover ? (
            <div className="track-tip" role="tooltip" data-testid="track-tip" style={{ left: Math.min(trackHover.x + 12, Math.max(0, window.innerWidth - 300)), top: trackHover.y + 16 }}>
              <strong>{trackHover.hit.item.key}{trackHover.hit.item.label ? ` ${trackHover.hit.item.label}` : ''}</strong>
              <div className="sub">{describeItem(trackHover.hit.item).split(': ').slice(1).join(': ')}</div>
              <div className="sub">{trackHover.hit.item.origin === 'file' ? 'In the file' : 'As written when it was made'}: {trackHover.hit.item.location}</div>
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="editor-main">
        <Gutter s={s} m={m} top={vpPos.top} first={v.r0} last={v.r1} width={gutterWidth} />
        <div className="canvas-col">
          <div className="ruler" aria-hidden="true"><canvas ref={rulerCv} /></div>
          <div
            ref={scroller}
            className="scroller"
            tabIndex={0}
            role="grid"
            aria-label={rv.filtered ? `Sequence grid, ${rows} of ${records} records shown, ${cols} alignment columns` : `Sequence grid, ${rows} records, ${cols} alignment columns`}
            aria-rowcount={rows}
            aria-colcount={cols}
            aria-activedescendant={sel && selDisp >= 0 ? 'active-cell' : undefined}
            data-testid="sequence-grid"
            data-cell-w={m.cellW}
            data-cell-h={m.cellH}
            data-first-col={v.c0 + 1}
            data-last-col={v.c1}
            onScroll={onScroll}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={() => setHoverMark(null)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          >
            <div className="layers" style={{ width: size.w, height: size.h, marginBottom: -size.h }} aria-hidden="true">
              <canvas ref={textCv} data-layer="text" />
              <canvas ref={selCv} data-layer="selection" style={{ pointerEvents: 'none' }} />
              <canvas ref={evCv} data-layer="evidence" style={{ pointerEvents: 'none' }} />
            </div>
            <div style={{ width: total.w, height: total.h }} />
            {hoverMark ? (
              <div className="mark-tip" role="tooltip" data-testid="mark-tip" style={{ left: Math.min(Math.max(0, hoverMark.x + 12), Math.max(0, size.w - 280)), top: Math.max(0, hoverMark.y + 14) + (scroller.current?.scrollTop ?? 0) }}>
                <strong>{hoverMark.mark.removedSymbols + hoverMark.mark.removedGaps} removed here</strong>
                <div className="sub">{hoverMark.mark.removedSymbols} symbol{hoverMark.mark.removedSymbols === 1 ? '' : 's'}, {hoverMark.mark.removedGaps} gap{hoverMark.mark.removedGaps === 1 ? '' : 's'} · left edge of column {hoverMark.mark.boundary + 1}</div>
                {hoverMark.mark.events.slice(0, 3).map((ev) => (
                  <div key={ev.eventId} className="sub">{ev.inherited ? 'Made unaligned' : `Revision ${ev.revisionNumber}`}: {ev.summary}</div>
                ))}
              </div>
            ) : null}
            {/* The focused cell, exposed to assistive technology without mirroring the whole grid. */}
            {sel && selRow >= 0 ? (
              <div role="row" aria-rowindex={selDisp + 1} className="sr">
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

function Gutter({ s, m, top, first, last, width }: { s: Session; m: { cellH: number }; top: number; first: number; last: number; width: number }) {
  // Drag and drop of a record to another row. A drag only moves rows in Quick edit; in Navigate it explains itself and moves nothing.
  const [drag, setDrag] = useState<{ recordId: string; from: number; over: number } | null>(null);
  const press = useRef<{ recordId: string; from: number; y: number; moved: boolean; told: boolean } | null>(null);
  const rowsEl = useRef<HTMLDivElement>(null);
  const rv = rowViewOf(s);
  // Where a drop lands: the record row of the shown row under the pointer, so the record takes the place of a record on screen.
  const targetRow = (clientY: number): number => {
    const r = rowsEl.current?.getBoundingClientRect();
    if (!r) return 0;
    const display = Math.max(0, Math.min(rv.count - 1, Math.floor((clientY - r.top + top) / m.cellH)));
    return Math.max(0, rv.record(display));
  };
  const onDown = (e: React.PointerEvent, recordId: string, from: number) => {
    if (e.button !== 0) return;
    press.current = { recordId, from, y: e.clientY, moved: false, told: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p || Math.abs(e.clientY - p.y) < 6) return;
    p.moved = true;
    if (s.mode !== 'quick') {
      if (!p.told) { p.told = true; store.toast('info', 'Rows are only moved by dragging in Quick edit.', 'Switch to Quick edit (Ctrl+Alt+E), or use Alt+Shift+Up and Alt+Shift+Down to move the selected record.'); }
      return;
    }
    setDrag({ recordId: p.recordId, from: p.from, over: targetRow(e.clientY) });
  };
  const onUp = (e: React.PointerEvent) => {
    const p = press.current;
    press.current = null;
    const d = drag;
    setDrag(null);
    try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* not captured */ }
    if (p?.moved && d && d.over !== d.from) void moveRowTo(s.caseId, d.recordId, d.over);
  };
  const items = [];
  const pinnedIds = new Set(pinnedRows(s).map((p) => p.id));
  for (let d = Math.max(0, first - 1); d < Math.min(rv.count, last + 1); d++) {
    const r = rv.record(d);
    const rec = s.summary.records[r];
    if (!rec) continue;
    const br = selectionRows(s);
    const active = s.sel?.recordId === rec.id || (!!br && r >= br.first && r <= br.last);
    const isRef = s.referenceId === rec.id;
    const isPinned = pinnedIds.has(rec.id);
    items.push(
      <button
        key={rec.id}
        type="button"
        tabIndex={-1}
        className={`glabel${active ? ' active' : ''}`}
        style={{ top: d * m.cellH - top, height: m.cellH }}
        title={displayName(rec.header)}
        data-record={rec.id}
        onClick={() => select(s.caseId, rec.id, s.sel?.col ?? 0)}
        onPointerDown={(e) => onDown(e, rec.id, r)}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => { press.current = null; setDrag(null); }}
      >
        <span className="name"><Name text={rec.header} /></span>
        {isRef ? <span className="tag">ref</span> : null}
        {isPinned ? <span className="tag" title="Pinned above the grid">pin</span> : null}
        <span className="n mono">{rec.symbols}</span>
      </button>,
    );
  }
  return (
    <div className="gutter" style={{ width }} data-testid="gutter">
      <div className="gh"><span>Records · {rv.filtered ? `${rv.count} of ${s.summary.records.length}` : s.summary.records.length}</span><span>length</span></div>
      <div className="rows" ref={rowsEl}>
        {items}
        {drag && <div className="drop-line" data-testid="drop-line" data-over={drag.over} style={{ top: (drag.over > drag.from ? rv.display(drag.over) + 1 : rv.display(drag.over)) * m.cellH - top }} />}
      </div>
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
