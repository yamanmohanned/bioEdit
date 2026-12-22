import { useEffect, useRef, useState } from 'react';
import type { EffectView, OperationInput, PreviewResult, ReviewItemView } from '@seqstudio/contracts';
import {
  beginDraft, cancelDraft, confirmPreview, decideReview, gotoMark, previewReview, requestPreview, retargetDraft, store, updateDraft, useStore,
} from '../store';
import { BLOCK_MODES, blockTarget } from '../store';
import type { Draft, EditMode, Session } from '../store';
import { Name } from './Name';
import { describeBlock } from '../paste-logic';
import { MAX_BLOCK_GAPS, describeRows } from '../block-logic';

/**
 * Put the cursor back in the grid. While a dialog is open the cursor belongs to the dialog: a call that was deferred (a timer set
 * when an earlier dialog closed) would otherwise pull it out of the dialog that has opened since, and the next keys would be lost.
 */
export function focusGrid(): void {
  if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
  // With two views of the grid, the cursor goes back to the one it was in.
  const sp = store.state.split;
  const id = sp.open && sp.focus === 'split' ? 'split-grid' : 'sequence-grid';
  document.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.focus();
}

const MODES: { id: EditMode; label: string; hint: string }[] = [
  { id: 'overwrite', label: 'Replace', hint: 'Replace symbols at the selection' },
  { id: 'insert', label: 'Insert', hint: 'Insert symbols before the selection' },
  { id: 'delete', label: 'Delete', hint: 'Delete the selected symbols' },
  { id: 'gaps', label: 'Gaps', hint: 'Insert gap columns' },
  { id: 'slide', label: 'Slide', hint: 'Slide the selection through neighbouring gaps' },
  { id: 'rename', label: 'Rename', hint: 'Change the record name' },
  { id: 'move', label: 'Move row', hint: 'Move the record to another row' },
];

export function EffectLine({ e }: { e: EffectView }) {
  return (
    <div className="diff" data-testid="effect">
      <span className="k">record</span><span><Name text={e.header} /></span>
      <span className="k">where</span><span>{e.label}</span>
      <span className="k">before</span><span className={e.before ? 'del' : 'sub'}>{e.before || '(nothing)'}</span>
      <span className="k">after</span><span className={e.after ? 'ins' : 'sub'}>{e.after || '(nothing)'}</span>
    </div>
  );
}

