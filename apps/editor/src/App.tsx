import { armPasteNames, disarmPasteNames, pasteNames, pasteNamesArmed, pasteText } from './paste';
import { quickDelete, quickGap, quickKey, quickSettled, slideSelection } from './quick';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  activeSession, beginBlockDraft, beginDraft, copySelection, isBlock, setMode, typedSymbol, cancelDraft, closeTab, cycleTab, doRedo, doUndo, exportCopy, gotoMark, init, moveSelection, navBack, nextMark, openPanel, patchSearch, previewGapColumns,
  protectSelection, pushNav, backupCase, locateOriginal, togglePinTab, requestScroll, restoreBackup, openSample, startTour, retargetDraft, runFind, select, setLayout, setPanel, setZoom, startMoveRow, stepDifference, stepMark, stepMatch, store,
  toggleMarks, togglePinCase, togglePinRow, toggleFeatureTrack, toggleSplit, setSplit, openCase, useStore, loadProviders, pickAndPreview, gotoRange, stepRun,
  confirmPreview, requestPreview, hideSelectedRows, rowViewOf, showAllRows, showOnlySelectedRows, stepGroups, actOnFeatureAtSelection, closeFeatureForm, openFeatureForm,
} from './store';
import type { Session } from './store';
import { SequenceView } from './components/SequenceView';
import { Inspector, focusGrid } from './components/Inspector';
import { QualityDialog } from './components/QualityDialog';
import { CaseTraceDialog } from './components/CaseTraceDialog';
import { AttachAnnotationDialog, BatchDialog, CloseDraftDialog, ExportDialog, ExportFastqDialog, FeatureDialog, FilterDialog, GotoDialog, ImportDialog, AboutDialog, RemoveRecordsDialog, RenameCaseDialog, SortDialog } from './components/Dialogs';
import { TraceDialog } from './components/TraceViewer';
import { AnalysisDialog } from './components/AnalysisDialog';
import { ReportDialog } from './components/ReportDialog';
import { BioeditMapDialog } from './components/BioeditMap';
import { aliasesByCommand } from './bioedit-map';
import { ProjectsDialog } from './components/ProjectsDialog';
import { WorkflowPanel, BookmarksPanel, ChecksDialog, CommandPalette, FeaturesPanel, GroupsPanel, HelpPanel, HistoryPanel, ReviewPanel, SearchPanel, Switcher, TextView } from './components/Panels';
import type { Command } from './components/Panels';
import { effectiveBindings, eventBinding, lookup } from './keymap';
import { TourCard } from './components/TourCard';
import { EditChipView, EmptyState, JobStrip, FatalScreen, ModeSwitch, NoticeBanner, StatusBar, TabStrip, Toolbar } from './components/Shell';
import { Icon } from './components/Icons';
import { useRemWidth } from './hooks';

function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}

function inGrid(t: EventTarget | null): boolean {
  return !!(t as HTMLElement | null)?.closest?.('[data-testid="sequence-grid"], [data-testid="split-grid"]');
}

/** Dialogs that hold the keyboard until they are closed. */
const BIOEDIT_ALIASES = aliasesByCommand();
const DIALOG_PANELS = new Set(['report', 'goto', 'sort', 'filter', 'rename-case', 'export-fastq', 'remove-records', 'quality-trim', 'quality-remove', 'case-trace', 'bioedit-map']);

/**
 * Open a dialog from its shortcut. Unlike a toolbar toggle it never closes the dialog: a shortcut typed while the dialog is open
 * (or while the one that just ran is still closing) used to shut it, and the key looked ignored.
 */
function openDialog(panel: Parameters<typeof setPanel>[0]): void {
  if (store.state.panel !== panel) setPanel(panel);
}

/** Keys that decide the outcome of a Quick edit still being written: they wait until it has settled (see `quickSettled`). */
const SETTLE_KEYS = new Set(['Enter', 'F2', 'Escape', 'Insert', 'Delete', 'Backspace', ' ']);

/** Commands whose repeat (a held key) must not run again: each press is one decision. */
const NO_REPEAT = new Set(['undo', 'redo', 'close-tab', 'export', 'protect-lock', 'open', 'backup-create', 'backup-restore']);

