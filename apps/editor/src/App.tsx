import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  activeSession, beginDraft, cancelDraft, closeTab, doRedo, doUndo, exportCopy, gotoMark, init, moveSelection, navBack, nextMark, pushNav,
  backupCase, locateOriginal, openCase, togglePinCase, requestScroll, restoreBackup, select, setPanel, setZoom, store, switchTab, useStore, loadProviders, pickAndPreview,
} from './store';
import type { Session } from './store';
import { SequenceView } from './components/SequenceView';
import { Inspector, focusGrid } from './components/Inspector';
import { BatchDialog, ExportDialog, GotoDialog, ImportDialog } from './components/Dialogs';
import { BookmarksPanel, ChecksDialog, CommandPalette, HelpPanel, HistoryPanel, ReviewPanel, SearchPanel, Switcher, TextView } from './components/Panels';
import type { Command } from './components/Panels';
import { effectiveBindings, eventBinding, lookup } from './keymap';
import { EmptyState, FatalScreen, Toasts, TopStrip } from './components/Shell';

function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}

function inGrid(t: EventTarget | null): boolean {
  return !!(t as HTMLElement | null)?.closest?.('[data-testid="sequence-grid"]');
}

export function App() {
  const s = useStore(activeSession);
  const panel = useStore((x) => x.panel);
  const fatal = useStore((x) => x.fatal);
  const inspectorOpen = useStore((x) => x.inspectorOpen);
  const info = useStore((x) => x.info);
  const importing = useStore((x) => x.importing);
  const batch = useStore((x) => x.batch);
  const exporting = useStore((x) => x.exporting);
  const keymap = useStore((x) => x.settings.keymap);
  const casePinned = useStore((x) => x.cases.find((c) => c.caseId === x.active)?.pinned ?? false);
  const bindings = useMemo(() => effectiveBindings(keymap), [keymap]);
  const lookupRef = useRef(lookup(keymap));
  lookupRef.current = lookup(keymap);
  const [columns, setColumns] = useState(0);
  const ready = useCallback((c: number) => setColumns(c), []);

  useEffect(() => {
    void init();
  }, []);
  const caseId = s?.caseId ?? null;
  useEffect(() => {
    if (caseId) {
      const t = setTimeout(() => { if (!document.querySelector('[role=dialog]')) focusGrid(); }, 0);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [caseId]);

  const runCommand = useCallback((id: string) => {
    const cur = activeSession(store.state);
    switch (id) {
      case 'open': void pickAndPreview(); break;
      case 'export': if (cur) void exportCopy('aligned-fasta'); break;
      case 'export-original': if (cur) void exportCopy('original-copy'); break;
      case 'export-report': if (cur) void exportCopy('change-report'); break;
      case 'export-report-full': if (cur) void exportCopy('change-report', { includeSymbols: true, includeHeaders: true }); break;
      case 'goto': if (cur) setPanel('goto'); break;
      case 'search': if (cur) setPanel('search'); break;
      case 'history': if (cur) setPanel('history'); break;
      case 'bookmarks': if (cur) setPanel('bookmarks'); break;
      case 'changes': if (cur) setPanel('review'); break;
      case 'text': if (cur) setPanel('text'); break;
      case 'help': setPanel('help'); break;
      case 'commands': setPanel('commands'); break;
      case 'switcher': setPanel('switcher'); break;
      case 'undo': if (cur) void doUndo(cur.caseId); break;
      case 'redo': if (cur) void doRedo(cur.caseId); break;
      case 'back': if (cur) { navBack(cur.caseId); } break;
      case 'next-review': case 'prev-review': {
        if (!cur) break;
        const m = nextMark(cur.caseId, id === 'next-review' ? 1 : -1);
        if (m) { pushNav(cur.caseId); gotoMark(cur.caseId, m, false); }
        else store.toast('info', 'Nothing is marked for review in this case.');
        break;
      }
      case 'run-checks': if (cur) { void loadProviders(); setPanel('checks'); } break;
      case 'pin-case': if (cur) void togglePinCase(cur.caseId); break;
      case 'locate-original': if (cur) void locateOriginal(cur.caseId); break;
      case 'backup-create': if (cur) void backupCase(); break;
      case 'backup-restore': void restoreBackup(); break;
      case 'close-tab': if (cur) void closeTab(cur.caseId); break;
      case 'zoom-in': if (cur) setZoom(cur.caseId, cur.zoom * 1.1); break;
      case 'zoom-out': if (cur) setZoom(cur.caseId, cur.zoom / 1.1); break;
      case 'zoom-reset': if (cur) setZoom(cur.caseId, 1); break;
    }
  }, []);

  const commands: Command[] = useMemo(() => [
    { id: 'open', label: 'Open a file', run: () => runCommand('open') },
    { id: 'goto', label: 'Go to a position', run: () => runCommand('goto'), enabled: !!s },
    { id: 'search', label: 'Search', run: () => runCommand('search'), enabled: !!s },
    { id: 'history', label: 'Show history', run: () => runCommand('history'), enabled: !!s },
    { id: 'next-review', label: 'Next place to review', run: () => runCommand('next-review'), enabled: !!s },
    { id: 'prev-review', label: 'Previous place to review', run: () => runCommand('prev-review'), enabled: !!s },
    { id: 'run-checks', label: 'Review places in this case…', run: () => runCommand('run-checks'), enabled: !!s },
    { id: 'undo', label: 'Undo', run: () => runCommand('undo'), enabled: !!s },
    { id: 'redo', label: 'Redo', run: () => runCommand('redo'), enabled: !!s },
    { id: 'export', label: 'Export aligned FASTA…', run: () => runCommand('export'), enabled: !!s },
    { id: 'export-original', label: 'Export a copy of the original…', run: () => runCommand('export-original'), enabled: !!s },
    { id: 'export-report', label: 'Export a change report (no symbols, no record names)…', run: () => runCommand('export-report'), enabled: !!s },
    { id: 'export-report-full', label: 'Export a change report including symbols and record names…', run: () => runCommand('export-report-full'), enabled: !!s },
    { id: 'pin-case', label: casePinned ? 'Unpin this case' : 'Pin this case to the top of the list', run: () => runCommand('pin-case'), enabled: !!s },
    { id: 'locate-original', label: 'Locate the original file…', run: () => runCommand('locate-original'), enabled: !!s && !s.summary.source.verified },
    { id: 'backup-create', label: 'Save a backup of this case…', run: () => runCommand('backup-create'), enabled: !!s },
    { id: 'backup-restore', label: 'Restore a case from a backup…', run: () => runCommand('backup-restore') },
    { id: 'bookmarks', label: 'Bookmarks', run: () => runCommand('bookmarks'), enabled: !!s },
    { id: 'changes', label: 'List changes against the original', run: () => runCommand('changes'), enabled: !!s },
    { id: 'text', label: 'Plain text view', run: () => runCommand('text'), enabled: !!s },
    { id: 'back', label: 'Back to the previous location', run: () => runCommand('back'), enabled: !!s },
    { id: 'switcher', label: 'Switch case', run: () => runCommand('switcher') },
    { id: 'close-tab', label: 'Close the tab', run: () => runCommand('close-tab'), enabled: !!s },
    { id: 'zoom-in', label: 'Zoom in', run: () => runCommand('zoom-in'), enabled: !!s },
    { id: 'zoom-out', label: 'Zoom out', run: () => runCommand('zoom-out'), enabled: !!s },
    { id: 'zoom-reset', label: 'Zoom to 100%', run: () => runCommand('zoom-reset'), enabled: !!s },
    { id: 'help', label: 'Keyboard shortcuts', run: () => runCommand('help') },
  ].map((c) => ({ ...c, keys: bindings[c.id] })), [s, runCommand, bindings, casePinned]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const cur = activeSession(store.state);
      const mod = e.ctrlKey || e.metaKey;
      const typing = isTyping(e.target);
      const key = e.key;
      const binding = eventBinding(e);
      const found = binding ? lookupRef.current.get(binding) : undefined;
      if (found) {
        // Ctrl+Shift+Z has always meant redo when Ctrl+Z is undo.
        const cmd = found === 'undo' && e.shiftKey && binding === 'Ctrl+Z' ? 'redo' : found;
        // In a text field Ctrl+Z belongs to the field: it takes back the draft text first. Only when focus is back in
        // the editor does it reach the committed history, and only once (the window has no menu to handle it as well).
        if ((cmd === 'undo' || cmd === 'redo') && typing) return;
        if (!cur && !['open', 'commands', 'help', 'switcher'].includes(cmd)) return;
        e.preventDefault();
        runCommand(cmd);
        return;
      }
      if (mod && !e.altKey && key === 'Tab' && cur) {
        e.preventDefault();
        const tabs = store.state.tabs;
        const i = tabs.indexOf(cur.caseId);
        const n = tabs[(i + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length];
        if (n) switchTab(n);
        return;
      }
      if (!cur || typing || !inGrid(e.target) || store.state.panel === 'goto') return;
      const id = cur.caseId;
      const rows = cur.summary.records.length;
      const width = cur.summary.width;
      const sel = cur.sel;
      const rowOf = sel ? cur.summary.records.findIndex((r) => r.id === sel.recordId) : 0;
      const handled = () => e.preventDefault();
      switch (key) {
        case 'ArrowLeft': handled(); moveSelection(id, 0, -1, e.shiftKey, mod); break;
        case 'ArrowRight': handled(); moveSelection(id, 0, 1, e.shiftKey, mod); break;
        case 'ArrowUp': handled(); if (mod) selectRow(cur, 0); else moveSelection(id, -1, 0, false); break;
        case 'ArrowDown': handled(); if (mod) selectRow(cur, rows - 1); else moveSelection(id, 1, 0, false); break;
        case 'PageUp': handled(); moveSelection(id, -8, 0, false); break;
        case 'PageDown': handled(); moveSelection(id, 8, 0, false); break;
        case 'Home': handled(); if (mod) { selectRow(cur, 0, 0); } else select(id, cur.summary.records[Math.max(0, rowOf)]?.id ?? '', 0); requestScroll(id, 'reveal'); break;
        case 'End': handled(); if (mod) { selectRow(cur, rows - 1, width - 1); } else select(id, cur.summary.records[Math.max(0, rowOf)]?.id ?? '', width - 1); requestScroll(id, 'reveal'); break;
        case 'Enter': case 'F2': handled(); if (!sel) select(id, cur.summary.records[0]?.id ?? '', 0); beginDraft(id, 'overwrite'); break;
        case 'Insert': handled(); beginDraft(id, 'insert'); break;
        case 'Delete': case 'Backspace': handled(); beginDraft(id, 'delete'); break;
        case 'Escape': if (cur.draft) { handled(); cancelDraft(id); } break;
        default:
          if (!mod && !e.altKey && key.length === 1 && sel && /[A-Za-z*\-]/.test(key)) {
            handled();
            beginDraft(id, 'overwrite');
            store.patchSession(id, { draft: { ...(store.state.sessions[id]?.draft as NonNullable<Session['draft']>), text: key.toUpperCase() } });
          }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [runCommand]);

  if (fatal) return <FatalScreen />;
  return (
    <div className="app" data-testid="app" data-build={info?.buildKind ?? ''} data-columns={columns}>
      <TopStrip s={s} onCommand={runCommand} />
      {s ? (
        <div className="body">
          <div className="editor">
            <SequenceView key={s.caseId} s={s} ready={ready} />
            {panel === 'history' && <HistoryPanel s={s} />}
            {panel === 'search' && <SearchPanel s={s} />}
            {panel === 'bookmarks' && <BookmarksPanel s={s} />}
            {panel === 'review' && <ReviewPanel s={s} />}
            {panel === 'text' && <TextView s={s} />}
            {panel === 'help' && <HelpPanel />}
          </div>
          {inspectorOpen && <Inspector s={s} />}
        </div>
      ) : (
        <div className="body">{panel === 'help' ? <HelpPanel /> : null}<EmptyState /></div>
      )}
      {panel === 'goto' && s && <GotoDialog caseId={s.caseId} onClose={() => { setPanel(null); focusGrid(); }} onGo={(rec, col) => { pushNav(s.caseId); gotoMark(s.caseId, { recordId: rec, col }, false); setPanel(null); setTimeout(focusGrid, 0); }} />}
      {panel === 'checks' && s && <ChecksDialog s={s} onClose={() => { setPanel(null); focusGrid(); }} />}
      {panel === 'commands' && <CommandPalette commands={commands} onClose={() => { setPanel(null); focusGrid(); }} />}
      {panel === 'switcher' && <Switcher onClose={() => setPanel(null)} onOpen={(id) => void openCase(id)} />}
      {importing && <ImportDialog />}
      {batch && <BatchDialog />}
      {exporting && <ExportDialog />}
      <Toasts />
    </div>
  );
}

function selectRow(cur: Session, row: number, col?: number): void {
  const rec = cur.summary.records[row];
  if (!rec) return;
  select(cur.caseId, rec.id, col ?? cur.sel?.col ?? 0);
  requestScroll(cur.caseId, 'reveal');
}
