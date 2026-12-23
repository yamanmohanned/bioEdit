import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FeatureDraft, ImportPreview, PreviewResult } from '@seqstudio/contracts';
import {
  cancelClosing, chooseAnnotationRecord, closeTab, commitAnnotation, commitFeature, commitImport, commitRemoveRecords, commitSort, exportCopy, loadFeatureDraft, loadFilterData, needsMeasures, previewFeature, previewRemoveRecords, previewRowFilter, previewSort, selectedRowIds, openBatch, openExisting, removeFeature, renameCase, revalidateImport,
  rowViewOf, setBatchAlphabet, setHiddenRows, showAllRows, stopBatch, store, useStore,
} from '../store';
import type { FeatureCheck, FeatureSeed, FilterData } from '../store';
import { COMMON_FEATURE_KEYS, COMMON_QUALIFIERS, formMatchesDraft, formProblem, formTitle, qualifiersFromRows, rowsFromQualifiers, toggleComplement } from '../feature-form';
import type { QualifierRow } from '../feature-form';
import { criteriaProblem, isEmpty, neededMeasures } from '../row-filter';
import type { FilterCriteria } from '../row-filter';
import { api } from '../api';
import { Name } from './Name';
import { displayName } from '../alias';
import { parseGoto, recordsNamed } from '../goto-logic';
import type { GotoCoord } from '../goto-logic';
import { directionLabels, removalNames, sortChoices } from '../rows-logic';
import type { SortKey } from '../rows-logic';
import { BrandMark } from './Brand';

function useTrap(active: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!active) return;
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    // The element that asks for focus wins over whatever comes first in the page. One selector list would return the first match
    // in document order, which for Go to was a radio button above the position box: typing right after Ctrl+G went nowhere.
    const first = el?.querySelector<HTMLElement>('[data-autofocus]') ?? el?.querySelector<HTMLElement>('button, input, select');
    first?.focus();
    previous.current = prev;
  }, [active]);
  // Focus goes back to where it was in the same commit that removes the dialog. A passive effect cleanup runs after the next paint,
  // and a key typed in that gap went to the page body and was dropped.
  useLayoutEffect(() => () => { if (active) previous.current?.focus?.(); }, [active]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return;
    const el = ref.current;
    if (!el) return;
    const f = [...el.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]')];
    if (f.length === 0) return;
    const first = f[0] as HTMLElement;
    const last = f[f.length - 1] as HTMLElement;
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  return { ref, onKeyDown };
}

export function Modal({ title, onClose, children, footer, testid, wide }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; testid?: string; wide?: boolean }) {
  const { ref, onKeyDown } = useTrap(true);
  // Escape closes the dialog even when focus has strayed outside it; a key pressed inside is stopped before it gets here.
  useEffect(() => {
    const onDocKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose(); };
    document.addEventListener('keydown', onDocKey);
    return () => document.removeEventListener('keydown', onDocKey);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        className={wide ? 'modal wide' : 'modal'} role="dialog" aria-modal="true" aria-label={title} ref={ref} data-testid={testid}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } onKeyDown(e); }}
      >
        <h2>{title}</h2>
        {children}
        {footer && <div className="footer">{footer}</div>}
      </div>
    </div>
  );
}

const FORMAT_NAMES: Record<string, string> = { clustal: 'Clustal alignment', phylip: 'PHYLIP alignment', stockholm: 'Stockholm alignment', nexus: 'NEXUS matrix', genbank: 'GenBank record', embl: 'EMBL record', gff3: 'GFF3 file' };

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} bytes`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / 1048576).toFixed(1)} MiB`;
}

function Issues({ p }: { p: ImportPreview }) {
  if (p.issues.length === 0) return <div className="sub">No problems found in the file.</div>;
  return (
    <ul className="issues" data-testid="import-issues">
      {p.issues.slice(0, 12).map((i, k) => (
        <li key={k} className={i.severity}>
          <span className="sev">{i.severity === 'error' ? 'Error' : i.severity === 'warning' ? 'Warning' : 'Note'}</span>
          {i.message}{i.line ? ` (line ${i.line})` : ''}
          {i.action ? <div className="sub">{i.action}</div> : null}
        </li>
      ))}
      {p.issues.length > 12 && <li>…and {p.issues.length - 12} more.</li>}
    </ul>
  );
}

export function ImportDialog() {
  const imp = useStore((s) => s.importing);
  if (!imp) return null;
  const p = imp.previews[imp.index];
  if (!p) return null;
  const close = () => store.set({ importing: null });
  const ambiguous = !p.detection.unambiguous;
  const needChoice = ambiguous && imp.alphabet === 'unknown';
  const cannot = !p.canOpen || (imp.aligned && !p.rectangular) || needChoice;
  return (
    <Modal
      title={`Open ${p.fileName}`}
      onClose={close}
      testid="import-dialog"
      footer={(
        <>
          {p.existingCaseId && <button type="button" onClick={() => void openExisting(p.existingCaseId as string)} data-testid="open-existing">Open the existing copy</button>}
          <button type="button" onClick={close} data-testid="import-cancel">Cancel</button>
          <button type="button" className="primary" disabled={cannot || imp.busy} onClick={() => void commitImport()} data-testid="import-confirm">Open</button>
        </>
      )}
    >
      <div className="sub">
        {p.format !== 'fasta' && <>{FORMAT_NAMES[p.format]} · </>}{p.recordCount} records · {fmtBytes(p.size)} · {p.lineEnding === 'none' ? 'no line breaks' : `${p.lineEnding} line endings`} · fingerprint <span className="mono">{p.digest.slice(0, 12)}</span>
      </div>
      <p style={{ margin: '.5rem 0' }}>The original file is copied into the case exactly as it is and is never changed. Edits live in a separate working revision.</p>
      {p.existingCaseId && <div className="card warn" data-testid="duplicate-note">A case with exactly this file already exists. You can open it instead of making another.</div>}
      <div className="row" style={{ margin: '.6rem 0' }}>
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="lbl">Open as</legend>
          <label className="row"><input type="radio" name="aligned" checked={imp.aligned} disabled={!p.rectangular} onChange={() => void revalidateImport(true, imp.alphabet)} data-testid="as-alignment" /> Alignment (rows share columns){!p.rectangular ? ' — rows have different lengths' : ''}</label>
          <label className="row"><input type="radio" name="aligned" checked={!imp.aligned} onChange={() => void revalidateImport(false, imp.alphabet)} data-testid="as-records" /> Separate records</label>
        </fieldset>
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="lbl">Kind of sequence {ambiguous ? '(please choose)' : ''}</legend>
          {(['dna', 'rna', 'protein'] as const).map((a) => (
            <label key={a} className="row"><input type="radio" name="alphabet" checked={imp.alphabet === a} onChange={() => void revalidateImport(imp.aligned, a)} data-testid={`alpha-${a}`} /> {a === 'dna' ? 'DNA' : a === 'rna' ? 'RNA' : 'Protein'}{p.detection.candidates.includes(a) ? ' · fits the file' : ''}</label>
          ))}
        </fieldset>
      </div>
      {p.alignments && p.alignments.length > 1 && (
        <div className="field" style={{ margin: '.4rem 0' }} data-testid="alignment-pick-field">
          <label className="lbl" htmlFor="alignment-pick">Alignment in this file ({p.alignments.length.toLocaleString('en-US')})</label>
          <select id="alignment-pick" value={p.alignment ?? 1} onChange={(e) => void revalidateImport(imp.aligned, imp.alphabet, Number(e.target.value))} data-testid="alignment-pick">
            {p.alignments.map((a) => (
              <option key={a.index} value={a.index}>
                {`${a.index}. ${a.id ?? 'no ID'}${a.accession ? ` (${a.accession})` : ''} · ${a.sequences.toLocaleString('en-US')} sequences${a.columns !== null ? ` × ${a.columns.toLocaleString('en-US')} columns` : ''}${a.problem ? ' · cannot be read' : ''}`}
              </option>
            ))}
          </select>
        </div>
      )}
      {ambiguous && <div className="card warn">These letters fit more than one kind of sequence ({p.detection.candidates.join(' or ') || 'unknown'}). Choose the kind so symbols are checked correctly.</div>}
      {imp.error && <div className="card err" role="alert">{imp.error.message}{imp.error.action ? <div className="sub">{imp.error.action}</div> : null}</div>}
      <Issues p={p} />
      <table className="t" aria-label="Records in the file">
        <thead><tr><th>#</th><th>Name</th><th>Length</th></tr></thead>
        <tbody>
          {p.records.slice(0, 8).map((r, i) => <tr key={i}><td>{i + 1}</td><td><Name text={r.header} /></td><td>{r.length}</td></tr>)}
          {p.records.length > 8 && <tr><td colSpan={3} className="sub">…and {p.records.length - 8} more records</td></tr>}
        </tbody>
      </table>
    </Modal>
  );
}

