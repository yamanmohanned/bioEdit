import { useEffect, useRef, useState } from 'react';
import type { EffectView, OperationInput, PreviewResult, ReviewItemView } from '@seqstudio/contracts';
import {
  beginDraft, cancelDraft, confirmPreview, decideReview, gotoMark, previewReview, requestPreview, store, updateDraft, useStore,
} from '../store';
import type { Draft, EditMode, Session } from '../store';

export function focusGrid(): void {
  document.querySelector<HTMLElement>('[data-testid="sequence-grid"]')?.focus();
}

const MODES: { id: EditMode; label: string; hint: string }[] = [
  { id: 'overwrite', label: 'Replace', hint: 'Replace symbols at the selection' },
  { id: 'insert', label: 'Insert', hint: 'Insert symbols before the selection' },
  { id: 'delete', label: 'Delete', hint: 'Delete the selected symbols' },
  { id: 'gaps', label: 'Gaps', hint: 'Insert gap columns' },
  { id: 'slide', label: 'Slide', hint: 'Slide the selection through neighbouring gaps' },
  { id: 'rename', label: 'Rename', hint: 'Change the record name' },
];

export function EffectLine({ e }: { e: EffectView }) {
  return (
    <div className="diff" data-testid="effect">
      <span className="k">record</span><span><bdi dir="auto">{e.header}</bdi></span>
      <span className="k">where</span><span>{e.label}</span>
      <span className="k">before</span><span className={e.before ? 'del' : 'sub'}>{e.before || '(nothing)'}</span>
      <span className="k">after</span><span className={e.after ? 'ins' : 'sub'}>{e.after || '(nothing)'}</span>
    </div>
  );
}

function DraftForm({ s, d }: { s: Session; d: Draft }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.setSelectionRange(input.current.value.length, input.current.value.length);
  }, [d.mode]);
  const aligned = s.summary.aligned;
  const sel = s.sel;
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (s.preview) void confirmPreview(s.caseId).then(() => focusGrid());
      else void requestPreview(s.caseId);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelDraft(s.caseId);
      focusGrid();
    }
  };
  const upd = (p: Partial<Draft>) => updateDraft(s.caseId, p);
  const strategyRadios = (opts: { id: Draft['strategy']; label: string }[]) => (
    <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
      <legend className="lbl">How should the alignment adapt?</legend>
      {opts.map((o) => (
        <label key={o.id} className="row" style={{ gap: '.4rem' }}>
          <input type="radio" name="strategy" checked={d.strategy === o.id} onChange={() => upd({ strategy: o.id })} />
          <span>{o.label}</span>
        </label>
      ))}
    </fieldset>
  );
  const range = sel ? (sel.col === sel.colEnd ? `column ${sel.col + 1}` : `columns ${sel.col + 1}–${sel.colEnd + 1}`) : '';
  return (
    <div className="stack" onKeyDown={onKey}>
      <div className="sub">Editing {range}. Nothing changes until you confirm.</div>
      {(d.mode === 'overwrite' || d.mode === 'insert') && (
        <div className="field">
          <label htmlFor="draft-text">{d.mode === 'overwrite' ? 'Replace with' : 'Insert'}</label>
          <input id="draft-text" ref={input} type="text" className="mono" autoComplete="off" spellCheck={false} value={d.text} onChange={(e) => upd({ text: e.target.value })} data-testid="draft-text" />
        </div>
      )}
      {d.mode === 'rename' && (
        <div className="field">
          <label htmlFor="draft-header">Record name</label>
          <input id="draft-header" ref={input} type="text" autoComplete="off" value={d.header} onChange={(e) => upd({ header: e.target.value })} data-testid="draft-header" />
        </div>
      )}
      {d.mode === 'gaps' && (
        <div className="field">
          <label htmlFor="draft-count">Number of gaps</label>
          <input id="draft-count" ref={input} type="number" min={1} value={d.count} onChange={(e) => upd({ count: Math.max(1, Number(e.target.value) || 1) })} />
        </div>
      )}
      {d.mode === 'slide' && (
        <div className="field">
          <label htmlFor="draft-delta">Columns to slide (negative moves left)</label>
          <input id="draft-delta" ref={input} type="number" value={d.delta} onChange={(e) => upd({ delta: Math.trunc(Number(e.target.value)) || 0 })} />
        </div>
      )}
      {aligned && d.mode === 'insert' && strategyRadios([
        { id: 'consume-gaps', label: 'Use gaps to the right (width stays)' },
        { id: 'add-columns', label: 'Add alignment columns for every record' },
      ])}
      {aligned && d.mode === 'gaps' && strategyRadios([
        { id: 'consume-gaps', label: 'Use gaps to the right (width stays)' },
        { id: 'add-columns', label: 'Add alignment columns for every record' },
      ])}
      {aligned && d.mode === 'delete' && strategyRadios([
        { id: 'leave-gaps', label: 'Leave gaps where symbols were' },
        { id: 'remove-columns', label: 'Remove the columns (only if all records agree)' },
      ])}
      <div className="row">
        {!s.preview ? (
          <button type="button" className="primary" onClick={() => void requestPreview(s.caseId)} data-testid="preview">Review change <kbd>Enter</kbd></button>
        ) : (
          <button type="button" className="primary" onClick={() => void confirmPreview(s.caseId).then(() => focusGrid())} data-testid="confirm">Confirm change <kbd>Enter</kbd></button>
        )}
        <button type="button" onClick={() => { cancelDraft(s.caseId); focusGrid(); }} data-testid="cancel">Cancel <kbd>Esc</kbd></button>
      </div>
    </div>
  );
}

