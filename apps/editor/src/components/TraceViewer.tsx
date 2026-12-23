import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TraceAbif, TraceFastq, TraceScf } from '@seqstudio/contracts';
import { closeTraceView, loadTrace, traceToCase, useStore } from '../store';
import { Modal } from './Dialogs';
import { FastqTrim } from './FastqTrim';
import { FastqEdit } from './FastqEdit';
import { useDevicePixelRatio } from '../hooks';
import { copyText } from '../clipboard';
import { binMeans, bucketMax, centreOn, clampStart, nearestBase, qualitySummary } from '../trace-math';

const num = (n: number, d = 1) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
const int = (n: number) => n.toLocaleString('en-US');
const css = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

/** Sequencing traces (AB1, SCF) and FASTQ reads, opened for viewing only. The file is never changed and no case is created. */
export function TraceDialog() {
  const t = useStore((x) => x.trace);
  if (!t) return null;
  const f = t.files[t.index];
  const entry = f ? t.loaded[f.grantId] : undefined;
  const result = entry?.result ?? null;
  return (
    <Modal
      title={t.files.length > 1 ? `Trace viewer · ${f?.name ?? ''} (${t.index + 1} of ${t.files.length})` : `Trace viewer · ${f?.name ?? ''}`}
      onClose={closeTraceView} testid="trace-dialog" wide
      footer={
        <>
          {t.files.length > 1 && (
            <>
              <button type="button" disabled={t.index === 0 || t.busy} onClick={() => void loadTrace(t.index - 1)} data-testid="trace-prev">Previous file</button>
              <button type="button" disabled={t.index >= t.files.length - 1 || t.busy} onClick={() => void loadTrace(t.index + 1)} data-testid="trace-next">Next file</button>
            </>
          )}
          <button type="button" className="primary" data-autofocus onClick={closeTraceView} data-testid="trace-close">Close</button>
        </>
      }
    >
      <p className="sub" style={{ marginTop: 0 }} data-testid="trace-readonly">Read-only view. The file is not changed and nothing is added to your cases unless you choose to open the base calls or trimmed reads as a case.</p>
      {t.busy && <div role="status" data-testid="trace-busy">Reading the file…</div>}
      {entry?.error && (
        <div className="notice error" role="alert" data-testid="trace-error">
          <strong>{entry.error.message}</strong>{entry.error.action && <div className="sub">{entry.error.action}</div>}
        </div>
      )}
      {(result?.kind === 'abif' || result?.kind === 'scf') && <AbifView key={f?.grantId} t={result} />}
      {result?.kind === 'fastq' && <FastqView key={f?.grantId} t={result} grantIndex={t.index} grantId={f?.grantId ?? ''} />}
    </Modal>
  );
}

function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return <dl className="about-facts" data-testid="trace-facts">{rows.map(([k, v]) => <><dt key={`k${k}`}>{k}</dt><dd key={`v${k}`}>{v}</dd></>)}</dl>;
}

function Warnings({ list }: { list: string[] }) {
  if (list.length === 0) return null;
  return <ul className="issues" data-testid="trace-warnings">{list.map((w, i) => <li key={i} className="warn">{w}</li>)}</ul>;
}

const H = 250, TOP = 64;