export function BatchDialog() {
  const b = useStore((s) => s.batch);
  const running = useStore((s) => s.batchRunning);
  const alpha = useStore((s) => s.batchAlphabet);
  if (!b) return null;
  const close = () => { if (!running) store.set({ batch: null }); };
  const ready = b.filter((x) => x.status === 'ready').length;
  const opened = b.some((x) => x.status === 'opened');
  return (
    <Modal title="Open several files" onClose={close} testid="batch-dialog" footer={(
      <>
        {running
          ? <button type="button" onClick={stopBatch} data-testid="batch-stop">Stop after this file</button>
          : <button type="button" onClick={close} data-testid="batch-close">{opened || b.some((x) => x.status === 'skipped' || x.status === 'failed') && !ready ? 'Close' : 'Cancel'}</button>}
        {!opened && !running && ready > 0 && <button type="button" className="primary" onClick={() => void openBatch()} data-testid="batch-open">Create {ready} {ready === 1 ? 'case' : 'cases'}</button>}
      </>
    )}>
      {!opened && (
        <div className="field" style={{ margin: '0 0 .6rem' }}>
          <label htmlFor="batch-alpha">When a file's sequence kind is unclear, treat it as</label>
          <select id="batch-alpha" value={alpha} disabled={running} onChange={(e) => void setBatchAlphabet(e.target.value as 'dna' | 'rna' | 'protein' | 'unknown', b.map((x) => x.grantId))} data-testid="batch-alphabet">
            <option value="unknown">Ask me (skip those files)</option><option value="dna">DNA</option><option value="rna">RNA</option><option value="protein">Protein</option>
          </select>
        </div>
      )}
      <p className="sub">Each file becomes its own case. Files that need a decision (for example an unclear sequence kind) are skipped and listed so you can open them one at a time.</p>
      <table className="t">
        <thead><tr><th>File</th><th>Result</th></tr></thead>
        <tbody data-testid="batch-list">{b.map((x, i) => <tr key={i} data-status={x.status}><td><Name text={x.fileName} /></td><td>{x.status}{x.message ? ` — ${x.message}` : ''}</td></tr>)}</tbody>
      </table>
    </Modal>
  );
}

export function ExportDialog() {
  const ex = useStore((s) => s.exporting);
  // While the file is being written the status bar says so; nothing floats over the page.
  if (!ex || (ex.busy && !ex.result && !ex.error)) return null;
  const close = () => store.set({ exporting: null });
  return (
    <Modal title={ex.error ? 'Export did not finish' : 'Export finished and checked'} onClose={close} testid="export-dialog" footer={<button type="button" className="primary" onClick={close} data-testid="export-close">Close</button>}>
      {ex.error && (
        <div className="card err" role="alert" data-testid="export-error">
          <div style={{ fontWeight: 600 }}>{ex.error.message}</div>
          {ex.error.action && <div className="sub">{ex.error.action}</div>}
          <div className="sub">No file was left half-written, and your working revision is unchanged.</div>
        </div>
      )}
      {ex.result && (
        <>
          <div className="sub"><Name text={ex.result.fileName} /> · {fmtBytes(ex.result.bytes)} · revision {ex.result.revision.slice(0, 8)}</div>
          {ex.result.notes && ex.result.notes.length > 0 && (
            <>
              <div className="sub" style={{ fontWeight: 600, marginTop: 8 }}>What was written</div>
              <ul className="issues" data-testid="export-notes">
                {ex.result.notes.map((t, i) => <li key={i}>{t}</li>)}
              </ul>
            </>
          )}
          <div className="sub" style={{ fontWeight: 600, marginTop: 8 }}>Checks</div>
          <ul className="issues" data-testid="export-checks">
            {ex.result.checks.map((c, i) => <li key={i} className={c.passed ? '' : 'error'}><span className="sev">{c.passed ? 'Passed' : 'Failed'}</span>{c.name}<div className="sub">{c.detail}</div></li>)}
          </ul>
        </>
      )}
    </Modal>
  );
}

/**
 * Write the case back as a FASTQ file. A base that an edit changed or added has no measured quality, and a FASTQ file cannot say
 * "unknown": a quality to write for such bases can be given here, and the file's notes say that it was declared, not measured.
 */
