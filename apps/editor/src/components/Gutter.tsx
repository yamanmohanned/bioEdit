import { useRef, useState } from 'react';
import { moveRowTo } from '../quick';
import { pinnedRows, rowViewOf, select, selectionRows, store, useStore } from '../store';
import type { Session } from '../store';
import { Name } from './Name';
import { displayName } from '../alias';

export function Gutter({ s, m, top, first, last, width, testid = 'gutter' }: { s: Session; m: { cellH: number }; top: number; first: number; last: number; width: number; testid?: string }) {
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
    <div className="gutter" style={{ width }} data-testid={testid}>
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
