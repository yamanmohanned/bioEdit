import { useEffect, useRef, useState } from 'react';
import {
  closeTab, doRedo, doUndo, openCase, locateOriginal, pickAndPreview, previewGrants, restoreBackup, setPanel, setReference, store, switchTab, updateSettings, useStore,
} from '../store';
import type { Session, Settings } from '../store';
import { bridge } from '../api';
import { Name } from './Name';
import { displayName } from '../alias';

export function TopStrip({ s, onCommand }: { s: Session | null; onCommand: (id: string) => void }) {
  const tabs = useStore((x) => x.tabs);
  const active = useStore((x) => x.active);
  const sessions = useStore((x) => x.sessions);
  const panel = useStore((x) => x.panel);
  const [menu, setMenu] = useState<'view' | 'settings' | null>(null);
  const saveBad = s?.summary.saveStatus === 'save-failed' || s?.status === 'Save failed';
  return (
    <header className="strip" data-testid="top-strip">
      <span className="brand">Sequence Studio</span>
      <div className="tabs" role="tablist" aria-label="Open cases">
        {tabs.map((id) => {
          const t = sessions[id];
          if (!t) return null;
          return (
            <div key={id} className="tab" role="tab" aria-selected={id === active} data-testid="tab">
              <span title={displayName(t.summary.alias)} onClick={() => switchTab(id)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') switchTab(id); }}><Name text={t.summary.alias} /></span>
              <button type="button" aria-label={`Close ${displayName(t.summary.alias)}`} onClick={() => void closeTab(id)}>✕</button>
            </div>
          );
        })}
      </div>
      <button type="button" onClick={() => void pickAndPreview()} data-testid="open-file" title="Open a file (Ctrl+O)">Open <kbd>Ctrl+O</kbd></button>
      <span className="spacer" />
      {s && (
        <>
          <button type="button" className="quiet" disabled={!s.summary.canUndo} onClick={() => void doUndo(s.caseId)} data-testid="undo" title="Undo (Ctrl+Z)" aria-label="Undo">↶ Undo</button>
          <button type="button" className="quiet" disabled={!s.summary.canRedo} onClick={() => void doRedo(s.caseId)} data-testid="redo" title="Redo (Ctrl+Y)" aria-label="Redo">↷ Redo</button>
          <button type="button" className="quiet" aria-pressed={panel === 'history'} onClick={() => setPanel('history')} data-testid="open-history" title="History (Ctrl+H)">History</button>
          <button type="button" className="quiet" aria-pressed={panel === 'search'} onClick={() => setPanel('search')} data-testid="open-search" title="Search (Ctrl+F)">Search</button>
          <button type="button" className="quiet" aria-pressed={panel === 'review'} onClick={() => onCommand('changes')} data-testid="open-compare" title="Compare with the original">Compare</button>
          <button type="button" className="quiet" onClick={() => onCommand('next-review')} data-testid="next-review" title="Next place to review (F8)">Review{s.review.filter((r) => r.status === "pending").length ? ` · ${s.review.filter((r) => r.status === "pending").length}` : ''}</button>
          <button type="button" onClick={() => onCommand('export')} data-testid="open-export" title="Export a checked copy (Ctrl+E)">Export</button>
          <button type="button" className="quiet" aria-expanded={menu === 'view'} onClick={() => setMenu(menu === 'view' ? null : 'view')} data-testid="view-menu">View ▾</button>
        </>
      )}
      <button type="button" className="quiet" aria-expanded={menu === 'settings'} onClick={() => setMenu(menu === 'settings' ? null : 'settings')} data-testid="settings-menu" aria-label="Settings">⚙</button>
      {s && (
        <span className={`status${saveBad ? ' bad' : ''}`} role="status" data-testid="save-status" title={s.summary.source.verified ? 'The original snapshot matches its fingerprint.' : 'The original snapshot could not be verified.'}>
          {saveBad ? '⚠ ' : '✓ '}{s.status}{s.summary.source.verified ? '' : ' · original not verified'}
        </span>
      )}
      {menu === 'settings' && <SettingsMenu onClose={() => setMenu(null)} />}
      {menu === 'view' && s && <ViewMenu s={s} onClose={() => setMenu(null)} onCommand={(id) => { setMenu(null); onCommand(id); }} />}
    </header>
  );
}

function useDismiss(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node) && !(e.target as HTMLElement).closest('[data-testid=settings-menu],[data-testid=view-menu]')) onClose(); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { onClose(); } };
    window.addEventListener('mousedown', h);
    window.addEventListener('keydown', k);
    ref.current?.querySelector<HTMLElement>('select, input, button')?.focus();
    return () => { window.removeEventListener('mousedown', h); window.removeEventListener('keydown', k); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return ref;
}