function PreviewCard({ s }: { s: Session }) {
  const p = s.preview;
  if (!p) return null;
  return (
    <div className="card preview" data-testid="preview-card" role="region" aria-label="Change preview">
      <div style={{ fontWeight: 700 }}>{p.summary}</div>
      <div className="stack">
        {p.effects.map((e, i) => <EffectLine key={i} e={e} />)}
      </div>
      {p.widthDelta !== 0 && <div className="sub" style={{ marginTop: '.4rem' }}>Alignment width changes by {p.widthDelta > 0 ? '+' : ''}{p.widthDelta} columns.</div>}
      {p.warnings.map((w, i) => <div key={i} className="sub" style={{ marginTop: '.3rem' }}>⚠ {w}</div>)}
      {p.anchors.total > 0 && (p.anchors.unresolved > 0 || p.anchors.contentChanged > 0) && (
        <div className="sub" style={{ marginTop: '.3rem' }}>Bookmarks: {p.anchors.unresolved} will need to be placed again, {p.anchors.contentChanged} point at changed content.</div>
      )}
      <div className="sub" style={{ marginTop: '.3rem' }}>{p.exportNote}</div>
    </div>
  );
}

function ChangeHere({ s }: { s: Session }) {
  const sel = s.sel;
  if (!sel || !s.compare) return null;
  const rec = s.compare.records.find((r) => r.recordId === sel.recordId);
  if (!rec) return null;
  const hit = rec.edits.find((e) => sel.col >= e.workingColumns.start && sel.col < Math.max(e.workingColumns.end, e.workingColumns.start + 1));
  if (!hit && !rec.headerChanged) return null;
  return (
    <div className="insp-sec" data-testid="change-here">
      <h3>Differs from the original</h3>
      {hit ? (
        <div className="diff">
          <span className="k">kind</span><span>{hit.type}</span>
          <span className="k">original</span><span className={hit.before ? 'del' : 'sub'}>{hit.before || '(nothing)'}</span>
          <span className="k">now</span><span className={hit.after ? 'ins' : 'sub'}>{hit.after || '(nothing)'}</span>
          <span className="k">original position</span><span>{hit.source.end - hit.source.start === 0 ? `between ${hit.source.start} and ${hit.source.start + 1}` : `${hit.source.start + 1}${hit.source.end - hit.source.start > 1 ? `–${hit.source.end}` : ''}`}</span>
        </div>
      ) : <div className="sub">The record name was changed.</div>}
      <div className="sub" style={{ marginTop: '.3rem' }}>The original file is never altered.</div>
    </div>
  );
}

