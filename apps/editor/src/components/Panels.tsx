import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import {
  addBookmark, gotoMark, loadHistory, loadProviders, OVERVIEW_KEYS, restoreRevision, runReview, runSearch, setPanel, store, updateSettings, useStore, refreshSide,
} from '../store';
import type { OverviewKey, Session } from '../store';
import { Modal, GotoDialog } from './Dialogs';
import { BINDABLE, assign, effectiveBindings, eventBinding, refusal } from '../keymap';
import { CaseRow } from './Shell';
import { EffectLine, focusGrid } from './Inspector';

function Side({ title, onClose, children, testid }: { title: string; onClose: () => void; children: React.ReactNode; testid: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[data-autofocus], button, input')?.focus();
  }, []);
  return (
    <div className="sidepanel" role="complementary" aria-label={title} data-testid={testid} ref={ref} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); focusGrid(); } }}>
      <header><span>{title}</span><button type="button" className="quiet" onClick={() => { onClose(); focusGrid(); }} aria-label={`Close ${title}`}>✕</button></header>
      <div className="content">{children}</div>
    </div>
  );
}

function when(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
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
              {e.effects.slice(0, 2).map((x, i) => <div key={i} className="sub">{x.header}: {x.label}</div>)}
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

export function SearchPanel({ s }: { s: Session }) {
  const q = useStore((x) => x.search);
  const set = (p: Partial<typeof q>) => store.set({ search: { ...store.state.search, ...p } });
  return (
    <Side title="Search" onClose={() => setPanel(null)} testid="search-panel">
      <form onSubmit={(e) => { e.preventDefault(); void runSearch(); }} className="stack">
        <div className="field">
          <label htmlFor="sq">Find</label>
          <input id="sq" data-autofocus type="search" value={q.query} onChange={(e) => set({ query: e.target.value })} data-testid="search-input" />
        </div>
        <div className="row">
          <label className="row"><input type="radio" name="sc" checked={q.scope === 'symbols'} onChange={() => set({ scope: 'symbols' })} /> Sequence</label>
          <label className="row"><input type="radio" name="sc" checked={q.scope === 'headers'} onChange={() => set({ scope: 'headers' })} /> Names</label>
          <label className="row"><input type="checkbox" checked={q.caseSensitive} onChange={(e) => set({ caseSensitive: e.target.checked })} /> Match case</label>
        </div>
        <button type="submit" className="primary" disabled={!q.query || q.busy}>Search</button>
      </form>
      {q.result && (
        <div style={{ marginTop: '.6rem' }} data-testid="search-results">
          <div className="sub">{q.result.hits.length}{q.result.truncated ? '+' : ''} {q.result.hits.length === 1 ? 'match' : 'matches'}. Matches that cross a gap are marked.</div>
          <ul className="cmdlist">
            {q.result.hits.slice(0, 200).map((h, i) => (
              <li key={i}>
                <button type="button" onClick={() => { gotoMark(s.caseId, { recordId: h.recordId, col: h.columns ? h.columns.start : 0 }); }} data-testid="search-hit">
                  <span><span className="sub">Record {s.summary.records.findIndex((r) => r.id === h.recordId) + 1} · </span><bdi dir="auto">{h.header}</bdi></span>
                  <span className="sub">{h.columns ? `columns ${h.columns.start + 1}–${h.columns.end} · ` : ''}{h.sequencePosition}{h.spansGap ? ' · spans a gap' : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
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
              <span><bdi dir="auto">{b.note || 'Bookmark'}</bdi> · <bdi dir="auto">{b.header}</bdi></span>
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
                  <strong>{STATUS_TEXT[r.status] ?? r.status}</strong>{r.stale ? ' · outdated' : ''} · <bdi dir="auto">{r.header}</bdi>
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
                <strong>{e.type}</strong> · <bdi dir="auto">{r.header}</bdi>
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
        setText(w.rows.map((r, i) => `${(s.summary.records[base + i]?.header ?? '').slice(0, 24).padEnd(24)} ${r}`).join('\n'));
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
        {sel ? `Selection: ${s.summary.records.find((r) => r.id === sel.recordId)?.header ?? ''}, alignment columns ${sel.col + 1} to ${sel.colEnd + 1} (${span} ${span === 1 ? 'column' : 'columns'})${span > SELECTION_LIMIT ? `, first ${SELECTION_LIMIT} shown` : ''}` : 'Nothing is selected.'}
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
    ['Shift + Arrow', 'Extend the selection along the row'],
    ['Home / End', 'Start / end of the row'],
    ['Ctrl + Home / End', 'First / last cell'],
    ['Enter, F2 or a letter', 'Start replacing the selected symbol'],
    ['Enter (in the editor)', 'Review the change, then confirm it'],
    ['Esc', 'Cancel the draft and return to the grid'],
    ['Tab / Shift + Tab', 'Move between controls; the keyboard is never trapped'],
    ['Ctrl + Tab', 'Next tab'],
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

export interface Command { id: string; label: string; keys?: string; run: () => void; enabled?: boolean }

export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const list = useMemo(() => commands.filter((c) => c.enabled !== false && c.label.toLowerCase().includes(q.toLowerCase())), [commands, q]);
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
            <li key={c.id}><button type="button" role="option" aria-selected={k === i} onClick={() => { onClose(); setTimeout(() => c.run(), 0); }}><span>{c.label}</span><span className="sub">{c.keys ?? ''}</span></button></li>
          ))}
          {list.length === 0 && <li className="sub">No command matches.</li>}
        </ul>
      </div>
    </Modal>
  );
}

export function Switcher({ onClose, onOpen }: { onClose: () => void; onOpen: (caseId: string) => void }) {
  const cases = useStore((x) => x.cases);
  const privacy = useStore((x) => x.settings.privacy);
  const [q, setQ] = useState('');
  const list = cases.filter((c) => privacy || true).filter((c) => c.alias.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal title="Cases" onClose={onClose} testid="switcher">
      <input data-autofocus type="search" style={{ width: '100%' }} aria-label="Find a case" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="recent">
        {list.map((c) => (
          <li key={c.caseId}><CaseRow c={c} index={cases.indexOf(c)} privacy={privacy} onOpen={(id) => { onClose(); onOpen(id); }} /></li>
        ))}
        {list.length === 0 && <li className="sub">No case matches.</li>}
      </ul>
    </Modal>
  );
}

export { GotoDialog, EffectLine };
