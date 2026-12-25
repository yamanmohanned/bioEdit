import { useEffect, useMemo, useRef, useState } from 'react';
import type { CaseQueryView, FeatureEntry, FeatureList, FeaturePart, FeatureStatus, FoundCase, GroupComposition, PipelineStepView, PipelineView, ProjectSummary, SavedFilterView } from '@seqstudio/contracts';
import { api } from '../api';
import {
  addBookmark, commitBulkAction, toggleFeatureTrack, gotoMark, gotoRange, loadHistory, loadProviders, makeUnalignedCopy, OVERVIEW_KEYS, previewUnalignedCopy, patchSearch, previewBulkAction, previewGapColumns,
  protectSelection, removeProtection, restoreRevision, runFind, runReview, searchIsCurrent, setAcknowledged, setPanel, stepMatch, store, toggleExcluded,
  updateSettings, captureSelectionScope, useStore, openPanel, refreshSide, setLayout, pickAnnotation, removeAnnotation, rowViewOf,
  chooseGroupScheme, groupComposition, groupSchemeOf, loadGroupSchemes, setAllGroups, stepGroups, toggleGroup, openFeatureForm, removeFeature,
} from '../store';
import type { OverviewKey, SearchScopeKind, SearchState, Session } from '../store';
import { Modal, GotoDialog } from './Dialogs';
import { BINDABLE, assign, effectiveBindings, eventBinding, refusal } from '../keymap';
import { CaseRow } from './Shell';
import { EffectLine, focusGrid } from './Inspector';
import { Name } from './Name';
import { Icon } from './Icons';
import { displayName } from '../alias';
import { FEATURE_STATUS_WORDS, USER_FEATURES, featureLabel } from '../feature-track';
import { GROUP_COLOURS, shareText } from '../residue-groups';

function Side({ title, onClose, children, testid }: { title: string; onClose: () => void; children: React.ReactNode; testid: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const dockWidth = useStore((x) => x.dockWidth);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[data-autofocus], button, input')?.focus();
  }, []);
  const MIN = 280;
  const maxWidth = () => Math.max(MIN, Math.floor(window.innerWidth * 0.6));
  const width = dockWidth > 0 ? Math.max(MIN, Math.min(maxWidth(), dockWidth)) : undefined;
  return (
    <div
      className="sidepanel" role="complementary" aria-label={title} data-testid={testid} ref={ref}
      style={width ? { width } : undefined}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); focusGrid(); } }}
    >
      <div
        className="dock-resize" role="separator" aria-orientation="vertical" aria-label="Resize this panel" tabIndex={0}
        aria-valuenow={width ?? Math.round(ref.current?.offsetWidth ?? 0)} aria-valuemin={MIN} aria-valuemax={maxWidth()}
        data-testid="dock-resize"
        onKeyDown={(e) => {
          const cur = ref.current?.offsetWidth ?? MIN;
          if (e.key === 'ArrowLeft') { e.preventDefault(); setLayout({ dockWidth: Math.min(maxWidth(), cur + 24) }); }
          if (e.key === 'ArrowRight') { e.preventDefault(); setLayout({ dockWidth: Math.max(MIN, cur - 24) }); }
        }}
        onPointerDown={(e) => {
          e.preventDefault();
          const startX = e.clientX;
          const start = ref.current?.offsetWidth ?? MIN;
          const move = (ev: PointerEvent) => setLayout({ dockWidth: Math.max(MIN, Math.min(maxWidth(), start + (startX - ev.clientX))) });
          const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
        }}
      />
      <header><span>{title}</span><button type="button" className="quiet" onClick={() => { onClose(); focusGrid(); }} aria-label={`Close ${title}`}><Icon name="close" size={14} /></button></header>
      <div className="content">{children}</div>
    </div>
  );
}

function when(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return iso;
  }
}

export function HistoryPanel({ s }: { s: Session }) {
  useEffect(() => {
    void loadHistory(s.caseId);
  }, [s.caseId, s.summary.revision]);
  const [label, setLabel] = useState('');
  const h = s.history;
  const saveLabel = async (rev: string, text: string) => {
    await api('history.label', { caseId: s.caseId, revision: rev, label: text.trim() ? text.trim() : null });
    await loadHistory(s.caseId);
  };
  return (
    <Side title="History" onClose={() => setPanel(null)} testid="history-panel">
      <p className="sub">Every change is a revision. Restoring one creates a new revision, so nothing is lost. The original is revision 0.</p>
      {!h ? <div className="sub">Loading…</div> : (
        <ol className="hist" reversed>
          {[...h].reverse().map((e) => (
            <li key={e.revision} className={`${e.isHead ? 'head' : ''}${!e.onHeadPath ? ' off' : ''}`} data-testid="history-item">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <strong>{e.number === 0 ? 'Original import' : `Revision ${e.number}`}{e.isHead ? ' · current' : ''}</strong>
                <span className="pill">{e.author === 'review' ? 'after review' : e.author === 'human' ? 'by you' : 'system'}</span>
              </div>
              <div>{e.summary}</div>
              <div className="sub">{when(e.createdAt)}{!e.onHeadPath ? ' · not on the current line (undone)' : ''}</div>
              {e.label && <div className="sub">Name: <strong>{e.label}</strong></div>}
              {e.decision && <div className="sub">Decision: {e.decision.decision}{e.decision.differsFromProposal ? ' (differs from the suggestion)' : ''}</div>}
              {e.effects.slice(0, 2).map((x, i) => <div key={i} className="sub">{displayName(x.header)}: {x.label}</div>)}
              <div className="row" style={{ marginTop: '.3rem' }}>
                {!e.isHead && <button type="button" onClick={() => void restoreRevision(s.caseId, e.revision)} data-testid="restore">Restore as new revision</button>}
              </div>
            </li>
          ))}
        </ol>
      )}
      <div className="field" style={{ marginTop: '.6rem' }}>
        <label htmlFor="hl">Name the current revision</label>
        <div className="row"><input id="hl" type="text" value={label} onChange={(e) => setLabel(e.target.value)} /><button type="button" disabled={!label.trim()} onClick={() => { void saveLabel(s.summary.revision, label); setLabel(''); }}>Save name</button></div>
      </div>
    </Side>
  );
}