function AbifView({ t }: { t: TraceAbif | TraceScf }) {
  const look = useStore((x) => `${x.settings.theme}/${x.settings.contrast}/${x.settings.palette}`);
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(840);
  const [zoom, setZoom] = useState(3); // pixels per sample
  const [start, setStart] = useState(0);
  const [sel, setSel] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const dpr = useDevicePixelRatio();
  const peaks = t.peakPositions;
  const viewSamples = width / zoom;
  const q = useMemo(() => (t.quality ? qualitySummary(t.quality) : null), [t.quality]);
  const yMax = useMemo(() => {
    let m = 1;
    for (const c of t.channels) for (const v of c.samples) if (v > m) m = v;
    return m;
  }, [t.channels]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(320, Math.floor(el.clientWidth))));
    ro.observe(el);
    setWidth(Math.max(320, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, []);

  const zoomTo = useCallback((next: number, anchorX?: number) => {
    const z = Math.max(0.1, Math.min(24, next));
    setZoom((old) => {
      const ax = anchorX ?? width / 2;
      const sampleAtAnchor = start + ax / old;
      setStart(clampStart(sampleAtAnchor - ax / z, t.sampleCount, width / z));
      return z;
    });
  }, [start, width, t.sampleCount]);

  const select = useCallback((i: number | null) => {
    setSel(i);
    if (i !== null && peaks && peaks[i] !== undefined) {
      const p = peaks[i] as number;
      if (p < start + 20 / zoom || p > start + viewSamples - 20 / zoom) setStart(centreOn(p, t.sampleCount, viewSamples));
    }
  }, [peaks, start, zoom, viewSamples, t.sampleCount]);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    c.width = Math.max(1, Math.round(width * dpr));
    c.height = Math.max(1, Math.round(H * dpr));
    c.style.width = `${width}px`;
    c.style.height = `${H}px`;
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, H);
    const ink = css('--ink', '#172625'), faint = css('--faint', '#4F5F5C'), grid = css('--grid', '#D3D9D4'), teal = css('--teal', '#00685F');
    const colour: Record<string, string> = { A: css('--sym-a', '#1A6B3A'), C: css('--sym-c', '#1F4E9C'), G: css('--sym-g', '#6B3FA0'), T: css('--sym-t', '#A32B1B') };
    g.font = `13px ${css('--mono', 'monospace')}`;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    // baseline and the quality scale
    g.strokeStyle = grid; g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, H - 0.5); g.lineTo(width, H - 0.5); g.stroke();
    const plotH = H - TOP - 4;
    for (const ch of t.channels) {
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
    if (peaks) {
      const lo = nearestBase(peaks, start, Infinity), hi = nearestBase(peaks, start + viewSamples, Infinity);
      for (let i = Math.max(0, lo - 1); i <= Math.min(peaks.length - 1, hi + 1); i++) {
        const px = ((peaks[i] as number) - start) * zoom;
        if (px < -10 || px > width + 10) continue;
        const base = t.bases[i] ?? '?';
        if (i === sel) { g.fillStyle = 'rgba(0,104,95,.16)'; g.fillRect(px - 8, 0, 16, H); }
        const qv = t.quality?.[i];
        if (qv !== undefined) {
          const h = Math.min(1, qv / 60) * 22;
          g.fillStyle = qv >= 30 ? teal : qv >= 20 ? faint : css('--danger', '#A32B1B');
          g.fillRect(px - 2, 46 - h, 4, h);
        }
        g.fillStyle = colour[base.toUpperCase()] ?? ink;
        g.fillText(base, px, 14);
        if (zoom >= 3 && (i + 1) % 10 === 0) { g.fillStyle = faint; g.font = `10px ${css('--mono', 'monospace')}`; g.fillText(String(i + 1), px, 28); g.font = `13px ${css('--mono', 'monospace')}`; }
        g.strokeStyle = grid; g.lineWidth = 1;
        g.beginPath(); g.moveTo(px + 0.5, TOP - 6); g.lineTo(px + 0.5, TOP - 2); g.stroke();
      }
    }
  }, [t, width, zoom, start, sel, peaks, yMax, viewSamples, dpr, look]);

  const onPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    if (!peaks) return;
    const i = nearestBase(peaks, start + x / zoom, 10 / zoom);
    select(i < 0 ? null : i);
    wrap.current?.focus();
  };
  const drag = useRef<{ x: number; start: number } | null>(null);

  const onKey = (e: React.KeyboardEvent) => {
    const n = t.bases.length;
    const step = (d: number) => { e.preventDefault(); select(Math.max(0, Math.min(n - 1, (sel ?? (d > 0 ? -1 : n)) + d))); };
    if (e.key === 'ArrowRight') step(e.ctrlKey ? 10 : 1);
    else if (e.key === 'ArrowLeft') step(e.ctrlKey ? -10 : -1);
    else if (e.key === 'Home') { e.preventDefault(); select(0); setStart(0); }
    else if (e.key === 'End') { e.preventDefault(); select(n - 1); }
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomTo(zoom * 1.25); }
    else if (e.key === '-') { e.preventDefault(); zoomTo(zoom / 1.25); }
    else if (e.key === 'PageDown') { e.preventDefault(); setStart(clampStart(start + viewSamples * 0.9, t.sampleCount, viewSamples)); }
    else if (e.key === 'PageUp') { e.preventDefault(); setStart(clampStart(start - viewSamples * 0.9, t.sampleCount, viewSamples)); }
  };

  const selBase = sel === null ? null : t.bases[sel] ?? null;
  const readout = sel === null || selBase === null
    ? 'No base selected. Click a base, or press an arrow key.'
    : `Base ${int(sel + 1)} of ${int(t.bases.length)}: ${selBase}${t.quality?.[sel] !== undefined ? ` · quality ${t.quality[sel]}` : ' · no quality in this file'}${peaks?.[sel] !== undefined ? ` · peak at sample ${int(peaks[sel] as number)}` : ''}`;

  return (
    <div className="stack" data-testid="trace-abif">
      <Facts rows={[
        ['Sample', t.sampleName ?? 'not named in the file'],
        ['File', `${t.fileName} · ${int(t.size)} bytes`],
        ['SHA-256', <code key="h" className="hash" data-testid="trace-sha">{t.sha256}</code>],
        ...(t.kind === 'abif'
          ? [
            ['Format', `ABIF version ${(t.version / 100).toFixed(2)} · ${t.channelKind === 'analysed' ? 'analysed traces' : 'raw (unprocessed) traces'} · ${int(t.sampleCount)} samples per channel`],
            ['Base calls', `${int(t.bases.length)} bases from ${t.basesSource}`],
            ['Quality', q ? `mean ${num(q.mean)} · ${num(q.q20 * 100, 1)}% ≥ Q20 · ${num(q.q30 * 100, 1)}% ≥ Q30 (from ${t.qualitySource})` : 'not available in this file'],
            ['Channels', t.channels.map((c) => c.base).join(' · ') + ' (order from the file, not assumed)'],
          ] as [string, React.ReactNode][]
          : [
            ['Format', `SCF version ${t.version} · ${int(t.sampleCount)} samples per channel · ${t.sampleSize}-byte samples`],
            ['Base calls', `${int(t.bases.length)} bases${t.clip.left || t.clip.right ? ` · the file marks ${t.clip.left} at the start and ${t.clip.right} at the end as clipped (shown, not removed)` : ''}`],
            ['Quality', q ? `mean ${num(q.mean)} · ${num(q.q20 * 100, 1)}% ≥ Q20 · ${num(q.q30 * 100, 1)}% ≥ Q30 (probability value of each called base)` : 'not available in this file'],
            ['Channels', 'A · C · G · T (fixed order of the SCF format)'],
          ] as [string, React.ReactNode][]),
      ]} />
      <Warnings list={[...t.warnings, ...(t.kind === 'abif' && t.otherBases ? [`${t.otherBases.tag} differs from ${t.basesSource} at ${t.otherBases.differingPositions} position(s); the file holds edited base calls. Showing ${t.basesSource}.`] : [])]} />
      <div className="row">
        <button type="button" onClick={() => zoomTo(zoom / 1.25)} data-testid="trace-zoom-out" aria-label="Zoom out">−</button>
        <button type="button" onClick={() => zoomTo(zoom * 1.25)} data-testid="trace-zoom-in" aria-label="Zoom in">+</button>
        <label className="sub" htmlFor="trace-scroll">Position</label>
        <input id="trace-scroll" type="range" min={0} max={Math.max(0, t.sampleCount - Math.floor(viewSamples))} value={Math.round(start)} onChange={(e) => setStart(clampStart(Number(e.target.value), t.sampleCount, viewSamples))} data-testid="trace-scroll" style={{ flex: 1, minWidth: '8rem' }} />
        <button
          type="button" onClick={() => void traceToCase()} disabled={!t.quality || !t.peakPositions} data-testid="trace-to-case"
          title={t.quality && t.peakPositions ? 'Opens the import preview; nothing is stored until you confirm.' : 'Needs a quality value and a peak position for every base call'}
        >Open the base calls as a case…</button>
        <button type="button" onClick={() => { void copyText(t.bases).then((ok) => { setCopied(ok); setTimeout(() => setCopied(false), 1500); }); }} data-testid="trace-copy-bases">{copied ? 'Copied' : 'Copy bases'}</button>
      </div>
      <div
        ref={wrap} tabIndex={0} className="trace-wrap" role="group" aria-label="Chromatogram. Arrow keys move between bases; plus and minus zoom."
        aria-describedby="trace-readout" onKeyDown={onKey} data-testid="trace-view"
        onWheel={(e) => { if (e.ctrlKey) zoomTo(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX - e.currentTarget.getBoundingClientRect().left); else setStart(clampStart(start + (e.deltaY + e.deltaX) / zoom, t.sampleCount, viewSamples)); }}
      >
        <canvas
          ref={canvas} data-testid="trace-canvas" role="img" aria-label={`Chromatogram of ${t.sampleName ?? t.fileName}, ${t.bases.length} bases`}
          onPointerDown={(e) => { drag.current = { x: e.clientX, start }; e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => { const d = drag.current; if (d && e.buttons) setStart(clampStart(d.start - (e.clientX - d.x) / zoom, t.sampleCount, viewSamples)); }}
          onPointerUp={(e) => { const d = drag.current; drag.current = null; if (d && Math.abs(e.clientX - d.x) < 4) onPointer(e); }}
        />
      </div>
      <div id="trace-readout" role="status" aria-live="polite" data-testid="trace-readout">{readout}</div>
      <details>
        <summary>Called sequence ({int(t.bases.length)} bases)</summary>
        <pre className="seqtext" data-testid="trace-bases">{t.bases}</pre>
      </details>
      {t.kind === 'abif' ? (
        <details>
          <summary>Tags in the file ({t.tags.length})</summary>
          <div className="sub" style={{ wordBreak: 'break-word' }}>{t.tags.join(' · ')}</div>
        </details>
      ) : (
        <details>
          <summary>Comments in the file ({t.comments.length})</summary>
          <pre className="seqtext" data-testid="trace-comments">{t.comments.map((c) => (c.key ? `${c.key}=${c.value}` : c.value)).join('\n') || 'none'}</pre>
        </details>
      )}
    </div>
  );
}