function SettingsMenu({ onClose }: { onClose: () => void }) {
  const st = useStore((x) => x.settings);
  const ref = useDismiss(onClose);
  const set = (p: Partial<Settings>) => updateSettings(p);
  return (
    <div className="menu" ref={ref} role="dialog" aria-label="Settings" data-testid="settings">
      <div className="field"><label htmlFor="st-theme">Theme</label>
        <select id="st-theme" value={st.theme} onChange={(e) => set({ theme: e.target.value as Settings['theme'] })}><option value="light">Light</option><option value="dark">Dark</option></select></div>
      <div className="field"><label htmlFor="st-contrast">Contrast</label>
        <select id="st-contrast" value={st.contrast} onChange={(e) => set({ contrast: e.target.value as Settings['contrast'] })}><option value="normal">Normal</option><option value="high">Higher</option></select></div>
      <div className="field"><label htmlFor="st-text">Text size</label>
        <select id="st-text" value={st.textScale} onChange={(e) => set({ textScale: Number(e.target.value) })}>
          {[1, 1.25, 1.5, 2].map((v) => <option key={v} value={v}>{Math.round(v * 100)}%</option>)}</select></div>
      <div className="field"><label htmlFor="st-density">Row density</label>
        <select id="st-density" value={st.density} onChange={(e) => set({ density: e.target.value as Settings['density'] })}><option value="comfortable">Comfortable</option><option value="compact">Compact</option></select></div>
      <label className="row"><input type="checkbox" checked={st.privacy} onChange={(e) => set({ privacy: e.target.checked })} /> Hide file names in the recent list</label>
      <label className="row"><input type="checkbox" checked={st.autoAdvance} onChange={(e) => set({ autoAdvance: e.target.checked })} /> After a decision, go to the next place</label>
      <div className="sub" style={{ marginTop: '.5rem' }}>Works fully offline. Assistance is off.</div>
    </div>
  );
}

function ViewMenu({ s, onClose, onCommand }: { s: Session; onClose: () => void; onCommand: (id: string) => void }) {
  const ref = useDismiss(onClose);
  const inspectorOpen = useStore((x) => x.inspectorOpen);
  return (
    <div className="menu" ref={ref} role="dialog" aria-label="View" data-testid="view-panel">
      <div className="field"><label htmlFor="v-ref">Reference record</label>
        <select id="v-ref" value={s.referenceId ?? ''} onChange={(e) => void setReference(s.caseId, e.target.value || null)} data-testid="reference-select">
          <option value="">None</option>{s.summary.records.map((r) => <option key={r.id} value={r.id}>{displayName(r.header)}</option>)}</select></div>
      <label className="row"><input type="checkbox" checked={s.dim} disabled={!s.referenceId} onChange={(e) => store.patchSession(s.caseId, { dim: e.target.checked })} data-testid="dim-matching" /> Dim symbols that match the reference</label>
      <label className="row"><input type="checkbox" checked={s.pinSource} onChange={(e) => store.patchSession(s.caseId, { pinSource: e.target.checked })} data-testid="pin-source" /> Show the original of the selected record</label>
      <label className="row"><input type="checkbox" checked={inspectorOpen} onChange={(e) => store.set({ inspectorOpen: e.target.checked })} data-testid="toggle-inspector" /> Show the inspector</label>
      <div className="row" style={{ marginTop: '.5rem' }}>
        <button type="button" onClick={() => onCommand('run-checks')} data-testid="open-checks">Review places…</button>
        <button type="button" onClick={() => onCommand('bookmarks')}>Bookmarks</button>
        <button type="button" onClick={() => onCommand('changes')}>Changes</button>
        <button type="button" onClick={() => onCommand('text')}>Text view</button>
        <button type="button" onClick={() => onCommand('help')}>Keyboard</button>
      </div>
    </div>
  );
}

