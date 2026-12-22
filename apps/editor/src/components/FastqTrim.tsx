import type { FastqQcView, FastqTrimParams, FastqTrimReport, PairTrimReport } from '@seqstudio/contracts';
import { DEFAULT_TRIM, previewTrim, saveTrimmed, setTrimMate, setTrimParams, trimIsCurrent, trimToCase, useStore } from '../store';

const num = (n: number, d = 1) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
const int = (n: number) => n.toLocaleString('en-US');

/** A whole number from a text box; an empty box is `empty`, anything else that is not a whole number leaves the old value. */
function whole(text: string, old: number, empty: number, min: number, max: number): number {
  if (text.trim() === '') return empty;
  const v = Number(text);
  return Number.isInteger(v) ? Math.min(max, Math.max(min, v)) : old;
}

export function FastqTrim({ grantId }: { grantId: string }) {
  const ui = useStore((x) => x.trace?.trims?.[grantId]) ?? { params: DEFAULT_TRIM, report: null, reportParams: null, busy: false, error: null, saved: null, note: null, mate: null, pair: null, pairSaved: null };
  const files = useStore((x) => x.trace?.files);
  const others = (files ?? []).filter((f) => f.grantId !== grantId && /\.(fastq|fq)(\.gz)?$/i.test(f.name));
  const p = ui.params;
  const set = (change: Partial<FastqTrimParams>) => setTrimParams({ ...p, ...change });
  const current = trimIsCurrent(ui);
  const paired = ui.mate !== null;
  const kept = paired ? ui.pair?.pairsKept ?? 0 : ui.report?.summary.readsKept ?? 0;
  const mateName = others.find((f) => f.grantId === ui.mate)?.name ?? '';
  return (
    <details className="stack" data-testid="trim-panel">
      <summary>Trim and filter reads</summary>
      <p className="sub">Choose what to cut and drop, look at what that would do, then save the result as a new FASTQ file or open it as a case. The file you opened is never changed. Quality values are kept in a saved FASTQ file; a case holds the sequences only.</p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 12 }}>
        <label className="field">
          <span className="lbl">Cut the start (5′ end) below quality</span>
          <input type="number" min={0} max={93} value={p.cut5} onChange={(e) => set({ cut5: whole(e.target.value, p.cut5, 0, 0, 93) })} data-testid="trim-cut5" />
        </label>
        <label className="field">
          <span className="lbl">Cut the end (3′ end) below quality</span>
          <input type="number" min={0} max={93} value={p.cut3} onChange={(e) => set({ cut3: whole(e.target.value, p.cut3, 0, 0, 93) })} data-testid="trim-cut3" />
        </label>
        <label className="field">
          <span className="lbl">Drop reads shorter than (bases)</span>
          <input type="number" min={1} value={p.minLength} onChange={(e) => set({ minLength: whole(e.target.value, p.minLength, 1, 1, 10_000_000) })} data-testid="trim-minlen" />
        </label>
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 12 }}>
        <label><input type="checkbox" checked={p.window !== null} onChange={(e) => set({ window: e.target.checked ? { size: 4, minMean: 20 } : null })} data-testid="trim-window" /> Also cut at the first stretch of low quality</label>
        {p.window && (
          <>
            <label className="field">
              <span className="lbl">Stretch of (bases)</span>
              <input type="number" min={1} max={1000} value={p.window.size} onChange={(e) => set({ window: { ...p.window!, size: whole(e.target.value, p.window!.size, 1, 1, 1000) } })} data-testid="trim-window-size" />
            </label>
            <label className="field">
              <span className="lbl">with average quality below</span>
              <input type="number" min={0} max={93} value={p.window.minMean} onChange={(e) => set({ window: { ...p.window!, minMean: whole(e.target.value, p.window!.minMean, 0, 0, 93) } })} data-testid="trim-window-mean" />
            </label>
          </>
        )}
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 12 }}>
        <label><input type="checkbox" checked={p.maxN !== null} onChange={(e) => set({ maxN: e.target.checked ? 2 : null })} data-testid="trim-maxn-on" /> Drop reads with too many unknown bases (N)</label>
        {p.maxN !== null && (
          <label className="field">
            <span className="lbl">More than (N bases)</span>
            <input type="number" min={0} value={p.maxN} onChange={(e) => set({ maxN: whole(e.target.value, p.maxN!, 0, 0, 10_000_000) })} data-testid="trim-maxn" />
          </label>
        )}
      </div>
      {others.length > 0 && (
        <label className="field">
          <span className="lbl">Paired reads: the other file holds the second read of each pair</span>
          <select value={ui.mate ?? ''} onChange={(e) => setTrimMate(e.target.value === '' ? null : e.target.value)} disabled={ui.busy} data-testid="trim-mate">
            <option value="">None: trim this file alone</option>
            {others.map((f) => <option key={f.grantId} value={f.grantId}>{f.name}</option>)}
          </select>
          <span className="sub">{paired ? 'The two files are trimmed together and kept in step: a pair is kept only when both of its reads are, and the same pairs are written to both new files, in the same order. Files that are not a pair are refused.' : 'Choose it when this file and the other are the two reads of the same fragments.'}</span>
        </label>
      )}
      <div className="row">
        <button type="button" className="primary" disabled={ui.busy} onClick={() => void previewTrim()} data-testid="trim-preview">{paired ? 'Show what trimming does to the pair' : 'Show what trimming does'}</button>
        <button type="button" disabled={ui.busy || !current || kept === 0} onClick={() => void saveTrimmed()} data-testid="trim-save">{paired ? 'Save trimmed pair as two FASTQ files…' : 'Save trimmed reads as FASTQ…'}</button>
        <button type="button" disabled={ui.busy || !current || kept === 0 || paired} title={paired ? 'A pair is saved as two files. Open one of the files as a case on its own.' : undefined} onClick={() => void trimToCase()} data-testid="trim-case">Open trimmed reads as a case…</button>
        {ui.busy && <span role="status">Working…</span>}
      </div>
      {(ui.report || ui.pair) && !current && <div className="notice" role="status" data-testid="trim-stale">The settings changed after this result was made. Show what trimming does again before saving.</div>}
      {ui.error && <div className="notice error" role="alert" data-testid="trim-error"><strong>{ui.error.message}</strong>{ui.error.action && <div className="sub">{ui.error.action}</div>}</div>}
      {ui.saved && (
        <div className={ui.saved.verified ? 'notice' : 'notice error'} role="status" data-testid="trim-saved">
          <strong>{ui.saved.verified ? `Saved ${ui.saved.fileName}: ${int(ui.saved.reads)} reads, ${int(ui.saved.bytes)} bytes.` : `Saved ${ui.saved.fileName}, but a check failed. Do not use this file.`}</strong>
          <ul className="issues">{ui.saved.checks.map((c, i) => <li key={i} className={c.passed ? '' : 'warn'}>{c.passed ? 'Passed' : 'Failed'}: {c.name}</li>)}</ul>
        </div>
      )}
      {ui.pairSaved && (
        <div className={ui.pairSaved.verified ? 'notice' : 'notice error'} role="status" data-testid="pair-saved">
          <strong>{ui.pairSaved.verified
            ? `Saved ${ui.pairSaved.files.map((f) => f.fileName).join(' and ')}: ${int(ui.pairSaved.pairs)} pairs.`
            : `Saved ${ui.pairSaved.files.map((f) => f.fileName).join(' and ')}, but a check failed. Do not use these files.`}</strong>
          <ul className="issues">{ui.pairSaved.checks.map((c, i) => <li key={i} className={c.passed ? '' : 'warn'}>{c.passed ? 'Passed' : 'Failed'}: {c.name}</li>)}</ul>
        </div>
      )}
      {ui.report && <Report r={ui.report} />}
      {ui.pair && <PairReport r={ui.pair} mateName={mateName} />}
    </details>
  );
}