export function ExportFastqDialog({ caseId, onClose }: { caseId: string; onClose: () => void }) {
  const s = useStore((x) => x.sessions[caseId]);
  const [declared, setDeclared] = useState('');
  const [err, setErr] = useState('');
  if (!s?.summary.quality) return null;
  const go = () => {
    const t = declared.trim();
    if (t !== '' && !(/^\d+$/.test(t) && Number(t) <= 93)) { setErr('Enter a whole number from 0 to 93, or leave the field empty.'); return; }
    onClose();
    void exportCopy('fastq', t === '' ? {} : { declaredQuality: Number(t) });
  };
  return (
    <Modal title="Export FASTQ reads" onClose={onClose} testid="export-fastq-dialog" footer={<><button type="button" onClick={onClose}>Cancel</button><button type="button" className="primary" onClick={go} data-testid="export-fastq-go">Choose file and export…</button></>}>
      <div className="stack" onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); go(); } }}>
        <div className="sub">Every base keeps the quality the instrument measured, unless an edit changed or added it. The file is read again and checked before it is reported as saved, and the file the reads came from is never changed.</div>
        <div className="field">
          <label htmlFor="export-fastq-declared">Quality to write for bases that have none (optional)</label>
          <input id="export-fastq-declared" type="text" inputMode="numeric" autoComplete="off" autoFocus maxLength={2} value={declared} onChange={(e) => { setDeclared(e.target.value); setErr(''); }} data-testid="export-fastq-declared" />
          <span className="sub">A FASTQ file cannot hold an unknown quality. Leave this empty and the export stops if any base has none; give a number (0 to 93) and those bases are written with it. It is recorded in the notes as declared, not measured.</span>
        </div>
        {err && <div className="note error" role="alert" data-testid="export-fastq-error">{err}</div>}
      </div>
    </Modal>
  );
}

/** Change the display name of a case. The name labels the tab and the case list; it never touches the sequences or the history. */
export function RenameCaseDialog({ caseId, onClose }: { caseId: string; onClose: () => void }) {
  const s = useStore((x) => x.sessions[caseId]);
  const [name, setName] = useState(s ? displayName(s.summary.alias) : '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (!s) return null;
  const save = async () => {
    if (busy) return;
    setBusy(true);
    const problem = await renameCase(caseId, name);
    setBusy(false);
    if (problem) setErr(problem);
    else onClose();
  };
  return (
    <Modal title="Rename this case" onClose={onClose} testid="rename-case-dialog" footer={<><button type="button" onClick={onClose}>Cancel</button><button type="button" className="primary" disabled={busy} onClick={() => void save()} data-testid="rename-case-save">Rename</button></>}>
      <div className="stack" onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void save(); } }}>
        <div className="field">
          <label htmlFor="rename-case">Case name</label>
          <input id="rename-case" type="text" autoComplete="off" autoFocus maxLength={120} value={name} onChange={(e) => { setName(e.target.value); setErr(''); }} data-testid="rename-case-input" />
          <span className="sub">This name labels the tab and the case list. The original file, the sequences and the history are not changed.</span>
        </div>
        {err && <div className="note error" role="alert" data-testid="rename-case-error">{err}</div>}
      </div>
    </Modal>
  );
}

/**
 * Sort the records of the case. The application layer checks the sort first and says what it would do; the rows are only
 * reordered after the button is pressed, as one revision, and Undo puts them back.
 */
export function SortDialog({ caseId, onClose }: { caseId: string; onClose: () => void }) {
  const s = useStore((x) => x.sessions[caseId]);
  const [key, setKey] = useState<SortKey>('name');
  const [direction, setDirection] = useState<'asc' | 'desc'>('asc');
  const [ref, setRef] = useState(s?.referenceId ?? s?.sel?.recordId ?? s?.summary.records[0]?.id ?? '');
  const [check, setCheck] = useState<{ state: 'busy' } | { state: 'ok'; preview: PreviewResult } | { state: 'refused'; message: string; action?: string | undefined }>({ state: 'busy' });
  const [working, setWorking] = useState(false);
  const revision = s?.summary.revision ?? '';
  useEffect(() => {
    let current = true;
    setCheck({ state: 'busy' });
    void previewSort(caseId, { by: key, direction, referenceId: ref }).then((r) => {
      if (!current) return;
      setCheck(r.ok ? { state: 'ok', preview: r.preview } : { state: 'refused', message: r.message, action: r.action });
    });
    return () => { current = false; };
  }, [caseId, key, direction, ref, revision]);
  if (!s) return null;
  const choices = sortChoices({ aligned: s.summary.aligned, alphabet: s.summary.alphabet, records: s.summary.records.length });
  const words = directionLabels(key);
  const apply = async () => {
    if (check.state !== 'ok' || working) return;
    setWorking(true);
    const done = await commitSort(caseId, check.preview);
    setWorking(false);
    if (done) onClose();
  };
  const notes = check.state === 'ok' ? check.preview.warnings.filter((w) => w !== 'Changes row order only.') : [];
  return (
    <Modal
      title="Sort rows"
      onClose={onClose}
      testid="sort-dialog"
      footer={<><button type="button" onClick={onClose}>Cancel</button><button type="button" className="primary" disabled={check.state !== 'ok' || working} onClick={() => void apply()} data-testid="sort-apply">Sort rows</button></>}
    >
      <div className="stack">
        <div className="field">
          <label htmlFor="sort-key">Sort by</label>
          <select id="sort-key" data-autofocus value={key} onChange={(e) => setKey(e.target.value as SortKey)} data-testid="sort-key">
            {choices.map((c) => <option key={c.key} value={c.key} disabled={!!c.unavailable}>{c.label}{c.unavailable ? ' (not available)' : ''}</option>)}
          </select>
          {choices.filter((c) => c.unavailable).map((c) => <span key={c.key} className="sub" data-testid={`sort-unavailable-${c.key}`}>{c.label}: {c.unavailable}</span>)}
        </div>
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="sub">Direction</legend>
          <label className="row"><input type="radio" name="sort-dir" checked={direction === 'asc'} onChange={() => setDirection('asc')} data-testid="sort-dir-asc" /> {words.asc}</label>
          <label className="row"><input type="radio" name="sort-dir" checked={direction === 'desc'} onChange={() => setDirection('desc')} data-testid="sort-dir-desc" /> {words.desc}</label>
        </fieldset>
        {key === 'identity' && (
          <div className="field">
            <label htmlFor="sort-ref">Reference record</label>
            <select id="sort-ref" value={ref} onChange={(e) => setRef(e.target.value)} data-testid="sort-ref">
              {s.summary.records.map((r) => <option key={r.id} value={r.id}>{displayName(r.header)}</option>)}
            </select>
            <span className="sub">Share of the columns where both records hold a symbol (not a gap) in which the two symbols are the same.</span>
          </div>
        )}
        <div className="card" aria-live="polite" data-testid="sort-preview">
          {check.state === 'busy' && <span className="sub">Checking…</span>}
          {check.state === 'ok' && <><strong>{check.preview.summary}</strong>{notes.map((n, i) => <div key={i} className="sub" data-testid="sort-note">{n}</div>)}</>}
          {check.state === 'refused' && <span data-testid="sort-refused">{check.message}{check.action ? ` ${check.action}` : ''}</span>}
        </div>
        <div className="sub">Only the order of the rows changes. Names, symbols and gaps stay as they are. Records that compare equal keep their order. Undo puts the rows back in one step.</div>
      </div>
    </Modal>
  );
}