const SCOPE_LABEL: Record<SearchScopeKind, string> = {
  selection: 'Selection', record: 'Current record', records: 'Selected records', file: 'Entire current file',
};

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/** Find, replace and delete in one place. Every query, hit list and preview belongs to this tab alone. */
export function SearchPanel({ s }: { s: Session }) {
  const st = s.search;
  const id = s.caseId;
  const set = (p: Partial<SearchState>) => patchSearch(id, p);
  const exact = st.target === 'exact';
  const current = searchIsCurrent(s);
  const hits = exact ? (st.exact?.page.length ?? 0) : (st.ungapped?.hits.length ?? 0);
  const total = exact ? (st.exact?.effectiveTotal ?? 0) : st.target === 'motif' ? (st.motif?.total ?? 0) : (st.ungapped?.hits.length ?? 0);
  const b = st.bulk;
  const needAck = b ? b.acknowledgments.filter((a) => !st.acknowledged.includes(a.code)).length : 0;
  const [recordFilter, setRecordFilter] = useState('');
  const records = useMemo(() => {
    const f = recordFilter.trim().toLowerCase();
    return s.summary.records.map((r, i) => ({ r, i })).filter(({ r, i }) => !f || r.header.toLowerCase().includes(f) || displayName(r.header).toLowerCase().includes(f) || String(i + 1) === f).slice(0, 120);
  }, [s.summary.records, recordFilter]);
  const selText = st.scopeSelection
    ? `Record ${s.summary.records.findIndex((r) => r.id === st.scopeSelection!.recordId) + 1}, columns ${st.scopeSelection.start + 1}–${st.scopeSelection.end}`
    : 'nothing chosen yet';
  const go = () => { void (current && hits > 0 ? stepMatch(id, 1) : runFind(id)); };
  // A command such as "Remove all-gap columns" opens this panel and brings its own section into view.
  const wanted = useStore((x) => x.panelFocus);
  useEffect(() => {
    if (!wanted) return;
    if (wanted === 'find') {
      const q = document.getElementById('sq') as HTMLInputElement | null;
      q?.focus();
      q?.select();
      store.set({ panelFocus: null });
      return;
    }
    const el = document.getElementById(`sec-${wanted}`) ?? (wanted === 'replace' ? document.getElementById('rp') : null);
    el?.scrollIntoView({ block: 'start' });
    (wanted === 'replace' ? document.getElementById('rp') ?? document.getElementById('sq') : el?.parentElement?.querySelector<HTMLElement>('button:not(:disabled), input'))?.focus();
    store.set({ panelFocus: null });
  }, [wanted]);
  return (
    <Side title="Find and replace" onClose={() => setPanel(null)} testid="search-panel">
      <form onSubmit={(e) => { e.preventDefault(); go(); }} className="stack">
        <div className="field">
          <label htmlFor="sq">Find</label>
          <input id="sq" data-autofocus type="search" value={st.query} onChange={(e) => set({ query: e.target.value })} data-testid="search-input" spellCheck={false} autoComplete="off" />
        </div>
        <fieldset className="opts">
          <legend>Look in</legend>
          <label className="row"><input type="radio" name="tg" checked={st.target === 'exact'} onChange={() => set({ target: 'exact' })} /> Sequence, exact columns</label>
          <label className="row"><input type="radio" name="tg" checked={st.target === 'ungapped'} onChange={() => set({ target: 'ungapped' })} /> Sequence, ignoring gaps (navigation only)</label>
          <label className="row"><input type="radio" name="tg" checked={st.target === 'motif'} onChange={() => set({ target: 'motif' })} data-testid="target-motif" /> Motif with IUPAC codes (navigation only)</label>
          <label className="row"><input type="radio" name="tg" checked={st.target === 'names'} onChange={() => set({ target: 'names' })} /> Record names</label>
        </fieldset>
        {st.target !== 'motif' && <label className="row"><input type="checkbox" checked={st.caseSensitive} onChange={(e) => set({ caseSensitive: e.target.checked })} /> Match case</label>}
        {st.target === 'motif' && (
          <fieldset className="opts" data-testid="motif-options">
            <legend>Motif options</legend>
            <div className="sub">{s.summary.alphabet === 'protein' ? 'Codes: B = D or N, Z = E or Q, J = I or L, X = any residue.' : 'Codes: R = A or G, Y = C or T, S = G or C, W = A or T, K = G or T, M = A or C, B = not A, D = not C, H = not G, V = not T, N = any. U is read as T.'} Case does not matter. Gaps are skipped, so a hit can span them.</div>
            {s.summary.alphabet !== 'protein' && <label className="row"><input type="checkbox" checked={st.bothStrands} onChange={(e) => set({ bothStrands: e.target.checked })} data-testid="motif-both" /> Also search the reverse strand</label>}
            <label className="row"><input type="checkbox" checked={st.ambiguity === 'possible'} onChange={(e) => set({ ambiguity: e.target.checked ? 'possible' : 'certain' })} data-testid="motif-possible" /> Count an ambiguity code in the sequence as a match when it could fit</label>
            <div className="sub">{st.ambiguity === 'possible' ? 'A sequence N or R matches any motif position that shares one of its bases.' : 'A sequence N or R matches only where the motif allows every base it stands for.'}</div>
          </fieldset>
        )}
        {exact && (
          <div className="field">
            <label htmlFor="scope">Where</label>
            <select id="scope" value={st.scope} onChange={(e) => { const v = e.target.value as SearchScopeKind; set({ scope: v }); if (v === 'selection') captureSelectionScope(id); }} data-testid="search-scope">
              {(Object.keys(SCOPE_LABEL) as SearchScopeKind[]).map((k) => <option key={k} value={k}>{SCOPE_LABEL[k]}</option>)}
            </select>
            {st.scope === 'selection' && (
              <div className="sub">Range: {selText}. <button type="button" className="quiet" onClick={() => captureSelectionScope(id)} disabled={!s.sel}>Use the current selection</button></div>
            )}
            {st.scope === 'record' && <div className="sub">Record: {s.sel ? `${s.summary.records.findIndex((r) => r.id === s.sel!.recordId) + 1}` : '1'} (the record that has the cursor)</div>}
            {st.scope === 'records' && (
              <div className="reclist" data-testid="record-picker">
                <input type="search" placeholder="Filter by name or number" value={recordFilter} onChange={(e) => setRecordFilter(e.target.value)} aria-label="Filter records" />
                <div className="sub">{plural(st.scopeRecords.length, 'record')} chosen</div>
                <ul>
                  {records.map(({ r, i }) => (
                    <li key={r.id}><label className="row"><input type="checkbox" checked={st.scopeRecords.includes(r.id)} onChange={(e) => set({ scopeRecords: e.target.checked ? [...st.scopeRecords, r.id] : st.scopeRecords.filter((x) => x !== r.id) })} /> <span className="sub">{i + 1}</span> <Name text={r.header} /></label></li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
        <div className="row">
          <button type="submit" className="primary" disabled={!st.query || st.busy} data-testid="search-run">{current && hits > 0 ? 'Next match' : 'Find'}</button>
          <button type="button" onClick={() => void stepMatch(id, -1)} disabled={!current || hits === 0}>Previous</button>
          <button type="button" onClick={() => void runFind(id)} disabled={!st.query || st.busy}>Find all</button>
        </div>
      </form>
      {st.error && <div className="note error" role="alert" data-testid="search-error">{st.error.message}{st.error.action ? ` ${st.error.action}` : ''}</div>}
      {st.busy && <div className="sub" role="status">Working…</div>}
      {(st.exact || st.ungapped) && (
        <div style={{ marginTop: '.6rem' }} data-testid="search-results">
          {!current && <div className="note" role="status" data-testid="search-stale">These results are from an earlier revision. <button type="button" onClick={() => void runFind(id)}>Search again</button></div>}
          {exact && st.exact ? (
            <div className="sub" data-testid="search-count">
              {plural(st.exact.effectiveTotal, 'match', 'matches')} in {plural(st.exact.records.length, 'record')}
              {st.exact.rawTotal !== st.exact.effectiveTotal ? ` · ${plural(st.exact.rawTotal, 'overlapping position')}; edits use the leftmost ${plural(st.exact.effectiveTotal, 'match', 'matches')}` : ''}
              {st.exact.hasMore ? ` · showing the first ${st.exact.page.length}` : ''}
            </div>
          ) : (
            st.target === 'motif' && st.motif ? (
              <div className="sub" data-testid="search-count">
                {plural(st.motif.total, 'place')} in {plural(st.motif.recordsWithHits, 'record')} for {st.motif.pattern}{st.motif.reversePattern && !st.motif.palindromic ? ` (reverse strand ${st.motif.reversePattern})` : ''}
                {st.motif.palindromic ? ' · reads the same on both strands, so each place is listed once' : ''}
                {st.motif.truncated ? ` · listing the first ${st.motif.hits.length}` : ''}. Overlapping places are all counted. Nothing here changes the sequences.
              </div>
            ) : (
              <div className="sub" data-testid="search-count">{plural(st.ungapped?.hits.length ?? 0, 'match', 'matches')}{st.ungapped?.truncated ? ' (list capped)' : ''}. Matches that cross a gap are marked.</div>
            )
          )}
          {exact && st.exact && st.exact.page.length > 0 && (
            <ul className="cmdlist matches" data-testid="match-list">
              {st.exact.page.slice(0, 300).map((mt, i) => {
                const key = `${mt.recordId}:${mt.start}`;
                const off = st.excluded.includes(key);
                return (
                  <li key={key} className={i === st.current ? 'cur' : ''}>
                    <label className="inc"><input type="checkbox" checked={!off} onChange={() => toggleExcluded(id, mt.recordId, mt.start)} aria-label={`Include match ${i + 1}`} /></label>
                    <button type="button" onClick={() => { patchSearch(id, { current: i }, true); gotoMark(id, { recordId: mt.recordId, col: mt.start }); }} data-testid="search-hit">
                      <span><span className="sub">Record {mt.recordIndex + 1} · </span><Name text={s.summary.records[mt.recordIndex]?.header ?? ''} /></span>
                      <span className="sub">columns {mt.start + 1}–{mt.start + (st.exact?.length ?? 1)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {!exact && st.ungapped && (
            <ul className="cmdlist">
              {st.ungapped.hits.slice(0, 200).map((h, i) => (
                <li key={i} className={i === st.current ? 'cur' : ''}>
                  <button type="button" onClick={() => { patchSearch(id, { current: i }, true); gotoMark(id, { recordId: h.recordId, col: h.columns ? h.columns.start : 0 }); }} data-testid="search-hit">
                    <span><span className="sub">Record {s.summary.records.findIndex((r) => r.id === h.recordId) + 1} · </span><Name text={h.header} /></span>
                    <span className="sub">{'strand' in h ? `${(h as { strand: string }).strand === '-' ? 'reverse strand' : (h as { strand: string }).strand === '±' ? 'both strands' : 'forward strand'} · ` : ''}{'matched' in h ? <span className="mono">{(h as { matched: string }).matched.slice(0, 24)} · </span> : null}{h.columns ? `columns ${h.columns.start + 1}–${h.columns.end} · ` : ''}{h.sequencePosition}{h.spansGap ? ' · spans a gap' : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {total === 0 && current && <div className="sub" data-testid="search-none">No matches.</div>}
        </div>
      )}
      {exact && (
        <section className="act" aria-label="Replace or delete matches" data-testid="bulk-section">
          <h3 id="sec-replace" tabIndex={-1}>Change matches</h3>
          <div className="row">
            <label className="row"><input type="radio" name="act" checked={st.action === 'replace'} onChange={() => set({ action: 'replace' })} /> Replace with</label>
            <label className="row"><input type="radio" name="act" checked={st.action === 'delete'} onChange={() => set({ action: 'delete' })} /> Delete</label>
          </div>
          {st.action === 'replace' && (
            <div className="field">
              <label htmlFor="rp">Replacement (required; blank is not a deletion)</label>
              <input id="rp" type="text" value={st.replacement} onChange={(e) => set({ replacement: e.target.value })} spellCheck={false} autoComplete="off" data-testid="replace-input" />
            </div>
          )}
          <div className="row">
            <button type="button" onClick={() => void previewBulkAction(id, 'all')} disabled={!st.query || st.busy} data-testid="bulk-preview">Preview all</button>
            <button type="button" onClick={() => void previewBulkAction(id, 'current')} disabled={!st.exact || st.exact.page.length === 0 || st.busy} data-testid="bulk-preview-one">Preview this match</button>
          </div>
          {b && (
            <div className="bulk" data-testid="bulk-preview-card" role="region" aria-label="Preview of the change">
              <strong>{b.actionLabel}</strong>
              {b.counts && (
                <div className="sub">
                  {plural(b.counts.eligible, 'eligible match', 'eligible matches')}
                  {b.counts.excluded > 0 ? ` · ${b.counts.excluded} left out` : ''}
                  {b.counts.unchanged > 0 ? ` · ${b.counts.unchanged} already equal` : ''}
                  {b.counts.caution > 0 ? ` · ${b.counts.caution} in caution ranges` : ''}
                  {b.counts.blocked > 0 ? ` · ${b.counts.blocked} blocked` : ''}
                  {b.counts.lengthDelta === 0 ? ' · sequence length stays the same' : ` · sequence length ${b.counts.lengthDelta > 0 ? 'grows' : 'shrinks'} by ${Math.abs(b.counts.lengthDelta)}`}
                </div>
              )}
              {b.gapReport && (
                <div className="sub" data-testid="gap-report">
                  {plural(b.gapReport.eligibleColumns, 'column')} to remove ({plural(b.gapReport.eligibleCells, 'gap cell')}); {plural(b.gapReport.mixedColumns, 'column')} stay because some record has a symbol there
                  {b.gapReport.remainingGapCells > 0 ? ` (${plural(b.gapReport.remainingGapCells, 'gap cell')} remain)` : ''}.
                </div>
              )}
              {b.blockedReason && <div className="note error" role="alert">{b.blockedReason}</div>}
              {b.warnings.map((w, i) => <div key={i} className="sub">{w}</div>)}
              {b.acknowledgments.map((a) => (
                <label key={a.code} className="row ack"><input type="checkbox" checked={st.acknowledged.includes(a.code)} onChange={(e) => setAcknowledged(id, a.code, e.target.checked)} data-testid={`ack-${a.code}`} /> <span>{a.message}</span></label>
              ))}
              <div className="row">
                <button type="button" className="primary" disabled={!b.canApply || needAck > 0 || st.busy} onClick={() => void commitBulkAction(id)} data-testid="bulk-confirm">{b.actionLabel}</button>
                <button type="button" onClick={() => patchSearch(id, { bulk: null, acknowledged: [] }, true)}>Cancel</button>
              </div>
            </div>
          )}
        </section>
      )}
      <section className="act" aria-label="Gaps and protection">
        <h3 id="sec-gaps" tabIndex={-1}>Gaps</h3>
        <div className="row">
          <button type="button" disabled={!s.summary.aligned} title={s.summary.aligned ? '' : 'This case has no gaps'} onClick={() => { patchSearch(id, { target: 'exact', query: '-', caseSensitive: true }); void runFind(id); }} data-testid="select-gaps">Find all gaps</button>
          <button type="button" disabled={!s.summary.aligned} onClick={() => void previewGapColumns(id)} data-testid="remove-gap-columns">Remove all-gap columns…</button>
          <button type="button" disabled={!s.summary.aligned} onClick={() => void previewUnalignedCopy(id)} data-testid="unaligned-copy">Preview an unaligned copy…</button>
        </div>
        {st.copy && (
          <div className="card preview stack" data-testid="copy-preview" role="region" aria-label="Unaligned copy preview">
            <div style={{ fontWeight: 600 }}>{st.copy.gapCellsRemoved.toLocaleString('en-US')} gap {st.copy.gapCellsRemoved === 1 ? 'cell' : 'cells'} would be removed from {st.copy.records.toLocaleString('en-US')} {st.copy.records === 1 ? 'record' : 'records'}</div>
            <div className="sub">The copy is a new case in its own tab, linked to this one. Names and order stay the same. This case is not changed.</div>
            <div className="sub">{st.copy.runs.toLocaleString('en-US')} gap runs are recorded in the copy as deletion marks.</div>
            <div className="row">
              <button type="button" className="primary" onClick={() => void makeUnalignedCopy(id)} data-testid="copy-confirm">Create the copy</button>
              <button type="button" onClick={() => patchSearch(id, { copy: null }, true)} data-testid="copy-cancel">Cancel</button>
            </div>
          </div>
        )}
        <div className="sub">Removing gaps from sequences is only done in a separate unaligned copy, which opens in its own tab. This case is not changed.</div>
        <h3 id="sec-protect" tabIndex={-1}>Protection</h3>
        <div className="row">
          <button type="button" disabled={!s.sel} onClick={() => void protectSelection(id, 'lock')} data-testid="protect-lock">Lock selection</button>
          <button type="button" disabled={!s.sel} onClick={() => void protectSelection(id, 'caution')} data-testid="protect-caution">Mark as caution</button>
        </div>
        <ul className="cmdlist" data-testid="protection-list">
          {s.protections.map((p) => (
            <li key={p.protectionId}>
              <button type="button" onClick={() => gotoMark(id, { recordId: p.recordId, col: p.start })}>
                <span>{p.level === 'lock' ? 'Locked' : 'Caution'} · Record {s.summary.records.findIndex((r) => r.id === p.recordId) + 1}</span>
                <span className="sub">columns {p.start + 1}–{p.end}{p.status !== 'ok' ? ` · ${p.status === 'collapsed' ? 'text removed' : 'needs a new place'}` : ''}</span>
              </button>
              <button type="button" className="quiet" onClick={() => void removeProtection(id, p.protectionId)}>Remove</button>
            </li>
          ))}
          {s.protections.length === 0 && <li className="sub">No protected ranges.</li>}
        </ul>
      </section>
    </Side>
  );
}

export function BookmarksPanel({ s }: { s: Session }) {
  const [note, setNote] = useState('');
  return (
    <Side title="Bookmarks" onClose={() => setPanel(null)} testid="bookmarks-panel">
      <p className="sub">A bookmark stays on its symbol when you insert or delete before it. If its symbol is removed, it says so instead of guessing.</p>
      <div className="field">
        <label htmlFor="bn">Note for the selected symbol</label>
        <div className="row"><input id="bn" data-autofocus type="text" value={note} onChange={(e) => setNote(e.target.value)} disabled={!s.sel} /><button type="button" disabled={!s.sel} onClick={() => { void addBookmark(s.caseId, note); setNote(''); }} data-testid="bookmark-add">Add</button></div>
      </div>
      <ul className="cmdlist" data-testid="bookmark-list">
        {s.bookmarks.map((b) => (
          <li key={b.bookmarkId}>
            <button type="button" disabled={b.column === null} onClick={() => b.column !== null && gotoMark(s.caseId, { recordId: b.recordId, col: b.column })}>
              <span><Name text={b.note || 'Bookmark'} /> · <Name text={b.header} /></span>
              <span className="sub">{b.status === 'unresolved' ? 'needs a new place' : b.status === 'content-changed' ? 'symbol changed' : `column ${(b.column ?? 0) + 1}`}</span>
            </button>
            <div className="row" style={{ padding: '0 .5rem' }}>
              {b.status === 'unresolved' && s.sel && <button type="button" onClick={() => void api('bookmarks.relocate', { caseId: s.caseId, revision: s.summary.revision, bookmarkId: b.bookmarkId, recordId: s.sel!.recordId, column: s.sel!.col }).then(() => refreshSide(s.caseId))}>Place at selection</button>}
              <button type="button" className="quiet" onClick={() => void api('bookmarks.delete', { caseId: s.caseId, bookmarkId: b.bookmarkId }).then(() => refreshSide(s.caseId))}>Remove</button>
            </div>
          </li>
        ))}
        {s.bookmarks.length === 0 && <li className="sub">No bookmarks yet.</li>}
      </ul>
    </Side>
  );
}

const STEP_STATE_WORDS: Record<PipelineStepView['state'], string> = { done: 'Done', open: 'Not done yet', skipped: 'Skipped', changed: 'Decided earlier, case changed since', attention: 'Needs a look' };
const STEP_COMMAND_LABEL: Record<string, string> = {
  'quality-trim': 'Trim the reads by quality…', 'run-checks': 'Run checks…', analysis: 'Open the analysis tools…', report: 'Write a report…',
};

/**
 * The guided workflow of the case in this tab (Milestone 3, G6): the seven steps from importing to resuming, each with the facts read from
 * the case and the existing command that does it. Nothing here runs by itself and nothing changes a base. A person can mark a step done or
 * skipped, and take that back; a mark made at an earlier revision says the case has changed since.
 */
export function WorkflowPanel({ s, onRun }: { s: Session; onRun: (command: string) => void }) {
  const [view, setView] = useState<PipelineView | null>(null);
  const [error, setError] = useState('');
  const [notes, setNotes] = useState<Record<number, string>>({});
  const exported = useStore((x) => x.exporting?.result?.fileName ?? '');
  const caseId = s.caseId;
  // the list of places changes when a check is run and when a place is decided, and the facts of the review step follow
  const reviewSignature = s.review.map((r) => `${r.reviewId}:${r.status}`).join(',');
  const refresh = (alive: () => boolean) => {
    api<PipelineView>('pipeline.status', { caseId })
      .then((v) => { if (alive()) { setView(v); setError(''); } })
      .catch((e: unknown) => { if (alive()) setError(e instanceof Error ? e.message : 'The workflow could not be read.'); });
  };
  useEffect(() => {
    let live = true;
    refresh(() => live);
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, s.summary.revision, s.summary.pendingReviewCount, reviewSignature, exported]);
  // The place is saved a moment after it moves (the view is saved 350 ms after the last change), so the last step reads it after that.
  const placeKey = `${s.sel?.recordId ?? ''}:${s.sel?.col ?? ''}:${s.sel?.colEnd ?? ''}`;
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => refresh(() => live), 700);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, placeKey]);
  const mark = (step: number, state: 'done' | 'skipped' | 'open') => {
    api<PipelineView>('pipeline.set', { caseId, step, state, note: notes[step] ?? '' })
      .then((v) => { setView(v); setError(''); })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'The decision could not be kept.'));
  };
  return (
    <Side title="Guided workflow" onClose={() => setPanel(null)} testid="workflow-panel">
      <p className="sub">Seven steps from an existing file to a checked report. What each step shows is read from this case. Nothing runs by itself, and no base is changed here. Every step is also in the menus.</p>
      {error && <div className="note error" role="alert" data-testid="workflow-error">{error}</div>}
      {!view && !error && <div className="sub" role="status">Reading the case…</div>}
      {view && (
        <ol className="workflow" data-testid="workflow-steps" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {view.steps.map((st) => (
            <li key={st.step} className="card stack" style={{ marginBottom: '.6rem' }} data-testid="workflow-step" data-step={st.id} data-state={st.state}>
              <div className="row" style={{ justifyContent: 'space-between', gap: '.5rem' }}>
                <strong>{st.step}. {st.title}</strong>
                <span className="sub" data-testid="workflow-state">{STEP_STATE_WORDS[st.state]}</span>
              </div>
              <div className="sub">{st.purpose}</div>
              <ul className="issues" data-testid="workflow-facts">{st.facts.map((f, i) => <li key={i}>{f}</li>)}</ul>
              {st.warnings.length > 0 && <ul className="issues" data-testid="workflow-warnings">{st.warnings.map((w, i) => <li key={i} className="error">{w}</li>)}</ul>}
              {st.decision && (
                <div className="sub" data-testid="workflow-decision">
                  Marked {st.decision.state === 'done' ? 'done' : 'skipped'} at revision {st.decision.revisionNumber}{st.decision.note ? `: ${st.decision.note}` : ''}.
                  {!st.decision.current ? ' The case has changed since, so look again.' : ''}
                </div>
              )}
              <div className="row" style={{ flexWrap: 'wrap', gap: '.4rem' }}>
                {st.command && <button type="button" onClick={() => onRun(st.command as string)} data-testid={`workflow-run-${st.id}`}>{STEP_COMMAND_LABEL[st.command] ?? st.command}</button>}
                {st.id === 'report' && <button type="button" onClick={() => onRun('export')} data-testid="workflow-run-export">Export aligned FASTA…</button>}
                {st.canDecide && (
                  <>
                    <input type="text" maxLength={500} placeholder="Note (optional)" aria-label={`Note for step ${st.step}`} value={notes[st.step] ?? ''} onChange={(e) => setNotes({ ...notes, [st.step]: e.target.value })} style={{ minWidth: '8rem', flex: 1 }} data-testid="workflow-note" />
                    <button type="button" onClick={() => mark(st.step, 'done')} data-testid="workflow-done">Mark done</button>
                    <button type="button" onClick={() => mark(st.step, 'skipped')} data-testid="workflow-skip">Skip</button>
                    {st.decision && <button type="button" className="quiet" onClick={() => mark(st.step, 'open')} data-testid="workflow-undo">Take back</button>}
                  </>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </Side>
  );
}

const FEATURE_STATUS = FEATURE_STATUS_WORDS;
const FEATURE_STATUS_HELP: Record<FeatureStatus, string> = {
  unchanged: 'Same place as in the original file; nothing inside it was edited.',
  moved: 'The same symbols, at a new place because of edits before it.',
  edited: 'Both end symbols are still there, but symbols inside were changed, added or removed. Check it before relying on the annotation.',
  unplaced: 'An end symbol was removed or replaced, so no place is shown rather than a guess.',
  unreadable: 'The location in the original file could not be read, so it is listed but not placed.',
};

function partText(p: FeaturePart): string {
  if (p.remote) return `${p.remote}:${p.originalStart}..${p.originalEnd} (another record)`;
  if (p.start === null || p.end === null) return `${p.originalStart}..${p.originalEnd} (original) — no place now`;
  const a = `${p.startPartial ? '<' : ''}${p.start + 1}`;
  const b = `${p.endPartial ? '>' : ''}${p.end}`;
  return `${a}${p.betweenBases ? '^' : '..'}${b}${p.strand === -1 ? ' (reverse strand)' : ''}`;
}

/**
 * Residue groups: tint the residues of the grid by what they have in common, count them, and walk from one stretch of a group to
 * the next. A way of looking at the sequence: nothing here writes to the case.
 */
export function GroupsPanel({ s }: { s: Session }) {
  const [comp, setComp] = useState<GroupComposition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scheme = groupSchemeOf(s);
  const recordId = s.sel?.recordId ?? null;
  useEffect(() => { void loadGroupSchemes(s.caseId); }, [s.caseId]);
  useEffect(() => {
    if (!scheme) { setComp(null); setError(null); return; }
    let live = true;
    groupComposition(s.caseId)
      .then((r) => { if (live) { setComp(r); setError(null); } })
      .catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : 'The groups could not be counted.'); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.caseId, s.summary.revision, scheme?.id, recordId]);
  const ready = s.groupDefs !== null;
  const none = ready && (s.groupDefs as unknown[]).length === 0;
  const on = s.groupsOn ?? [];
  const record = comp?.recordId ? s.summary.records.find((r) => r.id === comp.recordId) : undefined;
  return (
    <Side title="Residue groups" onClose={() => setPanel(null)} testid="groups-panel">
      <p className="sub" data-testid="groups-intro">Tint the residues by what they have in common. This only changes how the sequence is drawn: nothing is written to the case and no revision is made.</p>
      {error && <div className="notice error" role="alert">{error}</div>}
      {none && <div className="card" data-testid="groups-none">Groups are known for DNA, RNA and protein. This case uses “any letters”, so there is nothing to group.</div>}
      {!none && (
        <div className="field">
          <label htmlFor="grp-scheme">Group residues by</label>
          <select id="grp-scheme" data-autofocus data-testid="groups-scheme" value={s.groupScheme ?? ''} disabled={!ready}
            onChange={(e) => void chooseGroupScheme(s.caseId, e.target.value === '' ? null : e.target.value)}>
            <option value="">No grouping</option>
            {(s.groupDefs ?? []).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
        </div>
      )}
      {scheme && (
        <>
          <p className="sub" data-testid="groups-note">{scheme.note}</p>
          <div className="row" style={{ margin: '.4rem 0' }}>
            <button type="button" onClick={() => setAllGroups(s.caseId, true)} data-testid="groups-all">Highlight all</button>
            <button type="button" onClick={() => setAllGroups(s.caseId, false)} data-testid="groups-off">Highlight none</button>
          </div>
          <table className="t" data-testid="groups-table" aria-label={`Groups of ${scheme.label}`}>
            <thead><tr><th scope="col">Highlight</th><th scope="col">Members</th><th scope="col">{record ? 'This row' : 'This row (select a cell)'}</th><th scope="col">Whole case</th></tr></thead>
            <tbody>
              {scheme.groups.map((g, i) => {
                const row = comp?.groups.find((x) => x.id === g.id);
                const checked = on.includes(g.id);
                return (
                  <tr key={g.id} data-testid="group-item" data-group={g.id} data-on={checked ? 'true' : 'false'}>
                    <td>
                      <label className="row">
                        <input type="checkbox" checked={checked} onChange={() => toggleGroup(s.caseId, g.id)} data-testid={`group-${g.id}`} />
                        <span className="grp-swatch" aria-hidden="true" style={{ ['--c' as string]: `var(--grp-${(i % GROUP_COLOURS) + 1})` }} />
                        <span>{g.label}</span>
                      </label>
                    </td>
                    <td><code>{g.symbols}</code></td>
                    <td data-testid="group-record">{row && row.record !== null && comp ? shareText(row.record, comp.residues.record ?? 0) : '–'}</td>
                    <td data-testid="group-case">{row && comp ? shareText(row.case, comp.residues.case) : '–'}</td>
                  </tr>
                );
              })}
              {comp && (
                <tr data-testid="group-unclassified">
                  <td>In no group</td><td className="sub">gaps are not counted</td>
                  <td data-testid="group-record">{comp.unclassified.record !== null ? shareText(comp.unclassified.record, comp.residues.record ?? 0) : '–'}</td>
                  <td data-testid="group-case">{shareText(comp.unclassified.case, comp.residues.case)}</td>
                </tr>
              )}
            </tbody>
          </table>
          {comp && <p className="sub" data-testid="groups-basis">Counts are of residues without gaps: {comp.residues.case.toLocaleString('en-US')} in the case{comp.residues.record !== null ? `, ${comp.residues.record.toLocaleString('en-US')} in the selected row` : ''}; {comp.gaps.case.toLocaleString('en-US')} gap{comp.gaps.case === 1 ? '' : 's'} left out.</p>}
          <p className="sub" data-testid="groups-rule">An ambiguity code is put in a group only when every residue it can stand for is in it: R is a purine, N is not certainly anything. Highlighted letters are drawn in the ink colour on the tint.</p>
          <div className="row" style={{ margin: '.4rem 0' }}>
            <button type="button" onClick={() => void stepGroups(s.caseId, -1)} disabled={on.length === 0 || !s.sel} data-testid="groups-prev" title="Previous stretch of the highlighted groups in this row (Ctrl+Shift+F9)">Previous stretch</button>
            <button type="button" onClick={() => void stepGroups(s.caseId, 1)} disabled={on.length === 0 || !s.sel} data-testid="groups-next" title="Next stretch of the highlighted groups in this row (Ctrl+F9)">Next stretch</button>
          </div>
          <p className="sub">A stretch is neighbouring cells in the highlighted groups; a gap or any other letter ends it. The walk selects it.</p>
        </>
      )}
    </Side>
  );
}

export function FeaturesPanel({ s }: { s: Session }) {
  const [list, setList] = useState<FeatureList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [hideSource, setHideSource] = useState(true);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const revision = s.summary.revision;
  const tick = useStore((x) => x.annotationTick);
  useEffect(() => {
    let live = true;
    setError(null);
    api<FeatureList>('features.list', { caseId: s.caseId, revision }).then((r) => { if (live) setList(r); }).catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : 'The annotation could not be read.'); });
    return () => { live = false; };
  }, [s.caseId, revision, tick]);
  const q = filter.trim().toLowerCase();
  const matches = (f: FeatureEntry) => !q || f.key.toLowerCase().includes(q) || f.location.toLowerCase().includes(q) || f.qualifiers.some((x) => (x.value ?? '').toLowerCase().includes(q) || x.name.toLowerCase().includes(q));
  return (
    <Side title="Annotated features" onClose={() => setPanel(null)} testid="features-panel">
      <p className="sub" data-testid="features-note">The annotation is read from this case&apos;s own copy of the file it came from (GenBank, EMBL or GFF3) or of a GFF3 file attached to it, and carried through your edits to the sequence by their record, not by looking at the text. You can add, change and delete features here; each change is a revision that Undo takes back, and the files are never altered. Qualifier values (product, translation, notes) are as written and are not recomputed when the sequence changes.</p>
      {error && <div className="notice error" role="alert">{error}</div>}
      <div className="row" style={{ margin: '.4rem 0' }}>
        <button type="button" onClick={() => openFeatureForm(s.caseId)} data-testid="add-feature" title="Add a feature over the selected columns (Ctrl+Alt+N)">Add a feature at the selection…</button>
        <button type="button" onClick={() => void pickAnnotation(s.caseId)} data-testid="attach-annotation">Attach a GFF3 file…</button>
        <label className="row"><input type="checkbox" checked={s.showFeatures} onChange={() => toggleFeatureTrack(s.caseId)} data-testid="features-track-toggle" /> Show as a track above the grid</label>
      </div>
      {list && list.attachments.length > 0 && (
        <ul className="cmdlist" data-testid="attachments">
          {list.attachments.map((a) => (
            <li key={a.annotationId} data-testid="attachment" style={{ padding: '.2rem .5rem' }}>
              <div><strong>{a.fileName}</strong> <span className="sub">· {a.featureCount} feature{a.featureCount === 1 ? '' : 's'} on {a.sequences.length} record{a.sequences.length === 1 ? '' : 's'} · attached {a.attachedAt.slice(0, 10)}</span></div>
              <div className="sub">{a.sequences.map((q) => `${q.seqid} → ${q.header ? displayName(q.header) : q.recordId} (${q.checked === 'none' ? 'not checked' : `checked by ${q.checked}`})`).join('; ')}</div>
              {a.problem && <div className="notice error" role="alert">{a.problem}</div>}
              {confirmRemove === a.annotationId
                ? <div className="row"><span className="sub">Detach it? The case keeps its stored copy of the file.</span><button type="button" onClick={() => { setConfirmRemove(null); void removeAnnotation(s.caseId, a.annotationId); }} data-testid="attachment-remove-confirm">Detach</button><button type="button" onClick={() => setConfirmRemove(null)}>Keep</button></div>
                : <button type="button" className="quiet" onClick={() => setConfirmRemove(a.annotationId)} data-testid="attachment-remove">Detach…</button>}
            </li>
          ))}
        </ul>
      )}
      {list && !list.available && <div className="card" data-testid="features-none">{list.reason}</div>}
      {list?.available && (
        <>
          <p data-testid="features-counts" className="sub">
            {(['unchanged', 'moved', 'edited', 'unplaced', 'unreadable'] as const).filter((k) => list.counts[k] > 0).map((k) => `${list.counts[k]} ${FEATURE_STATUS[k]}`).join(' · ') || 'No features in the file.'}
            {list.truncated ? ' · The list was cut at 5,000 features.' : ''}
          </p>
          <div className="field">
            <label htmlFor="ff">Filter by type, location or qualifier</label>
            <input id="ff" data-autofocus type="text" value={filter} onChange={(e) => setFilter(e.target.value)} data-testid="features-filter" />
          </div>
          <label className="row"><input type="checkbox" checked={hideSource} onChange={(e) => setHideSource(e.target.checked)} /> Hide “source” features</label>
          {list.records.map((r) => {
            const shown = r.features.filter((f) => matches(f) && !(hideSource && f.key === 'source'));
            return (
              <section key={`${r.annotationId ?? 'file'}:${r.recordId}`} aria-label={r.locus} data-set={r.annotationId ?? 'file'}>
                <h3 className="sub" style={{ margin: '.6rem 0 .2rem' }}><Name text={r.header} />{r.annotationId === USER_FEATURES ? ' · added in Sequence Studio' : r.annotationId !== null && r.sourceName ? ` · from ${r.sourceName}` : ''}{r.topology === 'circular' ? ' · circular in the file' : ''}</h3>
                <ul className="cmdlist" data-testid="feature-list">
                  {shown.map((f) => {
                    const placed = f.parts.filter((p) => p.columnStart !== null && p.columnEnd !== null);
                    const first = placed[0];
                    const span = f.parts.length === 1 && first ? first : null;
                    return (
                      <li key={f.ref} data-testid="feature-item" data-status={f.status} data-key={f.key} data-ref={f.ref} data-origin={f.origin}>
                        <button type="button" disabled={!first} aria-describedby={`fs-${r.recordId}-${f.index}`}
                          onClick={() => first && gotoRange(s.caseId, { recordId: r.recordId, col: Math.min(first.columnStart as number, first.columnEnd as number), colEnd: Math.max(first.columnStart as number, first.columnEnd as number) })}>
                          <span><strong>{f.key}</strong> <Name text={featureLabel(f)} />{f.origin === 'added' ? <span className="feature-origin" data-testid="feature-origin">added here</span> : f.origin === 'changed' ? <span className="feature-origin" data-testid="feature-origin">changed here</span> : null}</span>
                          <span className="sub" id={`fs-${r.recordId}-${f.index}`}>{f.status === 'unreadable' ? f.reason : span ? partText(span) : `${f.parts.length} parts`} · {FEATURE_STATUS[f.status]}</span>
                        </button>
                        <div className="feature-actions">
                          <button type="button" className="quiet" onClick={() => openFeatureForm(s.caseId, f.ref, r.recordId)} data-testid="feature-edit" aria-label={`Edit ${f.key} ${featureLabel(f)}`.trim()}>Edit…</button>
                          <button type="button" className="quiet" onClick={() => void removeFeature(s.caseId, r.recordId, f.ref, 'delete')} data-testid="feature-remove" aria-label={`Delete ${f.key} ${featureLabel(f)}`.trim()}>Delete</button>
                          {f.origin === 'changed' && <button type="button" className="quiet" onClick={() => void removeFeature(s.caseId, r.recordId, f.ref, 'restore')} data-testid="feature-put-back">Put the file&apos;s version back</button>}
                        </div>
                        <details style={{ padding: '0 .5rem' }}>
                          <summary>Details</summary>
                          <p className="sub">{FEATURE_STATUS_HELP[f.status]}</p>
                          <p className="sub">{f.origin === 'file' ? `In the file (line ${f.line}):` : f.origin === 'added' ? 'Made here, as written when it was made:' : 'Changed here, as written when it was changed:'} <code>{f.location}</code></p>
                          {f.parts.length > 1 && (
                            <ul className="cmdlist">
                              {f.parts.map((p, i) => (
                                <li key={i}><button type="button" disabled={p.columnStart === null || p.columnEnd === null} onClick={() => p.columnStart !== null && p.columnEnd !== null && gotoRange(s.caseId, { recordId: r.recordId, col: Math.min(p.columnStart, p.columnEnd), colEnd: Math.max(p.columnStart, p.columnEnd) })}>Part {i + 1}: {partText(p)}</button></li>
                              ))}
                            </ul>
                          )}
                          <dl className="about-facts">
                            {f.qualifiers.map((x, i) => <><dt key={`k${i}`}>/{x.name}</dt><dd key={`v${i}`} style={{ wordBreak: 'break-word' }}>{x.value ?? '(flag)'}</dd></>)}
                          </dl>
                          {f.qualifiersTruncated && <p className="sub">Only the first qualifiers are shown.</p>}
                        </details>
                      </li>
                    );
                  })}
                  {shown.length === 0 && <li className="sub">No feature matches.</li>}
                </ul>
                {r.deleted.length > 0 && (
                  <details style={{ padding: '0 .5rem' }} data-testid="features-deleted">
                    <summary>{r.deleted.length} deleted here</summary>
                    <ul className="cmdlist">
                      {r.deleted.map((d) => (
                        <li key={d.ref} data-testid="feature-deleted-item" data-ref={d.ref}>
                          <span><strong>{d.key}</strong> <code>{d.location}</code> <span className="sub">(line {d.line} of the file)</span></span>
                          <div className="feature-actions"><button type="button" className="quiet" onClick={() => void removeFeature(s.caseId, r.recordId, d.ref, 'restore')} data-testid="feature-undelete">Put back</button></div>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </section>
            );
          })}
        </>
      )}
    </Side>
  );
}

const STATUS_TEXT: Record<string, string> = {
  pending: 'To review', deferred: 'Decide later', accepted: 'Accepted', modified: 'Modified', rejected: 'Rejected', resolved: 'Resolved', reversed: 'Reversed',
};

export function ReviewPanel({ s }: { s: Session }) {
  const filter = useStore((x) => x.overviewFilter);
  const items = s.review;
  const toggle = (k: OverviewKey) => store.set({ overviewFilter: { ...store.state.overviewFilter, [k]: !store.state.overviewFilter[k] } });
  return (
    <Side title="Changes and review" onClose={() => setPanel(null)} testid="changes-panel">
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="lbl">Show on the overview</legend>
        <div className="row">
          {OVERVIEW_KEYS.map((o) => (
            <label key={o.key} className="row"><input type="checkbox" checked={filter[o.key]} onChange={() => toggle(o.key)} data-testid={`filter-${o.key}`} /> {o.label}</label>
          ))}
        </div>
      </fieldset>
      <p className="sub">Legend: ▬ committed change (solid), ◇ place to review (dashed when deferred), ⬚ reversed change, ⚑ bookmark. Differences from a reference row are a view only and are never listed as changes.</p>
      {items.length > 0 && (
        <>
          <h3 className="lbl" style={{ margin: '.6rem 0 .2rem' }}>Review items</h3>
          <ul className="hist" data-testid="review-items">
            {items.map((r) => (
              <li key={r.reviewId} className={r.status === 'reversed' ? 'off' : ''} data-status={r.status}>
                <button type="button" className="quiet" style={{ width: '100%', textAlign: 'left' }} disabled={!r.alignment} onClick={() => r.alignment && gotoMark(s.caseId, { recordId: r.recordId, col: r.alignment.start })}>
                  <strong>{STATUS_TEXT[r.status] ?? r.status}</strong>{r.stale ? ' · outdated' : ''} · <Name text={r.header} />
                  <div>{r.title}</div>
                  <div className="sub">{r.providerKind === 'test-fixture' ? 'Test fixture' : 'Local check'}{r.decision ? ` · decision: ${r.decision.decision}${r.decision.differsFromProposal ? ' (differs from the suggestion)' : ''}` : ''}</div>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <h3 className="lbl" style={{ margin: '.8rem 0 .2rem' }}>Against the original</h3>
      {!s.compare || s.compare.records.length === 0 ? <div className="sub">No differences from the original.</div> : (
        <ul className="hist">
          {s.compare.records.flatMap((r) => r.edits.map((e, i) => (
            <li key={`${r.recordId}-${i}`}>
              <button type="button" className="quiet" style={{ width: '100%', textAlign: 'left' }} onClick={() => gotoMark(s.caseId, { recordId: r.recordId, col: e.workingColumns.start })}>
                <strong>{e.type}</strong> · <Name text={r.header} />
                <div className="diff"><span className="k">original</span><span className={e.before ? 'del' : 'sub'}>{e.before || '(nothing)'}</span><span className="k">now</span><span className={e.after ? 'ins' : 'sub'}>{e.after || '(nothing)'}</span></div>
              </button>
            </li>
          )))}
        </ul>
      )}
      {s.compare?.truncated && <div className="sub">Only the first changes are listed.</div>}
    </Side>
  );
}

export function ChecksDialog({ s, onClose }: { s: Session; onClose: () => void }) {
  const providers = useStore((x) => x.providers);
  const [provider, setProvider] = useState<'deterministic' | 'test-fixture'>('deterministic');
  const [checks, setChecks] = useState<Record<string, boolean>>({ 'ambiguous-symbols': true, 'duplicate-labels': false, 'label-whitespace': false, 'unresolved-anchors': false });
  const [busy, setBusy] = useState(false);
  useEffect(() => { void loadProviders(); }, []);
  const labels: Record<string, string> = {
    'ambiguous-symbols': 'Ambiguous symbols (for example N)', 'duplicate-labels': 'Names used more than once',
    'label-whitespace': 'Names with spaces at the start or end', 'unresolved-anchors': 'Bookmarks that lost their place',
  };
  const chosen = Object.keys(checks).filter((k) => checks[k]);
  return (
    <Modal title="Review places in this case" onClose={onClose} testid="checks-dialog" footer={(
      <>
        <button type="button" onClick={onClose}>Close</button>
        <button type="button" className="primary" disabled={busy || chosen.length === 0} data-testid="run-checks" onClick={() => { setBusy(true); void runReview(s.caseId, provider, chosen).finally(() => { setBusy(false); onClose(); }); }}>Run</button>
      </>
    )}>
      <p className="sub" data-testid="assistance-off">Assistance is off. Everything in the editor works without it. A check only marks places to look at; it never changes a sequence. You decide each one.</p>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="lbl">Look for</legend>
        {Object.keys(labels).map((k) => <label key={k} className="row"><input type="checkbox" checked={checks[k] === true} onChange={(e) => setChecks({ ...checks, [k]: e.target.checked })} data-testid={`check-${k}`} /> {labels[k]}</label>)}
      </fieldset>
      {providers.some((p) => p.id !== 'deterministic') && (
        <fieldset className="field" style={{ border: 0, padding: 0, margin: '.6rem 0 0' }}>
          <legend className="lbl">Checker</legend>
          {providers.map((p) => <label key={p.id} className="row"><input type="radio" name="prov" checked={provider === p.id} onChange={() => setProvider(p.id)} data-testid={`provider-${p.id}`} /> {p.label} <span className="sub">— {p.note}</span></label>)}
        </fieldset>
      )}
    </Modal>
  );
}

export function TextView({ s }: { s: Session }) {
  const [text, setText] = useState('Loading…');
  const [picked, setPicked] = useState('');
  const sel = s.sel;
  const SELECTION_LIMIT = 500;
  useEffect(() => {
    const row = sel ? s.summary.records.findIndex((r) => r.id === sel.recordId) : 0;
    const col = sel?.col ?? 0;
    const c0 = Math.max(0, col - 30);
    const c1 = Math.min(s.summary.width, col + 31);
    void api<{ rows: string[] }>('case.window', { caseId: s.caseId, revision: s.summary.revision, rowStart: Math.max(0, row - 3), rowEnd: Math.min(s.summary.records.length, row + 4), colStart: c0, colEnd: c1 })
      .then((w) => {
        const base = Math.max(0, row - 3);
        const view = rowViewOf(s); // hidden records are left out of the neighbours shown here
        setText(w.rows.flatMap((r, i) => (view.isShown(base + i) ? [`${displayName(s.summary.records[base + i]?.header ?? '').slice(0, 24).padEnd(24)} ${r}`] : [])).join('\n'));
      });
    if (sel && row >= 0) {
      void api<{ rows: string[] }>('case.window', { caseId: s.caseId, revision: s.summary.revision, rowStart: row, rowEnd: row + 1, colStart: sel.col, colEnd: Math.min(sel.colEnd + 1, sel.col + SELECTION_LIMIT, s.summary.width) })
        .then((w) => setPicked(w.rows[0] ?? ''));
    } else setPicked('');
  }, [s.caseId, s.summary.revision, sel]);
  const span = sel ? sel.colEnd - sel.col + 1 : 0;
  return (
    <Side title="Plain text around the selection" onClose={() => setPanel(null)} testid="text-panel">
      <p className="sub">The same symbols as plain text, for reading with a screen reader or copying.</p>
      <h3 className="sub" style={{ margin: '.2rem 0' }}>
        {sel ? `Selection: ${displayName(s.summary.records.find((r) => r.id === sel.recordId)?.header ?? '')}, alignment columns ${sel.col + 1} to ${sel.colEnd + 1} (${span} ${span === 1 ? 'column' : 'columns'})${span > SELECTION_LIMIT ? `, first ${SELECTION_LIMIT} shown` : ''}` : 'Nothing is selected.'}
      </h3>
      <pre className="mono" tabIndex={0} aria-label="Selected symbols" data-testid="selection-text" style={{ overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{picked}</pre>
      <h3 className="sub" style={{ margin: '.6rem 0 .2rem' }}>Around the selection</h3>
      <pre className="mono" tabIndex={0} aria-label="Sequence text around the selection" data-testid="context-text" style={{ overflow: 'auto', whiteSpace: 'pre' }}>{text}</pre>
    </Side>
  );
}

export function HelpPanel() {
  const keymap = useStore((x) => x.settings.keymap);
  const [capturing, setCapturing] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const eff = effectiveBindings(keymap);
  useEffect(() => {
    if (!capturing) return undefined;
    const h = (e: KeyboardEvent) => {
      // Tab is never captured: it leaves the capture and moves focus on, so the panel cannot trap the keyboard.
      if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) { setCapturing(null); setMsg('No change.'); return; }
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') { setCapturing(null); setMsg('No change.'); return; }
      const b = eventBinding(e);
      if (!b) return;
      const why = refusal(b, capturing, keymap);
      if (why) { setMsg(why); return; }
      updateSettings({ keymap: assign(keymap, capturing, b) });
      setMsg(`${BINDABLE.find((x) => x.id === capturing)?.label ?? capturing} is now ${b}.`);
      setCapturing(null);
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [capturing, keymap]);
  const fixed: [string, string][] = [
    ['Arrow keys', 'Move the selected cell'],
    ['Shift + Left / Right', 'Extend the selection along the row'],
    ['Shift + Up / Down', 'Grow or shrink a block of rows; the columns stay'],
    ['Ctrl + C / Ctrl + Shift + C', 'Copy the selected block as shown / with record names'],
    ['Quick edit (Ctrl + Alt + E)', 'A typed symbol replaces the selected one at once and the selection moves on; Undo takes back one key press. Esc returns to Navigate'],
    ['Ctrl + V / Ctrl + Shift + V', 'Paste rows of symbols at the selected cell: the effect is shown first and Enter writes it. Ctrl+V replaces the symbols under the block; Ctrl+Shift+V inserts the rows as a block'],
    ['F6 / Shift + F6', 'Next / previous run of gaps along the selected row'],
    ['F9 / Shift + F9', 'Next / previous run of ambiguity codes along the selected row'],
    ['Quick edit: Space', 'Put a gap before the selected symbol. It uses gap space to its right at once; with none left it shows the new column first'],
    ['Space with rows selected', 'Put gaps into every selected row before the block. The effect is shown first; Enter writes it. Gaps menu: Close the gaps under the selection'],
    ['Quick edit: Delete', 'Show the effect of removing the selected symbols; Enter applies it, Esc drops it'],
    ['Alt + Shift + Left / Right', 'Slide the selected symbols one column through gap space (Quick edit writes it at once; Navigate shows it first). Symbols are never passed over'],
    ['Review mode (Ctrl + Alt + R)', 'Nothing can be edited; visit places with F8'],
    ['Home / End', 'Start / end of the row'],
    ['Ctrl + Home / End', 'First / last cell'],
    ['Enter, F2 or a letter', 'Start replacing the selected symbol'],
    ['Enter (in the editor)', 'Review the change, then confirm it'],
    ['Esc', 'Cancel the draft and return to the grid'],
    ['Tab / Shift + Tab', 'Move between controls; the keyboard is never trapped'],
    ['Ctrl + Tab / Ctrl + Shift + Tab', 'Next / previous tab'],
    ['Ctrl + W', 'Close the tab (asks first when an edit is unfinished)'],
    ['Ctrl + Shift + PageUp / PageDown', 'Move the focused tab left / right'],
    ['Alt + Up / Down', 'Previous / next deletion mark'],
    ['F3 / Shift + F3', 'Next / previous match'],
  ];
  return (
    <Side title="Keyboard" onClose={() => setPanel(null)} testid="help-panel">
      <p className="sub" style={{ marginTop: 0 }}>Press <kbd>Ctrl</kbd>+<kbd>K</kbd> (or whatever it is set to below) to search every command by name.</p>
      <h3 className="sub" style={{ margin: '.2rem 0' }}>Shortcuts you can change</h3>
      <table className="t" data-testid="keymap">
        <tbody>
          {BINDABLE.map((b) => (
            <tr key={b.id}>
              <td>{b.label}</td>
              <td><kbd data-testid={`key-${b.id}`}>{eff[b.id]}</kbd>{keymap[b.id] ? <span className="sub"> (changed)</span> : null}</td>
              <td>
                <button type="button" className="quiet" aria-label={`Change the shortcut for ${b.label}`} onClick={() => { setMsg(''); setCapturing(b.id); }} data-testid={`change-${b.id}`}>
                  {capturing === b.id ? 'Press new keys…' : 'Change'}
                </button>
                {keymap[b.id] && <button type="button" className="quiet" aria-label={`Restore the default shortcut for ${b.label}`} onClick={() => { updateSettings({ keymap: assign(keymap, b.id, b.key) }); setMsg(`${b.label} is back to ${b.key}.`); }}>Reset</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row" style={{ marginTop: '.4rem' }}>
        <button type="button" disabled={Object.keys(keymap).length === 0} onClick={() => { updateSettings({ keymap: {} }); setMsg('All shortcuts are back to their defaults.'); }} data-testid="reset-keymap">Reset all</button>
        {capturing && <span className="sub">Esc stops without changing anything.</span>}
      </div>
      <div role="status" aria-live="polite" className="sub" style={{ minHeight: '1.4em' }} data-testid="keymap-message">{msg}</div>
      <h3 className="sub" style={{ margin: '.6rem 0 .2rem' }}>Fixed keys</h3>
      <table className="t">
        <tbody>{fixed.map(([k, v]) => <tr key={k}><td><kbd>{k}</kbd></td><td>{v}</td></tr>)}</tbody>
      </table>
    </Side>
  );
}

export interface Command { id: string; label: string; keys?: string; run: () => void; enabled?: boolean; /** Other names the command is known by (the BioEdit functions that lead to it); the command search finds it by them. */ also?: string[] }

/** The first other name of the command that contains the text, or null. An empty text matches no name (the label matches it already). */
function aliasMatch(c: Command, q: string): string | null {
  const t = q.trim().toLowerCase();
  if (t === '') return null;
  return c.also?.find((a) => a.toLowerCase().includes(t)) ?? null;
}

export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  // A command whose own name matches comes before one that only a BioEdit name leads to, so that what was typed before the map existed still runs the command it ran.
  const list = useMemo(() => {
    const on = commands.filter((c) => c.enabled !== false);
    const own = on.filter((c) => c.label.toLowerCase().includes(q.toLowerCase()));
    return [...own, ...on.filter((c) => !own.includes(c) && aliasMatch(c, q) !== null)];
  }, [commands, q]);
  return (
    <Modal title="Commands" onClose={onClose} testid="command-palette">
      <div onKeyDown={(e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(list.length - 1, x + 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
        else if (e.key === 'Enter') { e.preventDefault(); const c = list[i]; if (c) { onClose(); setTimeout(() => c.run(), 0); } }
      }}>
        <input data-autofocus type="search" style={{ width: '100%' }} aria-label="Type a command" value={q} onChange={(e) => { setQ(e.target.value); setI(0); }} data-testid="command-input" />
        <ul className="cmdlist" role="listbox" aria-label="Commands">
          {list.map((c, k) => (
            <li key={c.id}><button type="button" role="option" aria-selected={k === i} onClick={() => { onClose(); setTimeout(() => c.run(), 0); }}><span>{c.label}{!c.label.toLowerCase().includes(q.toLowerCase()) && aliasMatch(c, q) !== null && <span className="sub" data-testid="alias-hit"> (BioEdit: {aliasMatch(c, q)})</span>}</span><span className="sub">{c.keys ?? ''}</span></button></li>
          ))}
          {list.length === 0 && <li className="sub">No command matches.</li>}
        </ul>
      </div>
    </Modal>
  );
}

const NO_QUERY: CaseQueryView = { text: '', projectId: null, state: 'any', pinned: null };
const STATE_WORDS: Record<CaseQueryView['state'], string> = { any: 'Any state', 'needs-recovery': 'Needs recovery', 'original-missing': 'Original missing', 'places-to-review': 'Places to review' };

/**
 * The Cases list. A person narrows it by the text of a name, a project, a state or whether a case is pinned; the narrowing is done by the
 * application on the stored list of cases, and the same query can be kept under a name (a saved filter) and used again.
 */
export function Switcher({ onClose, onOpen }: { onClose: () => void; onOpen: (caseId: string) => void }) {
  const cases = useStore((x) => x.cases);
  const privacy = useStore((x) => x.settings.privacy);
  const [query, setQuery] = useState<CaseQueryView>(NO_QUERY);
  const [found, setFound] = useState<FoundCase[] | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [filters, setFilters] = useState<SavedFilterView[]>([]);
  const [filterName, setFilterName] = useState('');
  const [error, setError] = useState('');
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'That did not work.');
  useEffect(() => {
    let live = true;
    void Promise.all([api<ProjectSummary[]>('projects.list'), api<SavedFilterView[]>('filters.list')])
      .then(([p, f]) => { if (live) { setProjects(p); setFilters(f); } }).catch(fail);
    return () => { live = false; };
  }, []);
  useEffect(() => {
    let live = true;
    api<FoundCase[]>('cases.find', { query })
      .then((rows) => { if (live) { setFound(rows); setError(''); } })
      .catch((e: unknown) => { if (live) fail(e); });
    return () => { live = false; };
  }, [query, cases]);
  const narrowed = query.text !== '' || query.projectId !== null || query.state !== 'any' || query.pinned !== null;
  const saveFilter = () => {
    api<SavedFilterView[]>('filters.save', { name: filterName, query }).then((f) => { setFilters(f); setFilterName(''); setError(''); }).catch(fail);
  };
  const applied = filters.find((f) => JSON.stringify(f.query) === JSON.stringify(query));
  return (
    <Modal title="Cases" onClose={onClose} testid="switcher">
      <input data-autofocus type="search" style={{ width: '100%' }} aria-label="Find a case" value={query.text} onChange={(e) => setQuery({ ...query, text: e.target.value })} data-testid="case-text" />
      <div className="row" style={{ flexWrap: 'wrap', gap: '.4rem', margin: '.4rem 0' }}>
        <select aria-label="Project" value={query.projectId ?? ''} onChange={(e) => setQuery({ ...query, projectId: e.target.value || null })} data-testid="case-project">
          <option value="">Any project</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select aria-label="State" value={query.state} onChange={(e) => setQuery({ ...query, state: e.target.value as CaseQueryView['state'] })} data-testid="case-state">
          {(Object.keys(STATE_WORDS) as CaseQueryView['state'][]).map((k) => <option key={k} value={k}>{STATE_WORDS[k]}</option>)}
        </select>
        <select aria-label="Pinned" value={query.pinned === null ? '' : query.pinned ? 'yes' : 'no'} onChange={(e) => setQuery({ ...query, pinned: e.target.value === '' ? null : e.target.value === 'yes' })} data-testid="case-pinned">
          <option value="">Pinned or not</option><option value="yes">Pinned</option><option value="no">Not pinned</option>
        </select>
        <button type="button" className="quiet" disabled={!narrowed} onClick={() => setQuery(NO_QUERY)} data-testid="case-clear">Clear</button>
        <button type="button" className="quiet" onClick={() => { onClose(); openPanel('projects'); }} data-testid="switcher-projects">Projects…</button>
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: '.4rem', margin: '.4rem 0' }}>
        <select aria-label="Saved filters" value={applied?.id ?? ''} onChange={(e) => { const f = filters.find((x) => x.id === e.target.value); if (f) setQuery(f.query); }} data-testid="filter-apply">
          <option value="" disabled={!applied}>{filters.length === 0 ? 'No saved filters' : 'Saved filters'}</option>
          {filters.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
        {applied && <button type="button" className="quiet" onClick={() => api<SavedFilterView[]>('filters.delete', { filterId: applied.id }).then(setFilters).catch(fail)} data-testid="filter-delete">Delete this filter</button>}
        <input type="text" maxLength={80} placeholder="Name for this filter" aria-label="Name for this filter" value={filterName} onChange={(e) => setFilterName(e.target.value)} style={{ flex: 1, minWidth: '8rem' }} data-testid="filter-name" />
        <button type="button" disabled={!filterName.trim() || !narrowed} onClick={saveFilter} data-testid="filter-save">Save this filter</button>
      </div>
      {error && <div className="note error" role="alert" data-testid="switcher-error">{error}</div>}
      <div className="sub" aria-live="polite" data-testid="case-count">{found === null ? 'Reading the list…' : `${found.length} of ${cases.length} ${cases.length === 1 ? 'case' : 'cases'}`}</div>
      <ul className="recent" data-testid="case-results">
        {(found ?? []).map((c) => (
          <li key={c.caseId}>
            <CaseRow c={c} index={Math.max(0, cases.findIndex((x) => x.caseId === c.caseId))} privacy={privacy} onOpen={(id) => { onClose(); onOpen(id); }} />
            {c.projects.length > 0 && <div className="sub" data-testid="case-projects">In {c.projects.map((p) => p.name).join(', ')}</div>}
          </li>
        ))}
        {found !== null && found.length === 0 && <li className="sub">No case matches.</li>}
      </ul>
    </Modal>
  );
}

export { GotoDialog, EffectLine };