function ReviewList({ s }: { s: Session }) {
  const open = s.review.filter((r) => r.status === 'pending' || r.status === 'deferred');
  const [modified, setModified] = useState('');
  const [shown, setShown] = useState<{ reviewId: string; modified: boolean; preview: PreviewResult } | null>(null);
  const sel = s.sel;
  const here = (r: ReviewItemView) => !!sel && r.recordId === sel.recordId && !!r.alignment && sel.col >= r.alignment.start && sel.col < Math.max(r.alignment.end, r.alignment.start + 1);
  const ordered = [...open].sort((a, b) => Number(here(b)) - Number(here(a)));
  const item = ordered.find((r) => r.reviewId === s.reviewSel) ?? ordered.find(here) ?? ordered[0];
  useEffect(() => { setShown(null); }, [item?.reviewId, s.summary.revision]);
  if (open.length === 0 || !item) return null;
  const refreshed = item.baseRevision !== s.summary.revision;
  const proposal = item.proposal;
  const finish = () => { setShown(null); setModified(''); focusGrid(); };
  const decide = (d: 'accept' | 'modify' | 'reject' | 'defer' | 'resolve', mod?: OperationInput) => {
    void decideReview(s.caseId, item.reviewId, d, mod).then(finish);
  };
  const myOp = (): OperationInput | null => (item.alignment && proposal ? { kind: 'overwrite', recordId: item.recordId, start: item.alignment.start, text: modified } : null);
  const showPreview = async (mod?: OperationInput) => {
    const p = await previewReview(s.caseId, item.reviewId, mod);
    if (p) setShown({ reviewId: item.reviewId, modified: !!mod, preview: p });
  };
  const canAccept = item.action === 'propose' && !item.stale && item.conflictWith.length === 0;
  return (
    <div className="insp-sec sec-review" data-testid="review-card" role="region" aria-label="Place to review">
      <h3>To review · {open.length} {open.length === 1 ? 'place' : 'places'}</h3>
      <div className="card warn stack">
        <div style={{ fontWeight: 700 }}>{item.title}</div>
        <div className="sub">{item.providerKind === 'test-fixture' ? 'Test fixture (not a trained model)' : 'Local check'} · {item.provider} {item.providerVersion}{item.status === 'deferred' ? ' · decide later' : ''}</div>
        <div data-testid="review-observation">{item.observation}</div>
        <div className="sub">{item.explanation}</div>
        {item.limitations && <div className="sub">Limits: {item.limitations}</div>}
        {item.uncertainty && <div className="sub">Score {item.uncertainty.score} — {item.uncertainty.meaning} ({item.uncertainty.calibration})</div>}
        {item.stale && <div className="card err">This was prepared for content that has since changed, so it cannot be applied. You can still reject it or decide later.</div>}
        {item.conflictWith.length > 0 && <div className="card err">Another suggestion overlaps this place. Reject or defer one of them first; nothing is applied automatically.</div>}
        {proposal && item.action === 'propose' && (
          <div className="sub" data-testid="proposal">Suggestion (nothing changes until you accept): {proposal.kind === 'overwrite' ? `replace with ${proposal.text}` : proposal.kind === 'renameRecord' ? `rename to “${proposal.header}”` : proposal.kind}</div>
        )}
        {refreshed && !item.stale && item.action === 'propose' && <div className="sub">This was prepared before a later edit and moved onto the current columns. Look at the refreshed preview before applying it.</div>}
        {shown && <div className="card preview" data-testid="review-preview"><div style={{ fontWeight: 700 }}>{shown.preview.summary}</div>{shown.preview.effects.map((e, i) => <EffectLine key={i} e={e} />)}</div>}
        <div className="actions">
        <div className="row">
          {canAccept && (!refreshed || shown) && !shown?.modified && <button type="button" className="primary" onClick={() => decide('accept')} data-testid="accept">Accept</button>}
          {canAccept && refreshed && !shown && <button type="button" className="primary" onClick={() => void showPreview()} data-testid="refresh-preview">Refresh preview</button>}
          {shown?.modified && <button type="button" className="primary" onClick={() => { const op = myOp(); if (op) decide('modify', op); }} data-testid="confirm-modify">Confirm my version</button>}
          {item.action !== 'propose' && !item.stale && <button type="button" className="primary" onClick={() => decide('resolve')} data-testid="resolve">Keep as recorded</button>}
          <button type="button" onClick={() => decide('reject')} data-testid="reject">Reject</button>
          <button type="button" onClick={() => decide('defer')} data-testid="defer">Later</button>
        </div>
        {canAccept && item.alignment && proposal?.kind === 'overwrite' && (
          <div className="row">
            <input type="text" className="mono" style={{ width: '6rem' }} aria-label="Use this instead" placeholder="instead…" value={modified} onChange={(e) => { setModified(e.target.value.toUpperCase()); setShown(null); }} data-testid="modify-text" />
            <button type="button" disabled={!modified} onClick={() => { const op = myOp(); if (op) void showPreview(op); }} data-testid="modify">Preview my version</button>
          </div>
        )}
        <div className="row">
          <button type="button" className="quiet" onClick={() => item.alignment && gotoMark(s.caseId, { recordId: item.recordId, col: item.alignment.start })}>Go to place</button>
        </div>
        </div>
      </div>
    </div>
  );
}