/**
 * Take the selected records out of the case. The records are fixed when the dialog opens (what is selected later does not change
 * them), they are named here, and the application layer says whether the removal is allowed (a locked range, the last record) before
 * anything is written. The removal is one revision; Undo brings the records back exactly, with their measured quality.
 */
export function RemoveRecordsDialog({ caseId, onClose }: { caseId: string; onClose: () => void }) {
  const s = useStore((x) => x.sessions[caseId]);
  const [chosen] = useState<string[]>(() => (s ? selectedRowIds(s) : []));
  const [check, setCheck] = useState<{ state: 'busy' } | { state: 'ok'; preview: PreviewResult } | { state: 'refused'; message: string; action?: string | undefined }>({ state: 'busy' });
  const [working, setWorking] = useState(false);
  const revision = s?.summary.revision ?? '';
  useEffect(() => {
    let current = true;
    setCheck({ state: 'busy' });
    void previewRemoveRecords(caseId, chosen).then((r) => {
      if (!current) return;
      setCheck(r.ok ? { state: 'ok', preview: r.preview } : { state: 'refused', message: r.message, action: r.action });
    });
    return () => { current = false; };
  }, [caseId, chosen, revision]);
  if (!s) return null;
  const byId = new Map(s.summary.records.map((r) => [r.id, r] as const));
  const records = chosen.map((id) => byId.get(id)).filter((r): r is NonNullable<typeof r> => r !== undefined);
  const names = removalNames(records.map((r) => displayName(r.header)));
  const symbols = records.reduce((n, r) => n + r.symbols, 0);
  const apply = async () => {
    if (check.state !== 'ok' || working) return;
    setWorking(true);
    const done = await commitRemoveRecords(caseId, check.preview);
    setWorking(false);
    if (done) onClose();
  };
  return (
    <Modal
      title={records.length === 1 ? 'Remove this record?' : `Remove these ${records.length} records?`}
      onClose={onClose}
      testid="remove-records-dialog"
      footer={<><button type="button" onClick={onClose} data-autofocus data-testid="remove-records-cancel">Cancel</button><button type="button" className="primary" disabled={check.state !== 'ok' || working} onClick={() => void apply()} data-testid="remove-records-apply">{records.length === 1 ? 'Remove record' : `Remove ${records.length} records`}</button></>}
    >
      <div className="stack">
        <ul data-testid="remove-records-list" style={{ margin: 0, paddingLeft: '1.2rem' }}>
          {names.listed.map((n, i) => <li key={i}>{n}</li>)}
          {names.more > 0 && <li data-testid="remove-records-more">and {names.more} more</li>}
        </ul>
        <div className="sub" data-testid="remove-records-size">{symbols.toLocaleString('en-US')} symbols in {records.length === 1 ? 'this record' : `these ${records.length} records`}. The case keeps {s.summary.records.length - records.length} of its {s.summary.records.length} records.</div>
        <div className="card" aria-live="polite" data-testid="remove-records-preview">
          {check.state === 'busy' && <span className="sub">Checking…</span>}
          {check.state === 'ok' && <strong>{check.preview.summary}</strong>}
          {check.state === 'refused' && <span data-testid="remove-records-refused">{check.message}{check.action ? ` ${check.action}` : ''}</span>}
        </div>
        <div className="sub">The files the case was opened from are not touched. Undo brings the records back in one step, with their names, symbols{s.summary.quality ? ', quality values' : ''} and place in the list.</div>
      </div>
    </Modal>
  );
}

/**
 * Add or edit one feature: its key, its location in GenBank syntax and its qualifiers. What saving would do is asked of the
 * application layer while the form is filled in (it names the change and any caution, or says what is wrong with the location); the
 * annotation is only changed when Save is pressed, as one revision that Undo reverses. The files the annotation came from are not
 * touched.
 */
