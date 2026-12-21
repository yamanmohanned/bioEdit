import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppError, FastqEditOp, FastqEditSaveResult, FastqEditView, PickSaveResult } from '@seqstudio/contracts';
import { api, ApiError } from '../api';

const MAX_EDIT_BASES = 5000;
const BASES = ['A', 'C', 'G', 'T', 'N'];
const asError = (e: unknown): AppError => (e instanceof ApiError ? e.error : { code: 'INTERNAL', message: e instanceof Error ? e.message : String(e) });
type Edits = Record<number, FastqEditOp[]>;

const shade = (q: number | null): string => (q === null ? 'transparent' : q >= 30 ? 'rgba(20,160,140,.30)' : q >= 20 ? 'rgba(150,150,150,.25)' : 'rgba(220,70,70,.30)');

/**
 * Edits the bases of one read of an opened FASTQ file. Every base keeps its measured quality; a base that is changed or added has
 * none, shown as such, and is never given one. Nothing is written to the file that was opened: the edited file is a new file, and it
 * is refused while any base has no measured quality unless the person declares the quality to write.
 */
export function FastqEdit({ grantId, encoding, readIndex, readLength }: { grantId: string; encoding: 'phred33' | 'phred64'; readIndex: number; readLength: number }) {
  const [edits, setEdits] = useState<Edits>({});
  const [undo, setUndo] = useState<Edits[]>([]);
  const [redo, setRedo] = useState<Edits[]>([]);
  const [views, setViews] = useState<Record<number, FastqEditView>>({});
  const [sel, setSel] = useState<{ a: number; b: number } | null>(null);
  const [base, setBase] = useState('A');
  const [insert, setInsert] = useState('');
  const [error, setError] = useState<AppError | null>(null);
  const [declared, setDeclared] = useState('');
  const [withReport, setWithReport] = useState(true);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<FastqEditSaveResult | null>(null);
  const seq = useRef(0);

  const ops = edits[readIndex] ?? [];
  const view = views[readIndex];
  const tooLong = readLength > MAX_EDIT_BASES;

  // the file or the encoding changed: whatever was edited belonged to the old one
  useEffect(() => { setEdits({}); setUndo([]); setRedo([]); setViews({}); setSel(null); setSaved(null); setError(null); }, [grantId, encoding]);

  const fetchView = useCallback(async (idx: number, list: FastqEditOp[]): Promise<FastqEditView> => api<FastqEditView>('trace.fastqEditView', { grantId, encoding, readIndex: idx, ops: list }), [grantId, encoding]);

  useEffect(() => {
    if (tooLong) return;
    const my = ++seq.current;
    void fetchView(readIndex, ops).then((v) => { if (my === seq.current) setViews((x) => ({ ...x, [readIndex]: v })); }).catch((e) => { if (my === seq.current) setError(asError(e)); });
  }, [readIndex, tooLong, fetchView]);
  useEffect(() => { setSel(null); }, [readIndex]);

  /** Apply operations to the current read, asking the program first; an operation it refuses is not kept. */
  const commit = async (add: FastqEditOp[]): Promise<void> => {
    if (add.length === 0) return;
    setError(null); setSaved(null);
    const next = [...ops, ...add];
    try {
      const v = await fetchView(readIndex, next);
      setUndo((u) => [...u, edits]); setRedo([]);
      setEdits((e) => ({ ...e, [readIndex]: next }));
      setViews((x) => ({ ...x, [readIndex]: v }));
      setSel(null);
    } catch (e) { setError(asError(e)); }
  };
  const restore = async (target: Edits, push: (cur: Edits) => void): Promise<void> => {
    push(edits);
    setEdits(target);
    setSaved(null); setError(null);
    try {
      const next: Record<number, FastqEditView> = {};
      for (const k of Object.keys(target)) next[Number(k)] = await fetchView(Number(k), target[Number(k)] as FastqEditOp[]);
      if (!(readIndex in next)) next[readIndex] = await fetchView(readIndex, []);
      setViews(next);
    } catch (e) { setError(asError(e)); }
  };
  const doUndo = (): void => { const t = undo[undo.length - 1]; if (!t) return; setUndo(undo.slice(0, -1)); void restore(t, (c) => setRedo((r) => [...r, c])); };
  const doRedo = (): void => { const t = redo[redo.length - 1]; if (!t) return; setRedo(redo.slice(0, -1)); void restore(t, (c) => setUndo((u) => [...u, c])); };

  const lo = sel ? Math.min(sel.a, sel.b) : -1;
  const hi = sel ? Math.max(sel.a, sel.b) : -1;
  const len = view?.cells.length ?? 0;

  const editedReads = Object.entries(edits).filter(([, o]) => o.length > 0).map(([k]) => Number(k));
  const unknownTotal = useMemo(() => editedReads.reduce((s, k) => s + (views[k]?.counts.unknownQuality ?? 0), 0), [editedReads.join(','), views]);
  const declaredNum = declared.trim() === '' ? null : Number(declared);
  const declaredOk = declaredNum !== null && Number.isInteger(declaredNum) && declaredNum >= 0 && declaredNum <= 93;
  const canSave = !busy && editedReads.length > 0 && (unknownTotal === 0 || declaredOk);

  const save = async (): Promise<void> => {
    setBusy(true); setError(null); setSaved(null);
    try {
      const picked = await api<PickSaveResult>('files.pickSave', { suggestedName: 'edited.fastq', kind: 'fastq' });
      if (picked.cancelled) return;
      let reportGrantId: string | undefined;
      if (withReport) {
        const rp = await api<PickSaveResult>('files.pickSave', { suggestedName: 'edited.edit-report.tsv', kind: 'report' });
        if (rp.cancelled) return;
        reportGrantId = rp.grant.grantId;
      }
      setSaved(await api<FastqEditSaveResult>('trace.fastqEditSave', {
        grantId, saveGrantId: picked.grant.grantId, ...(reportGrantId ? { reportGrantId } : {}), encoding,
        edits: editedReads.map((k) => ({ readIndex: k, ops: edits[k] })),
        ...(unknownTotal > 0 && declaredOk ? { declaredQuality: declaredNum as number } : {}),
      }));
    } catch (e) { setError(asError(e)); } finally { setBusy(false); }
  };

  return (
    <details className="stack" data-testid="fq-edit">
      <summary>Edit bases of this read</summary>
      <p className="sub">Change, add or remove bases of the read chosen above. Every base that stays keeps the quality the instrument measured. A base you change or add has <strong>no measured quality</strong>: it is shown as such and is never given one. The edited reads are saved as a new FASTQ file; the file you opened is never changed.</p>
      {tooLong && <div className="notice" data-testid="fq-edit-toolong">This read has {readLength.toLocaleString('en-US')} bases. Reads longer than {MAX_EDIT_BASES.toLocaleString('en-US')} bases are not edited here.</div>}
      {!tooLong && view && (
        <div className="stack">
          <div className="sub" data-testid="fq-edit-counts">
            {view.id} · {view.counts.length} bases (the read had {view.counts.originalLength}) · {view.counts.substituted} changed · {view.counts.inserted} added · {view.counts.removed} removed · <strong>{view.counts.unknownQuality} without measured quality</strong>
          </div>
          <div role="group" aria-label="Bases of the read" className="seqtext" style={{ display: 'flex', flexWrap: 'wrap', gap: 1, maxHeight: '14rem', overflow: 'auto' }} data-testid="fq-edit-cells">
            {view.cells.map((c, i) => {
              const on = i >= lo && i <= hi;
              return (
                <button
                  key={i} type="button" aria-pressed={on} data-testid={`fq-cell-${i}`} data-quality={c.quality === null ? 'unknown' : String(c.quality)} data-change={c.change}
                  title={`Position ${i + 1} · ${c.quality === null ? 'quality unknown' : `quality ${c.quality}`}${c.change === 'substituted' ? ' · changed' : c.change === 'inserted' ? ' · added' : ''}`}
                  onClick={(e) => setSel((s) => (e.shiftKey && s ? { a: s.a, b: i } : { a: i, b: i }))}
                  style={{ font: 'inherit', padding: '0 2px', minWidth: '1.2em', background: on ? 'var(--accent, #357)' : shade(c.quality), color: on ? '#fff' : 'inherit', border: c.quality === null ? '1px dashed currentColor' : '1px solid transparent', textDecoration: c.change === 'none' ? 'none' : 'underline', cursor: 'pointer' }}
                >{c.base}</button>
              );
            })}
          </div>
          <div className="sub">Click a base; Shift-click to extend. Dashed outline: no measured quality. Underlined: changed or added. Colour: quality of 30 or more, 20 to 29, below 20.</div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <label>Replace with <select value={base} onChange={(e) => setBase(e.target.value)} data-testid="fq-edit-base">{BASES.map((b) => <option key={b} value={b}>{b}</option>)}</select></label>
            <button type="button" disabled={!sel} onClick={() => void commit(view.cells.slice(lo, hi + 1).map((c, k) => ({ c, at: lo + k })).filter(({ c }) => c.base.toUpperCase() !== base || c.change === 'substituted').map(({ at }) => ({ kind: 'substitute' as const, at, base })))} data-testid="fq-edit-replace">Replace selected</button>
            <label>Bases <input value={insert} maxLength={50} onChange={(e) => setInsert(e.target.value.toUpperCase())} style={{ width: '8em' }} data-testid="fq-edit-insert-text" /></label>
            <button type="button" disabled={!sel || insert === ''} onClick={() => void commit([{ kind: 'insert', at: lo, bases: insert }]).then(() => setInsert(''))} data-testid="fq-edit-insert-before">Insert before selection</button>
            <button type="button" disabled={!sel || insert === ''} onClick={() => void commit([{ kind: 'insert', at: hi + 1, bases: insert }]).then(() => setInsert(''))} data-testid="fq-edit-insert-after">Insert after selection</button>
          </div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <button type="button" disabled={!sel} onClick={() => void commit([{ kind: 'delete', at: lo, count: hi - lo + 1 }])} data-testid="fq-edit-delete">Delete selected</button>
            <button type="button" disabled={!sel || lo === 0} onClick={() => void commit([{ kind: 'trim5', count: lo }])} data-testid="fq-edit-trim5">Cut everything before the selection</button>
            <button type="button" disabled={!sel || hi >= len - 1} onClick={() => void commit([{ kind: 'trim3', count: len - 1 - hi }])} data-testid="fq-edit-trim3">Cut everything after the selection</button>
            <button type="button" disabled={undo.length === 0} onClick={doUndo} data-testid="fq-edit-undo">Undo</button>
            <button type="button" disabled={redo.length === 0} onClick={doRedo} data-testid="fq-edit-redo">Redo</button>
          </div>
        </div>
      )}
      {error && <div className="notice error" role="alert" data-testid="fq-edit-error"><strong>{error.message}</strong>{error.action && <div className="sub">{error.action}</div>}</div>}
      <div className="stack" data-testid="fq-edit-save-panel">
        <div className="sub" data-testid="fq-edit-summary">{editedReads.length === 0 ? 'No read has been edited.' : `${editedReads.length} read${editedReads.length === 1 ? '' : 's'} edited · ${unknownTotal} base${unknownTotal === 1 ? '' : 's'} without measured quality.`}</div>
        {unknownTotal > 0 && (
          <div className="notice" data-testid="fq-edit-declare">
            A FASTQ file cannot hold an unknown quality, so it cannot be saved as it is. To save it, state the quality (0 to 93) to write for the {unknownTotal} base{unknownTotal === 1 ? '' : 's'} without one. That number is your declaration, not a measurement; the report says so.
            <label className="field"><span className="lbl">Quality to write for those bases</span><input type="number" min={0} max={93} value={declared} onChange={(e) => setDeclared(e.target.value)} data-testid="fq-edit-declared" /></label>
          </div>
        )}
        <div className="row">
          <label><input type="checkbox" checked={withReport} onChange={(e) => setWithReport(e.target.checked)} data-testid="fq-edit-report" /> Also save a report of every edit (tab-separated)</label>
          <button type="button" className="primary" disabled={!canSave} onClick={() => void save()} data-testid="fq-edit-save">Save edited FASTQ…</button>
        </div>
        {saved && (
          <div className={saved.verified ? 'notice' : 'notice error'} role="status" data-testid="fq-edit-saved">
            <strong>{saved.fileName}</strong>: {saved.reads.toLocaleString('en-US')} reads written, {saved.editedReads} edited ({saved.substituted} changed, {saved.inserted} added, {saved.removed} removed){saved.declaredQuality !== null ? `; ${saved.declaredBases} bases written with the declared quality Q${saved.declaredQuality}` : ''}{saved.reportFileName ? `; report ${saved.reportFileName}` : ''}. {saved.verified ? 'Read back and checked.' : 'It did not pass its checks.'}
            <ul className="issues">{saved.checks.map((c, i) => <li key={i} className={c.passed ? '' : 'warn'}>{c.passed ? 'Passed' : 'FAILED'}: {c.name}</li>)}</ul>
          </div>
        )}
      </div>
    </details>
  );
}