function DraftForm({ s, d }: { s: Session; d: Draft }) {
  const input = useRef<HTMLInputElement>(null);
  const decide = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = input.current;
    if (el) {
      el.focus();
      // number fields refuse a caret position (that call used to throw and blank the window); select their value instead
      if (el.type === 'number') el.select();
      else el.setSelectionRange(el.value.length, el.value.length);
    } else {
      // A delete has nothing to type, so the decision button takes focus and Enter reviews and then confirms it.
      decide.current?.focus();
    }
  }, [d.mode]);
  const aligned = s.summary.aligned;
  const sel = s.sel;
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      // One press is one decision: a held Enter must not review and then confirm in a burst.
      if (e.repeat || e.nativeEvent.isComposing) return;
      if (s.preview) void confirmPreview(s.caseId).then((ok) => { if (ok) focusGrid(); });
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
  const t = d.target;
  const targetRecord = s.summary.records.find((r) => r.id === t.recordId);
  const targetRow = s.summary.records.findIndex((r) => r.id === t.recordId);
  const range = t.col === t.colEnd ? `column ${t.col + 1}` : `columns ${t.col + 1}–${t.colEnd + 1}`;
  const block = BLOCK_MODES.includes(d.mode);
  // An edit of several rows is aimed at the whole rectangle, so it has moved when the rectangle has, not when the focus row differs.
  const now = block ? blockTarget(s) : null;
  const namesMode = d.mode === 'renameRecords';
  const moved = namesMode ? false : block
    ? !!now && (now.recordId !== t.recordId || now.col !== t.col || now.colEnd !== t.colEnd || (now.rows ?? 1) !== (t.rows ?? 1))
    : !!sel && (sel.recordId !== t.recordId || sel.col !== t.col || sel.colEnd !== t.colEnd);
  const rowsText = block || namesMode ? describeRows(targetRow, t.rows ?? 1) : `record ${targetRow + 1}`;
  const where = d.mode === 'insertBlock' ? `at column ${t.col + 1}` : range;
  const names = namesMode ? d.text.split('\n') : [];
  const verb = d.mode === 'move' ? 'Moving' : d.mode === 'paste' ? 'Pasting at' : d.mode === 'insertBlock' ? 'Inserting into' : d.mode === 'gapBlock' ? 'Putting gaps into' : d.mode === 'closeBlock' ? 'Closing gaps in' : d.mode === 'clearBlock' ? 'Replacing by gaps' : d.mode === 'fillBlock' ? 'Filling' : d.mode === 'renameRecords' ? 'Renaming' : 'Editing';
  return (
    <div className="stack" onKeyDown={onKey}>
      <div className="draft-target" data-testid="draft-target">
        {verb} {rowsText}{targetRecord && !block ? <> (<Name text={targetRecord.header} />)</> : null}{d.mode === 'move' || namesMode ? '' : `, ${where}`}. Nothing changes until you confirm.
      </div>
      {moved && (
        <div className="row">
          <span className="sub">The selection has moved since this edit began.</span>
          <button type="button" onClick={() => retargetDraft(s.caseId)} data-testid="retarget-draft">Move this edit to the selection</button>
        </div>
      )}
      {(d.mode === 'overwrite' || d.mode === 'insert') && (
        <div className="field">
          <label htmlFor="draft-text">{d.mode === 'overwrite' ? 'Replace with' : 'Insert'}</label>
          <input id="draft-text" ref={input} type="text" className="mono" autoComplete="off" spellCheck={false} value={d.text} onChange={(e) => upd({ text: e.target.value })} data-testid="draft-text" />
        </div>
      )}
      {d.mode === 'paste' && (
        <div className="field" data-testid="paste-info">
          <span className="lbl">Pasted from the clipboard</span>
          <span className="mono">{d.text.split('\n').slice(0, 3).map((r) => (r.length > 60 ? `${r.slice(0, 60)}…` : r)).join('\n')}{d.text.split('\n').length > 3 ? '\n…' : ''}</span>
          <span className="sub">{describeBlock(d.text.split('\n'))}. It replaces the symbols under it from the selected cell; nothing is inserted and no column is added.</span>
        </div>
      )}
      {d.mode === 'insertBlock' && (
        <div className="field" data-testid="block-info">
          <span className="lbl">Pasted from the clipboard</span>
          <span className="mono">{d.text.split('\n').slice(0, 3).map((r) => (r.length > 60 ? `${r.slice(0, 60)}…` : r)).join('\n')}{d.text.split('\n').length > 3 ? '\n…' : ''}</span>
          <span className="sub">{describeBlock(d.text.split('\n'))}. Each row is inserted into its own record before column {t.col + 1}; no symbol is replaced.</span>
        </div>
      )}
      {d.mode === 'gapBlock' && (
        <div className="field" data-testid="block-info">
          <label htmlFor="draft-count">Number of gaps in each row (1 to {MAX_BLOCK_GAPS.toLocaleString('en-US')})</label>
          <input id="draft-count" ref={input} type="number" min={1} max={MAX_BLOCK_GAPS} value={d.count} onChange={(e) => upd({ count: Math.trunc(Number(e.target.value)) || 0 })} data-testid="draft-count" />
          <span className="sub">The gaps go in front of column {t.col + 1}, in these rows only. The symbols from there on move right; none is changed or removed.</span>
        </div>
      )}
      {d.mode === 'clearBlock' && (
        <div className="field" data-testid="block-info">
          <span className="sub">Every symbol in columns {t.col + 1}–{t.colEnd + 1} of {(t.rows ?? 1) === 1 ? 'this row' : `each of these ${t.rows} rows`} is replaced by a gap. No column is added or removed, so the width and every other symbol stay as they are.</span>
        </div>
      )}
      {d.mode === 'fillBlock' && (
        <div className="field" data-testid="block-info">
          <label htmlFor="draft-text">Fill with one symbol</label>
          <input id="draft-text" ref={input} type="text" className="mono" maxLength={1} autoComplete="off" spellCheck={false} value={d.text} onChange={(e) => upd({ text: e.target.value.slice(0, 1) })} data-testid="draft-text" />
          <span className="sub">Every cell in columns {t.col + 1}–{t.colEnd + 1} of {(t.rows ?? 1) === 1 ? 'this row' : `each of these ${t.rows} rows`} is replaced by this symbol. No column is added or removed.</span>
        </div>
      )}
      {d.mode === 'closeBlock' && (
        <div className="field" data-testid="block-info">
          <span className="sub">Every gap in columns {t.col + 1}–{t.colEnd + 1} is taken out of {(t.rows ?? 1) === 1 ? 'this row' : `each of these ${t.rows} rows`}. The rest of the row moves left over it, and the same number of gaps is added at its right end, so the width stays. No symbol is changed.</span>
        </div>
      )}
      {d.mode === 'rename' && (
        <div className="field">
          <label htmlFor="draft-header">Record name</label>
          <input id="draft-header" ref={input} type="text" autoComplete="off" value={d.header} onChange={(e) => upd({ header: e.target.value })} data-testid="draft-header" />
        </div>
      )}
      {namesMode && (
        <div className="field" data-testid="names-info">
          <span className="lbl">New names from the clipboard</span>
          <ul className="mono" style={{ margin: 0, paddingLeft: '1.1rem' }}>
            {names.slice(0, 12).map((n, i) => {
              const old = s.summary.records[targetRow + i]?.header ?? '';
              return <li key={i}>{n === old ? <span className="sub">{n} (unchanged)</span> : <><span className="sub">{old}</span> → {n}</>}</li>;
            })}
          </ul>
          {names.length > 12 && <span className="sub">… and {names.length - 12} more.</span>}
          <span className="sub">Only the names change. No sequence, column or annotation is touched.</span>
        </div>
      )}
      {d.mode === 'move' && (
        <div className="field">
          <label htmlFor="draft-row">Move to row (1 to {s.summary.records.length})</label>
          <input id="draft-row" ref={input} type="number" min={1} max={s.summary.records.length} value={d.count} onChange={(e) => upd({ count: Math.trunc(Number(e.target.value)) || 1 })} data-testid="draft-row" />
          <span className="sub">Only the order of the rows changes. Sequences, names and columns stay as they are.</span>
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
      {aligned && d.mode === 'insertBlock' && strategyRadios([
        { id: 'consume-gaps', label: 'Use gaps to the right in each row (width stays)' },
        { id: 'add-columns', label: 'Add alignment columns; rows outside the block get gaps there' },
      ])}
      {aligned && d.mode === 'gapBlock' && strategyRadios([
        { id: 'consume-gaps', label: 'Use gaps to the right in each of these rows (width stays)' },
        { id: 'widen', label: 'Widen the alignment; the other rows get gaps at their right end' },
      ])}
      {aligned && d.mode === 'gaps' && strategyRadios([
        { id: 'consume-gaps', label: 'Use gaps to the right (width stays)' },
        { id: 'add-columns', label: 'Add alignment columns for every record' },
      ])}
      {aligned && d.mode === 'delete' && strategyRadios([
        { id: 'leave-gaps', label: 'Leave gaps where symbols were' },
        { id: 'remove-columns', label: 'Remove the columns (only if all records agree)' },
      ])}
      <div className="row decide">
        {!s.preview ? (
          <button type="button" className="primary" ref={decide} onClick={() => void requestPreview(s.caseId)} data-testid="preview">Review change <kbd>Enter</kbd></button>
        ) : (
          <button type="button" className="primary" ref={decide} onClick={() => void confirmPreview(s.caseId).then((ok) => { if (ok) focusGrid(); })} data-testid="confirm">Confirm change <kbd>Enter</kbd></button>
        )}
        <button type="button" onClick={() => { cancelDraft(s.caseId); focusGrid(); }} data-testid="cancel">Cancel <kbd>Esc</kbd></button>
      </div>
    </div>
  );
}

/** How many rows of a block change the preview card draws; the rest are counted. */
const PREVIEW_ROWS = 6;

function PreviewCard({ s }: { s: Session }) {
  const p = s.preview;
  if (!p) return null;
  return (
    <div className="card preview" data-testid="preview-card" role="region" aria-label="Change preview">
      <div style={{ fontWeight: 600 }}>{p.summary}</div>
      <div className="stack">
        {p.effects.slice(0, PREVIEW_ROWS).map((e, i) => <EffectLine key={i} e={e} />)}
        {p.effects.length > PREVIEW_ROWS && <div className="sub" data-testid="effects-more">… and {p.effects.length - PREVIEW_ROWS} more {p.effects.length - PREVIEW_ROWS === 1 ? 'row' : 'rows'}, changed the same way. All of them are applied or none.</div>}
      </div>
      {p.widthDelta !== 0 && <div className="sub" style={{ marginTop: '.4rem' }}>Alignment width changes by {p.widthDelta > 0 ? '+' : ''}{p.widthDelta} columns.</div>}
      {p.warnings.slice(0, PREVIEW_ROWS).map((w, i) => <div key={i} className="sub" style={{ marginTop: '.3rem' }}>⚠ {w}</div>)}
      {p.warnings.length > PREVIEW_ROWS && <div className="sub" style={{ marginTop: '.3rem' }}>⚠ {p.warnings.length - PREVIEW_ROWS} more notes of the same kind.</div>}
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
        <div style={{ fontWeight: 600 }}>{item.title}</div>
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
        {shown && <div className="card preview" data-testid="review-preview"><div style={{ fontWeight: 600 }}>{shown.preview.summary}</div>{shown.preview.effects.map((e, i) => <EffectLine key={i} e={e} />)}</div>}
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

/** What was deleted at the focused deletion mark, taken from the committed operation log. */
function MarkDetails({ s }: { s: Session }) {
  const mark = s.markFocus ? s.marks?.marks.find((m) => m.markId === s.markFocus) : null;
  if (!mark) return null;
  const rec = s.summary.records.find((r) => r.id === mark.recordId);
  return (
    <div className="insp-sec sec-marks" data-testid="mark-details" role="region" aria-label="Deletion mark">
      <h3>Deletion mark</h3>
      <div className="readout">{(mark.removedSymbols + mark.removedGaps).toLocaleString('en-US')} removed here</div>
      <div className="sub">
        {rec ? <Name text={rec.header} /> : null} · left edge of column {(mark.boundary + 1).toLocaleString('en-US')}: {mark.removedSymbols.toLocaleString('en-US')} symbol{mark.removedSymbols === 1 ? '' : 's'}, {mark.removedGaps.toLocaleString('en-US')} gap{mark.removedGaps === 1 ? '' : 's'}
      </div>
      <ul className="marklog">
        {mark.events.slice(0, 6).map((ev) => (
          <li key={ev.eventId} className="sub">{ev.inherited ? 'Made unaligned' : `Revision ${ev.revisionNumber}`}: {ev.summary}</li>
        ))}
      </ul>
      <div className="sub">Marks are a view of the history. They are never part of the exported file.</div>
    </div>
  );
}

export function Inspector({ s }: { s: Session }) {
  const d = s.draft;
  const sel = s.sel;
  const paneHeight = useStore((x) => x.paneHeight);
  const rec = sel ? s.summary.records.find((r) => r.id === sel.recordId) : null;
  const guard = sel ? s.protections.find((p) => p.recordId === sel.recordId && p.start <= sel.colEnd && p.end > sel.col && p.status === 'ok') : undefined;
  // A refused edit must be seen even when the inspector is scrolled or the text is enlarged.
  useEffect(() => {
    if (s.error) document.querySelector('[data-testid="edit-error"]')?.scrollIntoView({ block: 'nearest' });
  }, [s.error]);
  return (
    <aside className="inspector" id="review-pane" aria-label="Selection, edit and review" data-testid="inspector" style={paneHeight > 0 ? { height: paneHeight } : undefined}>
      <div className="insp-body">
      <div className="insp-sec sec-selection" data-testid="selection-section">
        <h3>Selection</h3>
        {sel && rec ? (
          <>
            <div className="readout" data-testid="readout" aria-live="polite">{s.readout?.text ?? '…'}</div>
            <div className="sub"><Name text={rec.header} />{sel.colEnd > sel.col ? ` · columns ${sel.col + 1}–${sel.colEnd + 1}` : ''}</div>
            {s.readout?.quality && (
              <div className="sub" style={{ marginTop: '.3rem' }} data-testid="quality-readout">
                {s.readout.quality.value === null
                  ? 'Quality: unknown. An edit changed or added this base, so no measured quality belongs to it.'
                  : `Quality: Q${s.readout.quality.value}, measured by the instrument.`}
                {` This read: ${s.readout.quality.measured.toLocaleString('en-US')} bases measured, ${s.readout.quality.unknown.toLocaleString('en-US')} unknown.`}
              </div>
            )}
            {s.readout?.ambiguous && <div className="sub" style={{ marginTop: '.3rem' }}>◇ This symbol stands for more than one base. It is kept as it is.</div>}
            {guard && (
              <div className={`note ${guard.level === 'lock' ? 'error' : ''}`} role="note" data-testid="protection-note">
                {guard.level === 'lock' ? 'Locked range: edits here are refused.' : 'Caution range: edits here need an explicit acknowledgement.'}
              </div>
            )}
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
              <div style={{ fontWeight: 600 }}>{s.error.message}</div>
              {s.error.action && <div className="sub">{s.error.action}</div>}
              {d && <div className="sub">Your draft is kept.</div>}
            </div>
          )}
          {s.preview && <div style={{ marginTop: '.6rem' }}><PreviewCard s={s} /></div>}
          </div>
          </div>
        </div>
      )}
      <MarkDetails s={s} />
      <ChangeHere s={s} />
      <ReviewList s={s} />
      </div>
    </aside>
  );
}

export { store };