export function FeatureDialog({ seed, onClose }: { seed: FeatureSeed; onClose: () => void }) {
  const s = useStore((x) => x.sessions[seed.caseId]);
  const [draft, setDraft] = useState<FeatureDraft | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [key, setKey] = useState('');
  const [location, setLocation] = useState('');
  const [rows, setRows] = useState<QualifierRow[]>([]);
  const [check, setCheck] = useState<{ state: 'idle' } | { state: 'busy' } | { state: 'ok'; preview: PreviewResult } | { state: 'refused'; message: string; action?: string | undefined; code?: string | undefined }>({ state: 'idle' });
  const [working, setWorking] = useState(false);
  const counter = useRef(0);
  const next = () => ++counter.current;
  const revision = s?.summary.revision ?? '';
  const loadedAt = useRef<string | null>(null);
  // What the form held when it was filled in, to tell typing from nothing: closing a form with typing in it asks once.
  const [initial, setInitial] = useState<string | null>(null);
  const [armed, setArmed] = useState(false);
  const snapshot = (k: string, l: string, r: readonly QualifierRow[]) => JSON.stringify([k.trim(), l.trim(), qualifiersFromRows(r)]);
  useEffect(() => {
    let current = true;
    setDraft(null);
    setInitial(null);
    setLoadError(null);
    void loadFeatureDraft(seed).then((r) => {
      if (!current) return;
      if (!r.ok) { setLoadError(`${r.message}${r.action ? ` ${r.action}` : ''}`); return; }
      loadedAt.current = revision;
      setDraft(r.draft);
      setKey(r.draft.key);
      setLocation(r.draft.location ?? '');
      const filled = rowsFromQualifiers(r.draft.qualifiers, next);
      setRows(filled);
      setInitial(snapshot(r.draft.key, r.draft.location ?? '', filled));
    });
    return () => { current = false; };
    // The form starts over only for another feature; typing must never be replaced by a fresh read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed.caseId, seed.recordId, seed.ref]);
  const form = { key, location, rows };
  const dirty = initial !== null && snapshot(key, location, rows) !== initial;
  useEffect(() => { setArmed(false); }, [key, location, rows]);
  const problem = draft ? formProblem(form) : null;
  const unchanged = !!draft && formMatchesDraft(form, draft);
  useEffect(() => {
    if (!draft) return undefined;
    if (problem || unchanged) { setCheck({ state: 'idle' }); return undefined; }
    let current = true;
    setCheck({ state: 'busy' });
    const t = setTimeout(() => {
      void previewFeature(seed.caseId, seed.recordId, draft.ref, { key, location, qualifiers: qualifiersFromRows(rows) }).then((r: FeatureCheck) => {
        if (!current) return;
        setCheck(r.ok ? { state: 'ok', preview: r.preview } : { state: 'refused', message: r.message, action: r.action, code: r.code });
      });
    }, 180);
    return () => { current = false; clearTimeout(t); };
  }, [draft, key, location, rows, problem, unchanged, revision, seed.caseId, seed.recordId]);
  if (!s) return null;
  const record = s.summary.records.find((r) => r.id === seed.recordId);
  const isNew = !draft || draft.ref === null;
  const save = async () => {
    if (check.state !== 'ok' || working) return;
    setWorking(true);
    const done = await commitFeature(seed.caseId, check.preview);
    setWorking(false);
    if (done) onClose();
  };
  const remove = async (how: 'delete' | 'restore') => {
    if (!draft || draft.ref === null || working) return;
    setWorking(true);
    const done = await removeFeature(seed.caseId, seed.recordId, draft.ref, how);
    setWorking(false);
    if (done) onClose();
  };
  const setRow = (id: number, patch: Partial<QualifierRow>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const requestClose = () => {
    if (dirty && !working && !armed) { setArmed(true); return; }
    onClose();
  };
  const notes = check.state === 'ok' ? check.preview.warnings : [];
  const stale = draft !== null && loadedAt.current !== null && loadedAt.current !== revision;
  const onEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void save(); } };
  return (
    <Modal
      title={formTitle(draft)}
      onClose={requestClose}
      testid="feature-dialog"
      wide
      footer={(
        <>
          {draft && draft.ref !== null && <button type="button" className="quiet" disabled={working} onClick={() => void remove('delete')} data-testid="feature-delete">Delete feature</button>}
          {draft && draft.restorable && <button type="button" className="quiet" disabled={working} onClick={() => void remove('restore')} data-testid="feature-restore">Put the file&apos;s version back</button>}
          <button type="button" onClick={requestClose} data-testid="feature-cancel">Cancel</button>
          <button type="button" className="primary" disabled={check.state !== 'ok' || working || stale} onClick={() => void save()} data-testid="feature-save">{isNew ? 'Add feature' : 'Save feature'}</button>
        </>
      )}
    >
      <div className="stack" onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) { e.preventDefault(); void save(); } }}>
        {loadError && <div className="note error" role="alert" data-testid="feature-load-error">{loadError}</div>}
        {!draft && !loadError && <div className="sub">Reading the feature…</div>}
        {draft && (
          <>
            <div className="sub" data-testid="feature-record">
              On <strong><Name text={record?.header ?? seed.recordId} /></strong> · {draft.recordLength.toLocaleString('en-US')} symbols without gaps{draft.topology === 'circular' ? ' · circular in the file' : ''}
              {draft.sourceName && draft.ref !== null ? ` · from ${draft.sourceName}` : ''}
            </div>
            {stale && <div className="note error" role="alert" data-testid="feature-stale">The case changed while this form was open, so the places below may be out of date. Close the form and open it again.</div>}
            <div className="field">
              <label htmlFor="feat-key">Key</label>
              <input id="feat-key" data-autofocus type="text" list="feat-keys" autoComplete="off" spellCheck={false} maxLength={15} value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={onEnter} data-testid="feature-key" />
              <datalist id="feat-keys">{COMMON_FEATURE_KEYS.map((k) => <option key={k} value={k} />)}</datalist>
            </div>
            <div className="field">
              <label htmlFor="feat-loc">Location</label>
              <div className="row">
                <input id="feat-loc" type="text" autoComplete="off" spellCheck={false} style={{ flex: 1, minWidth: '14rem' }} value={location} onChange={(e) => setLocation(e.target.value)} onKeyDown={onEnter} data-testid="feature-location" aria-describedby="feat-loc-help" />
                <button type="button" onClick={() => setLocation(toggleComplement(location))} disabled={location.trim() === ''} data-testid="feature-strand" title="Put the feature on the other strand (adds or removes complement)">Other strand</button>
              </div>
              <span className="sub" id="feat-loc-help">One-based, both ends included, counted in this record without gaps: 10..20, complement(10..20), join(1..5,9..12) or 7^8. Positions are counted from the start of the record in this revision.</span>
              {draft.locationNote && <div className="note" data-testid="feature-location-note">{draft.locationNote}</div>}
              {draft.fileLocation !== null && draft.ref !== null && <span className="sub" data-testid="feature-file-location">In the file: <code>{draft.fileLocation}</code></span>}
            </div>
            <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="lbl">Qualifiers</legend>
              <datalist id="feat-quals">{COMMON_QUALIFIERS.map((k) => <option key={k} value={k} />)}</datalist>
              <div className="stack" data-testid="feature-qualifiers">
                {rows.map((r, i) => (
                  <div className="row" key={r.id} data-testid="feature-qualifier">
                    <input type="text" list="feat-quals" aria-label={`Qualifier ${i + 1} name`} placeholder="name" autoComplete="off" spellCheck={false} style={{ width: '10rem' }} value={r.name} onChange={(e) => setRow(r.id, { name: e.target.value })} data-testid="feature-qualifier-name" />
                    <input type="text" aria-label={`Qualifier ${i + 1} value`} placeholder={r.flag ? '(no value)' : 'value'} disabled={r.flag} autoComplete="off" style={{ flex: 1, minWidth: '12rem' }} value={r.flag ? '' : r.value} onChange={(e) => setRow(r.id, { value: e.target.value })} onKeyDown={onEnter} data-testid="feature-qualifier-value" />
                    <label className="row"><input type="checkbox" checked={r.flag} onChange={(e) => setRow(r.id, { flag: e.target.checked })} data-testid="feature-qualifier-flag" /> no value</label>
                    <button type="button" className="quiet" aria-label={`Remove qualifier ${i + 1}`} onClick={() => setRows((all) => all.filter((x) => x.id !== r.id))} data-testid="feature-qualifier-remove">Remove</button>
                  </div>
                ))}
                {rows.length === 0 && <span className="sub">No qualifiers.</span>}
              </div>
              <div className="row"><button type="button" onClick={() => setRows((all) => [...all, { id: next(), name: '', value: '', flag: false }])} data-testid="feature-qualifier-add">Add a qualifier</button></div>
            </fieldset>
            <div className="card" aria-live="polite" data-testid="feature-preview">
              {problem && <span className="sub" data-testid="feature-problem">{problem}</span>}
              {!problem && unchanged && <span className="sub" data-testid="feature-unchanged">Nothing is changed yet.</span>}
              {!problem && !unchanged && check.state === 'busy' && <span className="sub">Checking…</span>}
              {check.state === 'ok' && !problem && !unchanged && <><strong data-testid="feature-summary">{check.preview.summary}</strong>{notes.map((n, i) => <div key={i} className="sub" data-testid="feature-note">{n}</div>)}</>}
              {check.state === 'refused' && !problem && !unchanged && <span data-testid="feature-refused" role="alert">{check.message}{check.action ? ` ${check.action}` : ''}</span>}
            </div>
            {armed && <div className="note" role="alert" data-testid="feature-discard-note">You have changes that are not saved. Press Escape or Cancel again to throw them away, or Save to keep them.</div>}
            <div className="sub">The annotation of this case changes, not the file it came from. Sequences, gaps and headers are not touched. Undo (Ctrl+Z) takes the change back in one step.</div>
          </>
        )}
      </div>
    </Modal>
  );
}