export function App() {
  const s = useStore(activeSession);
  const panel = useStore((x) => x.panel);
  const featureEdit = useStore((x) => x.featureEdit);
  const fatal = useStore((x) => x.fatal);
  const inspectorOpen = useStore((x) => x.inspectorOpen);
  const splitOpen = useStore((x) => x.split.open);
  const info = useStore((x) => x.info);
  const importing = useStore((x) => x.importing);
  const batch = useStore((x) => x.batch);
  const exporting = useStore((x) => x.exporting);
  const keymap = useStore((x) => x.settings.keymap);
  const casePinned = useStore((x) => x.cases.find((c) => c.caseId === x.active)?.pinned ?? false);
  const tabPinned = useStore((x) => (x.active ? x.pinnedTabs.includes(x.active) : false));
  const bindings = useMemo(() => effectiveBindings(keymap), [keymap]);
  const lookupRef = useRef(lookup(keymap));
  const settledKeys = useRef(new WeakSet<KeyboardEvent>());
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
      case 'export-clustal': case 'export-phylip': if (cur) void exportCopy(id === 'export-clustal' ? 'clustal' : 'phylip'); break;
      case 'export-nexus': if (cur) void exportCopy('nexus'); break;
      case 'export-stockholm': if (cur) void exportCopy('stockholm'); break;
      case 'export-msf': if (cur) void exportCopy('msf'); break;
      case 'export-gff3': if (cur) void exportCopy('gff3'); break;
      case 'export-gff3-features': if (cur) void exportCopy('gff3', { withSequences: false }); break;
      case 'export-genbank': case 'export-embl': if (cur) void exportCopy(id === 'export-genbank' ? 'genbank' : 'embl'); break;
      case 'export-clustal-first': case 'export-phylip-first': case 'export-stockholm-first': case 'export-msf-first':
        if (cur) void exportCopy(id === 'export-clustal-first' ? 'clustal' : id === 'export-phylip-first' ? 'phylip' : id === 'export-stockholm-first' ? 'stockholm' : 'msf', { nameMode: 'first-word' });
        break;
      case 'export-fastq': if (cur?.summary.quality) openDialog('export-fastq'); break;
      case 'export-original': if (cur) void exportCopy('original-copy'); break;
      case 'export-report': if (cur) void exportCopy('change-report'); break;
      case 'export-report-full': if (cur) void exportCopy('change-report', { includeSymbols: true, includeHeaders: true }); break;
      case 'goto': if (cur) openDialog('goto'); break;
      case 'toggle-features': if (cur) toggleFeatureTrack(cur.caseId); break;
      case 'toggle-split': if (cur) { const wasOpen = store.state.split.open; toggleSplit(); if (!wasOpen) store.toast('info', 'The second view is open below the first.', 'Columns scroll together. Ctrl+Alt+W moves between the two views.'); focusGrid(); } break;
      case 'switch-pane': if (cur) { if (!store.state.split.open) toggleSplit(); setSplit({ focus: store.state.split.focus === 'main' ? 'split' : 'main' }); focusGrid(); } break;
      case 'sort-rows': if (cur) openDialog('sort'); break;
      case 'remove-records': if (cur?.sel) openDialog('remove-records'); break;
      case 'show-case-trace': if (cur?.summary.quality?.trace) openDialog('case-trace'); break;
      case 'quality-trim': if (cur?.summary.quality) openDialog('quality-trim'); break;
      case 'quality-remove': if (cur?.summary.quality && cur.summary.records.length > 1) openDialog('quality-remove'); break;
      case 'pin-row': if (cur) togglePinRow(cur.caseId); break;
      case 'filter-rows': if (cur) openDialog('filter'); break;
      case 'hide-rows': if (cur) hideSelectedRows(cur.caseId); break;
      case 'show-only-rows': if (cur) showOnlySelectedRows(cur.caseId); break;
      case 'show-all-rows': if (cur) showAllRows(cur.caseId); break;
      case 'pin-reference': if (cur?.referenceId) togglePinRow(cur.caseId, cur.referenceId); else store.toast('info', 'No reference record is chosen.', 'Choose one in the View menu.'); break;
      // Find always opens the panel and puts the cursor in the Find box; it never closes it.
      case 'search': if (cur) openPanel('search', 'find'); break;
      case 'replace': if (cur) openPanel('search', 'replace'); break;
      case 'motif': if (cur) { patchSearch(cur.caseId, { target: 'motif' }); openPanel('search', 'find'); } break;
      case 'find-next': case 'find-prev': {
        if (!cur) break;
        if (!cur.search.query) { openPanel('search', 'find'); break; }
        void stepMatch(cur.caseId, id === 'find-next' ? 1 : -1);
        break;
      }
      case 'gaps-find': if (cur) { patchSearch(cur.caseId, { target: 'exact', query: '-', caseSensitive: true }); openPanel('search', 'gaps'); void runFind(cur.caseId); } break;
      case 'gaps-remove-columns': if (cur) { openPanel('search', 'gaps'); void previewGapColumns(cur.caseId); } break;
      case 'gaps-copy': if (cur) openPanel('search', 'gaps'); break;
      case 'insert-gaps': if (cur?.sel) { if (isBlock(cur)) beginBlockDraft(cur.caseId, 'gapBlock'); else beginDraft(cur.caseId, 'gaps'); } break;
      case 'close-gaps': if (cur?.sel) beginBlockDraft(cur.caseId, 'closeBlock'); break;
      case 'slide-left': case 'slide-right': if (cur?.sel) slideSelection(cur.caseId, id === 'slide-left' ? -1 : 1); break;
      case 'move-row-up': case 'move-row-down': if (cur?.sel) startMoveRow(cur.caseId, id === 'move-row-up' ? -1 : 1); break;
      case 'move-row': if (cur?.sel) beginDraft(cur.caseId, 'move'); break;
      case 'rename-case': if (cur) openDialog('rename-case'); break;
      case 'protect-lock': if (cur?.sel) void protectSelection(cur.caseId, 'lock'); break;
      case 'paste-names': if (cur) armPasteNames(cur.caseId); break;
      case 'protect-caution': if (cur?.sel) void protectSelection(cur.caseId, 'caution'); break;
      case 'retarget-draft': if (cur?.draft) retargetDraft(cur.caseId); break;
      case 'toggle-marks': if (cur) toggleMarks(cur.caseId); break;
      case 'next-mark': if (cur) void stepMark(cur.caseId, 'next'); break;
      case 'prev-mark': if (cur) void stepMark(cur.caseId, 'previous'); break;
      case 'history': if (cur) setPanel('history'); break;
      case 'bookmarks': if (cur) setPanel('bookmarks'); break;
      case 'features': if (cur) setPanel('features'); break;
      case 'add-feature': if (cur) openFeatureForm(cur.caseId); break;
      case 'edit-feature': if (cur) void actOnFeatureAtSelection(cur.caseId, 'edit'); break;
      case 'delete-feature': if (cur) void actOnFeatureAtSelection(cur.caseId, 'delete'); break;
      case 'residue-groups': if (cur) { if (store.state.panel === 'groups') { setPanel(null); focusGrid(); } else setPanel('groups'); } break;
      case 'next-group': case 'prev-group': if (cur) void stepGroups(cur.caseId, id === 'next-group' ? 1 : -1); break;
      case 'changes': if (cur) setPanel('review'); break;
      case 'text': if (cur) setPanel('text'); break;
      case 'help': setPanel('help'); break;
      case 'bioedit-map': setPanel('bioedit-map'); break;
      case 'report': if (cur) openDialog('report'); break;
      case 'workflow': if (cur) setPanel('workflow'); break;
      case 'projects': setPanel('projects'); break;
      case 'mode-quick': if (cur) setMode(cur.caseId, cur.mode === 'quick' ? 'navigation' : 'quick'); break;
      case 'mode-review': if (cur) { setMode(cur.caseId, cur.mode === 'review' ? 'navigation' : 'review'); if (store.state.sessions[cur.caseId]?.mode === 'review') setPanel('review'); } break;
      case 'about': setPanel('about'); break;
      case 'analysis': case 'align-records': if (cur) setPanel('analysis'); break;
      case 'commands': setPanel('commands'); break;
      case 'switcher': setPanel('switcher'); break;
      case 'undo': if (cur) void doUndo(cur.caseId); break;
      case 'redo': if (cur) void doRedo(cur.caseId); break;
      case 'back': if (cur) { navBack(cur.caseId); } break;
      case 'next-gap': case 'prev-gap': if (cur) void stepRun(cur.caseId, 'gap', id === 'next-gap' ? 1 : -1); break;
      case 'next-ambiguous': case 'prev-ambiguous': if (cur) void stepRun(cur.caseId, 'ambiguous', id === 'next-ambiguous' ? 1 : -1); break;
      case 'next-diff': case 'prev-diff': if (cur) stepDifference(cur.caseId, id === 'next-diff' ? 1 : -1); break;
      case 'next-review': case 'prev-review': {
        if (!cur) break;
        const m = nextMark(cur.caseId, id === 'next-review' ? 1 : -1);
        if (m) { pushNav(cur.caseId); gotoMark(cur.caseId, m, false); }
        else store.toast('info', 'Nothing is marked for review in this case.');
        break;
      }
      case 'run-checks': if (cur) { void loadProviders(); setPanel('checks'); } break;
      case 'pin-case': if (cur) void togglePinCase(cur.caseId); break;
      case 'pin-tab': if (cur) togglePinTab(cur.caseId); break;
      case 'locate-original': if (cur) void locateOriginal(cur.caseId); break;
      case 'backup-create': if (cur) void backupCase(); break;
      case 'backup-restore': void restoreBackup(); break;
      case 'open-sample': void openSample(); break;
      case 'start-tour': void startTour(); break;
      case 'close-tab': if (cur) void closeTab(cur.caseId); break;
      case 'next-tab': cycleTab(1); break;
      case 'prev-tab': cycleTab(-1); break;
      case 'toggle-pane': setLayout({ inspectorOpen: !store.state.inspectorOpen }); break;
      case 'zoom-in': if (cur) setZoom(cur.caseId, cur.zoom * 1.1); break;
      case 'zoom-out': if (cur) setZoom(cur.caseId, cur.zoom / 1.1); break;
      case 'zoom-reset': if (cur) setZoom(cur.caseId, 1); break;
    }
  }, []);

  // A command started from the guided workflow brings the workflow back when its dialog closes, so the steps can be taken one after another.
  const runFromWorkflow = useCallback((id: string) => {
    store.set({ workflowReturn: true });
    runCommand(id);
    setTimeout(() => { if (store.state.panel === 'workflow') store.set({ workflowReturn: false }); }, 0);
  }, [runCommand]);
  useEffect(() => {
    if (panel === null && store.state.workflowReturn) {
      store.set({ workflowReturn: false });
      setPanel('workflow');
    }
  }, [panel]);

  const commands: Command[] = useMemo(() => [
    { id: 'open', label: 'Open a file', run: () => runCommand('open') },
    { id: 'goto', label: 'Go to a position', run: () => runCommand('goto'), enabled: !!s },
    { id: 'toggle-split', label: 'Show or hide the second view of the grid', run: () => runCommand('toggle-split'), enabled: !!s },
    { id: 'switch-pane', label: 'Move between the two views of the grid', run: () => runCommand('switch-pane'), enabled: !!s },
    { id: 'toggle-features', label: 'Show or hide the feature track above the grid', run: () => runCommand('toggle-features'), enabled: !!s },
    { id: 'add-feature', label: 'Add a feature at the selection…', run: () => runCommand('add-feature'), enabled: !!s },
    { id: 'edit-feature', label: 'Edit the feature at the selection…', run: () => runCommand('edit-feature'), enabled: !!s?.sel },
    { id: 'delete-feature', label: 'Delete the feature at the selection', run: () => runCommand('delete-feature'), enabled: !!s?.sel },
    { id: 'sort-rows', label: 'Sort rows…', run: () => runCommand('sort-rows'), enabled: !!s && s.summary.records.length > 1 },
    { id: 'remove-records', label: 'Remove the selected records from the case…', run: () => runCommand('remove-records'), enabled: !!s?.sel && s.summary.records.length > 1 },
    { id: 'show-case-trace', label: 'Show the trace under this read…', run: () => runCommand('show-case-trace'), enabled: !!s?.summary.quality?.trace },
    { id: 'quality-trim', label: 'Trim the reads by quality…', run: () => runCommand('quality-trim'), enabled: !!s?.summary.quality },
    { id: 'quality-remove', label: 'Remove reads by quality, length or N…', run: () => runCommand('quality-remove'), enabled: !!s?.summary.quality && s.summary.records.length > 1 },
    { id: 'filter-rows', label: 'Filter rows…', run: () => runCommand('filter-rows'), enabled: !!s && s.summary.records.length > 1 },
    { id: 'hide-rows', label: 'Hide the selected rows', run: () => runCommand('hide-rows'), enabled: !!s?.sel && s.summary.records.length > 1 },
    { id: 'show-only-rows', label: 'Show only the selected rows', run: () => runCommand('show-only-rows'), enabled: !!s?.sel && s.summary.records.length > 1 },
    { id: 'show-all-rows', label: 'Show all rows', run: () => runCommand('show-all-rows'), enabled: !!s && s.hidden.length > 0 },
    { id: 'pin-row', label: 'Pin or unpin the selected row above the grid', run: () => runCommand('pin-row'), enabled: !!s?.sel },
    { id: 'pin-reference', label: 'Pin or unpin the reference row above the grid', run: () => runCommand('pin-reference'), enabled: !!s?.referenceId },
    { id: 'search', label: 'Find', run: () => runCommand('search'), enabled: !!s },
    { id: 'replace', label: 'Find and replace', run: () => runCommand('replace'), enabled: !!s },
    { id: 'find-next', label: 'Next match', run: () => runCommand('find-next'), enabled: !!s },
    { id: 'find-prev', label: 'Previous match', run: () => runCommand('find-prev'), enabled: !!s },
    { id: 'gaps-find', label: 'Find all gaps', run: () => runCommand('gaps-find'), enabled: !!s },
    { id: 'gaps-remove-columns', label: 'Remove all-gap columns…', run: () => runCommand('gaps-remove-columns'), enabled: !!s?.summary.aligned },
    { id: 'gaps-copy', label: 'Make an unaligned copy without gaps…', run: () => runCommand('gaps-copy'), enabled: !!s?.summary.aligned },
    { id: 'insert-gaps', label: 'Insert gaps at the selection (in every selected row)…', run: () => runCommand('insert-gaps'), enabled: !!s?.sel },
    { id: 'close-gaps', label: 'Close the gaps under the selection (in every selected row)…', run: () => runCommand('close-gaps'), enabled: !!s?.sel && !!s.summary.aligned },
    { id: 'move-row', label: 'Move the selected record to another row…', run: () => runCommand('move-row'), enabled: !!s?.sel },
    { id: 'motif', label: 'Find a motif (IUPAC codes)…', run: () => runCommand('motif'), enabled: !!s && (s.summary.alphabet === 'dna' || s.summary.alphabet === 'rna' || s.summary.alphabet === 'protein') },
    { id: 'slide-left', label: 'Slide the selected symbols one column left through gaps', run: () => runCommand('slide-left'), enabled: !!s?.sel && !!s.summary.aligned },
    { id: 'slide-right', label: 'Slide the selected symbols one column right through gaps', run: () => runCommand('slide-right'), enabled: !!s?.sel && !!s.summary.aligned },
    { id: 'move-row-up', label: 'Move the selected record up one row', run: () => runCommand('move-row-up'), enabled: !!s?.sel },
    { id: 'move-row-down', label: 'Move the selected record down one row', run: () => runCommand('move-row-down'), enabled: !!s?.sel },
    { id: 'rename-case', label: 'Rename this case…', run: () => runCommand('rename-case'), enabled: !!s },
    { id: 'paste-names', label: 'Paste names onto the records from the selected one…', run: () => runCommand('paste-names'), enabled: !!s?.sel },
    { id: 'protect-lock', label: 'Lock the selected range', run: () => runCommand('protect-lock'), enabled: !!s?.sel },
    { id: 'protect-caution', label: 'Mark the selected range as caution', run: () => runCommand('protect-caution'), enabled: !!s?.sel },
    { id: 'retarget-draft', label: 'Move the unfinished edit to the selection', run: () => runCommand('retarget-draft'), enabled: !!s?.draft && !!s.sel },
    { id: 'toggle-marks', label: 'Show or hide deletion marks', run: () => runCommand('toggle-marks'), enabled: !!s },
    { id: 'next-mark', label: 'Next deletion mark', run: () => runCommand('next-mark'), enabled: !!s },
    { id: 'prev-mark', label: 'Previous deletion mark', run: () => runCommand('prev-mark'), enabled: !!s },
    { id: 'history', label: 'Show history', run: () => runCommand('history'), enabled: !!s },
    { id: 'mode-quick', label: 'Quick edit on or off', run: () => runCommand('mode-quick'), enabled: !!s },
    { id: 'mode-review', label: 'Review mode on or off', run: () => runCommand('mode-review'), enabled: !!s },
    { id: 'next-gap', label: 'Next run of gaps in this row', run: () => runCommand('next-gap'), enabled: !!s?.summary.aligned },
    { id: 'prev-gap', label: 'Previous run of gaps in this row', run: () => runCommand('prev-gap'), enabled: !!s?.summary.aligned },
    { id: 'next-ambiguous', label: 'Next ambiguity code in this row', run: () => runCommand('next-ambiguous'), enabled: !!s && s.summary.alphabet !== 'unknown' },
    { id: 'prev-ambiguous', label: 'Previous ambiguity code in this row', run: () => runCommand('prev-ambiguous'), enabled: !!s && s.summary.alphabet !== 'unknown' },
    { id: 'residue-groups', label: 'Residue groups: tint residues by what they have in common', run: () => runCommand('residue-groups'), enabled: !!s && s.summary.alphabet !== 'unknown' },
    { id: 'next-group', label: 'Next stretch of the highlighted residue groups in this row', run: () => runCommand('next-group'), enabled: !!s && s.summary.alphabet !== 'unknown' },
    { id: 'prev-group', label: 'Previous stretch of the highlighted residue groups in this row', run: () => runCommand('prev-group'), enabled: !!s && s.summary.alphabet !== 'unknown' },
    { id: 'next-diff', label: 'Next difference from the reference row', run: () => runCommand('next-diff'), enabled: !!s },
    { id: 'prev-diff', label: 'Previous difference from the reference row', run: () => runCommand('prev-diff'), enabled: !!s },
    { id: 'next-review', label: 'Next place to review', run: () => runCommand('next-review'), enabled: !!s },
    { id: 'prev-review', label: 'Previous place to review', run: () => runCommand('prev-review'), enabled: !!s },
    { id: 'run-checks', label: 'Review places in this case…', run: () => runCommand('run-checks'), enabled: !!s },
    { id: 'undo', label: 'Undo', run: () => runCommand('undo'), enabled: !!s?.summary.canUndo },
    { id: 'redo', label: 'Redo', run: () => runCommand('redo'), enabled: !!s?.summary.canRedo },
    { id: 'export', label: 'Export aligned FASTA…', run: () => runCommand('export'), enabled: !!s },
    { id: 'export-clustal', label: 'Export Clustal alignment…', run: () => runCommand('export-clustal'), enabled: !!s?.summary.aligned },
    { id: 'export-clustal-first', label: 'Export Clustal alignment using the first word of each name…', run: () => runCommand('export-clustal-first'), enabled: !!s?.summary.aligned },
    { id: 'export-nexus', label: 'Export NEXUS matrix…', run: () => runCommand('export-nexus'), enabled: !!s?.summary.aligned },
    { id: 'export-stockholm', label: 'Export Stockholm alignment…', run: () => runCommand('export-stockholm'), enabled: !!s?.summary.aligned },
    { id: 'export-msf', label: 'Export GCG MSF alignment…', run: () => runCommand('export-msf'), enabled: !!s?.summary.aligned && s.summary.alphabet !== 'unknown' },
    { id: 'export-genbank', label: 'Export GenBank flat file with features…', run: () => runCommand('export-genbank'), enabled: !!s && (s.summary.alphabet === 'dna' || s.summary.alphabet === 'protein') },
    { id: 'export-embl', label: 'Export EMBL flat file with features…', run: () => runCommand('export-embl'), enabled: !!s && s.summary.alphabet === 'dna' },
    { id: 'export-fastq', label: 'Export FASTQ reads with quality…', run: () => runCommand('export-fastq'), enabled: !!s?.summary.quality },
    { id: 'export-gff3', label: 'Export GFF3 file with features and sequences…', run: () => runCommand('export-gff3'), enabled: !!s && s.summary.alphabet !== 'protein' },
    { id: 'export-gff3-features', label: 'Export GFF3 annotation only (features, no sequences)…', run: () => runCommand('export-gff3-features'), enabled: !!s && s.summary.alphabet !== 'protein' },
    { id: 'export-phylip', label: 'Export PHYLIP alignment…', run: () => runCommand('export-phylip'), enabled: !!s?.summary.aligned },
    { id: 'export-stockholm-first', label: 'Export Stockholm alignment using the first word of each name…', run: () => runCommand('export-stockholm-first'), enabled: !!s?.summary.aligned },
    { id: 'export-msf-first', label: 'Export GCG MSF alignment using the first word of each name…', run: () => runCommand('export-msf-first'), enabled: !!s?.summary.aligned && s.summary.alphabet !== 'unknown' },
    { id: 'export-phylip-first', label: 'Export PHYLIP alignment using the first word of each name…', run: () => runCommand('export-phylip-first'), enabled: !!s?.summary.aligned },
    { id: 'export-original', label: 'Export a copy of the original…', run: () => runCommand('export-original'), enabled: !!s },
    { id: 'export-report', label: 'Export a change report (no symbols, no record names)…', run: () => runCommand('export-report'), enabled: !!s },
    { id: 'export-report-full', label: 'Export a change report including symbols and record names…', run: () => runCommand('export-report-full'), enabled: !!s },
    { id: 'pin-case', label: casePinned ? 'Unpin this case from the top of the list' : 'Pin this case to the top of the list', run: () => runCommand('pin-case'), enabled: !!s },
    { id: 'pin-tab', label: tabPinned ? 'Unpin this tab' : 'Pin this tab', run: () => runCommand('pin-tab'), enabled: !!s },
    { id: 'locate-original', label: 'Locate the original file…', run: () => runCommand('locate-original'), enabled: !!s && !s.summary.source.verified },
    { id: 'backup-create', label: 'Save a backup of this case…', run: () => runCommand('backup-create'), enabled: !!s },
    { id: 'backup-restore', label: 'Restore a case from a backup…', run: () => runCommand('backup-restore') },
    { id: 'start-tour', label: 'Start the guided tour (on the sample alignment)', run: () => runCommand('start-tour') },
    { id: 'open-sample', label: 'Open the sample alignment (invented sequences, for learning)', run: () => runCommand('open-sample') },
    { id: 'bookmarks', label: 'Bookmarks', run: () => runCommand('bookmarks'), enabled: !!s },
    { id: 'features', label: 'Annotated features and attached GFF3 files', run: () => runCommand('features'), enabled: !!s },
    { id: 'changes', label: 'List changes against the original', run: () => runCommand('changes'), enabled: !!s },
    { id: 'text', label: 'Plain text view', run: () => runCommand('text'), enabled: !!s },
    { id: 'back', label: 'Back to the previous location', run: () => runCommand('back'), enabled: !!s },
    { id: 'switcher', label: 'Switch case', run: () => runCommand('switcher') },
    { id: 'next-tab', label: 'Next tab', run: () => runCommand('next-tab'), keysText: 'Ctrl+Tab' },
    { id: 'prev-tab', label: 'Previous tab', run: () => runCommand('prev-tab'), keysText: 'Ctrl+Shift+Tab' },
    { id: 'close-tab', label: 'Close the tab', run: () => runCommand('close-tab'), enabled: !!s },
    { id: 'toggle-pane', label: 'Show or hide the review pane', run: () => runCommand('toggle-pane') },
    { id: 'zoom-in', label: 'Zoom in', run: () => runCommand('zoom-in'), enabled: !!s },
    { id: 'zoom-out', label: 'Zoom out', run: () => runCommand('zoom-out'), enabled: !!s },
    { id: 'zoom-reset', label: 'Zoom to 100%', run: () => runCommand('zoom-reset'), enabled: !!s },
    { id: 'analysis', label: 'Analyse: composition, identity, translation, ORFs, pairwise alignment…', run: () => runCommand('analysis'), enabled: !!s },
    { id: 'align-records', label: 'Align the records of this case into a new case…', run: () => runCommand('align-records'), enabled: !!s },
    { id: 'help', label: 'Keyboard shortcuts', run: () => runCommand('help') },
    { id: 'projects', label: 'Projects: sets of cases, with roles and saved filters…', run: () => runCommand('projects') },
    { id: 'workflow', label: 'Guided workflow: where this case stands', run: () => runCommand('workflow'), enabled: !!s },
    { id: 'report', label: 'Write a report (HTML or CSV)…', run: () => runCommand('report'), enabled: !!s },
    { id: 'bioedit-map', label: 'Coming from BioEdit: where each function is', run: () => runCommand('bioedit-map') },
    { id: 'about', label: 'About Sequence Studio', run: () => runCommand('about') },
  ].map(({ keysText, ...c }) => ({ ...c, keys: keysText ?? bindings[c.id], also: BIOEDIT_ALIASES.get(c.id) })), [s, runCommand, bindings, casePinned, tabPinned]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Text being composed (an input method) is never a command.
      if (e.isComposing || e.keyCode === 229) return;
      const cur = activeSession(store.state);
      const mod = e.ctrlKey || e.metaKey;
      const typing = isTyping(e.target);
      const key = e.key;
      const binding = eventBinding(e);
      const found = binding ? lookupRef.current.get(binding) : undefined;
      if (found) {
        // Ctrl+Alt is how some keyboards type letters (AltGr). In a text field those keys belong to the field.
        if (typing && binding?.includes('Ctrl+Alt+')) return;
        // Ctrl+Shift+Z has always meant redo when Ctrl+Z is undo.
        const cmd = found === 'undo' && e.shiftKey && binding === 'Ctrl+Z' ? 'redo' : found;
        // In a text field Ctrl+Z belongs to the field: it takes back the draft text first. Only when focus is back in
        // the editor does it reach the committed history, and only once (the window has no menu to handle it as well).
        if ((cmd === 'undo' || cmd === 'redo') && typing) return;
        if (!cur && !['open', 'commands', 'help', 'switcher', 'about'].includes(cmd)) return;
        e.preventDefault();
        if (e.repeat && NO_REPEAT.has(cmd)) return;
        runCommand(cmd);
        return;
      }
      // Escape closes a dialog even in the moment between the dialog being asked for and it being on screen to hear the key.
      if (key === 'Escape' && !e.defaultPrevented && DIALOG_PANELS.has(String(store.state.panel))) {
        e.preventDefault();
        setPanel(null);
        focusGrid();
        return;
      }
      if (mod && !e.altKey && key === 'Tab' && cur) {
        e.preventDefault();
        cycleTab(e.shiftKey ? -1 : 1);
        return;
      }
      // A key whose target is the page body is for the grid: focus is on the body for an instant when a dialog closes or a toolbar
      // button is clicked. It is handed to the grid (and the grid is focused) instead of being dropped.
      const onBody = e.target === document.body || e.target === document.documentElement;
      if (!cur || typing || !(inGrid(e.target) || onBody) || DIALOG_PANELS.has(String(store.state.panel))) return;
      if (onBody) focusGrid();
      const id = cur.caseId;
      // Ctrl+Up, Ctrl+Down, Ctrl+Home and Ctrl+End go to the first and last row that is shown.
      const view = rowViewOf(cur);
      const firstShown = view.record(0), lastShown = view.record(view.count - 1);
      const width = cur.summary.width;
      const sel = cur.sel;
      const rowOf = sel ? cur.summary.records.findIndex((r) => r.id === sel.recordId) : 0;
      const handled = () => e.preventDefault();
      // A key that decides what happens to a Quick edit that is still being written waits for it. Without this, an Enter typed
      // right after Delete reached the grid before the preview did and started a different edit instead of applying this one.
      if (cur.quickBusy > 0 && SETTLE_KEYS.has(key) && !mod && !e.altKey && !settledKeys.current.has(e)) {
        handled();
        if (e.repeat) return;
        void quickSettled(id).then(() => { settledKeys.current.add(e); onKey(e); });
        return;
      }
      // Copy the selected block as it is shown; Shift adds the record names. Nothing is changed.
      if (mod && !e.altKey && (key === 'c' || key === 'C') && sel) { handled(); void copySelection(id, e.shiftKey); return; }
      switch (key) {
        case 'ArrowLeft': handled(); moveSelection(id, 0, -1, e.shiftKey, mod); break;
        case 'ArrowRight': handled(); moveSelection(id, 0, 1, e.shiftKey, mod); break;
        case 'ArrowUp': handled(); if (mod) selectRow(cur, firstShown); else moveSelection(id, -1, 0, e.shiftKey); break;
        case 'ArrowDown': handled(); if (mod) selectRow(cur, lastShown); else moveSelection(id, 1, 0, e.shiftKey); break;
        case 'PageUp': handled(); moveSelection(id, -8, 0, false); break;
        case 'PageDown': handled(); moveSelection(id, 8, 0, false); break;
        case 'Home': handled(); if (mod) { selectRow(cur, firstShown, 0); } else select(id, cur.summary.records[Math.max(0, rowOf)]?.id ?? '', 0); requestScroll(id, 'reveal'); break;
        case 'End': handled(); if (mod) { selectRow(cur, lastShown, width - 1); } else select(id, cur.summary.records[Math.max(0, rowOf)]?.id ?? '', width - 1); requestScroll(id, 'reveal'); break;
        case 'Enter': case 'F2':
          handled();
          if (e.repeat) break;
          // An unfinished edit is decided, never replaced: Enter applies a previewed edit and asks for the preview of a new one.
          if (cur.draft) { if (cur.preview) void confirmPreview(id).then((ok) => { if (ok) focusGrid(); }); else void requestPreview(id); break; }
          if (!sel) select(id, cur.summary.records[0]?.id ?? '', 0);
          beginDraft(id, 'overwrite');
          break;
        case 'Insert': handled(); if (e.repeat) break; beginDraft(id, 'insert'); break;
        // A held Delete must not open a new delete edit over and over.
        case 'Delete': case 'Backspace':
          handled();
          if (e.repeat) break;
          // In Quick edit the effect is shown at once, so one Enter applies it; elsewhere the edit starts as a form.
          if (cur.mode === 'quick' && !cur.draft && quickDelete(id)) break;
          beginDraft(id, 'delete');
          break;
        // Space in Quick edit puts a gap before the selected symbol; held, it keeps adding gaps in front of it. With several rows
        // selected, in any mode, it starts an edit that puts gaps into those rows, shown first and written with Enter.
        case ' ':
          if (!mod && !e.altKey && sel && isBlock(cur)) { handled(); if (!e.repeat) beginBlockDraft(id, 'gapBlock'); break; }
          if (!mod && !e.altKey && cur.mode === 'quick' && sel) { handled(); if (!quickGap(id)) beginDraft(id, 'gaps'); }
          break;
        // Escape leaves an unfinished edit first; with none, it leaves Quick edit and returns to safe navigation.
        case 'Escape': if (pasteNamesArmed()) { handled(); disarmPasteNames(); store.toast('info', 'Paste names was cancelled.'); } else if (cur.draft) { handled(); cancelDraft(id); } else if (isBlock(cur) && sel) { handled(); select(id, sel.recordId, sel.focus); } else if (cur.mode === 'quick') { handled(); setMode(id, 'navigation'); } break;
        default:
          if (!mod && !e.altKey && key.length === 1 && sel && /[A-Za-z*\-]/.test(key)) {
            handled();
            if (cur.mode === 'quick' && !cur.draft && sel.col === sel.colEnd) {
              // Held keys repeat on purpose in Quick edit: each press is one symbol along the row.
              if (quickKey(id, key)) break;
            }
            if (e.repeat) break;
            if (isBlock(cur)) { beginBlockDraft(id, 'fillBlock', typedSymbol(key, cur.readout, cur.sel)); break; }
            beginDraft(id, 'overwrite');
            const fresh = store.state.sessions[id];
            if (fresh?.draft) store.patchSession(id, { draft: { ...fresh.draft, text: typedSymbol(key, fresh.readout, fresh.sel) } });
          }
      }
    };
    // Ctrl+Shift+V pastes as an insert. The paste event does not say which keys were held, so the key press is remembered.
    let insertPaste = false;
    const onPasteKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'v' || e.key === 'V')) insertPaste = e.shiftKey; };
    const onPaste = (e: ClipboardEvent) => {
      const cur = activeSession(store.state);
      if (!cur || isTyping(e.target) || !inGrid(e.target) || store.state.panel === 'goto' || store.state.panel === 'sort' || store.state.panel === 'filter' || store.state.panel === 'remove-records' || store.state.panel === 'quality-trim' || store.state.panel === 'quality-remove') return;
      e.preventDefault();
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (pasteNamesArmed()) { disarmPasteNames(); pasteNames(cur.caseId, text); } else pasteText(cur.caseId, text, insertPaste);
      insertPaste = false;
    };
    window.addEventListener('keydown', onPasteKey, true);
    window.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keydown', onPasteKey, true); window.removeEventListener('paste', onPaste); };
  }, [runCommand]);

  if (fatal) return <FatalScreen />;
  const docked = panel === 'workflow' || panel === 'history' || panel === 'search' || panel === 'bookmarks' || panel === 'features' || panel === 'groups' || panel === 'review' || panel === 'text' || panel === 'help';
  return (
    <div className="app" data-testid="app" data-build={info?.buildKind ?? ''} data-columns={columns} data-split={splitOpen ? 'open' : 'closed'}>
      <TabStrip />
      <Toolbar s={s} onCommand={runCommand} />
      <NoticeBanner />
      <div className="work">
        <DocArea>
          {s ? (
            <>
              <div className="editor">
                <SequenceView key={s.caseId} s={s} ready={ready} />
              </div>
              <PaneBar open={inspectorOpen} s={s} />
              {inspectorOpen && <Inspector s={s} />}
            </>
          ) : <EmptyState />}
        </DocArea>
        {docked && (
          s ? (
            <>
              {panel === 'workflow' && <WorkflowPanel s={s} onRun={runFromWorkflow} />}
              {panel === 'history' && <HistoryPanel s={s} />}
              {panel === 'search' && <SearchPanel s={s} />}
              {panel === 'bookmarks' && <BookmarksPanel s={s} />}
              {panel === 'features' && <FeaturesPanel s={s} />}
              {panel === 'groups' && <GroupsPanel s={s} />}
              {panel === 'review' && <ReviewPanel s={s} />}
              {panel === 'text' && <TextView s={s} />}
              {panel === 'help' && <HelpPanel />}
            </>
          ) : (panel === 'help' ? <HelpPanel /> : null)
        )}
      </div>
      <TourCard />
      <JobStrip />
      <StatusBar s={s} columns={columns} />
      {panel === 'rename-case' && s && <RenameCaseDialog caseId={s.caseId} onClose={() => { setPanel(null); focusGrid(); }} />}
      {panel === 'goto' && s && <GotoDialog caseId={s.caseId} onClose={() => { setPanel(null); focusGrid(); }} onGo={(rec, col, colEnd) => { if (colEnd !== undefined && colEnd !== col) gotoRange(s.caseId, { recordId: rec, col, colEnd }); else { pushNav(s.caseId); gotoMark(s.caseId, { recordId: rec, col }, false); } setPanel(null); setTimeout(focusGrid, 0); }} />}
      {s && featureEdit && featureEdit.caseId === s.caseId && <FeatureDialog seed={featureEdit} onClose={() => { closeFeatureForm(); focusGrid(); }} />}
      {panel === 'export-fastq' && s && <ExportFastqDialog caseId={s.caseId} onClose={() => { setPanel(null); focusGrid(); }} />}
      {panel === 'remove-records' && s && <RemoveRecordsDialog caseId={s.caseId} onClose={() => { setPanel(null); focusGrid(); }} />}
      {(panel === 'quality-trim' || panel === 'quality-remove') && s && <QualityDialog caseId={s.caseId} mode={panel === 'quality-trim' ? 'trim' : 'remove'} onClose={() => { setPanel(null); focusGrid(); }} />}
      {panel === 'case-trace' && s?.summary.quality?.trace && <CaseTraceDialog caseId={s.caseId} onClose={() => { setPanel(null); focusGrid(); }} />}
      {panel === 'sort' && s && <SortDialog caseId={s.caseId} onClose={() => { setPanel(null); focusGrid(); }} />}
      {panel === 'filter' && s && <FilterDialog caseId={s.caseId} onClose={() => { setPanel(null); focusGrid(); }} />}
      {panel === 'checks' && s && <ChecksDialog s={s} onClose={() => { setPanel(null); focusGrid(); }} />}
      {panel === 'commands' && <CommandPalette commands={commands} onClose={() => { setPanel(null); focusGrid(); }} />}
      {panel === 'report' && s && <ReportDialog caseId={s.caseId} onClose={() => { setPanel(null); focusGrid(); }} />}
      {panel === 'bioedit-map' && <BioeditMapDialog commands={commands} onClose={() => { setPanel(null); focusGrid(); }} />}
      {panel === 'switcher' && <SwitcherHost />}
      {panel === 'projects' && <ProjectsDialog onClose={() => { setPanel(null); focusGrid(); }} />}
      {panel === 'analysis' && s && <AnalysisDialog s={s} onClose={() => { setPanel(null); focusGrid(); }} />}
      {panel === 'about' && <AboutDialog onClose={() => { setPanel(null); focusGrid(); }} />}
      <TraceDialog />
      {importing && <ImportDialog />}
      <AttachAnnotationDialog />
      {batch && <BatchDialog />}
      {exporting && <ExportDialog />}
      <CloseDraftDialog />
    </div>
  );
}

