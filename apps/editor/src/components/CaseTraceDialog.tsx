import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TraceCaseCalls, TraceCaseSamples } from '@seqstudio/contracts';
import { api } from '../api';
import { commitTraceEdit, doRedo, doUndo, errorOf, useStore } from '../store';
import { useDevicePixelRatio } from '../hooks';
import { bucketMax, centreOn, clampStart, layoutBases, nearestPosition } from '../trace-math';
import { editForKey, planTraceEdit, traceCountsLine, TRACE_LETTERS } from '../trace-case-logic';
import type { TraceEdit, TraceLetter } from '../trace-case-logic';
import { Modal } from './Dialogs';

const int = (n: number) => n.toLocaleString('en-US');
const css = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
const H = 270, TOP = 78, MAX_ROWS = 200;
type Failure = { message: string; action?: string | undefined };

/**
 * The trace of a case made from a trace file, drawn under the text of the revision on screen. Each base of the text sits on the peak of
 * the call it descends from; a base that was changed shows the call the base caller made, a base that was added has no peak, and a
 * call that was deleted is marked where its peak is. Every edit made here is an ordinary edit of the case text: a new revision with
 * the reason given, which Undo takes back. The trace file and the exact copy of it kept with the case are never written.
 */
export function CaseTraceDialog({ caseId, onClose }: { caseId: string; onClose: () => void }) {
  const s = useStore((x) => x.sessions[caseId]);
  const look = useStore((x) => `${x.settings.theme}/${x.settings.contrast}/${x.settings.palette}`);
  const revision = s?.summary.revision ?? '';
  const recordId = s?.summary.records[0]?.id ?? '';
  const trace = s?.summary.quality?.trace;
  const fileName = s?.summary.quality?.fileName ?? '';
  const [samples, setSamples] = useState<TraceCaseSamples | null>(null);
  const [calls, setCalls] = useState<TraceCaseCalls | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [reason, setReason] = useState('');
  const [letter, setLetter] = useState<TraceLetter>('N');
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState<number | null>(null);
  const [width, setWidth] = useState(840);
  const [zoom, setZoom] = useState(3);
  const [start, setStart] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; start: number } | null>(null);
  const asked = useRef(0);
  const dpr = useDevicePixelRatio();

  // The four traces of the file come from the exact copy kept with the case, once.
  useEffect(() => {
    let current = true;
    api<TraceCaseSamples>('trace.caseSamples', { caseId }).then((r) => { if (current) setSamples(r); }).catch((e) => { if (current) setFailure(errorOf(e)); });
    return () => { current = false; };
  }, [caseId]);
  // The calls follow the revision on screen: every edit, Undo, Redo and restore gives a new answer.
  useEffect(() => {
    if (!revision || !recordId) return;
    const n = ++asked.current;
    api<TraceCaseCalls>('trace.caseCalls', { caseId, revision, recordId }).then((r) => { if (n === asked.current) { setCalls(r); setFailure(null); } }).catch((e) => { if (n === asked.current) setFailure(errorOf(e)); });
  }, [caseId, revision, recordId]);

  const positions = useMemo(() => (calls ? layoutBases(calls.peaks) : []), [calls]);
  const sampleCount = samples?.sampleCount ?? 0;
  const viewSamples = width / zoom;
  const yMax = useMemo(() => {
    let m = 1;
    for (const c of samples?.channels ?? []) for (const v of c.samples) if (v > m) m = v;
    return m;
  }, [samples]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(320, Math.floor(el.clientWidth))));
    ro.observe(el);
    setWidth(Math.max(320, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, [samples]);

  const select = useCallback((i: number | null) => {
    setSel(i);
    const p = i === null ? undefined : positions[i];
    if (p !== undefined && (p < start + 20 / zoom || p > start + viewSamples - 20 / zoom)) setStart(centreOn(p, sampleCount, viewSamples));
  }, [positions, start, zoom, viewSamples, sampleCount]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !samples || !calls) return;
    c.width = Math.max(1, Math.round(width * dpr));
    c.height = Math.max(1, Math.round(H * dpr));
    c.style.width = `${width}px`;
    c.style.height = `${H}px`;
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, H);
    const ink = css('--ink', '#172625'), faint = css('--faint', '#4F5F5C'), grid = css('--grid', '#D3D9D4'), teal = css('--teal', '#00685F'), danger = css('--danger', '#A32B1B');
    const colour: Record<string, string> = { A: css('--sym-a', '#1A6B3A'), C: css('--sym-c', '#1F4E9C'), G: css('--sym-g', '#6B3FA0'), T: css('--sym-t', '#A32B1B') };
    const mono = css('--mono', 'monospace');
    g.font = `13px ${mono}`;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.strokeStyle = grid; g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, H - 0.5); g.lineTo(width, H - 0.5); g.stroke();
    const plotH = H - TOP - 4;
    for (const ch of samples.channels) {
      g.strokeStyle = colour[ch.base] ?? ink; g.lineWidth = 1.4;
      g.beginPath();
      const perPx = 1 / zoom;
      for (let x = 0; x < width; x++) {
        const a = Math.floor(start + x * perPx), b = Math.floor(start + (x + 1) * perPx);
        if (a >= ch.samples.length) break;
        const v = zoom >= 1 ? (ch.samples[Math.min(ch.samples.length - 1, Math.round(start + x * perPx))] as number) : bucketMax(ch.samples, a, b);
        const y = H - 2 - (v / yMax) * plotH;
        if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
    }
    const px = (sample: number) => (sample - start) * zoom;
    // calls deleted from the text: a struck-through letter at the peak it was called on
    for (const d of calls.gone) {
      const x = px(d.peak);
      if (x < -10 || x > width + 10) continue;
      g.fillStyle = danger; g.font = `11px ${mono}`;
      g.fillText(d.base, x, 62);
      g.fillRect(x - 5, 58, 10, 1);
      g.font = `13px ${mono}`;
    }
    for (let i = 0; i < calls.length; i++) {
      const x = px(positions[i] as number);
      if (x < -10 || x > width + 10) continue;
      const base = calls.bases[i] ?? '?';
      const st = calls.status[i];
      if (i === sel) { g.fillStyle = 'rgba(0,104,95,.16)'; g.fillRect(x - 8, 0, 16, H); }
      if (st === 'c') { g.fillStyle = 'rgba(214,138,0,.28)'; g.fillRect(x - 7, 2, 14, 34); }
      if (st === 'i') { g.fillStyle = 'rgba(0,104,95,.26)'; g.fillRect(x - 7, 2, 14, 34); }
      g.fillStyle = colour[base.toUpperCase()] ?? ink;
      g.fillText(base, x, 14);
      if (st === 'c') { g.fillStyle = faint; g.font = `10px ${mono}`; g.fillText(calls.calls[i] ?? '?', x, 32); g.font = `13px ${mono}`; }
      if (st === 'i') { g.fillStyle = teal; g.font = `10px ${mono}`; g.fillText('+', x, 32); g.font = `13px ${mono}`; }
      if (zoom >= 3 && (i + 1) % 10 === 0) { g.fillStyle = faint; g.font = `10px ${mono}`; g.fillText(String(i + 1), x, 48); g.font = `13px ${mono}`; }
      const qv = calls.quality[i] ?? -1;
      if (qv >= 0) {
        const h = Math.min(1, qv / 60) * 22;
        g.fillStyle = qv >= 30 ? teal : qv >= 20 ? faint : danger;
        g.fillRect(x - 2, 72 - h, 4, h);
      } else {
        g.strokeStyle = faint; g.lineWidth = 1; g.strokeRect(x - 1.5, 71.5 - 3, 3, 3);
      }
      g.strokeStyle = grid; g.lineWidth = 1;
      if ((calls.peaks[i] as number) >= 0) { g.beginPath(); g.moveTo(x + 0.5, TOP - 4); g.lineTo(x + 0.5, TOP); g.stroke(); }
    }
  }, [samples, calls, positions, width, zoom, start, sel, yMax, dpr, look]);

  const edit = async (e: TraceEdit) => {
    if (busy || !calls) return;
    const plan = planTraceEdit(recordId, calls.bases, sel, e);
    if ('problem' in plan) { setProblem(plan.problem); return; }
    setProblem(null); setBusy(true);
    const refused = await commitTraceEdit(caseId, plan.operation, reason);
    setBusy(false);
    if (refused) { setProblem(refused.action ? `${refused.message} ${refused.action}` : refused.message); return; }
    setStatus(plan.done);
    setSel(plan.selectAfter);
    wrap.current?.focus();
  };
  const undoRedo = async (which: 'undo' | 'redo') => {
    if (busy) return;
    setBusy(true); setProblem(null);
    await (which === 'undo' ? doUndo(caseId) : doRedo(caseId));
    setBusy(false);
    setStatus(which === 'undo' ? 'Undone.' : 'Redone.');
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (!calls) return;
    const n = calls.length;
    const step = (d: number) => { e.preventDefault(); select(Math.max(0, Math.min(n - 1, (sel ?? (d > 0 ? -1 : n)) + d))); };
    if (e.key === 'ArrowRight') step(e.ctrlKey ? 10 : 1);
    else if (e.key === 'ArrowLeft') step(e.ctrlKey ? -10 : -1);
    else if (e.key === 'Home') { e.preventDefault(); select(0); setStart(0); }
    else if (e.key === 'End') { e.preventDefault(); select(n - 1); }
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); setZoom((z) => Math.min(24, z * 1.25)); }
    else if (e.key === '-') { e.preventDefault(); setZoom((z) => Math.max(0.1, z / 1.25)); }
    else if (e.key === 'PageDown') { e.preventDefault(); setStart(clampStart(start + viewSamples * 0.9, sampleCount, viewSamples)); }
    else if (e.key === 'PageUp') { e.preventDefault(); setStart(clampStart(start - viewSamples * 0.9, sampleCount, viewSamples)); }
    else {
      const ed = editForKey(e);
      if (ed) { e.preventDefault(); void edit(ed); }
    }
  };

  if (!s || !trace) return null;
  const selBase = calls && sel !== null && sel < calls.length ? calls.bases[sel] : null;
  const readout = !calls ? 'Reading the trace…'
    : sel === null || selBase === undefined || selBase === null ? 'No base selected. Click a base, or press an arrow key.'
    : (() => {
      const st = calls.status[sel] ?? 'u';
      const q = calls.quality[sel] ?? -1;
      const was = st === 'c' ? ` · changed from ${calls.calls[sel]}, the call in the file` : st === 'i' ? ' · added here, not in the file' : ' · as called';
      return `Base ${int(sel + 1)} of ${int(calls.length)}: ${selBase}${was}${q >= 0 ? ` · quality ${q}` : ' · no measured quality'}${(calls.peaks[sel] as number) >= 0 ? ` · peak at sample ${int(calls.peaks[sel] as number)}` : ' · no peak'}`;
    })();
  const rows = calls ? calls.changes.slice(0, MAX_ROWS) : [];
  const totalChanges = calls ? calls.counts.changed + calls.counts.inserted + calls.counts.deleted : 0;
  const letterButtons = (
    <select value={letter} onChange={(e) => setLetter(e.target.value as TraceLetter)} aria-label="Base to put in" data-testid="case-trace-letter">
      {TRACE_LETTERS.map((l) => <option key={l} value={l}>{l}</option>)}
    </select>
  );
  return (
    <Modal
      title={`Trace under ${s.summary.records[0]?.header.split(/\s+/)[0] ?? 'the read'} · ${fileName}`}
      onClose={onClose} testid="case-trace-dialog" wide
      footer={<button type="button" className="primary" data-autofocus onClick={onClose} data-testid="case-trace-close">Close</button>}
    >
      <p className="sub" style={{ marginTop: 0 }} data-testid="case-trace-note">
        The {trace.format === 'abif' ? 'AB1' : 'SCF'} file is not changed, and neither is the exact copy of it kept with this case. Edits here change the text of the case as a new revision, with the reason you give; the trace stays as the instrument wrote it.
      </p>
      {failure && <div className="notice error" role="alert" data-testid="case-trace-error"><strong>{failure.message}</strong>{failure.action && <div className="sub">{failure.action}</div>}</div>}
      {samples && calls && (
        <div className="stack">
          <div className="row">
            <button type="button" onClick={() => setZoom((z) => Math.max(0.1, z / 1.25))} aria-label="Zoom out" data-testid="case-trace-zoom-out">−</button>
            <button type="button" onClick={() => setZoom((z) => Math.min(24, z * 1.25))} aria-label="Zoom in" data-testid="case-trace-zoom-in">+</button>
            <label className="sub" htmlFor="case-trace-scroll">Position</label>
            <input id="case-trace-scroll" type="range" min={0} max={Math.max(0, sampleCount - Math.floor(viewSamples))} value={Math.round(start)} onChange={(e) => setStart(clampStart(Number(e.target.value), sampleCount, viewSamples))} data-testid="case-trace-scroll" style={{ flex: 1, minWidth: '8rem' }} />
            <button type="button" disabled={busy || !s.summary.canUndo} onClick={() => void undoRedo('undo')} data-testid="case-trace-undo">Undo</button>
            <button type="button" disabled={busy || !s.summary.canRedo} onClick={() => void undoRedo('redo')} data-testid="case-trace-redo">Redo</button>
          </div>
          <div
            ref={wrap} tabIndex={0} className="trace-wrap" role="group" data-testid="case-trace-view" aria-describedby="case-trace-readout"
            aria-label="Chromatogram with the bases of the case. Arrow keys move between bases; A, C, G, T and N change the selected base; Delete deletes it; plus and minus zoom."
            onKeyDown={onKey}
            onWheel={(e) => { if (e.ctrlKey) setZoom((z) => Math.max(0.1, Math.min(24, z * (e.deltaY < 0 ? 1.15 : 1 / 1.15)))); else setStart(clampStart(start + (e.deltaY + e.deltaX) / zoom, sampleCount, viewSamples)); }}
          >
            <canvas
              ref={canvas} data-testid="case-trace-canvas" role="img" aria-label={`Chromatogram of ${fileName} under ${calls.length} bases`}
              onPointerDown={(e) => { drag.current = { x: e.clientX, start }; e.currentTarget.setPointerCapture(e.pointerId); }}
              onPointerMove={(e) => { const d = drag.current; if (d && e.buttons) setStart(clampStart(d.start - (e.clientX - d.x) / zoom, sampleCount, viewSamples)); }}
              onPointerUp={(e) => {
                const d = drag.current; drag.current = null;
                if (d && Math.abs(e.clientX - d.x) < 4) {
                  const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
                  const i = nearestPosition(positions, start + x / zoom, 10 / zoom);
                  select(i < 0 ? null : i);
                  wrap.current?.focus();
                }
              }}
            />
          </div>
          <div id="case-trace-readout" role="status" aria-live="polite" data-testid="case-trace-readout">{readout}</div>
          <div className="row" role="group" aria-label="Edit the selected base">
            <label className="sub" htmlFor="case-trace-reason">Reason (kept with each change)</label>
            <input id="case-trace-reason" type="text" autoComplete="off" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="for example: clear G peak, N was a miscall" data-testid="case-trace-reason" style={{ flex: 1, minWidth: '12rem' }} />
          </div>
          <div className="row" role="group" aria-label="Change the selected base">
            {letterButtons}
            <button type="button" disabled={busy || sel === null} onClick={() => void edit({ kind: 'change', letter })} data-testid="case-trace-change">Change the base to it</button>
            <button type="button" disabled={busy || sel === null} onClick={() => void edit({ kind: 'insert', letter, where: 'before' })} data-testid="case-trace-insert-before">Add it before</button>
            <button type="button" disabled={busy || sel === null} onClick={() => void edit({ kind: 'insert', letter, where: 'after' })} data-testid="case-trace-insert-after">Add it after</button>
            <button type="button" disabled={busy || sel === null} onClick={() => void edit({ kind: 'delete' })} data-testid="case-trace-delete">Delete the base</button>
          </div>
          {problem && <div className="notice error" role="alert" data-testid="case-trace-problem">{problem}</div>}
          <div role="status" aria-live="polite" className="sub" data-testid="case-trace-status">{status}</div>
          <div data-testid="case-trace-counts">{traceCountsLine(calls.counts, calls.length)}</div>
          <div className="sub">In the picture: a base on an amber ground was changed (the small letter is the call in the file); on a teal ground it was added and has no peak; a red struck-through letter is a deleted call, where its peak is; a hollow square instead of a bar means no measured quality.</div>
          <details open>
            <summary data-testid="case-trace-changes-summary">Changes from the calls in the file ({int(totalChanges)})</summary>
            {totalChanges === 0 ? <p className="sub" data-testid="case-trace-no-changes">No change: the text is the base calls of the file.</p> : (
              <div style={{ maxHeight: '14rem', overflow: 'auto' }}>
                <table className="plain" data-testid="case-trace-changes">
                  <thead><tr><th>Revision</th><th>Position</th><th>Change</th><th>Reason</th><th>Author</th><th>When</th></tr></thead>
                  <tbody>
                    {rows.map((c, i) => (
                      <tr key={i} data-testid="case-trace-change-row">
                        <td>{c.revisionNumber}</td>
                        <td>{c.kind === 'deleted' ? <span>before {int(c.position)}</span> : <button type="button" className="link" onClick={() => select(c.position - 1)}>{int(c.position)}</button>}</td>
                        <td>{c.kind === 'changed' ? `call ${c.call}: ${c.was} → ${c.now}` : c.kind === 'inserted' ? `${c.now} added` : `call ${c.call} (${c.was}) deleted`}</td>
                        <td>{c.reason ?? <span className="sub">none given</span>}</td>
                        <td>{c.author}</td>
                        <td>{new Date(c.at).toLocaleString('en-GB')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {totalChanges > rows.length && <p className="sub" data-testid="case-trace-more">Showing the first {int(rows.length)} of {int(totalChanges)} changes. The Changes list of the case has every revision.</p>}
              </div>
            )}
          </details>
        </div>
      )}
    </Modal>
  );
}