const numberOrNull = (text: string): number | null => (text.trim() === '' ? null : Number(text));

/**
 * Show only the records that meet every condition. The conditions are checked against all the records of the case; the result
 * replaces the filter that was on. The case itself is not touched: hidden records stay in it and in every operation on it.
 */
export function FilterDialog({ caseId, onClose }: { caseId: string; onClose: () => void }) {
  const s = useStore((x) => x.sessions[caseId]);
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'contains' | 'excludes'>('contains');
  const [text, setText] = useState({ lenMin: '', lenMax: '', gapMin: '', gapMax: '', idMin: '', idMax: '', ambMin: '', ambMax: '' });
  const [ref, setRef] = useState(s?.referenceId ?? s?.sel?.recordId ?? s?.summary.records[0]?.id ?? '');
  const [data, setData] = useState<{ key: string; data: FilterData | { error: string } } | null>(null);
  const set = (k: keyof typeof text) => (e: React.ChangeEvent<HTMLInputElement>) => setText((t) => ({ ...t, [k]: e.target.value }));
  const criteria: FilterCriteria = {
    name: { text: name, mode },
    length: { min: numberOrNull(text.lenMin), max: numberOrNull(text.lenMax) },
    gapPercent: { min: numberOrNull(text.gapMin), max: numberOrNull(text.gapMax) },
    identityPercent: { min: numberOrNull(text.idMin), max: numberOrNull(text.idMax) },
    ambiguous: { min: numberOrNull(text.ambMin), max: numberOrNull(text.ambMax) },
  };
  const need = neededMeasures(criteria);
  const revision = s?.summary.revision ?? '';
  // The values come from the application layer, for this revision (and this reference when identity is asked for).
  const wanted = needsMeasures(criteria) ? `${revision}|${need.identity ? ref : ''}` : null;
  useEffect(() => {
    if (!wanted || data?.key === wanted) return undefined;
    let current = true;
    void loadFilterData(caseId, need.identity ? ref : null).then((d) => { if (current) setData({ key: wanted, data: d }); });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, wanted]);
  const problem = criteriaProblem(criteria);
  const loaded = data && data.key === wanted ? data.data : null;
  const outcome = useMemo(() => {
    if (!s || problem || isEmpty(criteria)) return null;
    if (wanted && (!loaded || 'error' in loaded)) return null;
    const values = loaded && !('error' in loaded) ? loaded.values : { gapShare: null, ambiguous: null, identity: null };
    return previewRowFilter(s, criteria, values);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s?.summary.records, problem, wanted, loaded, name, mode, text]);
  if (!s) return null;
  const aligned = s.summary.aligned;
  const total = s.summary.records.length;
  const ready = !!outcome && !outcome.unavailable && outcome.shown.length > 0;
  const apply = () => {
    if (!outcome || !ready) return;
    if (setHiddenRows(caseId, outcome.hidden)) onClose();
  };
  const verdict = (() => {
    if (problem) return <span data-testid="filter-problem">{problem}</span>;
    if (isEmpty(criteria)) return <span className="sub">Set at least one condition to see how many records meet it.</span>;
    if (wanted && !loaded) return <span className="sub">Reading the values…</span>;
    if (loaded && 'error' in loaded) return <span data-testid="filter-problem">{loaded.error}</span>;
    if (!outcome) return null;
    if (outcome.unavailable) return <span data-testid="filter-problem">{outcome.unavailable}</span>;
    return (
      <>
        <strong data-testid="filter-count">{outcome.shown.length} of {total} records meet the conditions</strong>
        <div className="sub">{outcome.hidden.length === 0 ? 'Every record meets them, so nothing would be hidden.' : `${outcome.hidden.length} would be hidden.`}</div>
        {outcome.noValue > 0 && <div className="sub" data-testid="filter-no-value">{outcome.noValue} {outcome.noValue === 1 ? 'record has' : 'records have'} no value to compare (no column shared with the reference) and would be hidden.</div>}
        {outcome.shown.length === 0 && <div data-testid="filter-none">No record meets them, so there would be nothing to show. Loosen a condition.</div>}
      </>
    );
  })();
  const range = (label: string, unit: string, minKey: keyof typeof text, maxKey: keyof typeof text, id: string, disabled?: string) => (
    <div className="field">
      <label htmlFor={`${id}-min`}>{label}{unit ? ` (${unit})` : ''}</label>
      <div className="row">
        <input id={`${id}-min`} type="number" min={0} inputMode="decimal" placeholder="at least" aria-label={`${label}, at least`} value={text[minKey]} onChange={set(minKey)} disabled={!!disabled} data-testid={`${id}-min`} />
        <input id={`${id}-max`} type="number" min={0} inputMode="decimal" placeholder="at most" aria-label={`${label}, at most`} value={text[maxKey]} onChange={set(maxKey)} disabled={!!disabled} data-testid={`${id}-max`} />
      </div>
      {disabled && <span className="sub">{disabled}</span>}
    </div>
  );
  return (
    <Modal
      title="Filter rows"
      onClose={onClose}
      testid="filter-dialog"
      footer={<>
        <button type="button" onClick={onClose}>Cancel</button>
        {rowViewOf(s).filtered && <button type="button" onClick={() => { showAllRows(caseId); onClose(); }} data-testid="filter-show-all">Show all rows</button>}
        <button type="button" className="primary" disabled={!ready} onClick={apply} data-testid="filter-apply">Apply filter</button>
      </>}
    >
      <div className="stack">
        <div className="sub">Show only the records that meet every condition you set. Hidden records stay in the case. Applying replaces the filter that is on now.</div>
        <div className="field">
          <label htmlFor="filter-name">Name</label>
          <div className="row">
            <select aria-label="Name condition" value={mode} onChange={(e) => setMode(e.target.value as 'contains' | 'excludes')} data-testid="filter-name-mode">
              <option value="contains">contains</option>
              <option value="excludes">does not contain</option>
            </select>
            <input id="filter-name" data-autofocus type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="for example forward, reverse" data-testid="filter-name" />
          </div>
          <span className="sub">Any case. Separate several names with commas.</span>
        </div>
        {range('Length without gaps', 'symbols', 'lenMin', 'lenMax', 'filter-length')}
        {range('Share of gaps', '%', 'gapMin', 'gapMax', 'filter-gaps', aligned ? undefined : 'Needs an alignment; these records are not aligned.')}
        {range('Ambiguity codes', 'symbols', 'ambMin', 'ambMax', 'filter-amb', s.summary.alphabet === 'unknown' ? 'Ambiguity codes are only known for DNA, RNA and protein.' : undefined)}
        {range('Identity to a reference record', '%', 'idMin', 'idMax', 'filter-identity', aligned ? undefined : 'Needs an alignment; these records are not aligned.')}
        {aligned && (
          <div className="field">
            <label htmlFor="filter-ref">Reference record for identity</label>
            <select id="filter-ref" value={ref} onChange={(e) => setRef(e.target.value)} data-testid="filter-ref">
              {s.summary.records.map((r) => <option key={r.id} value={r.id}>{displayName(r.header)}</option>)}
            </select>
          </div>
        )}
        <div className="card" aria-live="polite" data-testid="filter-preview">{verdict}</div>
        <div className="sub">Only the view changes. Hidden records are still in the case, in exports, in Find and replace, in analysis and in changes to columns. A record you select, or a search match you go to, is shown again.</div>
      </div>
    </Modal>
  );
}