export function Inspector({ s }: { s: Session }) {
  const layout = useStore((x) => x.settings.layout);
  const d = s.draft;
  const sel = s.sel;
  const rec = sel ? s.summary.records.find((r) => r.id === sel.recordId) : null;
  // A refused edit must be seen even when the inspector is scrolled or the text is enlarged.
  useEffect(() => {
    if (s.error) document.querySelector('[data-testid="edit-error"]')?.scrollIntoView({ block: 'nearest' });
  }, [s.error]);
  return (
    <aside className="inspector" aria-label="Inspector" data-testid="inspector" data-layout={layout}>
      <div className="insp-sec sec-selection" data-testid="selection-section">
        <h3>Selection</h3>
        {sel && rec ? (
          <>
            <div className="readout" data-testid="readout" aria-live="polite">{s.readout?.text ?? '…'}</div>
            <div className="sub"><bdi dir="auto">{rec.header}</bdi>{sel.colEnd > sel.col ? ` · columns ${sel.col + 1}–${sel.colEnd + 1}` : ''}</div>
            {s.readout?.ambiguous && <div className="sub" style={{ marginTop: '.3rem' }}>◇ This symbol stands for more than one base. It is kept as it is.</div>}
          </>
        ) : (
          <div className="sub">Select a cell to see its position in the alignment and in its own sequence. <kbd>Ctrl</kbd>+<kbd>G</kbd> goes to a position.</div>
        )}
      </div>
      {sel && (
        <div className="insp-sec sec-edit" data-testid="edit-section">
          <h3>Edit</h3>
          <div className="edit-cols">
          <div className="edit-left">
          <div className="modes" role="group" aria-label="Kind of edit">
            {MODES.map((m) => (
              <button key={m.id} type="button" aria-pressed={d?.mode === m.id} title={m.hint} onClick={() => beginDraft(s.caseId, m.id)} data-testid={`mode-${m.id}`}>{m.label}</button>
            ))}
          </div>
          {d ? <div style={{ marginTop: '.6rem' }}><DraftForm s={s} d={d} /></div> : <div className="sub" style={{ marginTop: '.5rem' }}>Press <kbd>Enter</kbd> or type a symbol to replace the selected one.</div>}
          </div>
          <div className="edit-right">
          {s.error && (
            <div className="card err" style={{ marginTop: '.6rem' }} role="alert" data-testid="edit-error">
              <div style={{ fontWeight: 700 }}>{s.error.message}</div>
              {s.error.action && <div className="sub">{s.error.action}</div>}
              {d && <div className="sub">Your draft is kept.</div>}
            </div>
          )}
          {s.preview && <div style={{ marginTop: '.6rem' }}><PreviewCard s={s} /></div>}
          </div>
          </div>
        </div>
      )}
      <ChangeHere s={s} />
      <ReviewList s={s} />
    </aside>
  );
}

export { store };