export function CasePreview({ lengths, marks }: { lengths: number[]; marks: number }) {
  const max = Math.max(1, ...lengths);
  const shown = lengths.slice(0, 12);
  return (
    <svg width="64" height={Math.max(10, shown.length * 5)} role="img" aria-label={`${lengths.length} records; bars are lengths relative within this case${marks ? `; ${marks} places to review` : ''}`}>
      {shown.map((l, i) => <rect key={i} x="0" y={i * 5} width={Math.max(2, (l / max) * 52)} height="3" fill="currentColor" opacity=".55" />)}
      {marks > 0 && <path d="M58 4 l5 5 l-5 5 l-5 -5 z" fill="none" stroke="var(--amber)" strokeWidth="1.8" />}
    </svg>
  );
}

export function CaseRow({ c, index, privacy, onOpen }: { c: import('@seqstudio/contracts').CaseListItem; index: number; privacy: boolean; onOpen: (id: string) => void }) {
  return (
    <button type="button" onClick={() => onOpen(c.caseId)} disabled={c.status === 'damaged'} data-testid="case-row">
      <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', minWidth: 0 }}>
        <span>{privacy ? `Case ${index + 1}` : <Name text={c.alias} />}{c.pinned ? ' 📌' : ''}</span>
        <span className="sub">{c.status === 'ok' ? c.stateText : c.status === 'source-missing' ? 'Original missing. Use Locate to reconnect it.' : 'Needs recovery. Restore a backup.'}{!privacy && c.lastPosition ? ` · last at ${c.lastPosition.recordAlias}, column ${c.lastPosition.column + 1}` : ''}</span>
      </span>
      {!privacy && <CasePreview lengths={c.recordLengths} marks={c.reviewMarks} />}
    </button>
  );
}

export function EmptyState() {
  const cases = useStore((x) => x.cases);
  const privacy = useStore((x) => x.settings.privacy);
  const loading = useStore((x) => x.loading);
  const [over, setOver] = useState(false);
  const drop = async (e: React.DragEvent) => {
    e.preventDefault();
    setOver(false);
    const files = [...e.dataTransfer.files];
    if (files.length === 0) return;
    const ids: string[] = [];
    for (const f of files) {
      const r = await bridge().grantDroppedFile(f);
      if (r.ok) ids.push((r.data as { grantId: string }).grantId);
      else store.toast('error', r.error.message, r.error.action);
    }
    if (ids.length) await previewGrants(ids);
  };
  const openIt = (id: string) => void openCase(id);
  return (
    <main className="empty" data-testid="empty-state">
      <div className={`drop${over ? ' over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => void drop(e)}>
        <h1 style={{ margin: '0 0 .3rem', fontSize: '1.3rem' }}>Open a sequence file</h1>
        <p className="sub" style={{ margin: '0 0 .8rem' }}>FASTA files open as an alignment or as separate records. The original file is kept untouched; every edit goes into a working revision you can undo and export.</p>
        <div className="row">
          <button type="button" className="primary" onClick={() => void pickAndPreview()} disabled={loading} data-testid="empty-open">Open files…</button>
          <span className="sub">or drop files here</span>
          <button type="button" onClick={() => void restoreBackup()} disabled={loading} data-testid="empty-restore">Restore a backup…</button>
        </div>
        {cases.length > 0 && (
          <>
            <h2 style={{ fontSize: '.9rem', margin: '1.1rem 0 0', color: 'var(--faint)' }}>Recent cases</h2>
            <ul className="recent" data-testid="recent-list">
              {cases.map((c, i) => (
                <li key={c.caseId}>
                  <CaseRow c={c} index={i} privacy={privacy} onOpen={openIt} />
                  {c.status === 'source-missing' && <button type="button" className="locate" onClick={() => void locateOriginal(c.caseId)} data-testid="locate-original">Locate the original file…</button>}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </main>
  );
}

export function Toasts() {
  const toasts = useStore((x) => x.toasts);
  return (
    <div className="toasts" role="status" aria-live="polite" data-testid="toasts">
      {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.message}{t.action ? <div style={{ opacity: .85, fontSize: '.9em' }}>{t.action}</div> : null}</div>)}
    </div>
  );
}

export function FatalScreen() {
  const e = useStore((x) => x.fatal);
  if (!e) return null;
  return (
    <main className="fatal" role="alert" data-testid="fatal">
      <h1>Sequence Studio could not start its storage</h1>
      <div className="card err">
        <div style={{ fontWeight: 700 }}>{e.message}</div>
        {e.action && <div className="sub">{e.action}</div>}
      </div>
      <p className="sub">Your cases are stored in the program's data folder and were not changed. Restart the program; if this continues, restore a backup you made earlier.</p>
      <button type="button" className="primary" onClick={() => location.reload()}>Try again</button>
    </main>
  );
}