export function GotoDialog({ caseId, onClose, onGo }: { caseId: string; onClose: () => void; onGo: (recordId: string, col: number, colEnd?: number) => void }) {
  const s = useStore((x) => x.sessions[caseId]);
  const [coord, setCoord] = useState<GotoCoord>('alignment');
  const [value, setValue] = useState('');
  const [err, setErr] = useState('');
  const [rec, setRec] = useState(s?.sel?.recordId ?? s?.summary.records[0]?.id ?? '');
  if (!s) return null;
  const records = s.summary.records;
  const fail = (message: string, action = '') => setErr(action ? `${message} ${action}` : message);
  const go = async () => {
    const parsed = parseGoto(value, coord);
    if (!parsed.ok) { fail(parsed.message, parsed.action); return; }
    const t = parsed.target;
    const curCol = s.sel?.col ?? 0;
    const curRow = Math.max(0, records.findIndex((r) => r.id === (s.sel?.recordId ?? rec)));
    if (coord === 'record') {
      let row: number;
      if (t.kind === 'point') {
        if (t.n > records.length) { fail(`This case has ${records.length} ${records.length === 1 ? 'record' : 'records'}.`, `Enter a row from 1 to ${records.length}.`); return; }
        row = t.n - 1;
      } else if (t.kind === 'relative') {
        row = curRow + t.by;
        if (row < 0 || row >= records.length) { fail(`That move leaves the case (rows 1 to ${records.length}).`); return; }
      } else if (t.kind === 'name') {
        const found = recordsNamed(records, t.text, displayName);
        if (found.length === 0) { fail(`No record name contains "${t.text}".`, 'Check the spelling, or enter the row number.'); return; }
        if (found.length > 1) { fail(`${found.length} records match "${t.text}": ${found.slice(0, 3).map((r) => displayName(r.header)).join(', ')}${found.length > 3 ? ', …' : ''}.`, 'Type more of the name, or enter the row number.'); return; }
        row = records.findIndex((r) => r.id === (found[0] as { id: string }).id);
      } else { fail('A range of rows cannot be selected from here.'); return; }
      onGo((records[row] as { id: string }).id, Math.min(curCol, s.summary.width - 1));
      return;
    }
    if (coord === 'alignment') {
      const at = rec || (records[0]?.id ?? '');
      if (t.kind === 'point') {
        if (t.n > s.summary.width) { fail(`This alignment has ${s.summary.width} columns.`, `Enter a column from 1 to ${s.summary.width}.`); return; }
        onGo(at, t.n - 1);
      } else if (t.kind === 'range') {
        if (t.to > s.summary.width) { fail(`This alignment has ${s.summary.width} columns, and the range ends at ${t.to}.`, `Enter columns from 1 to ${s.summary.width}.`); return; }
        onGo(at, t.from - 1, t.to - 1);
      } else if (t.kind === 'relative') {
        const col = curCol + t.by;
        if (col < 0 || col >= s.summary.width) { fail(`That move leaves the alignment (columns 1 to ${s.summary.width}).`); return; }
        onGo(at, col);
      }
      return;
    }
    const meta = records.find((r) => r.id === rec);
    if (!meta) { fail('Choose a record.'); return; }
    if (t.kind !== 'point' && t.kind !== 'range') { fail('Enter a sequence position.'); return; }
    const last = t.kind === 'point' ? t.n : t.to;
    if (last > meta.symbols) { fail(`This sequence has ${meta.symbols} symbols.`, `Enter positions from 1 to ${meta.symbols}.`); return; }
    try {
      const at = (n: number) => api<{ column: number }>('case.locate', { caseId, revision: s.summary.revision, recordId: rec, sequence: n - 1 });
      const first = await at(t.kind === 'point' ? t.n : t.from);
      if (t.kind === 'point') onGo(rec, first.column);
      else onGo(rec, first.column, (await at(t.to)).column);
    } catch {
      fail('That position could not be found.');
    }
  };
  const limit = coord === 'alignment' ? s.summary.width : coord === 'record' ? records.length : (records.find((r) => r.id === rec)?.symbols ?? 0);
  return (
    <Modal title="Go to position" onClose={onClose} testid="goto-dialog" footer={<><button type="button" onClick={onClose}>Cancel</button><button type="button" className="primary" onClick={() => void go()} data-testid="goto-go">Go</button></>}>
      <div className="stack" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void go(); } }}>
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="lbl">Count positions in</legend>
          <label className="row"><input type="radio" name="coord" checked={coord === 'alignment'} onChange={() => { setCoord('alignment'); setErr(''); }} data-testid="goto-alignment" /> Alignment columns (gaps count)</label>
          <label className="row"><input type="radio" name="coord" checked={coord === 'sequence'} onChange={() => { setCoord('sequence'); setErr(''); }} data-testid="goto-sequence" /> Sequence positions of one record (gaps do not count)</label>
          <label className="row"><input type="radio" name="coord" checked={coord === 'record'} onChange={() => { setCoord('record'); setErr(''); }} data-testid="goto-record" /> Record: its row number or part of its name</label>
        </fieldset>
        {coord === 'sequence' && (
          <div className="field">
            <label htmlFor="goto-rec">Record</label>
            <select id="goto-rec" value={rec} onChange={(e) => setRec(e.target.value)}>{records.map((r) => <option key={r.id} value={r.id}>{displayName(r.header)}</option>)}</select>
          </div>
        )}
        <div className="field">
          <label htmlFor="goto-value">{coord === 'record' ? `Row (1 to ${limit}) or name` : `Position (1 to ${limit})`}</label>
          <input id="goto-value" data-autofocus type="text" inputMode={coord === 'record' ? 'text' : 'numeric'} value={value} onChange={(e) => { setValue(e.target.value); setErr(''); }} data-testid="goto-value" autoComplete="off" spellCheck={false} />
          <span className="sub" data-testid="goto-help">{coord === 'record' ? 'A row number, or part of a name. +3 or -3 moves that many rows.' : coord === 'sequence' ? 'A number goes there. 100-250 selects that range of the sequence.' : 'A number goes there. 100-250 selects that range. +50 or -50 moves that many columns from the selected cell.'}</span>
        </div>
        {err && <div className="card err" role="alert" data-testid="goto-error">{err}</div>}
      </div>
    </Modal>
  );
}