function Report({ r, tid = 'trim' }: { r: FastqTrimReport; tid?: string }) {
  const s = r.summary;
  const dropped = s.dropped.short + s.dropped['too-many-n'];
  return (
    <div className="stack" data-testid={`${tid}-report`}>
      <p data-testid={`${tid}-summary`}>
        Keeps <strong>{int(s.readsKept)}</strong> of {int(s.readsIn)} reads ({s.readsIn ? num((100 * s.readsKept) / s.readsIn, 1) : '0.0'}%). {int(s.readsTrimmed)} kept reads are shorter than before;{' '}
        {int(dropped)} reads are dropped ({int(s.dropped.short)} too short, {int(s.dropped['too-many-n'])} with too many N){s.droppedByMate !== undefined ? `, and ${int(s.droppedByMate)} more because their mate was dropped` : ''}. {int(s.basesIn - s.basesKept)} of {int(s.basesIn)} bases are removed
        (start {int(s.basesCut5)}, end {int(s.basesCut3)}, low-quality stretch {int(s.basesCutWindow)}, and the bases of dropped reads that were still there).
      </p>
      <table className="t" data-testid={`${tid}-compare`}>
        <thead><tr><th scope="col">Measure</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
        <tbody>
          <Row k="Reads" a={int(r.before.reads)} b={int(r.after.reads)} />
          <Row k="Bases" a={int(r.before.bases)} b={int(r.after.bases)} />
          <Row k="Read length (shortest, mean, longest)" a={len(r.before)} b={len(r.after)} />
          <Row k="Bases at Q20 or better" a={`${num(r.before.q20 * 100)}%`} b={`${num(r.after.q20 * 100)}%`} />
          <Row k="Bases at Q30 or better" a={`${num(r.before.q30 * 100)}%`} b={`${num(r.after.q30 * 100)}%`} />
          <Row k="GC (of A, C, G, T, U)" a={`${num(r.before.gcPercent)}%`} b={`${num(r.after.gcPercent)}%`} />
          <Row k="N bases (reads with N)" a={`${int(r.before.nCount)} (${int(r.before.readsWithN)})`} b={`${int(r.after.nCount)} (${int(r.after.readsWithN)})`} />
          <Row k="Reads repeating an earlier read" a={int(r.before.duplicateReads)} b={int(r.after.duplicateReads)} />
        </tbody>
      </table>
      <PositionChart before={r.before} after={r.after} />
      <details>
        <summary>Reads that are cut or dropped ({int(r.changesTotal)}{r.changesTotal > r.changes.length ? `, first ${int(r.changes.length)} shown` : ''})</summary>
        <table className="t" data-testid={`${tid}-changes`}>
          <thead><tr><th scope="col">Read</th><th scope="col">Length</th><th scope="col">Kept bases</th><th scope="col">Result</th></tr></thead>
          <tbody>
            {r.changes.map((c) => (
              <tr key={c.index}>
                <td>{c.id}</td><td>{int(c.lengthIn)}</td>
                <td>{c.kept ? `${int(c.start + 1)}–${int(c.end)}` : '—'}</td>
                <td>{c.kept ? 'Kept, shorter' : c.reason === 'short' ? 'Dropped: too short' : c.reason === 'mate' ? 'Dropped: its mate was dropped' : 'Dropped: too many N'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

/** What trimming does to a pair: how many pairs stay and why the others go, then the same account for each of the two files. */
function PairReport({ r, mateName }: { r: PairTrimReport; mateName: string }) {
  const naming = r.naming === 'slash' ? 'by "/1" and "/2" at the end of the names' : r.naming === 'casava' ? 'by "1:" and "2:" at the start of the descriptions' : 'by equal names, in the same order';
  return (
    <div className="stack" data-testid="pair-report">
      <p data-testid="pair-summary">
        Keeps <strong>{int(r.pairsKept)}</strong> of {int(r.pairs)} pairs ({r.pairs ? num((100 * r.pairsKept) / r.pairs, 1) : '0.0'}%). {int(r.lost.first + r.lost.second + r.lost.both)} pairs are lost:{' '}
        {int(r.lost.first)} because only the first read is dropped, {int(r.lost.second)} because only the second read is dropped, {int(r.lost.both)} because both are. The two files were matched {naming}.
      </p>
      <h4 style={{ margin: 0 }}>First reads: {r.first.fileName}</h4>
      <Report r={r.first} tid="pair-first" />
      <h4 style={{ margin: 0 }}>Second reads: {mateName || r.second.fileName}</h4>
      <Report r={r.second} tid="pair-second" />
    </div>
  );
}

const len = (q: FastqQcView) => (q.reads === 0 ? '—' : `${int(q.minLength)}, ${num(q.meanLength)}, ${int(q.maxLength)}`);
function Row({ k, a, b }: { k: string; a: string; b: string }) {
  return <tr><th scope="row">{k}</th><td>{a}</td><td>{b}</td></tr>;
}

/** Mean quality at each base position before and after trimming (first 2,000 positions). */
function PositionChart({ before, after }: { before: FastqQcView; after: FastqQcView }) {
  const n = Math.max(before.positionsShown, after.positionsShown);
  if (n === 0) return null;
  const W = 600, H = 120, X0 = 28;
  const x = (i: number) => X0 + (i / Math.max(1, n - 1)) * (W - X0 - 4);
  const y = (q: number) => H - 14 - (Math.min(45, q) / 45) * (H - 22);
  const line = (v: number[]) => v.map((q, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(q).toFixed(1)}`).join('');
  return (
    <div className="field">
      <span className="lbl">Average quality at each base position (grey: before, teal: after)</span>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label="Average quality at each base position, before and after trimming" data-testid="trim-chart">
        {[0, 20, 30, 40].map((q) => <g key={q}><line x1={X0} x2={W - 4} y1={y(q)} y2={y(q)} stroke="var(--line, #ccc)" strokeWidth={0.5} /><text x={2} y={y(q) + 3} fontSize={9} fill="currentColor">{`Q${q}`}</text></g>)}
        <path d={line(before.positionMeanQuality)} fill="none" stroke="var(--faint, #888)" strokeWidth={1.2} />
        <path d={line(after.positionMeanQuality)} fill="none" stroke="var(--teal, #0a8)" strokeWidth={1.4} />
        <text x={X0} y={H - 2} fontSize={9} fill="currentColor">1</text>
        <text x={W - 4} y={H - 2} fontSize={9} fill="currentColor" textAnchor="end">{`${int(n)}`}</text>
      </svg>
    </div>
  );
}