function FastqView({ t, grantIndex, grantId }: { t: TraceFastq; grantIndex: number; grantId: string }) {
  const [read, setRead] = useState(0);
  const r = t.sample[read];
  const maxCount = Math.max(1, ...t.histogram);
  const bars = r ? binMeans(r.quality, 600) : [];
  const readMean = r && r.quality.length ? r.quality.reduce((a, b) => a + b, 0) / r.quality.length : null;
  return (
    <div className="stack" data-testid="trace-fastq">
      <Facts rows={[
        ['File', `${t.fileName} · ${int(t.size)} bytes${t.compressed ? ` compressed (${int(t.uncompressedSize)} bytes of FASTQ text)` : ''}`],
        ['SHA-256', <code key="h" className="hash" data-testid="trace-sha">{t.sha256}</code>],
        ['Reads', `${int(t.reads)} reads · ${int(t.bases)} bases · length ${int(t.minLength)}–${int(t.maxLength)}`],
        ['Quality', `mean ${num(t.meanQuality)} · ${num(t.q20 * 100, 1)}% ≥ Q20 · ${num(t.q30 * 100, 1)}% ≥ Q30 · range ${t.minScore}–${t.maxScore}`],
        ['Encoding', (
          <span key="e" className="row">
            <label><input type="radio" name="enc" checked={t.encoding === 'phred33'} onChange={() => void loadTrace(grantIndex, 'phred33')} data-testid="enc-33" /> Phred+33 (Sanger, Illumina 1.8+)</label>
            <label><input type="radio" name="enc" checked={t.encoding === 'phred64'} onChange={() => void loadTrace(grantIndex, 'phred64')} data-testid="enc-64" /> Phred+64 (older Illumina)</label>
          </span>
        )],
      ]} />
      <Warnings list={[...t.warnings, ...(t.truncated ? ['The file has more reads than were read; the summary covers the reads read.'] : [])]} />
      <div className="field">
        <span className="lbl">Quality scores of all bases (count per Phred score)</span>
        <svg viewBox="0 0 470 80" width="100%" height="80" role="img" aria-label="Histogram of base quality scores" data-testid="trace-histogram">
          {t.histogram.map((c, i) => c > 0 ? <rect key={i} x={i * 5} y={78 - (c / maxCount) * 74} width={4} height={(c / maxCount) * 74} fill={i >= 30 ? 'var(--teal)' : i >= 20 ? 'var(--faint)' : 'var(--danger)'}><title>{`Q${i}: ${int(c)} bases`}</title></rect> : null)}
        </svg>
      </div>
      <div className="row">
        <label htmlFor="read-pick">Read</label>
        <select id="read-pick" value={read} onChange={(e) => setRead(Number(e.target.value))} data-testid="read-pick">
          {t.sample.map((x, i) => <option key={i} value={i}>{`${i + 1}. ${x.id} (${int(x.sequence.length)} bases)`}</option>)}
        </select>
        <span className="sub">{t.shown < t.reads ? `First ${int(t.shown)} of ${int(t.reads)} reads` : `All ${int(t.reads)} reads`}</span>
      </div>
      {r && (
        <div className="stack" data-testid="read-detail">
          <div className="sub">{r.description || 'No description in the read name.'}{readMean !== null && ` · mean quality ${num(readMean)}`}</div>
          <svg viewBox="0 0 600 64" width="100%" height="64" role="img" aria-label="Per-base quality of this read" data-testid="read-quality">
            {bars.map((v, i) => <rect key={i} x={i * (600 / bars.length)} y={62 - (Math.min(60, v) / 60) * 58} width={Math.max(0.5, 600 / bars.length - 0.3)} height={(Math.min(60, v) / 60) * 58} fill={v >= 30 ? 'var(--teal)' : v >= 20 ? 'var(--faint)' : 'var(--danger)'} />)}
          </svg>
          <pre className="seqtext" data-testid="read-sequence">{r.sequence}</pre>
        </div>
      )}
      {!t.truncated && r && <FastqEdit grantId={grantId} encoding={t.encoding} readIndex={read} readLength={r.sequence.length} />}
      {!t.truncated && <FastqTrim grantId={grantId} />}
    </div>
  );
}