/** Closing a tab that holds an unfinished edit: keep the draft for next time, throw it away, or stay. */
export function CloseDraftDialog() {
  const closing = useStore((s) => s.closing);
  const session = useStore((s) => (s.closing ? s.sessions[s.closing.caseId] : undefined));
  if (!closing || !session) return null;
  const d = session.draft;
  return (
    <Modal title="This tab has an unfinished edit" onClose={cancelClosing} testid="close-draft-dialog" footer={(
      <>
        <button type="button" onClick={cancelClosing} disabled={closing.busy} data-testid="close-cancel">Cancel</button>
        <button type="button" className="danger" onClick={() => void closeTab(closing.caseId, 'discard')} disabled={closing.busy} data-testid="close-discard">Discard Draft</button>
        <button type="button" className="primary" data-autofocus onClick={() => void closeTab(closing.caseId, 'keep')} disabled={closing.busy} data-testid="close-keep">Keep Draft</button>
      </>
    )}>
      <p style={{ marginTop: 0 }}><Name text={session.summary.alias} /> has an edit that is not applied yet{d ? <> (<strong>{d.mode === 'overwrite' ? 'replace' : d.mode}</strong> at column {d.target.col + 1})</> : null}.</p>
      <p className="sub">Keep Draft saves it with the case, so it is waiting at the same place the next time you open the case. Discard Draft removes it. Nothing has been written to the sequence either way.</p>
      {closing.error && <div className="card err" role="alert" data-testid="close-error"><div style={{ fontWeight: 600 }}>{closing.error.message}</div>{closing.error.action && <div className="sub">{closing.error.action}</div>}</div>}
    </Modal>
  );
}

/** Name, version and build facts of this program, with the official mark. Everything shown comes from the running application. */
export function AboutDialog({ onClose }: { onClose: () => void }) {
  const info = useStore((x) => x.info);
  return (
    <Modal title="About Sequence Studio" onClose={onClose} testid="about-dialog" footer={<button type="button" className="primary" data-autofocus onClick={onClose} data-testid="about-close">Close</button>}>
      <div className="about">
        <BrandMark size={96} />
        <div className="stack">
          <div className="about-name">Sequence Studio</div>
          <dl className="about-facts" data-testid="about-facts">
            <dt>Version</dt><dd>{info?.version ?? 'unknown'}</dd>
            <dt>Build</dt><dd>{info ? (info.buildKind === 'production' ? 'Production' : 'Test build') : 'unknown'}</dd>
            {info?.runtime.electron && <><dt>Electron</dt><dd>{info.runtime.electron}</dd></>}
            {info?.runtime.chrome && <><dt>Chromium</dt><dd>{info.runtime.chrome}</dd></>}
            <dt>Node.js</dt><dd>{info?.runtime.node ?? 'unknown'}</dd>
            <dt>Network</dt><dd>None. All work stays on this computer.</dd>
          </dl>
          <p className="sub" style={{ margin: 0 }}>An offline editor for reviewing existing sequence records. For research use only; it is not a clinically validated diagnostic device.</p>
        </div>
      </div>
    </Modal>
  );
}

const CHECKED_TEXT: Record<string, string> = { sequence: 'checked: the file\'s sequence equals this record', length: 'checked: the file\'s length equals this record', none: 'not checked: the file gives nothing to compare' };
const BY_TEXT: Record<string, string> = { name: 'same name', only: 'the only sequence on both sides', chosen: 'your choice' };

/** Shows how the sequence names of a chosen annotation file would be tied to the case's records, and attaches it when every tie holds. */
export function AttachAnnotationDialog() {
  const a = useStore((s) => s.attach);
  if (!a) return null;
  const p = a.preview;
  const close = () => store.set({ attach: null });
  const errors = p.issues.filter((i) => i.severity === 'error');
  return (
    <Modal
      title={`Attach ${p.fileName}`}
      onClose={close}
      testid="attach-dialog"
      wide
      footer={(
        <>
          <button type="button" onClick={close} data-testid="attach-cancel">Cancel</button>
          <button type="button" className="primary" disabled={!p.canAttach || a.busy} onClick={() => void commitAnnotation()} data-testid="attach-confirm">Attach</button>
        </>
      )}
    >
      <div className="sub">GFF3 file · {fmtBytes(p.size)} · fingerprint <span className="mono">{p.digest.slice(0, 12)}</span></div>
      <p style={{ margin: '.5rem 0' }}>The file is copied into the case exactly as it is and never changed. The sequences do not change and nothing is added to the history; remove the attachment to undo it. Positions are those of each record as it was opened.</p>
      <table className="t" data-testid="attach-table" aria-label="Sequence names in the file">
        <thead><tr><th>Name in the file</th><th>Annotation lines</th><th>Record in this case</th><th>Check</th></tr></thead>
        <tbody>
          {p.sequences.map((s) => (
            <tr key={s.seqid} data-testid="attach-row" data-seqid={s.seqid} data-problem={s.problem ? 'yes' : 'no'}>
              <td><code>{s.seqid.length > 40 ? `${s.seqid.slice(0, 37)}…` : s.seqid}</code></td>
              <td>{s.featureCount}</td>
              <td>
                <select aria-label={`Record for ${s.seqid}`} value={s.recordId ?? ''} data-testid="attach-record" disabled={a.busy}
                  onChange={(e) => void chooseAnnotationRecord(s.seqid, e.target.value === '' ? null : e.target.value)}>
                  <option value="">(leave out)</option>
                  {p.records.map((r) => <option key={r.id} value={r.id}>{r.header.length > 50 ? `${r.header.slice(0, 47)}…` : r.header} · {r.length}</option>)}
                </select>
              </td>
              <td className="sub" data-testid="attach-check">
                {s.recordId === null ? 'not attached' : s.problem ? <span style={{ color: 'var(--danger)' }}>{s.problem}</span> : `${s.by ? BY_TEXT[s.by] : ''} · ${s.checked ? CHECKED_TEXT[s.checked] : ''}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {p.issues.length > 0 && (
        <ul className="issues" data-testid="attach-issues">
          {p.issues.slice(0, 12).map((i, k) => (
            <li key={k} className={i.severity}>
              <span className="sev">{i.severity === 'error' ? 'Error' : i.severity === 'warning' ? 'Warning' : 'Note'}</span>
              {i.message}{i.line ? ` (line ${i.line})` : ''}
              {i.action ? <div className="sub">{i.action}</div> : null}
            </li>
          ))}
          {p.issues.length > 12 && <li>…and {p.issues.length - 12} more.</li>}
        </ul>
      )}
      {errors.length === 0 && p.issues.length === 0 && <div className="sub">No problems found.</div>}
      {a.error && <div className="notice error" role="alert" data-testid="attach-error">{a.error.message}{a.error.action ? ` ${a.error.action}` : ''}</div>}
    </Modal>
  );
}