/** The document area. Its width in text-size units decides whether the review pane lays out in columns or stacks. */
function DocArea({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const w = useRemWidth(ref);
  return <div className="doc" ref={ref} data-layout={w < 44 ? 'stacked' : w < 64 ? 'medium' : 'wide'}>{children}</div>;
}

function SwitcherHost() {
  return <Switcher onClose={() => setPanel(null)} onOpen={(id) => void openCase(id)} />;
}

/**
 * The strip above the review pane: a handle to resize the pane (drag, or Up and Down arrows when focused), and a button that
 * collapses it. Collapsing leaves this strip, so the pane can always be brought back.
 */
function PaneBar({ open, s }: { open: boolean; s: Session | null }) {
  const paneHeight = useStore((x) => x.paneHeight);
  const bar = useRef<HTMLDivElement>(null);
  const width = useRemWidth(bar);
  const maxH = () => Math.max(120, Math.floor(window.innerHeight * 0.7));
  const current = () => bar.current?.nextElementSibling?.getBoundingClientRect().height ?? paneHeight;
  return (
    <div className="panebar" ref={bar}>
      <div
        className="pane-resize" role="separator" aria-orientation="horizontal" aria-label="Resize the review pane" tabIndex={open ? 0 : -1}
        aria-valuenow={Math.round(paneHeight || current())} aria-valuemin={96} aria-valuemax={maxH()} data-testid="pane-resize"
        onDoubleClick={() => setLayout({ paneHeight: 0 })}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp') { e.preventDefault(); setLayout({ paneHeight: Math.min(maxH(), current() + 24) }); }
          if (e.key === 'ArrowDown') { e.preventDefault(); setLayout({ paneHeight: Math.max(96, current() - 24) }); }
        }}
        onPointerDown={(e) => {
          if (!open) return;
          e.preventDefault();
          const startY = e.clientY;
          const start = current();
          const move = (ev: PointerEvent) => setLayout({ paneHeight: Math.max(96, Math.min(maxH(), start + (startY - ev.clientY))) });
          const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
        }}
      />
      <span className="pane-title">Selection, edit and review</span>
      {/* The editing mode and the state of the edit in progress belong with the pane that shows the edit. */}
      {s && <ModeSwitch s={s} compact={width < 60} />}
      {s && <EditChipView s={s} compact={width < 60} />}
      <button type="button" className="tb quiet" aria-expanded={open} aria-controls="review-pane" onClick={() => setLayout({ inspectorOpen: !open })} data-testid="pane-toggle" title={open ? 'Collapse the review pane' : 'Show the review pane'} aria-label={open ? 'Collapse the review pane' : 'Show the review pane'}>
        <Icon name={open ? 'chevronDown' : 'chevronUp'} />
      </button>
    </div>
  );
}

function selectRow(cur: Session, row: number, col?: number): void {
  const rec = cur.summary.records[row];
  if (!rec) return;
  select(cur.caseId, rec.id, col ?? cur.sel?.col ?? 0);
  requestScroll(cur.caseId, 'reveal');
}
