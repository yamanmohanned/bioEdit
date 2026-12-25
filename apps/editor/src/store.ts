import { useSyncExternalStore } from 'react';
import type {
  AppError, AppInfo, BackupResult, BatchItem, BookmarkView, BulkPreviewView, CaseListItem, CaseSummary, CommitResult, ComparisonView, CopyPreview, CopyResult, ExportResult,
  HistoryEntry, ImportPreview, LaunchFiles, MarkStep, MarkWindow, MatchPage, OperationInput, OverviewData, PickOpenResult, PickSaveResult, PreviewResult, ProtectionView,
  Readout, ReviewItemView, MotifResultView, ProviderInfo, RowStep, ReviewDecisionResult, ScopeInput, SearchResult, SourceCheck, TraceOpenResult, ViewStateInput,
  FastqSaveResult, FastqTrimParams, FastqTrimReport, PairSaveResult, PairTrimReport,
  AnnotationPreview, FeatureDraft, FeatureList, GroupComposition, GroupSchemeView, RowMeasures, WorkspaceView,
} from '@seqstudio/contracts';
import { ApiError, api, bridge } from './api';
import { stepColumn } from './navigation';
import { TILE_COLS, TileCache } from './tiles';
import { sanitize } from './keymap';
import { TOUR_STEPS, advance } from './tour';
import type { Overrides } from './keymap';
import { displayName } from './alias';
import { buildTrack, coveringAt } from './feature-track';
import { copyText } from './clipboard';
import { symbolFor, type EditorMode } from './quick-logic';
import { blockRefusal, checkGapCount, defaultGapCount, uniformBlock, type BlockKind } from './block-logic';
import { MAX_PINNED_ROWS, afterRecordsChanged, livePins, sameRecordSet, togglePin, type SortOperation } from './rows-logic';
import { MAX_STORED_HIDDEN, buildRowView, identityRowView, liveHidden, type RowView } from './row-view';
import { applyFilter, neededMeasures, type FilterCriteria, type FilterOutcome, type FilterValues } from './row-filter';
import { buildGroupPaint, resolveGroups, toggledGroups, type GroupPaint } from './residue-groups';
import { restoredMode, restoredSearch, resumedCurrent, resumedOrder, savedMode, savedPanel, savedSearch, workspaceKey } from './session-resume';

export interface Settings {
  theme: 'light' | 'dark';
  zoom: number;
  density: 'comfortable' | 'compact';
  contrast: 'normal' | 'high';
  /** Colours of the symbols: the standard set, or one chosen to stay apart for colour-blind readers. */
  palette: 'standard' | 'color-blind';
  privacy: boolean;
  autoAdvance: boolean;
  textScale: number;
  /** Shortcuts the person changed, by command id. */
  keymap: Overrides;
}

const DEFAULT_SETTINGS: Settings = { theme: 'light', zoom: 1, density: 'comfortable', contrast: 'normal', palette: 'standard', privacy: false, autoAdvance: false, textScale: 1, keymap: {} };

export type EditMode = 'overwrite' | 'insert' | 'delete' | 'gaps' | 'slide' | 'rename' | 'renameRecords' | 'move' | 'paste' | 'insertBlock' | 'gapBlock' | 'closeBlock' | 'clearBlock' | 'fillBlock';
/** The edits that apply to several rows at once. They are always shown first, in every mode. */
export const BLOCK_MODES: readonly EditMode[] = ['insertBlock', 'gapBlock', 'closeBlock', 'clearBlock', 'fillBlock'];
/** The one place an unfinished edit applies to. It is fixed when the edit begins and never follows the selection. */
export interface DraftTarget {
  recordId: string;
  col: number;
  /** Inclusive end column. */
  colEnd: number;
  /** How many records from `recordId` on the edit covers, for an edit of a block of rows. Absent means one. */
  rows?: number;
}
export interface Draft {
  mode: EditMode;
  /** Where this edit applies. Moving the selection afterwards does not move the edit. */
  target: DraftTarget;
  text: string;
  /** insert / gaps / delete strategy for aligned rows */
  strategy: 'consume-gaps' | 'add-columns' | 'widen' | 'leave-gaps' | 'remove-columns' | '';
  count: number;
  header: string;
  delta: number;
}

export interface Selection {
  recordId: string;
  /** First column of the range (the smaller of anchor and focus). */
  col: number;
  /** Inclusive last column of the range; equals `col` for a single cell. */
  colEnd: number;
  /** The column the selection started from. It does not move while the range is extended or shrunk. */
  anchor: number;
  /** The moving end. Shift+arrow moves this; reversing direction shrinks the range back toward the anchor. */
  focus: number;
  /** Row index where a rectangular selection began, when it spans more than one row. `recordId` is then the moving (focus) row. */
  rowAnchor?: number;
}

export function rangeSelection(recordId: string, anchor: number, focus: number, rowAnchor?: number): Selection {
  return { recordId, col: Math.min(anchor, focus), colEnd: Math.max(anchor, focus), anchor, focus, ...(rowAnchor !== undefined ? { rowAnchor } : {}) };
}

/** First and last row index of the selection, inclusive. A single-row selection returns the same row twice. */
export function selectionRows(s: Pick<Session, 'sel' | 'summary'>): { first: number; last: number } | null {
  if (!s.sel) return null;
  const focus = s.summary.records.findIndex((r) => r.id === s.sel!.recordId);
  if (focus < 0) return null;
  const anchor = s.sel.rowAnchor ?? focus;
  return { first: Math.min(anchor, focus), last: Math.max(anchor, focus) };
}

export function isBlock(s: Pick<Session, 'sel' | 'summary'>): boolean {
  const r = selectionRows(s);
  return !!r && r.last > r.first;
}

export interface NavEntry {
  recordId: string | null;
  col: number | null;
  scrollLeft: number;
  scrollTop: number;
}

export interface Session {
  caseId: string;
  summary: CaseSummary;
  sel: Selection | null;
  scroll: { left: number; top: number };
  zoom: number;
  pinned: string[];
  /** Records hidden from the grid. They stay in the case and in every operation on it; only the view skips them. */
  hidden: string[];
  referenceId: string | null;
  dim: boolean;
  /**
   * Residue groups. The scheme the grid is tinted by (null for none) and the groups of it that are highlighted (null until the
   * scheme is known: every group). The schemes of the case's alphabet arrive once; an unknown name is dropped when they do.
   */
  groupScheme: string | null;
  groupsOn: string[] | null;
  groupDefs: GroupSchemeView[] | null;
  pinSource: boolean;
  compare: ComparisonView | null;
  overview: OverviewData | null;
  bookmarks: BookmarkView[];
  review: ReviewItemView[];
  history: HistoryEntry[] | null;
  readout: Readout | null;
  draft: Draft | null;
  preview: PreviewResult | null;
  error: AppError | null;
  nav: NavEntry[];
  status: string;
  diffColumns: Set<number> | null;
  tiles: TileCache;
  sourceTiles: TileCache;
  tick: number;
  reviewSel: string | null;
  focusRevision: string | null;
  /** One-shot request for the sequence view to move its scroll position. */
  scrollReq: { kind: 'reveal' | 'center' | 'exact'; left?: number; top?: number; n: number } | null;
  /** Unique per opened tab. A closed and reopened case gets a new one, so answers meant for the old tab are discarded. */
  generation: number;
  /** Find, replace and delete. Each tab has its own query, hits, preview and busy state. */
  search: SearchState;
  /** Deletion marks near the viewport, and whether they are drawn. */
  marks: MarkWindow | null;
  showMarks: boolean;
  /** The feature track above the grid, and the annotation it was drawn from (only used while it is shown). */
  showFeatures: boolean;
  featureList: FeatureList | null;
  markFocus: string | null;
  protections: ProtectionView[];
  /** What typing does. Every tab starts in Navigate, also after a restart. */
  mode: EditorMode;
  /** Quick edits written or waiting to be written. */
  quickBusy: number;
  /** True once a change was written in this tab; drives the edit state chip. */
  changed: boolean;
}

export type SearchTarget = 'exact' | 'ungapped' | 'names' | 'motif';
export type SearchScopeKind = 'selection' | 'record' | 'records' | 'file';
export interface SearchState {
  target: SearchTarget;
  query: string;
  replacement: string;
  caseSensitive: boolean;
  scope: SearchScopeKind;
  /** The range captured when "Selection" was chosen, so later selection changes do not silently change the search. */
  scopeSelection: { recordId: string; start: number; end: number } | null;
  scopeRecords: string[];
  action: 'replace' | 'delete';
  busy: boolean;
  error: AppError | null;
  /** Revision the results below were computed for. Results of another revision are stale and cannot be used to navigate. */
  revision: string | null;
  exact: MatchPage | null;
  ungapped: SearchResult | null;
  /** Motif search: its hits are also kept in `ungapped`, so highlighting and stepping work the same way. */
  motif: MotifResultView | null;
  bothStrands: boolean;
  ambiguity: 'certain' | 'possible';
  /** Index of the current match among the loaded ones. */
  current: number;
  /** Matches the person unchecked, as `recordId:start`. */
  excluded: string[];
  bulk: BulkPreviewView | null;
  /** What an unaligned copy would contain, shown before the copy is made. */
  copy: CopyPreview | null;
  acknowledged: string[];
  /** Increases with every request; only the answer to the newest one is used. */
  requestGen: number;
}

export function freshSearch(): SearchState {
  return {
    target: 'exact', query: '', replacement: '', caseSensitive: true, scope: 'file', scopeSelection: null, scopeRecords: [], action: 'replace',
    busy: false, error: null, revision: null, exact: null, ungapped: null, motif: null, bothStrands: false, ambiguity: 'certain', current: 0, excluded: [], bulk: null, copy: null, acknowledged: [], requestGen: 0,
  };
}

export type Panel = null | 'projects' | 'workflow' | 'report' | 'history' | 'search' | 'switcher' | 'goto' | 'rename-case' | 'commands' | 'text' | 'review' | 'bookmarks' | 'features' | 'help' | 'checks' | 'about' | 'analysis' | 'sort' | 'filter' | 'groups' | 'export-fastq' | 'remove-records' | 'quality-trim' | 'quality-remove' | 'case-trace' | 'bioedit-map';

export type OverviewKey = 'changes' | 'pending' | 'deferred' | 'accepted' | 'modified' | 'reversed' | 'bookmarks';
export const OVERVIEW_KEYS: { key: OverviewKey; label: string }[] = [
  { key: 'changes', label: 'Changes' }, { key: 'pending', label: 'To review' }, { key: 'deferred', label: 'Decide later' },
  { key: 'accepted', label: 'Accepted' }, { key: 'modified', label: 'Modified' }, { key: 'reversed', label: 'Reversed' }, { key: 'bookmarks', label: 'Bookmarks' },
];

export interface TraceView {
  files: { grantId: string; name: string }[];
  index: number;
  loaded: Record<string, { result: TraceOpenResult | null; error: AppError | null }>;
  busy: boolean;
  /** The trimming form of each FASTQ file: its settings, what trimming would do, and what was written. */
  trims?: Record<string, TrimUi>;
}

export interface TrimUi {
  params: FastqTrimParams;
  report: FastqTrimReport | null;
  /** The settings the report was made with; a report is only offered for saving while the settings still equal them. */
  reportParams: FastqTrimParams | null;
  busy: boolean;
  error: AppError | null;
  saved: FastqSaveResult | null;
  /** The case that the trimmed reads were opened as, in words. */
  note: string | null;
  /** The other file of a pair (the second reads), chosen from the files that are open; null trims this file alone. */
  mate: string | null;
  /** What trimming would do to the pair, and what was written; used instead of `report` and `saved` while a mate is chosen. */
  pair: PairTrimReport | null;
  pairSaved: PairSaveResult | null;
}
const NEW_TRIM = (): TrimUi => ({ params: DEFAULT_TRIM, report: null, reportParams: null, busy: false, error: null, saved: null, note: null, mate: null, pair: null, pairSaved: null });

export const DEFAULT_TRIM: FastqTrimParams = { cut5: 0, cut3: 20, window: null, minLength: 30, maxN: null };
const sameParams = (a: FastqTrimParams | null, b: FastqTrimParams): boolean => a !== null && JSON.stringify(a) === JSON.stringify(b);
export const trimIsCurrent = (u: TrimUi): boolean => (u.mate !== null ? u.pair !== null : u.report !== null) && sameParams(u.reportParams, u.params);

export interface Toast { id: number; kind: 'info' | 'error'; message: string; action?: string }

/** A tab that is being closed while it holds an unfinished edit; the person chooses what happens to the draft. */
export interface Closing { caseId: string; busy: boolean; error: AppError | null }

export interface JobView { jobId: string; label: string; done: number; total: number; stopping: boolean; startedAt: number }

export interface State {
  /** The guided tour, when one is running: its case, current step and the revision the step began at. */
  tour: { caseId: string; step: number; base: string } | null;
  info: AppInfo | null;
  cases: CaseListItem[];
  tabs: string[];
  active: string | null;
  sessions: Record<string, Session>;
  settings: Settings;
  panel: Panel;
  importing: { previews: ImportPreview[]; index: number; aligned: boolean; alphabet: 'dna' | 'rna' | 'protein' | 'unknown'; busy: boolean; error: AppError | null } | null;
  batch: BatchItem[] | null;
  batchRunning: boolean;
  batchAlphabet: 'dna' | 'rna' | 'protein' | 'unknown';
  /** The panel was opened from the guided workflow, which comes back when it closes. */
  workflowReturn: boolean;
  exporting: { result: ExportResult | null; error: AppError | null; busy: boolean; kind: string } | null;
  providers: ProviderInfo[];
  toasts: Toast[];
  focusMode: boolean;
  overviewFilter: Record<OverviewKey, boolean>;
  inspectorOpen: boolean;
  gutterWidth: number;
  /** The second view of the grid: open or not, whether columns scroll together with the first view, which view has the keyboard, and the share of the height it takes. */
  split: SplitState;
  /** Height of the review pane in CSS pixels, and the width of the docked side panel. Both are resizable. */
  paneHeight: number;
  dockWidth: number;
  /** Tabs the person pinned. Pinned tabs stay at the left and have no close button. */
  pinnedTabs: string[];
  closing: Closing | null;
  /** Which part of the Find and replace panel to bring into view when it opens. */
  panelFocus: 'find' | 'replace' | 'gaps' | 'protect' | null;
  loading: boolean;
  /** Long tasks of this window that are running, by job id. They report progress and can be stopped. */
  jobs: Record<string, JobView>;
  fatal: AppError | null;
  /** Sequencing traces and FASTQ files opened for viewing. Read-only: no case is created and the files are never written. */
  trace: TraceView | null;
  /** An annotation file chosen to be attached to a case, with the ties between its sequence names and the case's records. */
  attach: { caseId: string; preview: AnnotationPreview; choices: Record<string, string | null>; busy: boolean; error: AppError | null } | null;
  /** Counts attachments made and removed, so the feature list is read again. */
  annotationTick: number;
  /** The feature the form is open for: a new one (ref null, columns from the selection) or one that exists. */
  featureEdit: FeatureSeed | null;
}

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem('sstudio.settings');
    if (raw) {
      const loaded = JSON.parse(raw) as Partial<Settings>;
      return { ...DEFAULT_SETTINGS, ...loaded, keymap: sanitize(loaded.keymap) };
    }
  } catch {
    /* defaults */
  }
  return DEFAULT_SETTINGS;
}

class Store {
  state: State = {
    tour: null, info: null, cases: [], tabs: [], active: null, sessions: {}, settings: loadSettings(), panel: null, importing: null, batch: null, batchRunning: false, batchAlphabet: 'unknown',
    workflowReturn: false, exporting: null, providers: [], toasts: [],
    focusMode: false, overviewFilter: { changes: true, pending: true, deferred: true, accepted: true, modified: true, reversed: true, bookmarks: true }, inspectorOpen: true, gutterWidth: 184, split: { open: false, sync: true, focus: 'main', frac: 0.4 },
    paneHeight: 0, dockWidth: 0, pinnedTabs: [], closing: null, panelFocus: null, loading: false, jobs: {}, fatal: null, trace: null, attach: null, annotationTick: 0, featureEdit: null,
  };
  private listeners = new Set<() => void>();
  private toastId = 1;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): State => this.state;
  set(patch: Partial<State>): void {
    this.state = { ...this.state, ...patch };
    this.emit();
  }
  emit(): void {
    for (const l of this.listeners) l();
  }
  /** Update one session immutably. */
  patchSession(caseId: string, patch: Partial<Session>): void {
    const s = this.state.sessions[caseId];
    if (!s) return;
    this.state = { ...this.state, sessions: { ...this.state.sessions, [caseId]: { ...s, ...revealSelected(s, patch) } } };
    this.emit();
  }
  /**
   * Routine notices (kind "info") appear in the status bar and fade after a while. Errors stay in the notice banner until the
   * person dismisses them, so a failure is never missed because it was looking elsewhere. Neither covers the sequence.
   */
  toast(kind: Toast['kind'], message: string, action?: string): void {
    if (kind === 'error' && this.state.toasts.some((t) => t.kind === 'error' && t.message === message)) return;
    const id = this.toastId++;
    const errors = this.state.toasts.filter((t) => t.kind === 'error').slice(kind === 'error' ? -3 : -4);
    const next: Toast = { id, kind, message, ...(action ? { action } : {}) };
    this.state = { ...this.state, toasts: [...errors, next] };
    this.emit();
    if (kind === 'info') {
      setTimeout(() => {
        this.state = { ...this.state, toasts: this.state.toasts.filter((t) => t.id !== id) };
        this.emit();
      }, 6000);
    }
  }
  dismiss(id: number): void {
    this.state = { ...this.state, toasts: this.state.toasts.filter((t) => t.id !== id) };
    this.emit();
  }
}

export const store = new Store();
store.state = { ...store.state, ...loadLayout() };

export function useStore<T>(selector: (s: State) => T): T {
  return useSyncExternalStore(store.subscribe, () => selector(store.getSnapshot()));
}

export function activeSession(s: State): Session | null {
  return s.active ? (s.sessions[s.active] ?? null) : null;
}

export function errorOf(e: unknown): AppError {
  if (e instanceof ApiError) return e.error;
  return { code: 'INTERNAL', message: 'Something went wrong. Nothing was changed.' };
}

// ---------------------------------------------------------------- settings

export function applySettingsToDocument(s: Settings): void {
  const root = document.documentElement;
  root.dataset.theme = s.theme;
  root.dataset.contrast = s.contrast;
  root.dataset.palette = s.palette;
  root.style.setProperty('--ts', String(s.textScale));
  root.style.setProperty('--ruler-h', `${Math.round(26 * s.textScale)}px`);
  root.style.setProperty('--rem', `${14 * s.textScale}px`);
}

export function updateSettings(patch: Partial<Settings>): void {
  const settings = { ...store.state.settings, ...patch };
  applySettingsToDocument(settings);
  try {
    localStorage.setItem('sstudio.settings', JSON.stringify(settings));
  } catch {
    /* preferences are optional */
  }
  store.set({ settings });
}

// ---------------------------------------------------------------- startup

export async function init(): Promise<void> {
  applySettingsToDocument(store.state.settings);
  try {
    const info = await api<AppInfo>('app.info');
    store.set({ info });
    await refreshCases();
    bridge().onFlush?.(async () => {
      for (const id of store.state.tabs) await persistView(id);
      await saveWorkspace();
    });
    bridge().onEvent((e) => {
      if (e.channel === 'launch.files') void openLaunchFiles();
      if (e.channel === 'job.progress') {
        const j = store.state.jobs[e.jobId];
        if (j && !j.stopping) store.set({ jobs: { ...store.state.jobs, [e.jobId]: { ...j, label: e.label, done: e.done, total: Math.max(1, e.total) } } });
      }
      if (e.channel === 'case.changed') {
        const s = store.state.sessions[e.caseId];
        // This window's own commit, undo or restore announces itself too. It is already being applied, so it is not "another window".
        if (s && !ownWrites.get(e.caseId) && s.summary.revision !== e.revision) void externalChange(e.caseId);
      }
    });
    await resumeWorkspace(info.resumeOnStart);
    watchWorkspace();
    await openLaunchFiles();
  } catch (e) {
    store.set({ fatal: errorOf(e) });
  }
}

// ---------------------------------------------------------------- the session between runs

/**
 * Reopen the tabs of the last session: the same tabs in the same order, the same one active, the same ones pinned and the same side panel
 * open. Each tab comes back with its own view, search, draft, review items and runs (those are kept with the case). A tab that cannot be
 * opened is left out and named; the others open. A session that cannot be read is no session, and the program starts at the list of cases.
 */
async function resumeWorkspace(enabled: boolean): Promise<void> {
  if (!enabled) return;
  let w: WorkspaceView;
  try {
    w = await api<WorkspaceView>('workspace.load');
  } catch {
    return;
  }
  const ids = w.tabs.map((t) => t.caseId);
  const first = w.active && ids.includes(w.active) ? w.active : ids[0];
  if (first) await openCase(first, true);
  for (const id of ids) if (id !== first) await openCase(id, false);
  const opened = new Set(Object.keys(store.state.sessions));
  store.set({ tabs: resumedOrder(ids, opened, store.state.tabs), pinnedTabs: w.pinned.filter((p) => opened.has(p)) });
  if (w.panel && first && store.state.active === first && opened.has(first)) store.set({ panel: w.panel });
  const failed = w.tabs.filter((t) => !opened.has(t.caseId)).map((t) => `“${displayName(t.alias)}” could not be opened.`);
  const left = [...new Set([...w.dropped.map((d) => d.reason), ...failed])];
  if (left.length > 0) {
    store.toast('error', `Some tabs of the last session were not reopened. ${left.join(' ')}`, 'The cases themselves are not changed. Open them from the list of cases.');
  }
}

/** What the window last had saved. Null until the tabs of the last session are back, so a half-restored window is never written over it. */
let workspaceSaved: string | null = null;
let workspaceTimer: ReturnType<typeof setTimeout> | null = null;

/** From now on, a change of tabs, pins, the active tab or the side panel is kept shortly after it happens, so a killed program resumes too. */
function watchWorkspace(): void {
  workspaceSaved = workspaceKey(store.state);
  store.subscribe(() => {
    if (workspaceKey(store.state) === workspaceSaved) return;
    if (workspaceTimer) clearTimeout(workspaceTimer);
    workspaceTimer = setTimeout(() => { workspaceTimer = null; void saveWorkspace(); }, 250);
  });
}

/** Keep the tabs now. Resolves to false when the save failed. */
export async function saveWorkspace(): Promise<boolean> {
  if (workspaceSaved === null) return true;
  if (workspaceTimer) { clearTimeout(workspaceTimer); workspaceTimer = null; }
  const key = workspaceKey(store.state);
  if (key === workspaceSaved) return true;
  const { tabs, pinnedTabs, active, panel } = store.state;
  const kept = tabs.slice(0, 60);
  try {
    await api('workspace.save', { tabs: kept, pinned: pinnedTabs.filter((p) => kept.includes(p)), active: active && kept.includes(active) ? active : null, panel: savedPanel(panel) });
    workspaceSaved = key;
    return true;
  } catch (e) {
    console.error('workspace.save failed', e instanceof ApiError ? e.error.code : 'unknown');
    return false;
  }
}

/**
 * Run a long task with a name the application layer can report progress under and stop. The task is shown (with a Stop button)
 * while it runs. A stopped task ends as a CANCELLED error, which callers show as a plain note, not as a failure.
 */
export async function runJob<T>(label: string, task: (jobId: string) => Promise<T>): Promise<T> {
  const jobId = `j-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  store.set({ jobs: { ...store.state.jobs, [jobId]: { jobId, label, done: 0, total: 1, stopping: false, startedAt: Date.now() } } });
  try {
    return await task(jobId);
  } finally {
    const { [jobId]: _gone, ...rest } = store.state.jobs;
    store.set({ jobs: rest });
  }
}

/** Ask a running task to stop. It ends at its next step with nothing written; the strip says so until it has. */
export async function stopJob(jobId: string): Promise<void> {
  const j = store.state.jobs[jobId];
  if (!j || j.stopping) return;
  store.set({ jobs: { ...store.state.jobs, [jobId]: { ...j, stopping: true, label: 'Stopping…' } } });
  try { await api('job.cancel', { jobId }); } catch { /* the task may already be over */ }
}

/** True for the error a stopped task ends with. */
export function wasStopped(e: unknown): boolean {
  return errorOf(e).code === 'CANCELLED';
}

/** Files the program was started with arrive as an ordinary import preview, never as a silent open. */
export async function openLaunchFiles(): Promise<void> {
  try {
    const r = await api<LaunchFiles>('files.takeLaunch');
    if (r.grants.length) await previewGrants(r.grants.map((g) => g.grantId), r.grants.map((g) => g.name));
  } catch (e) {
    store.toast('error', errorOf(e).message, errorOf(e).action);
  }
}

export async function refreshCases(): Promise<void> {
  store.set({ cases: await api<CaseListItem[]>('cases.list') });
}

/** Cases with a write of this window in flight. Their change announcement is this window's own. */
const ownWrites = new Map<string, number>();
export function ownWrite<T>(caseId: string, fn: () => Promise<T>): Promise<T> {
  ownWrites.set(caseId, (ownWrites.get(caseId) ?? 0) + 1);
  return fn().finally(() => {
    const n = (ownWrites.get(caseId) ?? 1) - 1;
    if (n <= 0) ownWrites.delete(caseId); else ownWrites.set(caseId, n);
  });
}

async function externalChange(caseId: string): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return;
  // Another window changed the case. Reload the summary, keep the draft, and say so.
  const summary = await api<CaseSummary>('cases.open', { caseId });
  s.tiles.reset();
  s.sourceTiles.reset();
  store.patchSession(caseId, { summary, status: 'Updated from another window', preview: null });
  void refreshSide(caseId);
}

// ---------------------------------------------------------------- opening files

export async function pickAndPreview(): Promise<void> {
  try {
    const r = await api<PickOpenResult>('files.pickOpen', { multiple: true });
    if (r.cancelled) return;
    await previewGrants(r.grants.map((g) => g.grantId), r.grants.map((g) => g.name));
  } catch (e) {
    store.toast('error', errorOf(e).message, errorOf(e).action);
  }
}

/** Choose a GFF3 file and show how its sequence names would be tied to this case's records. Nothing is attached until it is confirmed. */
export async function pickAnnotation(caseId: string): Promise<void> {
  try {
    const r = await api<PickOpenResult>('files.pickOpen', { multiple: false });
    if (r.cancelled || !r.grants[0]) return;
    const preview = await api<AnnotationPreview>('annotation.preview', { caseId, grantId: r.grants[0].grantId });
    store.set({ attach: { caseId, preview, choices: {}, busy: false, error: null } });
  } catch (e) {
    store.toast('error', errorOf(e).message, errorOf(e).action);
  }
}

export async function chooseAnnotationRecord(seqid: string, recordId: string | null): Promise<void> {
  const a = store.state.attach;
  if (!a) return;
  const choices = { ...a.choices, [seqid]: recordId };
  store.set({ attach: { ...a, choices, busy: true, error: null } });
  try {
    const preview = await api<AnnotationPreview>('annotation.check', { caseId: a.caseId, previewId: a.preview.previewId, choices });
    const cur = store.state.attach;
    if (cur) store.set({ attach: { ...cur, preview, choices, busy: false } });
  } catch (e) {
    const cur = store.state.attach;
    if (cur) store.set({ attach: { ...cur, busy: false, error: errorOf(e) } });
  }
}

export async function commitAnnotation(): Promise<void> {
  const a = store.state.attach;
  if (!a || a.busy) return;
  store.set({ attach: { ...a, busy: true, error: null } });
  try {
    const r = await api<{ annotationId: string; sequences: number; features: number }>('annotation.attach', { caseId: a.caseId, previewId: a.preview.previewId, choices: a.choices });
    store.set({ attach: null, annotationTick: store.state.annotationTick + 1 });
    store.toast('info', `Attached ${a.preview.fileName}: ${r.features} annotation line${r.features === 1 ? '' : 's'} on ${r.sequences} sequence${r.sequences === 1 ? '' : 's'}.`);
  } catch (e) {
    const cur = store.state.attach;
    if (cur) store.set({ attach: { ...cur, busy: false, error: errorOf(e) } });
  }
}

export async function removeAnnotation(caseId: string, annotationId: string): Promise<void> {
  try {
    await api('annotation.remove', { caseId, annotationId });
    store.set({ annotationTick: store.state.annotationTick + 1 });
    store.toast('info', 'The annotation was detached from this case. Its stored copy of the file is kept.');
  } catch (e) {
    store.toast('error', errorOf(e).message, errorOf(e).action);
  }
}

/** Sequencing traces and read files are viewed, not imported as cases. */
const TRACE_FILE = /\.(ab1|abi|scf)$|\.(fastq|fq)(\.gz)?$/i;
export const isTraceName = (name: string): boolean => TRACE_FILE.test(name);

export async function openTraceFiles(files: { grantId: string; name: string }[]): Promise<void> {
  if (files.length === 0) return;
  store.set({ trace: { files, index: 0, loaded: {}, busy: false } });
  await loadTrace(0);
}

export async function loadTrace(index: number, encoding?: 'phred33' | 'phred64'): Promise<void> {
  const t = store.state.trace;
  const f = t?.files[index];
  if (!t || !f) return;
  store.set({ trace: { ...t, index, busy: true } });
  let entry: TraceView['loaded'][string];
  try {
    const result = await api<TraceOpenResult>('trace.open', encoding ? { grantId: f.grantId, encoding } : { grantId: f.grantId });
    entry = { result, error: null };
  } catch (e) {
    // A refused encoding change keeps the reads that are already on screen, so the person can see the reason and choose again.
    entry = { result: encoding ? t.loaded[f.grantId]?.result ?? null : null, error: errorOf(e) };
  }
  const now = store.state.trace;
  if (!now) return;
  store.set({ trace: { ...now, index: now.files[now.index]?.grantId === f.grantId ? index : now.index, busy: false, loaded: { ...now.loaded, [f.grantId]: entry } } });
}

function currentFastq(): { grantId: string; encoding: 'phred33' | 'phred64'; ui: TrimUi } | null {
  const t = store.state.trace;
  const f = t?.files[t.index];
  const r = f && t ? t.loaded[f.grantId]?.result : null;
  if (!t || !f || !r || r.kind !== 'fastq') return null;
  return { grantId: f.grantId, encoding: r.encoding, ui: t.trims?.[f.grantId] ?? NEW_TRIM() };
}
function putTrim(grantId: string, change: Partial<TrimUi>): void {
  const t = store.state.trace;
  if (!t) return;
  const cur = t.trims?.[grantId] ?? NEW_TRIM();
  store.set({ trace: { ...t, trims: { ...(t.trims ?? {}), [grantId]: { ...cur, ...change } } } });
}

export function setTrimParams(params: FastqTrimParams): void {
  const c = currentFastq();
  if (c) putTrim(c.grantId, { params, saved: null, pairSaved: null, note: null });
}

/** Choose the other file of a pair (the second reads), or none. What was shown for the earlier choice is dropped. */
export function setTrimMate(mate: string | null): void {
  const c = currentFastq();
  if (c) putTrim(c.grantId, { mate, report: null, pair: null, reportParams: null, saved: null, pairSaved: null, error: null, note: null });
}

/** Ask what trimming would do. Nothing is written. */
export async function previewTrim(): Promise<void> {
  const c = currentFastq();
  if (!c) return;
  const params = c.ui.params;
  const mate = c.ui.mate;
  putTrim(c.grantId, { busy: true, error: null, saved: null, pairSaved: null, note: null });
  try {
    if (mate) {
      const pair = await api<PairTrimReport>('trace.pairTrim', { grantId: c.grantId, mateGrantId: mate, encoding: c.encoding, params });
      putTrim(c.grantId, { busy: false, pair, report: null, reportParams: params });
    } else {
      const report = await api<FastqTrimReport>('trace.fastqTrim', { grantId: c.grantId, encoding: c.encoding, params });
      putTrim(c.grantId, { busy: false, report, pair: null, reportParams: params });
    }
  } catch (e) {
    putTrim(c.grantId, { busy: false, error: errorOf(e), report: null, pair: null, reportParams: null });
  }
}

const fastqStem = (name: string): string => name.replace(/(\.(fastq|fq))?\.gz$/i, '').replace(/\.(fastq|fq)$/i, '');

/** Write the trimmed reads to a new FASTQ file chosen by the person; for a pair, two files, one for each side. */
export async function saveTrimmed(): Promise<void> {
  const c = currentFastq();
  if (!c || !trimIsCurrent(c.ui)) return;
  const t = store.state.trace;
  const name = t?.files[t.index]?.name ?? 'reads.fastq';
  const gz = /\.gz$/i.test(name);
  const stem = fastqStem(name);
  const mate = c.ui.mate;
  putTrim(c.grantId, { busy: true, error: null, saved: null, pairSaved: null, note: null });
  try {
    const picked = await api<PickSaveResult>('files.pickSave', { suggestedName: `${stem}.trimmed.fastq${gz ? '.gz' : ''}`, kind: 'fastq' });
    if (picked.cancelled) { putTrim(c.grantId, { busy: false }); return; }
    if (mate) {
      const mateName = t?.files.find((f) => f.grantId === mate)?.name ?? 'reads2.fastq';
      const mgz = /\.gz$/i.test(mateName);
      const second = await api<PickSaveResult>('files.pickSave', { suggestedName: `${fastqStem(mateName)}.trimmed.fastq${mgz ? '.gz' : ''}`, kind: 'fastq' });
      if (second.cancelled) { putTrim(c.grantId, { busy: false }); return; }
      const pairSaved = await api<PairSaveResult>('trace.pairSave', { grantId: c.grantId, mateGrantId: mate, saveGrantId: picked.grant.grantId, mateSaveGrantId: second.grant.grantId, encoding: c.encoding, params: c.ui.params });
      putTrim(c.grantId, { busy: false, pairSaved });
      return;
    }
    const saved = await api<FastqSaveResult>('trace.fastqSave', { grantId: c.grantId, saveGrantId: picked.grant.grantId, encoding: c.encoding, params: c.ui.params });
    putTrim(c.grantId, { busy: false, saved });
  } catch (e) {
    putTrim(c.grantId, { busy: false, error: errorOf(e) });
  }
}

/** Offer the trimmed reads as a new case: the usual import preview opens, and nothing is stored until it is confirmed. */
export async function trimToCase(): Promise<void> {
  const c = currentFastq();
  if (!c || !trimIsCurrent(c.ui) || c.ui.mate) return;
  putTrim(c.grantId, { busy: true, error: null, saved: null, note: null });
  try {
    const p = await api<ImportPreview>('trace.fastqCase', { grantId: c.grantId, encoding: c.encoding, params: c.ui.params });
    putTrim(c.grantId, { busy: false, note: 'The trimmed reads are shown as a new case to confirm. The case keeps the quality the instrument measured next to each base; a base you change or add later has no measured quality.' });
    store.set({ trace: null, importing: { previews: [p], index: 0, aligned: false, alphabet: p.detection.unambiguous ? p.suggested.alphabet : 'dna', busy: false, error: null } });
  } catch (e) {
    putTrim(c.grantId, { busy: false, error: errorOf(e) });
  }
}

export function closeTraceView(): void {
  store.set({ trace: null });
}

export async function previewGrants(grantIds: string[], names?: string[]): Promise<void> {
  if (names) {
    const traces = grantIds.map((grantId, i) => ({ grantId, name: names[i] ?? 'file' })).filter((f) => isTraceName(f.name));
    if (traces.length > 0) {
      const rest = grantIds.filter((id) => !traces.some((t) => t.grantId === id));
      await openTraceFiles(traces);
      if (rest.length === 0) return;
      grantIds = rest;
    }
  }
  if (grantIds.length > 1) {
    store.set({ loading: true });
    try {
      const items = await runJob('Checking the files', (jobId) => api<BatchItem[]>('import.batch', { grantIds, commit: false, assumeAlphabet: store.state.batchAlphabet, jobId }));
      store.set({ batch: items, loading: false });
    } catch (e) {
      store.set({ loading: false });
      store.toast('error', errorOf(e).message, errorOf(e).action);
    }
    return;
  }
  store.set({ loading: true });
  try {
    const p = await runJob('Reading the file', (jobId) => api<ImportPreview>('import.preview', { grantId: grantIds[0], jobId }));
    store.set({ loading: false, importing: { previews: [p], index: 0, aligned: p.suggested.aligned, alphabet: p.detection.unambiguous ? p.suggested.alphabet : 'unknown', busy: false, error: null } });
  } catch (e) {
    store.set({ loading: false });
    if (wasStopped(e)) store.toast('info', 'Stopped. The file was not opened and nothing was changed.');
    else store.toast('error', errorOf(e).message, errorOf(e).action);
  }
}

let batchStop = false;
/** Ask the running batch to stop before the next file. The file being written is finished, never cut in half. */
export function stopBatch(): void {
  batchStop = true;
}

/**
 * Create the ready files one at a time. Each file is its own atomic request, so a damaged or failing file cannot
 * affect another case, and stopping leaves an exact list: opened, failed, and the files that were not processed.
 */
export async function openBatch(): Promise<void> {
  const start = store.state.batch;
  if (!start || store.state.batchRunning) return;
  batchStop = false;
  store.set({ batchRunning: true });
  let list = start;
  const openedIds: string[] = [];
  const put = (i: number, item: BatchItem) => { list = list.map((x, k) => (k === i ? item : x)); store.set({ batch: list }); };
  try {
    for (let i = 0; i < list.length; i++) {
      const cur = list[i] as BatchItem;
      if (cur.status === 'duplicate' && cur.caseId) {
        // A file identical to a stored case brings that case to a tab: the one already open is reused, never opened twice.
        if (batchStop) { put(i, { ...cur, status: 'skipped', message: 'Not processed: you stopped the batch.' }); continue; }
        const wasOpen = !!store.state.sessions[cur.caseId];
        await openCase(cur.caseId, false);
        if (store.state.sessions[cur.caseId]) {
          if (!openedIds.includes(cur.caseId)) openedIds.push(cur.caseId);
          put(i, { ...cur, message: wasOpen ? 'Identical to a case that is already open; that tab was reused.' : 'Identical to a stored case; that case was opened in a tab.' });
        } else {
          put(i, { ...cur, status: 'failed', message: 'The matching case could not be opened. Find it in the recent list.' });
        }
        continue;
      }
      if (cur.status !== 'ready') continue;
      if (batchStop) { put(i, { ...cur, status: 'skipped', message: 'Not processed: you stopped the batch.' }); continue; }
      try {
        const [one] = await api<BatchItem[]>('import.batch', { grantIds: [cur.grantId], commit: true, assumeAlphabet: store.state.batchAlphabet });
        if (!one) {
          put(i, { ...cur, status: 'failed', message: 'No answer for this file.' });
        } else if ((one.status === 'opened' || one.status === 'duplicate') && one.caseId) {
          // Each created case gets its own tab. A case that is already open in a tab is reused, never opened twice.
          const wasOpen = !!store.state.sessions[one.caseId];
          await openCase(one.caseId, false);
          if (store.state.sessions[one.caseId]) {
            if (!openedIds.includes(one.caseId)) openedIds.push(one.caseId);
            put(i, one.status === 'opened'
              ? { ...one, message: 'Opened in its own tab.' }
              : { ...one, message: wasOpen ? 'Identical to a case that is already open; that tab was reused.' : 'Identical to a stored case; that case was opened.' });
          } else {
            put(i, { ...one, status: 'failed', message: 'The case was created but could not be opened. Find it in the recent list.' });
          }
        } else {
          put(i, one);
        }
      } catch (e) {
        put(i, { ...cur, status: 'failed', message: errorOf(e).message });
      }
    }
    await refreshCases();
    const first = openedIds[0];
    if (first) switchTab(first);
    const n = (k: BatchItem['status']) => list.filter((x) => x.status === k).length;
    store.toast(n('failed') > 0 ? 'error' : 'info', `${n('opened')} opened in tabs, ${n('skipped')} skipped, ${n('failed')} failed, ${n('duplicate')} already stored.`);
  } finally {
    store.set({ batchRunning: false });
  }
}

export async function revalidateImport(aligned: boolean, alphabet: 'dna' | 'rna' | 'protein' | 'unknown', alignment?: number): Promise<void> {
  const imp = store.state.importing;
  if (!imp) return;
  const cur = imp.previews[imp.index];
  if (!cur) return;
  try {
    const p = await api<ImportPreview>('import.revalidate', { previewId: cur.previewId, aligned, alphabet, ...(alignment !== undefined ? { alignment } : {}) });
    store.set({ importing: { ...imp, previews: [p], aligned, alphabet, error: null } });
  } catch (e) {
    store.set({ importing: { ...imp, aligned, alphabet, error: errorOf(e) } });
  }
}

export async function commitImport(): Promise<void> {
  const imp = store.state.importing;
  if (!imp) return;
  const p = imp.previews[imp.index];
  if (!p) return;
  store.set({ importing: { ...imp, busy: true } });
  try {
    const { caseId } = await api<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: imp.aligned, alphabet: imp.alphabet, ...(p.alignment !== undefined ? { alignment: p.alignment } : {}) });
    store.set({ importing: null });
    await refreshCases();
    await openCase(caseId);
  } catch (e) {
    store.set({ importing: { ...imp, busy: false, error: errorOf(e) } });
  }
}

export async function openExisting(caseId: string): Promise<void> {
  store.set({ importing: null });
  await openCase(caseId);
}

// ---------------------------------------------------------------- sessions

const DEFAULT_VIEW: ViewStateInput = { recordId: null, column: null, scrollRow: 0, scrollColumn: 0, zoom: 1, pinnedRecordIds: [], hiddenRecordIds: [] };

function makeSession(summary: CaseSummary): Session {
  const caseId = summary.caseId;
  const rows = () => store.state.sessions[caseId]?.summary.records.length ?? summary.records.length;
  const cols = () => store.state.sessions[caseId]?.summary.width ?? summary.width;
  const bump = () => {
    const s = store.state.sessions[caseId];
    if (s) store.patchSession(caseId, { tick: s.tick + 1 });
  };
  const fetchTiles = (revision: () => string) => async (rs: number, re: number, cs: number, ce: number) => {
    const w = await api<{ rows: string[] }>('case.window', { caseId, revision: revision(), rowStart: rs, rowEnd: re, colStart: cs, colEnd: ce });
    return w.rows;
  };
  const view = summary.view ?? DEFAULT_VIEW;
  const sel: Selection | null = view.recordId && view.column != null && summary.records.some((r) => r.id === view.recordId)
    ? rangeSelection(view.recordId, Math.min(view.column, summary.width - 1), Math.min(view.columnEnd ?? view.column, summary.width - 1))
    : null;
  // An unfinished edit from the last visit comes back as a draft only (never applied) and only where it still has a target.
  const recovered: Draft | null = sel && view.draft
    ? { ...view.draft, target: view.draft.target && summary.records.some((r) => r.id === view.draft!.target!.recordId) ? { ...view.draft.target } : { recordId: sel.recordId, col: sel.col, colEnd: sel.colEnd } }
    : null;
  return {
    caseId, summary, sel, scroll: { left: 0, top: 0 }, zoom: view.zoom, pinned: view.pinnedRecordIds,
    // The selected record is never hidden, so a stored view that disagrees with itself shows the record rather than hiding it.
    hidden: liveHidden(view.hiddenRecordIds ?? [], new Set(summary.records.map((r) => r.id))).filter((id) => id !== sel?.recordId),
    referenceId: view.referenceId ?? null,
    dim: view.dimMatching ?? false, groupScheme: view.residueScheme ?? null, groupsOn: view.residueGroups ?? null, groupDefs: null, pinSource: false, compare: null, overview: null, bookmarks: [], review: [], history: null, readout: null,
    draft: recovered, preview: null, error: null, nav: [],
    status: recovered ? 'Unfinished edit recovered' : summary.saveStatus === 'saved-locally' ? 'Saved locally' : 'Save failed',
    diffColumns: null,
    tiles: new TileCache(fetchTiles(() => store.state.sessions[caseId]?.summary.revision ?? summary.revision), bump, rows, cols, 400, () => store.state.sessions[caseId]?.summary.revision ?? summary.revision),
    sourceTiles: new TileCache(fetchTiles(() => store.state.sessions[caseId]?.summary.sourceRevision ?? summary.sourceRevision), bump, rows, cols, 400, () => store.state.sessions[caseId]?.summary.sourceRevision ?? summary.sourceRevision),
    tick: 0, reviewSel: null, focusRevision: null, scrollReq: null,
    generation: ++sessionCounter, search: (() => { const q = restoredSearch(view.search, new Set(summary.records.map((r) => r.id))); return q ? { ...freshSearch(), ...q } : freshSearch(); })(), marks: null, showMarks: view.showMarks ?? true, showFeatures: view.showFeatures ?? false, featureList: null, markFocus: null, protections: [],
    mode: restoredMode(view.mode, !!recovered), quickBusy: 0, changed: false,
  };
}
let sessionCounter = 0;

/** A file-name stem from a case name: English alias, no characters a file system dislikes, never empty. */
function fileStem(alias: string): string {
  return displayName(alias).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'case';
}

/** Open a case in its own tab, or reuse the tab it already has. `activate: false` opens it in the background. */
const opening = new Map<string, Promise<void>>();
export async function openCase(caseId: string, activate = true): Promise<void> {
  const existing = store.state.sessions[caseId];
  if (existing) {
    if (activate) switchTab(caseId);
    return;
  }
  // Two requests for the same case while it loads (a double click, a batch and a click) share one tab.
  const running = opening.get(caseId);
  if (running) {
    await running;
    if (activate && store.state.sessions[caseId]) switchTab(caseId);
    return;
  }
  const job = loadCase(caseId, activate).finally(() => opening.delete(caseId));
  opening.set(caseId, job);
  await job;
}

async function loadCase(caseId: string, activate: boolean): Promise<void> {
  try {
    const summary = await api<CaseSummary>('cases.open', { caseId });
    const session = makeSession(summary);
    const view = summary.view;
    session.scroll = { left: (view?.scrollColumn ?? 0), top: (view?.scrollRow ?? 0) };
    store.set({
      sessions: { ...store.state.sessions, [caseId]: session },
      tabs: store.state.tabs.includes(caseId) ? store.state.tabs : [...store.state.tabs, caseId],
      ...(activate || !store.state.active ? { active: caseId, panel: null, featureEdit: null } : {}),
    });
    if (session.groupScheme) void loadGroupSchemes(caseId);
    await refreshSide(caseId);
    if (session.sel) await refreshReadout(caseId);
    // The question of the find box comes back; the answer is worked out again on the revision that is open.
    if (session.search.query) void resumeFind(caseId, view?.search?.current ?? 0);
  } catch (e) {
    const err = errorOf(e);
    store.toast('error', err.message, err.action);
  }
}

export async function refreshSide(caseId: string): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return;
  try {
    const [compare, bookmarks, review] = await Promise.all([
      api<ComparisonView>('history.compare', { caseId, revision: s.summary.revision }),
      api<BookmarkView[]>('bookmarks.list', { caseId }),
      api<ReviewItemView[]>('review.list', { caseId }).catch(() => [] as ReviewItemView[]),
    ]);
    store.patchSession(caseId, { compare, bookmarks, review });
    void loadProtections(caseId);
    void loadMarks(caseId);
    await refreshOverview(caseId);
    if (s.referenceId) await refreshReference(caseId);
  } catch {
    /* side data is a convenience; the editor stays usable */
  }
}

export async function refreshOverview(caseId: string): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return;
  try {
    const overview = await api<OverviewData>('case.overview', { caseId, revision: s.summary.revision, bins: 800 });
    store.patchSession(caseId, { overview });
  } catch {
    /* ignore */
  }
}

export async function refreshReference(caseId: string): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s || !s.referenceId) {
    store.patchSession(caseId, { diffColumns: null });
    return;
  }
  try {
    const d = await api<{ columns: number[] }>('reference.differences', { caseId, revision: s.summary.revision, referenceId: s.referenceId });
    store.patchSession(caseId, { diffColumns: new Set(d.columns) });
  } catch {
    store.patchSession(caseId, { diffColumns: null });
  }
}

export async function refreshReadout(caseId: string): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s?.sel) {
    store.patchSession(caseId, { readout: null });
    return;
  }
  const { recordId, col } = s.sel;
  try {
    const readout = await api<Readout>('case.readout', { caseId, revision: s.summary.revision, recordId, column: col });
    const now = store.state.sessions[caseId];
    if (now?.sel?.recordId === recordId && now.sel.col === col && now.summary.revision === s.summary.revision) store.patchSession(caseId, { readout });
  } catch {
    /* the selection may be outside the data after an edit */
  }
}

export function switchTab(caseId: string): void {
  persistView(store.state.active);
  store.set({ active: caseId, panel: null, featureEdit: null });
}

/**
 * Close a tab. A tab with an unfinished edit asks first (Keep Draft, Discard Draft or Cancel): the choice comes back through
 * `closeTab(id, 'keep' | 'discard')`. The view and the draft are saved before the tab goes, and if saving fails the tab stays
 * open with the reason, so nothing is lost silently. Returns true when the tab was closed.
 */
export async function closeTab(caseId: string, choice?: 'keep' | 'discard'): Promise<boolean> {
  const s = store.state.sessions[caseId];
  if (!s) return true;
  if (!choice && isWorthKeeping(s)) {
    store.set({ closing: { caseId, busy: false, error: null } });
    return false;
  }
  if (choice === 'discard') store.patchSession(caseId, { draft: null, preview: null, error: null });
  if (store.state.closing?.caseId === caseId) store.set({ closing: { caseId, busy: true, error: null } });
  const pending = persistTimers.get(caseId);
  if (pending) { clearTimeout(pending); persistTimers.delete(caseId); }
  const saved = await persistViewResult(caseId);
  if (!saved) {
    const err: AppError = { code: 'STORAGE_FAILED', message: 'The tab was not closed because its view and draft could not be saved.', action: 'Try again, or choose Cancel and keep working. Nothing was lost.' };
    if (store.state.closing?.caseId === caseId) store.set({ closing: { caseId, busy: false, error: err } });
    else store.toast('error', err.message, err.action);
    return false;
  }
  const tabs = store.state.tabs.filter((t) => t !== caseId);
  const at = store.state.tabs.indexOf(caseId);
  const rest = { ...store.state.sessions };
  delete rest[caseId];
  const neighbour = tabs[Math.min(at, tabs.length - 1)] ?? null;
  store.set({
    tabs, sessions: rest, closing: null,
    pinnedTabs: store.state.pinnedTabs.filter((t) => t !== caseId),
    active: store.state.active === caseId ? neighbour : store.state.active,
  });
  await refreshCases();
  return true;
}

export function cancelClosing(): void {
  store.set({ closing: null });
}

/** Pin or unpin a tab. Pinned tabs sit together at the left. */
export function togglePinTab(caseId: string): void {
  const pinned = store.state.pinnedTabs.includes(caseId);
  const rest = store.state.tabs.filter((t) => t !== caseId);
  const pins = store.state.pinnedTabs.filter((t) => t !== caseId && rest.includes(t));
  const pinnedBlock = rest.filter((t) => pins.includes(t));
  const others = rest.filter((t) => !pins.includes(t));
  const next = pinned
    ? { pinnedTabs: pins, tabs: [...pinnedBlock, caseId, ...others] }
    : { pinnedTabs: [...pins, caseId], tabs: [...pinnedBlock, caseId, ...others] };
  store.set(next);
  saveLayout();
}

/** Move a tab to a position, never across the boundary between pinned and ordinary tabs. */
export function moveTab(caseId: string, toIndex: number): void {
  const tabs = store.state.tabs;
  const from = tabs.indexOf(caseId);
  if (from < 0) return;
  const pins = store.state.pinnedTabs;
  const isPinned = pins.includes(caseId);
  const lo = isPinned ? 0 : pins.filter((t) => tabs.includes(t)).length;
  const hi = isPinned ? pins.filter((t) => tabs.includes(t)).length - 1 : tabs.length - 1;
  const to = Math.max(lo, Math.min(hi, toIndex));
  if (to === from) return;
  const next = tabs.filter((t) => t !== caseId);
  next.splice(to, 0, caseId);
  store.set({ tabs: next });
}

/** Activate the tab `step` places from the active one, wrapping around (Ctrl+Tab, Ctrl+Shift+Tab). */
export function cycleTab(step: 1 | -1): void {
  const tabs = store.state.tabs;
  if (tabs.length < 2) return;
  const i = Math.max(0, tabs.indexOf(store.state.active ?? ''));
  const next = tabs[(i + step + tabs.length) % tabs.length];
  if (next) switchTab(next);
}

// ---------------------------------------------------------------- layout (sizes of the panes and the pinned tabs)

const LAYOUT_KEY = 'sstudio.layout';
export interface SplitState { open: boolean; sync: boolean; focus: 'main' | 'split'; frac: number }

type Layout = Pick<State, 'paneHeight' | 'dockWidth' | 'gutterWidth' | 'inspectorOpen' | 'pinnedTabs'>;

function loadLayout(): Partial<Layout> {
  try {
    const raw = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null') as Partial<Layout> | null;
    if (!raw || typeof raw !== 'object') return {};
    const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : undefined);
    const out: Partial<Layout> = {};
    const ph = num(raw.paneHeight, 0, 2000); if (ph !== undefined) out.paneHeight = ph;
    const dw = num(raw.dockWidth, 0, 2000); if (dw !== undefined) out.dockWidth = dw;
    const gw = num(raw.gutterWidth, 96, 480); if (gw !== undefined) out.gutterWidth = gw;
    if (typeof raw.inspectorOpen === 'boolean') out.inspectorOpen = raw.inspectorOpen;
    return out;
  } catch {
    return {};
  }
}

export function saveLayout(): void {
  const { paneHeight, dockWidth, gutterWidth, inspectorOpen } = store.state;
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ paneHeight, dockWidth, gutterWidth, inspectorOpen }));
  } catch {
    /* the layout is a convenience */
  }
}

/** Change sizes of the panes. A size of 0 means "the default for this window". */
export function setLayout(patch: Partial<Pick<State, 'paneHeight' | 'dockWidth' | 'gutterWidth' | 'inspectorOpen'>>): void {
  store.set(patch);
  saveLayout();
}

const persistTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** Save the view (selection, scroll, zoom) shortly after it stops changing, so a restart returns to the same place. */
export function schedulePersist(caseId: string): void {
  const old = persistTimers.get(caseId);
  if (old) clearTimeout(old);
  persistTimers.set(caseId, setTimeout(() => { persistTimers.delete(caseId); persistView(caseId); }, 350));
}

/** An unfinished edit is kept when something was typed; an empty editor that was only opened is not worth recovering. */
function isWorthKeeping(s: Session): boolean {
  const d = s.draft;
  if (!d) return false;
  if (d.mode === 'rename') return d.header !== (s.summary.records.find((r) => r.id === s.sel?.recordId)?.header ?? d.header);
  return d.text.length > 0;
}

function viewOf(s: Session): ViewStateInput {
  return {
    recordId: s.sel?.recordId ?? null, column: s.sel?.col ?? null, columnEnd: s.sel?.colEnd ?? null,
    scrollRow: Math.round(s.scroll.top), scrollColumn: Math.round(s.scroll.left), zoom: s.zoom, pinnedRecordIds: s.pinned.slice(0, 50),
    // A filter too large to keep is used until the case is closed and is not stored; the case then opens with every row shown.
    hiddenRecordIds: (() => { const live = liveHidden(s.hidden, new Set(s.summary.records.map((r) => r.id))); return live.length <= MAX_STORED_HIDDEN ? live : []; })(),
    referenceId: s.referenceId, dimMatching: s.dim, showMarks: s.showMarks, showFeatures: s.showFeatures,
    residueScheme: s.groupScheme, ...(s.groupsOn ? { residueGroups: s.groupsOn.slice(0, 40) } : {}),
    draft: s.sel && isWorthKeeping(s) ? s.draft : null,
    // Only the question of the find box is kept, and only Review among the modes (Quick edit writes at once and is never brought back).
    mode: savedMode(s.mode), search: savedSearch(s.search),
  };
}

/** Save the view of a tab. Resolves to false when the save failed, so a caller that must not lose work can stop. */
export async function persistViewResult(caseId: string | null): Promise<boolean> {
  if (!caseId) return true;
  const s = store.state.sessions[caseId];
  if (!s) return true;
  try {
    await api('view.save', { caseId, view: viewOf(s) });
    return true;
  } catch (e) {
    console.error('view.save failed', e instanceof ApiError ? e.error.code : 'unknown');
    return false;
  }
}

export function persistView(caseId: string | null): Promise<unknown> {
  return persistViewResult(caseId);
}

// ---------------------------------------------------------------- selection

export function rowIndexOf(s: Session, recordId: string): number {
  return s.summary.records.findIndex((r) => r.id === recordId);
}

const viewCache = new WeakMap<object, { hidden: readonly string[]; view: RowView; set: ReadonlySet<string> }>();
function viewEntry(s: Pick<Session, 'summary' | 'hidden'>): { view: RowView; set: ReadonlySet<string> } {
  const key = s.summary.records;
  const hit = viewCache.get(key);
  if (hit && hit.hidden === s.hidden) return hit;
  // With nothing hidden (the usual case) a commit on a large case does not pay for a list of every id.
  const view = s.hidden.length === 0 ? identityRowView(s.summary.records.length) : buildRowView(s.summary.records.map((r) => r.id), s.hidden);
  const made = { hidden: s.hidden, view, set: new Set(s.hidden) as ReadonlySet<string> };
  viewCache.set(key, made);
  return made;
}

/** Which records the grid shows, and the place of each among them. Cheap to ask for again: it is kept until the records or the hidden list change. */
export function rowViewOf(s: Pick<Session, 'summary' | 'hidden'>): RowView {
  return viewEntry(s).view;
}

/**
 * A record that is selected is never hidden: whatever selects a hidden record (a search match, a bookmark, a feature, Go to, Back)
 * shows it again and says so, so that no edit can land on a row the person cannot see. Applied to every change of selection.
 */
function revealSelected(s: Session, patch: Partial<Session>): Partial<Session> {
  const sel = patch.sel;
  const list = patch.hidden ?? s.hidden;
  if (!sel || list.length === 0) return patch;
  const hidden = patch.hidden ? new Set(patch.hidden) : viewEntry(s).set;
  const records = (patch.summary ?? s.summary).records;
  const back = new Set<string>();
  if (hidden.has(sel.recordId)) back.add(sel.recordId);
  const anchor = sel.rowAnchor !== undefined ? records[sel.rowAnchor]?.id : undefined;
  if (anchor && hidden.has(anchor)) back.add(anchor);
  if (back.size === 0) return patch;
  const names = [...back].map((id) => displayName(records.find((r) => r.id === id)?.header ?? id));
  queueMicrotask(() => {
    store.toast('info', back.size === 1 ? `"${names[0]}" was hidden; it is shown again because it was selected.` : `${back.size} hidden rows are shown again because they were selected.`);
    schedulePersist(s.caseId);
  });
  return { ...patch, hidden: list.filter((id) => !back.has(id)) };
}

export function select(caseId: string, recordId: string, col: number, extend = false): void {
  const s = store.state.sessions[caseId];
  if (!s) return;
  const c = Math.max(0, Math.min(col, s.summary.width - 1));
  // Extending keeps the anchor where the selection began and moves only the focus end.
  const sel: Selection = extend && s.sel && s.sel.recordId === recordId
    ? rangeSelection(recordId, s.sel.anchor, c)
    : rangeSelection(recordId, c, c);
  store.patchSession(caseId, { sel, preview: null, error: null });
  schedulePersist(caseId);
  void refreshReadout(caseId);
}

/** Extend the selection to a cell in any row, keeping the cell it began on as one corner: a rectangle of rows and columns. */
export function extendBlock(caseId: string, recordId: string, col: number): void {
  const s = store.state.sessions[caseId];
  if (!s?.sel) return;
  const row = rowIndexOf(s, recordId);
  if (row < 0) return;
  const c = Math.max(0, Math.min(col, s.summary.width - 1));
  const anchorRow = s.sel.rowAnchor ?? rowIndexOf(s, s.sel.recordId);
  const sel = rangeSelection(recordId, s.sel.anchor, c, anchorRow === row ? undefined : anchorRow);
  store.patchSession(caseId, { sel, preview: null, error: null });
  schedulePersist(caseId);
  void refreshReadout(caseId);
}

export function moveSelection(caseId: string, dRow: number, dCol: number, extend: boolean, big = false): void {
  const s = store.state.sessions[caseId];
  if (!s || s.summary.records.length === 0) return;
  // Rows are counted among the shown records: with a filter on, Up and Down step over the hidden ones.
  const view = rowViewOf(s);
  const first = view.record(0);
  if (first < 0) return;
  const cur = s.sel ?? rangeSelection((s.summary.records[first] as { id: string }).id, 0, 0);
  if (extend && dRow !== 0) {
    // Shift+Up / Shift+Down grow or shrink the block by rows; the columns stay as they are.
    const to = view.step(rowIndexOf(s, cur.recordId), dRow);
    extendBlock(caseId, (s.summary.records[to] as { id: string }).id, cur.focus);
    requestScroll(caseId, 'reveal');
    return;
  }
  if (extend && cur.rowAnchor !== undefined && dCol !== 0) {
    const next = Math.max(0, Math.min(s.summary.width - 1, big ? (dCol < 0 ? 0 : s.summary.width - 1) : cur.focus + dCol));
    extendBlock(caseId, cur.recordId, next);
    requestScroll(caseId, 'reveal');
    return;
  }
  const row = view.step(rowIndexOf(s, cur.recordId), dRow);
  const rec = s.summary.records[row] as { id: string };
  if (extend && dRow === 0) {
    // The anchor stays; the focus moves. Moving back toward the anchor shrinks the range, past it flips the range.
    const next = Math.max(0, Math.min(s.summary.width - 1, (big ? (dCol < 0 ? 0 : s.summary.width - 1) : cur.focus + dCol)));
    const sel = rangeSelection(cur.recordId, cur.anchor, next);
    store.patchSession(caseId, { sel, preview: null });
    schedulePersist(caseId);
    requestScroll(caseId, 'reveal');
    void refreshReadout(caseId);
    return;
  }
  // A plain move starts from the active end (the focus), the way a spreadsheet moves from its active cell.
  const col = Math.max(0, Math.min(s.summary.width - 1, (big ? (dCol < 0 ? 0 : s.summary.width - 1) : cur.focus + dCol)));
  select(caseId, rec.id, dCol === 0 ? cur.focus : col, false);
  requestScroll(caseId, 'reveal');
}

export function setScroll(caseId: string, left: number, top: number): void {
  const s = store.state.sessions[caseId];
  if (!s) return;
  // Scrolling happens at frame rate; it is recorded without notifying subscribers (the view owns the scroll position).
  s.scroll = { left, top };
  schedulePersist(caseId);
}

let scrollNonce = 0;
export function requestScroll(caseId: string, kind: 'reveal' | 'center' | 'exact', left?: number, top?: number): void {
  store.patchSession(caseId, { scrollReq: { kind, ...(left !== undefined ? { left } : {}), ...(top !== undefined ? { top } : {}), n: ++scrollNonce } });
}

export function pushNav(caseId: string): void {
  const s = store.state.sessions[caseId];
  if (!s) return;
  const entry: NavEntry = { recordId: s.sel?.recordId ?? null, col: s.sel?.col ?? null, scrollLeft: s.scroll.left, scrollTop: s.scroll.top };
  store.patchSession(caseId, { nav: [...s.nav.slice(-49), entry] });
}

/** Return to the exact earlier location: selection and scroll position. */
export function navBack(caseId: string): NavEntry | null {
  const s = store.state.sessions[caseId];
  if (!s || s.nav.length === 0) return null;
  const entry = s.nav[s.nav.length - 1] as NavEntry;
  store.patchSession(caseId, {
    nav: s.nav.slice(0, -1),
    sel: entry.recordId && entry.col != null ? rangeSelection(entry.recordId, entry.col, entry.col) : null,
  });
  requestScroll(caseId, 'exact', entry.scrollLeft, entry.scrollTop);
  void refreshReadout(caseId);
  return entry;
}

export function setZoom(caseId: string, zoom: number): void {
  const z = Math.max(0.5, Math.min(4, Math.round(zoom * 100) / 100));
  store.patchSession(caseId, { zoom: z });
  schedulePersist(caseId);
}

/** Largest block copied in one go, so a mistaken select-all of a huge alignment cannot stall the window. */
export const COPY_CELL_LIMIT = 4_000_000;

/** The selected block as text: one line per row, symbols exactly as shown (gaps included). With names, each line starts with the record name and a tab. */
export async function copySelection(caseId: string, withNames: boolean): Promise<void> {
  const s = store.state.sessions[caseId];
  const rows = s && selectionRows(s);
  if (!s || !s.sel || !rows) {
    store.toast('info', 'Select something to copy first.');
    return;
  }
  const cols = s.sel.colEnd - s.sel.col + 1;
  // A block copies the rows that are shown: a record hidden between its first and last row is not copied.
  const view = rowViewOf(s);
  const count = view.between(rows.first, rows.last).length;
  if (cols * count > COPY_CELL_LIMIT) {
    store.toast('error', `That block is ${(cols * count).toLocaleString('en-US')} cells; at most ${COPY_CELL_LIMIT.toLocaleString('en-US')} can be copied at once.`, 'Select a smaller block, or export the case instead.');
    return;
  }
  try {
    const w = await api<{ rows: string[] }>('case.window', { caseId, revision: s.summary.revision, rowStart: rows.first, rowEnd: rows.last + 1, colStart: s.sel.col, colEnd: s.sel.colEnd + 1 });
    const lines = w.rows.flatMap((r, i) => (view.isShown(rows.first + i) ? [withNames ? `${displayName((s.summary.records[rows.first + i] as { header: string }).header)}\t${r}` : r] : []));
    const ok = await copyText(lines.join('\n'));
    store.toast(ok ? 'info' : 'error', ok ? `Copied ${count} ${count === 1 ? 'row' : 'rows'} × ${cols} ${cols === 1 ? 'column' : 'columns'}${withNames ? ' with names' : ''}.` : 'The clipboard is not available.', ok ? undefined : 'Select the text in the Text view and copy it from there.');
  } catch (e) {
    const err = errorOf(e);
    store.toast('error', err.message, err.action);
  }
}

// ---------------------------------------------------------------- editing

/**
 * The symbol a typed key stands for. A substitution follows the case of the symbol it replaces: typing a over a lower-case g
 * gives a, typing a over G gives A. Letters are never forced to upper case, because a lower-case run is data (for example a
 * soft-masked region). The text box in the inspector shows the exact result before anything is applied, and it can be edited.
 * Without a matching readout (gap, nothing selected or the answer has not arrived yet) the key is used in upper case.
 */
export function typedSymbol(key: string, readout: Readout | null, sel: { recordId: string; col: number } | null): string {
  const here = readout && sel && readout.recordId === sel.recordId && readout.column === sel.col ? readout.symbol : null;
  return symbolFor(key, here);
}

export function beginDraft(caseId: string, mode: EditMode): void {
  const s = store.state.sessions[caseId];
  if (!s?.sel) return;
  if (s.mode === 'review') {
    store.toast('info', 'Review mode does not edit.', 'Switch to Navigate or Quick edit to change symbols (Ctrl+Alt+E).');
    return;
  }
  if (isBlock(s)) {
    // Gaps, clearing to gaps and filling with one symbol are the edits that have a form of their own for several rows.
    if (mode === 'gaps') { beginBlockDraft(caseId, 'gapBlock'); return; }
    if (mode === 'delete') { beginBlockDraft(caseId, 'clearBlock'); return; }
    if (mode === 'overwrite') { beginBlockDraft(caseId, 'fillBlock'); return; }
    const r = selectionRows(s) as { first: number; last: number };
    store.toast('info', `${r.last - r.first + 1} rows are selected, and this edit applies to one row.`, 'Press Escape to select one row. With rows selected, Space puts gaps into them, Delete replaces the block by gaps, a typed symbol fills it, Ctrl+V pastes over them and Ctrl+Shift+V inserts a block; Find and replace changes many rows at once.');
    return;
  }
  const rec = s.summary.records.find((r) => r.id === s.sel!.recordId);
  const aligned = s.summary.aligned;
  // a move starts at the record's own place; `count` is the one-based row it should end up in
  const place = Math.max(1, s.summary.records.findIndex((r) => r.id === s.sel!.recordId) + 1);
  store.patchSession(caseId, {
    draft: {
      mode, target: { recordId: s.sel.recordId, col: s.sel.col, colEnd: s.sel.colEnd }, text: '', count: mode === 'move' ? place : 1, delta: 1, header: rec?.header ?? '',
      strategy: mode === 'insert' || mode === 'gaps' ? (aligned ? 'consume-gaps' : '') : mode === 'delete' ? (aligned ? 'leave-gaps' : '') : '',
    },
    preview: null, error: null,
  });
  schedulePersist(caseId);
}

/**
 * The place an edit of the selected rows would apply to: the top record of the rectangle, its columns and how many rows it covers.
 * It is fixed when the edit begins, like every other target, and never follows the selection afterwards.
 */
export function blockTarget(s: Pick<Session, 'sel' | 'summary'>): DraftTarget | null {
  const r = selectionRows(s);
  if (!s.sel || !r) return null;
  const top = s.summary.records[r.first];
  if (!top) return null;
  return { recordId: top.id, col: s.sel.col, colEnd: s.sel.colEnd, rows: r.last - r.first + 1 };
}

/** True when a record among the selected rows is hidden by a filter, so that an edit of the rows would reach a row nobody sees. */
export function hiddenInSelection(s: Session): boolean {
  const r = selectionRows(s);
  if (!r) return false;
  const view = rowViewOf(s);
  for (let i = r.first; i <= r.last; i++) if (!view.isShown(i)) return true;
  return false;
}

/**
 * Start an edit of the selected rows: put gaps into them ('gapBlock', as many as the block is wide) or close the gaps under the
 * block ('closeBlock'). The effect on every row is looked up at once, so one Enter writes it; Escape drops it. A single row or a
 * single cell is a block of one row. Nothing is written by starting it, in any mode.
 */
export function beginBlockDraft(caseId: string, kind: BlockKind, symbol = ''): boolean {
  const s = store.state.sessions[caseId];
  if (!s?.sel) return false;
  const target = blockTarget(s);
  if (!target) return false;
  const refusal = blockRefusal({ mode: s.mode, hasDraft: !!s.draft, aligned: s.summary.aligned, kind, hiddenInside: hiddenInSelection(s) });
  if (refusal) {
    store.toast('info', refusal.message, refusal.action);
    return true;
  }
  const mode: EditMode = kind;
  store.patchSession(caseId, {
    draft: { mode, target, text: kind === 'fillBlock' ? symbol : '', strategy: kind === 'gapBlock' ? 'consume-gaps' : '', count: kind === 'gapBlock' ? defaultGapCount(target.col, target.colEnd) : 1, delta: 1, header: '' },
    preview: null, error: null,
  });
  schedulePersist(caseId);
  void requestPreview(caseId);
  return true;
}

/** Change what typing does in this tab. An unfinished edit is never dropped or applied by a change of mode. */
export function setMode(caseId: string, mode: EditorMode): void {
  const s = store.state.sessions[caseId];
  if (!s || s.mode === mode) return;
  if (mode === 'review' && s.draft) {
    store.toast('info', 'Finish or cancel the unfinished edit before reviewing.', 'Press Escape to cancel it, or Enter to apply it.');
    return;
  }
  store.patchSession(caseId, { mode });
  schedulePersist(caseId);
  store.toast('info', mode === 'quick'
    ? 'Quick edit: a typed symbol replaces the selected symbol at once. Undo (Ctrl+Z) takes back one key press. Changes that need a decision are shown first.'
    : mode === 'review' ? 'Review: nothing can be edited here. Visit places with F8 and decide in the review list.' : 'Navigate: typing a symbol starts an edit that you confirm.');
}

export function updateDraft(caseId: string, patch: Partial<Omit<Draft, 'target'>>): void {
  const s = store.state.sessions[caseId];
  if (!s?.draft) return;
  store.patchSession(caseId, { draft: { ...s.draft, ...patch, target: s.draft.target }, preview: null, error: null });
  schedulePersist(caseId);
  // A block edit has no text to finish, so a change of its count or strategy shows its new effect at once.
  if (BLOCK_MODES.includes(s.draft.mode)) void requestPreview(caseId);
}

/** Move an unfinished edit to the current selection. This is the only way a draft changes where it applies. */
export function retargetDraft(caseId: string): void {
  const s = store.state.sessions[caseId];
  if (!s?.draft || !s.sel) return;
  const target = BLOCK_MODES.includes(s.draft.mode) ? blockTarget(s) : { recordId: s.sel.recordId, col: s.sel.col, colEnd: s.sel.colEnd };
  if (!target) return;
  store.patchSession(caseId, { draft: { ...s.draft, target }, preview: null, error: null });
  schedulePersist(caseId);
  if (BLOCK_MODES.includes(s.draft.mode)) void requestPreview(caseId);
}

export function cancelDraft(caseId: string): void {
  store.patchSession(caseId, { draft: null, preview: null, error: null });
  schedulePersist(caseId);
}

/**
 * The operation an unfinished edit stands for, computed only from the edit's own fixed target. The current selection plays no
 * part, so moving around cannot send an edit to another record or range. `error` explains a draft that cannot be a valid edit.
 */
export function operationFromDraft(s: Pick<Session, 'draft' | 'summary'>): { op: OperationInput | null; error: string | null } {
  const d = s.draft;
  if (!d) return { op: null, error: null };
  const t = d.target;
  const strategy = d.strategy || undefined;
  const span = t.colEnd - t.col + 1;
  switch (d.mode) {
    case 'overwrite': {
      if (d.text.length === 0) return { op: null, error: null };
      let text = d.text;
      if (span > 1) {
        // A range was selected: the edit covers exactly that range. One symbol fills it; otherwise the lengths must agree.
        if (text.length === 1) text = text.repeat(span);
        else if (text.length !== span) {
          return { op: null, error: `${span} columns are selected. Enter ${span} symbols, or one symbol to fill them all (you entered ${text.length}).` };
        }
      }
      return { op: { kind: 'overwrite', recordId: t.recordId, start: t.col, text, ...(text.includes('-') ? { policy: 'allow-gaps' as const } : {}) }, error: null };
    }
    case 'paste': {
      // The clipboard rows, one per line, replace the symbols under them from the top-left cell of the selection.
      const rows = d.text.split('\n');
      const policy = s.summary.aligned ? ({ policy: 'allow-gaps' } as const) : {};
      if (rows.length === 1) return { op: { kind: 'overwrite', recordId: t.recordId, start: t.col, text: rows[0] as string, ...policy }, error: null };
      return { op: { kind: 'overwriteBlock', recordId: t.recordId, start: t.col, rows, ...policy }, error: null };
    }
    case 'insert':
      return { op: { kind: 'insertSymbols', recordId: t.recordId, at: t.col, text: d.text, ...(strategy ? { strategy: strategy as 'consume-gaps' | 'add-columns' } : {}) }, error: null };
    case 'insertBlock':
      return { op: { kind: 'insertBlock', recordId: t.recordId, at: t.col, rows: d.text.split('\n'), ...(strategy ? { strategy: strategy as 'consume-gaps' | 'add-columns' } : {}) }, error: null };
    case 'gapBlock': {
      const bad = checkGapCount(d.count);
      if (bad) return { op: null, error: bad };
      return { op: { kind: 'insertBlockGaps', recordId: t.recordId, rowCount: t.rows ?? 1, at: t.col, count: d.count, strategy: strategy === 'widen' ? 'widen' : 'consume-gaps' }, error: null };
    }
    case 'clearBlock':
      return { op: { kind: 'overwriteBlock', recordId: t.recordId, start: t.col, rows: uniformBlock(t.rows ?? 1, span, '-'), policy: 'allow-gaps' }, error: null };
    case 'fillBlock': {
      if (d.text.length === 0) return { op: null, error: null };
      if (d.text.length !== 1) return { op: null, error: 'Enter one symbol to fill the block with.' };
      return { op: { kind: 'overwriteBlock', recordId: t.recordId, start: t.col, rows: uniformBlock(t.rows ?? 1, span, d.text), ...(s.summary.aligned ? { policy: 'allow-gaps' as const } : {}) }, error: null };
    }
    case 'closeBlock':
      return { op: { kind: 'removeBlockGaps', recordId: t.recordId, rowCount: t.rows ?? 1, start: t.col, end: t.colEnd + 1 }, error: null };
    case 'delete':
      return { op: { kind: 'deleteSymbols', recordId: t.recordId, start: t.col, end: t.colEnd + 1, ...(strategy ? { strategy: strategy as 'leave-gaps' | 'remove-columns' } : {}) }, error: null };
    case 'gaps':
      return { op: { kind: 'insertGaps', recordId: t.recordId, at: t.col, count: d.count, ...(strategy ? { strategy: strategy as 'consume-gaps' | 'add-columns' } : {}) }, error: null };
    case 'slide':
      return { op: { kind: 'slide', recordId: t.recordId, start: t.col, end: t.colEnd + 1, delta: d.delta }, error: null };
    case 'rename':
      return { op: { kind: 'renameRecord', recordId: t.recordId, header: d.header }, error: null };
    case 'renameRecords':
      return { op: { kind: 'renameRecords', recordId: t.recordId, headers: d.text.split('\n') }, error: null };
    case 'move': {
      const records = s.summary.records;
      const from = records.findIndex((r) => r.id === t.recordId);
      if (d.count < 1 || d.count > records.length) return { op: null, error: `Choose a row from 1 to ${records.length}.` };
      if (d.count - 1 === from) return { op: null, error: null };
      return { op: { kind: 'moveRecord', recordId: t.recordId, toIndex: d.count - 1 }, error: null };
    }
  }
}

/** What a preview or an answer is valid for: the revision, the target and the operation. Anything else is another edit. */
function fingerprint(s: Session): string {
  return JSON.stringify([s.generation, s.summary.revision, s.draft?.target ?? null, operationFromDraft(s).op]);
}

let previewCounter = 0;
const previewLatest = new Map<string, number>();

export async function requestPreview(caseId: string): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return;
  const { op, error } = operationFromDraft(s);
  if (error) {
    store.patchSession(caseId, { preview: null, error: { code: 'OUT_OF_RANGE', message: error } });
    return;
  }
  if (!op) return;
  const mine = ++previewCounter;
  previewLatest.set(caseId, mine);
  const asked = fingerprint(s);
  try {
    const preview = await api<PreviewResult>('edit.preview', { caseId, baseRevision: s.summary.revision, operation: op });
    const now = store.state.sessions[caseId];
    // A slow answer for an edit that has since changed, moved or been replaced must not appear as the preview of the new one.
    if (!now || previewLatest.get(caseId) !== mine || fingerprint(now) !== asked) return;
    store.patchSession(caseId, { preview, error: null });
  } catch (e) {
    const now = store.state.sessions[caseId];
    if (!now || previewLatest.get(caseId) !== mine || fingerprint(now) !== asked) return;
    store.patchSession(caseId, { preview: null, error: errorOf(e) });
  }
}

let requestCounter = 0;
export function requestId(): string {
  return `ui-${Date.now().toString(36)}-${(++requestCounter).toString(36)}`;
}

/** True when the change was written. On failure the draft, the preview and the focus stay where they are. */
export async function confirmPreview(caseId: string): Promise<boolean> {
  const s = store.state.sessions[caseId];
  if (!s?.preview) return false;
  // The preview must belong to exactly the edit on screen: same revision, same target, same operation.
  const current = operationFromDraft(s).op;
  if (!current || s.preview.baseRevision !== s.summary.revision || JSON.stringify(s.preview.operation) !== JSON.stringify(current)) {
    store.patchSession(caseId, { preview: null, error: { code: 'PREVIEW_MISMATCH', message: 'The preview no longer matches your edit. Nothing was changed.', action: 'Preview the edit again.' } });
    return false;
  }
  const generation = s.generation;
  const asked = fingerprint(s);
  store.patchSession(caseId, { status: 'Saving…' });
  try {
    await ownWrite(caseId, async () => {
      const r = await api<CommitResult>('edit.commit', { caseId, requestId: requestId(), previewId: s.preview!.previewId, baseRevision: s.summary.revision });
      await applyResult(caseId, r, true);
      store.patchSession(caseId, { changed: true });
    });
    const now = store.state.sessions[caseId];
    // The change is written. Clear the draft only if it is still the one that was written, not a newer one typed meanwhile.
    if (now && now.generation === generation && (now.draft === null || JSON.stringify(operationFromDraft(now).op) === JSON.stringify(s.preview.operation) || fingerprint(now) === asked)) {
      store.patchSession(caseId, { draft: null, preview: null, error: null });
    }
    schedulePersist(caseId);
    return true;
  } catch (e) {
    const err = errorOf(e);
    // The draft stays visible so nothing typed is lost; the status says plainly that nothing was saved.
    store.patchSession(caseId, { error: err, status: err.code === 'STORAGE_FAILED' ? 'Save failed' : 'Not saved' });
    return false;
  }
}

export async function doUndo(caseId: string): Promise<void> {
  await move(caseId, 'edit.undo');
}
export async function doRedo(caseId: string): Promise<void> {
  await move(caseId, 'edit.redo');
}

async function move(caseId: string, channel: 'edit.undo' | 'edit.redo'): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return;
  try {
    await ownWrite(caseId, async () => {
      const r = await api<CommitResult>(channel, { caseId, baseRevision: s.summary.revision });
      await applyResult(caseId, r, false);
      store.patchSession(caseId, { changed: false });
    });
  } catch (e) {
    const err = errorOf(e);
    store.toast('error', err.message, err.action);
  }
}

export async function restoreRevision(caseId: string, toRevision: string): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return;
  try {
    await ownWrite(caseId, async () => {
      const r = await api<CommitResult>('history.restore', { caseId, requestId: requestId(), baseRevision: s.summary.revision, toRevision });
      await applyResult(caseId, r, false, true);
    });
    store.toast('info', 'Restored as a new revision. The earlier revisions stay in history.');
  } catch (e) {
    const err = errorOf(e);
    store.toast('error', err.message, err.action);
  }
}

/** Fold a commit / undo / redo result into the session. Only the affected tiles are refreshed when columns did not move. */
export async function applyResult(caseId: string, r: CommitResult, selectChange: boolean, full = false): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return;
  const generation = s.generation;
  const summary = await api<CaseSummary>('cases.open', { caseId });
  // The tab may have been closed or reopened while the answer was on its way.
  if (store.state.sessions[caseId]?.generation !== generation) return;
  const widthChanged = summary.width !== s.summary.width;
  const orderChanged = r.order !== undefined;
  const everything = full || widthChanged || orderChanged || r.dirty.all;
  const patch: Partial<Session> = { summary, status: r.saveStatus === 'saved-locally' ? 'Saved locally' : 'Save failed', history: null, preview: null, marks: null };
  store.patchSession(caseId, patch);
  const now = store.state.sessions[caseId] as Session;
  invalidateTiles(now, summary, r, everything);
  // Records left the case or came back (a removal, its Undo or Redo, a restore): what the screen remembers by record must still exist.
  const before = s.summary.records.map((x) => x.id);
  const after = summary.records.map((x) => x.id);
  if (!sameRecordSet(before, after)) {
    const kept = afterRecordsChanged(before, after, {
      hidden: now.hidden, pinned: now.pinned, referenceId: now.referenceId, selectedId: now.sel?.recordId ?? null, scopeRecords: now.search.scopeRecords,
    });
    const cur = store.state.sessions[caseId] as Session;
    const fix: Partial<Session> = {
      hidden: kept.hidden, pinned: kept.pinned, referenceId: kept.referenceId, preview: null,
      search: { ...cur.search, scopeRecords: kept.scopeRecords, scopeSelection: cur.search.scopeSelection && after.includes(cur.search.scopeSelection.recordId) ? cur.search.scopeSelection : null },
    };
    if (kept.selectedId === null) fix.sel = null;
    else if (kept.selectionMoved && cur.sel) fix.sel = rangeSelection(kept.selectedId, Math.min(cur.sel.anchor, Math.max(0, summary.width - 1)), Math.min(cur.sel.anchor, Math.max(0, summary.width - 1)));
    else if (cur.sel && cur.sel.rowAnchor !== undefined) fix.sel = rangeSelection(cur.sel.recordId, cur.sel.anchor, cur.sel.focus);
    store.patchSession(caseId, fix);
    schedulePersist(caseId);
  }
  // keep the selection on the changed symbol after a commit; clamp otherwise
  if (selectChange && r.effects[0]) {
    const e = r.effects[0];
    store.patchSession(caseId, { sel: rangeSelection(e.recordId, e.alignment.start, Math.max(e.alignment.start, e.alignment.start + (e.after.length || 1) - 1)) });
    // the changed place is brought into view, so the person sees the result of the confirmation
    requestScroll(caseId, 'reveal');
  } else if (now.sel) {
    const last = Math.max(0, summary.width - 1);
    store.patchSession(caseId, { sel: rangeSelection(now.sel.recordId, Math.min(now.sel.anchor, last), Math.min(now.sel.focus, last)) });
  }
  await Promise.all([refreshSide(caseId), refreshReadout(caseId)]);
  void refreshCases();
}

/**
 * Drop the cached text a change may have altered. A change of length moves every symbol behind it in that row, so the whole
 * suffix is dropped even when the case width stayed the same (a shorter row next to a longer one).
 */
export function invalidateTiles(now: Pick<Session, 'tiles' | 'sourceTiles'>, summary: CaseSummary, r: Pick<CommitResult, 'dirty' | 'effects'>, everything: boolean): void {
  if (everything) {
    now.tiles.reset();
    now.sourceTiles.reset();
    return;
  }
  if (!r.dirty || (r.dirty.records.length === 0 && r.effects.length === 0)) {
    now.tiles.reset();
    return;
  }
  const rows = new Map(summary.records.map((x, i) => [x.id, i] as const));
  for (const d of r.dirty.records) {
    const row = rows.get(d.recordId);
    if (row === undefined) continue;
    now.tiles.invalidate(row, row + 1, d.start, d.end === null ? Math.max(summary.width, d.start + 1) : Math.max(d.end, d.start + 1));
  }
  now.tiles.carry();
}

// ---------------------------------------------------------------- navigation to marks

export interface Mark {
  kind: 'change' | 'review' | 'bookmark';
  recordId: string;
  col: number;
  label: string;
  id: string;
}

export function marksOf(s: Session): Mark[] {
  const marks: Mark[] = [];
  const rows = new Map(s.summary.records.map((r, i) => [r.id, i] as const));
  for (const c of s.compare?.records ?? []) {
    c.edits.forEach((e, i) => marks.push({ kind: 'change', recordId: c.recordId, col: e.workingColumns.start, label: `${e.type} · ${displayName(c.header)}`, id: `change:${c.recordId}:${i}` }));
  }
  for (const r of s.review) {
    if ((r.status === 'pending' || r.status === 'deferred') && r.alignment && !r.stale) {
      marks.push({ kind: 'review', recordId: r.recordId, col: r.alignment.start, label: r.title, id: `review:${r.reviewId}` });
    }
  }
  for (const b of s.bookmarks) {
    if (b.column !== null && b.status !== 'unresolved' && !b.resolved) marks.push({ kind: 'bookmark', recordId: b.recordId, col: b.column, label: b.note || 'Bookmark', id: `bookmark:${b.bookmarkId}` });
  }
  return marks.sort((a, b) => a.col - b.col || (rows.get(a.recordId) ?? 0) - (rows.get(b.recordId) ?? 0));
}

/** F8 / Shift+F8: the next or previous location to review, after the current selection, wrapping around. */
export function nextMark(caseId: string, dir: 1 | -1): Mark | null {
  const s = store.state.sessions[caseId];
  if (!s) return null;
  const marks = marksOf(s).filter((m) => m.kind !== 'bookmark' || true);
  if (marks.length === 0) return null;
  const rows = new Map(s.summary.records.map((r, i) => [r.id, i] as const));
  const here = s.sel ? { col: s.sel.col, row: rows.get(s.sel.recordId) ?? 0 } : { col: -1, row: -1 };
  const cmp = (m: Mark) => m.col - here.col || (rows.get(m.recordId) ?? 0) - here.row;
  const ordered = dir === 1 ? marks.filter((m) => cmp(m) > 0) : marks.filter((m) => cmp(m) < 0).reverse();
  return (ordered[0] ?? (dir === 1 ? marks[0] : marks[marks.length - 1])) as Mark;
}

/** Move to the next or previous column that differs from the reference row, in the selected row (or the first row). */
export function stepDifference(caseId: string, dir: 1 | -1): void {
  const s = store.state.sessions[caseId];
  if (!s) return;
  if (!s.referenceId || !s.diffColumns) {
    store.toast('info', 'Choose a reference row first (View, Reference row). Differences are counted against it.');
    return;
  }
  const hit = stepColumn(s.diffColumns, s.sel?.col ?? -1, dir);
  if (!hit) {
    store.toast('info', 'No column differs from the reference row.');
    return;
  }
  const recordId = s.sel?.recordId ?? s.summary.records[0]?.id ?? '';
  gotoMark(caseId, { recordId, col: hit.col }, true);
  store.toast('info', `Difference ${hit.index} of ${hit.total}, column ${hit.col + 1}${hit.wrapped ? ' (wrapped round)' : ''}.`);
}

export function gotoMark(caseId: string, m: { recordId: string; col: number }, recordNav = true): void {
  if (recordNav) pushNav(caseId);
  store.patchSession(caseId, { sel: rangeSelection(m.recordId, m.col, m.col), focusRevision: null });
  requestScroll(caseId, 'center');
  void refreshReadout(caseId);
}

// ---------------------------------------------------------------- panels and misc

export function setPanel(panel: Panel): void {
  store.set({ panel: store.state.panel === panel ? null : panel });
}


/** Select a range of columns of one record (an annotated feature, say) and bring it into view. */
export function gotoRange(caseId: string, m: { recordId: string; col: number; colEnd: number }): void {
  pushNav(caseId);
  store.patchSession(caseId, { sel: rangeSelection(m.recordId, m.col, m.colEnd), focusRevision: null });
  requestScroll(caseId, 'center');
  void refreshReadout(caseId);
}

/**
 * F6 / F9 and their Shift forms: from the selected cell, go to the next or previous run of gaps (or of ambiguity codes) along
 * the same row, select the whole run, and say so when the search had to come round the row or found none.
 */
export async function stepRun(caseId: string, kind: 'gap' | 'ambiguous', dir: 1 | -1): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return;
  if (!s.sel) { store.toast('info', 'Select a cell first.', 'The search runs along the row of the selected cell.'); return; }
  const noun = kind === 'gap' ? 'gaps' : 'ambiguity codes';
  try {
    const r = await api<RowStep>('case.step', { caseId, revision: s.summary.revision, recordId: s.sel.recordId, from: dir === 1 ? s.sel.colEnd : s.sel.col, direction: dir === 1 ? 'next' : 'previous', kind });
    const now = store.state.sessions[caseId];
    if (!now || now.summary.revision !== s.summary.revision) return;
    if (!r.stop) { store.toast('info', `This row has no ${noun}.`); return; }
    gotoRange(caseId, { recordId: s.sel.recordId, col: r.stop.start, colEnd: r.stop.end - 1 });
    const len = r.stop.end - r.stop.start;
    store.toast('info', `${kind === 'gap' ? 'Gap' : 'Ambiguity code'} ${len === 1 ? 'at' : 'run at'} column${len === 1 ? '' : 's'} ${r.stop.start + 1}${len === 1 ? '' : `–${r.stop.end}`}${r.stop.wrapped ? ` (came round to the ${dir === 1 ? 'first' : 'last'} one in this row)` : ''}.`);
  } catch (e) {
    const err = errorOf(e);
    store.toast('error', err.message, err.action);
  }
}

/** Show a panel and leave it open if it already is. `focus` brings one part of the Find and replace panel into view. */
export function openPanel(panel: Panel, focus: State['panelFocus'] = null): void {
  store.set({ panel, panelFocus: focus });
}

export async function loadHistory(caseId: string): Promise<void> {
  const history = await api<HistoryEntry[]>('history.list', { caseId });
  store.patchSession(caseId, { history });
}

// ---------------------------------------------------------------- find, replace and delete (one state per tab)

/** The tab's search state changes only through here. Anything that makes the last preview untrue discards it. */
export function patchSearch(caseId: string, patch: Partial<SearchState>, keepPreview = false): void {
  const s = store.state.sessions[caseId];
  if (!s) return;
  const stale = !keepPreview && ('query' in patch || 'caseSensitive' in patch || 'scope' in patch || 'scopeSelection' in patch || 'scopeRecords' in patch || 'action' in patch || 'replacement' in patch || 'target' in patch);
  store.patchSession(caseId, { search: { ...s.search, ...patch, ...(stale ? { bulk: null, copy: null, acknowledged: [] } : {}) } });
  if (QUESTION_KEYS.some((k) => k in patch)) schedulePersist(caseId);
}

/** The parts of the search state that are the question and not the answer. */
const QUESTION_KEYS: (keyof SearchState)[] = ['target', 'query', 'replacement', 'caseSensitive', 'scope', 'scopeSelection', 'scopeRecords', 'action', 'bothStrands', 'ambiguity', 'current'];

/** Ask a restored search again and stand on the match that was current when it still exists. */
async function resumeFind(caseId: string, savedCurrent: number): Promise<void> {
  await runFind(caseId, { keepCurrent: true });
  const s = store.state.sessions[caseId];
  if (!s || s.search.error) return;
  const found = s.search.target === 'exact' ? (s.search.exact?.page.length ?? 0) : (s.search.ungapped?.hits.length ?? 0);
  patchSearch(caseId, { current: resumedCurrent(savedCurrent, found) }, true);
}

/** The scope as the server understands it, or the reason it cannot be built. "Selection" uses the range captured for the search. */
export function scopeInputOf(s: Session): { scope: ScopeInput | null; error: string | null } {
  const st = s.search;
  switch (st.scope) {
    case 'file':
      return { scope: { kind: 'file' }, error: null };
    case 'record': {
      const id = s.sel?.recordId ?? s.summary.records[0]?.id;
      return id ? { scope: { kind: 'record', recordId: id }, error: null } : { scope: null, error: 'There is no record to search.' };
    }
    case 'records':
      return st.scopeRecords.length > 0 ? { scope: { kind: 'records', recordIds: st.scopeRecords }, error: null } : { scope: null, error: 'Choose at least one record.' };
    case 'selection': {
      const sel = st.scopeSelection;
      return sel ? { scope: { kind: 'selection', recordId: sel.recordId, start: sel.start, end: sel.end }, error: null } : { scope: null, error: 'Select a range in the sequence first, then choose "Selection".' };
    }
  }
}

export function captureSelectionScope(caseId: string): void {
  const s = store.state.sessions[caseId];
  if (!s?.sel) return;
  patchSearch(caseId, { scope: 'selection', scopeSelection: { recordId: s.sel.recordId, start: s.sel.col, end: s.sel.colEnd + 1 } });
}

const matchKey = (recordId: string, start: number): string => `${recordId}:${start}`;

/**
 * Run the search for one tab. The answer is used only if the same tab (same generation) is still open on the same revision and
 * no newer request for it was made; a late answer for another query, tab or revision is dropped, success or failure.
 */
export async function runFind(caseId: string, opts: { offset?: number; keepCurrent?: boolean } = {}): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return;
  const st = s.search;
  if (!st.query) return;
  const gen = st.requestGen + 1;
  const generation = s.generation;
  const revision = s.summary.revision;
  const stillMine = () => {
    const now = store.state.sessions[caseId];
    return !!now && now.generation === generation && now.search.requestGen === gen && now.summary.revision === revision;
  };
  const scope = st.target === 'exact' ? scopeInputOf(s) : { scope: null, error: null };
  if (st.target === 'exact' && scope.error) {
    patchSearch(caseId, { error: { code: 'BAD_REQUEST', message: scope.error }, exact: null }, true);
    return;
  }
  patchSearch(caseId, { busy: true, error: null, requestGen: gen }, true);
  try {
    if (st.target === 'exact') {
      const page = await api<MatchPage>('match.find', {
        caseId, revision, query: st.query, caseSensitive: st.caseSensitive, scope: scope.scope, offset: opts.offset ?? 0, limit: 500,
      });
      if (!stillMine()) return;
      const prev = store.state.sessions[caseId]!.search;
      const merged = opts.offset && prev.exact && prev.exact.query === page.query && prev.exact.revision === page.revision
        ? { ...page, page: [...prev.exact.page, ...page.page], offset: 0 }
        : page;
      patchSearch(caseId, { busy: false, exact: merged, ungapped: null, motif: null, revision, current: opts.keepCurrent ? Math.min(prev.current, Math.max(0, merged.page.length - 1)) : 0, excluded: opts.offset ? prev.excluded : [], bulk: null, acknowledged: [] }, true);
    } else if (st.target === 'motif') {
      const result = await api<MotifResultView>('motif.find', { caseId, revision, pattern: st.query.trim(), bothStrands: st.bothStrands, ambiguity: st.ambiguity });
      if (!stillMine()) return;
      patchSearch(caseId, { busy: false, motif: result, ungapped: { hits: result.hits, truncated: result.truncated }, exact: null, revision, current: 0 }, true);
    } else {
      const result = await api<SearchResult>('search.run', { caseId, revision, query: st.query, scope: st.target === 'names' ? 'headers' : 'symbols', caseSensitive: st.caseSensitive });
      if (!stillMine()) return;
      patchSearch(caseId, { busy: false, ungapped: result, motif: null, exact: null, revision, current: 0 }, true);
    }
  } catch (e) {
    if (!stillMine()) return;
    patchSearch(caseId, { busy: false, error: errorOf(e), exact: null, ungapped: null, motif: null }, true);
  }
}

/** True when the hits on screen belong to the revision on screen. After Undo, Redo or any edit they do not, and are not navigated. */
export function searchIsCurrent(s: Session): boolean {
  return s.search.revision !== null && s.search.revision === s.summary.revision;
}

/** Move to the next or previous match, loading more of the complete result when the loaded part runs out. */
export async function stepMatch(caseId: string, dir: 1 | -1): Promise<void> {
  let s = store.state.sessions[caseId];
  if (!s) return;
  if (!searchIsCurrent(s)) {
    await runFind(caseId);
    s = store.state.sessions[caseId];
    if (!s) return;
  }
  const st = s.search;
  const count = st.target === 'exact' ? (st.exact?.page.length ?? 0) : (st.ungapped?.hits.length ?? 0);
  if (count === 0) return;
  let next = st.current + dir;
  if (st.target === 'exact' && st.exact && next >= count && st.exact.hasMore) {
    await runFind(caseId, { offset: st.exact.page.length, keepCurrent: true });
    s = store.state.sessions[caseId];
    if (!s) return;
  }
  const total = st.target === 'exact' ? (s.search.exact?.page.length ?? 0) : count;
  next = ((next % total) + total) % total;
  patchSearch(caseId, { current: next }, true);
  const fresh = store.state.sessions[caseId]!;
  if (st.target === 'exact' && fresh.search.exact) {
    const m = fresh.search.exact.page[next];
    if (m) {
      pushNav(caseId);
      store.patchSession(caseId, { sel: rangeSelection(m.recordId, m.start, m.start + Math.max(0, fresh.search.exact.length - 1)), focusRevision: null });
      requestScroll(caseId, 'center');
      void refreshReadout(caseId);
    }
  } else if (fresh.search.ungapped) {
    const h = fresh.search.ungapped.hits[next];
    if (h) gotoMark(caseId, { recordId: h.recordId, col: h.columns ? h.columns.start : 0 });
  }
}

export function toggleExcluded(caseId: string, recordId: string, start: number): void {
  const s = store.state.sessions[caseId];
  if (!s) return;
  const key = matchKey(recordId, start);
  const has = s.search.excluded.includes(key);
  patchSearch(caseId, { excluded: has ? s.search.excluded.filter((k) => k !== key) : [...s.search.excluded, key], bulk: null, acknowledged: [] }, true);
}

/** Ask what the action would do, for all eligible matches or for the current one only. Nothing is written. */
export async function previewBulkAction(caseId: string, which: 'all' | 'current' = 'all'): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s || !s.search.query) return;
  if (!searchIsCurrent(s)) {
    await runFind(caseId);
  }
  const now = store.state.sessions[caseId];
  if (!now) return;
  const st = now.search;
  const { scope, error } = scopeInputOf(now);
  if (!scope || error) {
    patchSearch(caseId, { error: { code: 'BAD_REQUEST', message: error ?? 'Choose where to look.' } }, true);
    return;
  }
  const gen = st.requestGen + 1;
  const generation = now.generation;
  const revision = now.summary.revision;
  const only = which === 'current' && st.exact ? [st.exact.page[st.current]].filter(Boolean).map((m) => ({ recordId: (m as { recordId: string }).recordId, start: (m as { start: number }).start })) : null;
  const excluded = st.excluded.map((k) => { const i = k.lastIndexOf(':'); return { recordId: k.slice(0, i), start: Number(k.slice(i + 1)) }; });
  patchSearch(caseId, { busy: true, error: null, requestGen: gen, bulk: null, acknowledged: [] }, true);
  try {
    const bulk = await runJob('Finding the matches', (jobId) => api<BulkPreviewView>('bulk.preview', {
      caseId, baseRevision: revision, query: st.query, caseSensitive: st.caseSensitive, scope,
      action: st.action === 'delete' ? { kind: 'delete' } : { kind: 'replace', replacement: st.replacement },
      excluded, ...(only ? { only } : {}), jobId,
    }));
    const cur = store.state.sessions[caseId];
    if (!cur || cur.generation !== generation || cur.search.requestGen !== gen || cur.summary.revision !== revision) return;
    patchSearch(caseId, { busy: false, bulk, acknowledged: [] }, true);
  } catch (e) {
    const cur = store.state.sessions[caseId];
    if (!cur || cur.generation !== generation || cur.search.requestGen !== gen) return;
    if (wasStopped(e)) {
      patchSearch(caseId, { busy: false, error: null, bulk: null }, true);
      store.toast('info', 'Stopped. Nothing was changed.');
      return;
    }
    patchSearch(caseId, { busy: false, error: errorOf(e), bulk: null }, true);
  }
}

export async function previewGapColumns(caseId: string): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return;
  const { scope, error } = scopeInputOf(s);
  if (!scope || error) {
    patchSearch(caseId, { error: { code: 'BAD_REQUEST', message: error ?? 'Choose where to look.' } }, true);
    return;
  }
  const gen = s.search.requestGen + 1;
  const generation = s.generation;
  const revision = s.summary.revision;
  patchSearch(caseId, { busy: true, error: null, requestGen: gen, bulk: null, acknowledged: [] }, true);
  try {
    const bulk = await api<BulkPreviewView>('gaps.preview', { caseId, baseRevision: revision, scope });
    const cur = store.state.sessions[caseId];
    if (!cur || cur.generation !== generation || cur.search.requestGen !== gen || cur.summary.revision !== revision) return;
    patchSearch(caseId, { busy: false, bulk, acknowledged: [] }, true);
  } catch (e) {
    const cur = store.state.sessions[caseId];
    if (!cur || cur.generation !== generation || cur.search.requestGen !== gen) return;
    patchSearch(caseId, { busy: false, error: errorOf(e), bulk: null }, true);
  }
}

export function setAcknowledged(caseId: string, code: string, on: boolean): void {
  const s = store.state.sessions[caseId];
  if (!s) return;
  const set = new Set(s.search.acknowledged);
  if (on) set.add(code); else set.delete(code);
  patchSearch(caseId, { acknowledged: [...set] }, true);
}

/** Apply the previewed bulk change as one revision. One request id covers every retry of this confirmation. */
let pendingBulk: { previewId: string; requestId: string } | null = null;
export async function commitBulkAction(caseId: string): Promise<boolean> {
  const s = store.state.sessions[caseId];
  const bulk = s?.search.bulk;
  if (!s || !bulk || !bulk.canApply || s.search.busy) return false;
  if (bulk.baseRevision !== s.summary.revision) {
    patchSearch(caseId, { bulk: null, error: { code: 'STALE_REVISION', message: 'The content changed since this preview. Nothing was changed.', action: 'Preview again.' } }, true);
    return false;
  }
  const missing = bulk.acknowledgments.filter((a) => !s.search.acknowledged.includes(a.code));
  if (missing.length > 0) return false;
  if (!pendingBulk || pendingBulk.previewId !== bulk.previewId) pendingBulk = { previewId: bulk.previewId, requestId: requestId() };
  const gen = s.search.requestGen + 1;
  patchSearch(caseId, { busy: true, error: null, requestGen: gen }, true);
  store.patchSession(caseId, { status: 'Saving…' });
  try {
    const r = await ownWrite(caseId, async () => {
      const done = await runJob('Checking the change', (jobId) => api<CommitResult>('bulk.commit', {
        caseId, baseRevision: bulk.baseRevision, previewId: bulk.previewId, requestId: pendingBulk!.requestId, acknowledged: s.search.acknowledged, jobId,
      }));
      pendingBulk = null;
      patchSearch(caseId, { busy: false, bulk: null, acknowledged: [], excluded: [] }, true);
      await applyResult(caseId, done, false);
      return done;
    });
    store.toast('info', `${r.summary}. Undo restores it in one step.`);
    if (store.state.sessions[caseId]?.search.query && store.state.sessions[caseId]?.search.exact) void runFind(caseId);
    return true;
  } catch (e) {
    const err = errorOf(e);
    if (err.code === 'CANCELLED') {
      // Stopped before anything was written: the preview stays, so the same change can still be confirmed.
      patchSearch(caseId, { busy: false, error: null }, true);
      store.patchSession(caseId, { status: 'Saved locally' });
      store.toast('info', 'Stopped. Nothing was changed; the preview is still here.');
      return false;
    }
    patchSearch(caseId, { busy: false, error: err, ...(err.code === 'PREVIEW_MISMATCH' || err.code === 'STALE_REVISION' ? { bulk: null } : {}) }, true);
    store.patchSession(caseId, { status: err.code === 'STORAGE_FAILED' ? 'Save failed' : 'Not saved' });
    return false;
  }
}

/** Make an unaligned copy of some records: a new case, linked to this one, opened in its own tab. This case is not changed. */
/** Show what a gap-free copy would contain. Nothing is created until the copy is confirmed. */
export async function previewUnalignedCopy(caseId: string): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return;
  const { scope, error } = scopeInputOf(s);
  if (!scope || error) {
    patchSearch(caseId, { error: { code: 'BAD_REQUEST', message: error ?? 'Choose where to look.' } }, true);
    return;
  }
  const gen = s.search.requestGen + 1;
  const generation = s.generation;
  const revision = s.summary.revision;
  patchSearch(caseId, { busy: true, error: null, requestGen: gen, copy: null, bulk: null }, true);
  try {
    const copy = await api<CopyPreview>('copy.preview', { caseId, revision, scope });
    const cur = store.state.sessions[caseId];
    if (!cur || cur.generation !== generation || cur.search.requestGen !== gen || cur.summary.revision !== revision) return;
    patchSearch(caseId, { busy: false, copy }, true);
  } catch (e) {
    const cur = store.state.sessions[caseId];
    if (!cur || cur.generation !== generation || cur.search.requestGen !== gen) return;
    patchSearch(caseId, { busy: false, error: errorOf(e), copy: null }, true);
  }
}

const pendingCopy = new Map<string, string>();

/** Create the previewed unaligned copy in a new tab. Pressing the button twice makes one copy: both use one request id. */
export async function makeUnalignedCopy(caseId: string): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s || !s.search.copy) return;
  const { scope, error } = scopeInputOf(s);
  if (!scope || error) {
    patchSearch(caseId, { error: { code: 'BAD_REQUEST', message: error ?? 'Choose where to look.' } }, true);
    return;
  }
  const key = `${caseId}:${s.summary.revision}:${JSON.stringify(scope)}`;
  const rid = pendingCopy.get(key) ?? requestId();
  pendingCopy.set(key, rid);
  try {
    const r = await api<CopyResult>('copy.removeGaps', { caseId, revision: s.summary.revision, requestId: rid, scope });
    pendingCopy.delete(key);
    patchSearch(caseId, { copy: null }, true);
    await refreshCases();
    await openCase(r.caseId);
    store.toast('info', `Unaligned copy opened: ${r.records} record${r.records === 1 ? '' : 's'}, ${r.gapCellsRemoved.toLocaleString('en-US')} gaps removed. The original case is unchanged.`);
  } catch (e) {
    patchSearch(caseId, { error: errorOf(e) }, true);
  }
}

// ---------------------------------------------------------------- protected ranges and deletion marks

export async function loadProtections(caseId: string): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return;
  try {
    const protections = await api<ProtectionView[]>('protect.list', { caseId, revision: s.summary.revision });
    if (store.state.sessions[caseId]?.generation === s.generation) store.patchSession(caseId, { protections });
  } catch {
    /* protection is shown when available */
  }
}

export async function protectSelection(caseId: string, level: 'lock' | 'caution'): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s?.sel) return;
  try {
    await api('protect.add', { caseId, revision: s.summary.revision, recordId: s.sel.recordId, start: s.sel.col, end: s.sel.colEnd + 1, level });
    await loadProtections(caseId);
    store.toast('info', level === 'lock' ? 'Range locked. Bulk edits will not touch it.' : 'Range marked as needing care. Bulk edits will ask first.');
  } catch (e) {
    store.toast('error', errorOf(e).message, errorOf(e).action);
  }
}

export async function removeProtection(caseId: string, protectionId: string): Promise<void> {
  try {
    await api('protect.remove', { caseId, protectionId });
    await loadProtections(caseId);
  } catch (e) {
    store.toast('error', errorOf(e).message, errorOf(e).action);
  }
}

let marksLatest = 0;
/** Marks near the viewport. The answer is dropped if the tab, the revision or a newer request moved on. */
export type MarkView = { rowStart: number; rowEnd: number; colStart: number; colEnd: number };

export async function loadMarks(caseId: string, view?: MarkView | MarkView[]): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return;
  const mine = ++marksLatest;
  const generation = s.generation;
  const revision = s.summary.revision;
  const views = view === undefined ? [undefined] : Array.isArray(view) ? view : [view];
  try {
    const answers = await Promise.all(views.map((v) => api<MarkWindow>('marks.window', { caseId, revision, ...(v ?? {}), limit: 4000 })));
    const now = store.state.sessions[caseId];
    if (!now || now.generation !== generation || now.summary.revision !== revision || marksLatest !== mine) return;
    // With two views of the grid the marks of both windows are shown: the answers are merged, each mark once.
    const first = answers[0] as MarkWindow;
    const seen = new Set<string>();
    const merged = answers.flatMap((a) => a.marks).filter((k) => (seen.has(k.markId) ? false : (seen.add(k.markId), true)));
    store.patchSession(caseId, { marks: answers.length === 1 ? first : { ...first, marks: merged } });
  } catch {
    /* marks are a visual aid; the sequence stays correct without them */
  }
}

/** The part of the alignment each view of the grid shows. Marks are read for both, so the second view never shows a stretch without them. */
const markViews: { main: MarkView | null; split: MarkView | null } = { main: null, split: null };
export function requestMarks(caseId: string, pane: 'main' | 'split', view: MarkView | null, load = true): void {
  markViews[pane] = view;
  if (!load) return;
  const all = [markViews.main, markViews.split].filter((v): v is MarkView => v !== null);
  if (all.length > 0) void loadMarks(caseId, all);
}

export function toggleMarks(caseId: string): void {
  const s = store.state.sessions[caseId];
  if (!s) return;
  store.patchSession(caseId, { showMarks: !s.showMarks });
  schedulePersist(caseId);
}

/** Show or hide the feature track above the grid. The choice is part of the case's view. */
export function toggleFeatureTrack(caseId: string): void {
  const s = store.state.sessions[caseId];
  if (!s) return;
  store.patchSession(caseId, { showFeatures: !s.showFeatures, featureList: s.showFeatures ? null : s.featureList });
  schedulePersist(caseId);
}

/**
 * Read the annotation for the feature track at the current revision. The answer is used only if the tab, the revision and the
 * newest request still match, so a late answer never paints features at the place they had before an edit.
 */
const featureGens = new Map<string, number>();
export async function loadFeatureTrack(caseId: string): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s || !s.showFeatures) return;
  const revision = s.summary.revision;
  const generation = s.generation;
  const mine = (featureGens.get(caseId) ?? 0) + 1;
  featureGens.set(caseId, mine);
  try {
    const list = await api<FeatureList>('features.list', { caseId, revision });
    const now = store.state.sessions[caseId];
    if (!now || now.generation !== generation || now.summary.revision !== revision || mine !== featureGens.get(caseId) || !now.showFeatures) return;
    store.patchSession(caseId, { featureList: list });
  } catch (e) {
    const now = store.state.sessions[caseId];
    if (now && now.generation === generation && mine === featureGens.get(caseId)) store.patchSession(caseId, { featureList: null });
    store.toast('error', errorOf(e).message, errorOf(e).action);
  }
}

// ---------------------------------------------------------------- editing the annotation

/** What the feature form starts from. The form is a dialog over whatever is open; it does not replace a side panel. `col` and `colEnd` are the zero-based inclusive alignment columns a new feature covers. */
export interface FeatureSeed {
  caseId: string;
  recordId: string;
  ref: string | null;
  col?: number;
  colEnd?: number;
}

/** A feature as the form writes it: the key, the location in GenBank syntax and the qualifiers (a null value is a flag). */
export interface FeatureInput {
  key: string;
  location: string;
  qualifiers: { name: string; value: string | null }[];
}

export type FeatureCheck = { ok: true; preview: PreviewResult } | { ok: false; message: string; action?: string | undefined; code?: string | undefined };

/** Open the form for a new feature over the selected columns, or for one that exists (`ref`). */
export function openFeatureForm(caseId: string, ref: string | null = null, recordId?: string): void {
  const s = store.state.sessions[caseId];
  if (!s) return;
  const record = recordId ?? s.sel?.recordId ?? s.summary.records[0]?.id;
  if (!record) {
    store.toast('info', 'This case has no record to annotate.');
    return;
  }
  const seed: FeatureSeed = ref === null && s.sel && s.sel.recordId === record ? { caseId, recordId: record, ref, col: s.sel.col, colEnd: s.sel.colEnd } : { caseId, recordId: record, ref };
  store.set({ featureEdit: seed });
}

export function closeFeatureForm(): void {
  store.set({ featureEdit: null });
}

/** The feature as it is now, or the starting point of a new one, from the application layer. Nothing is written. */
export async function loadFeatureDraft(seed: FeatureSeed): Promise<{ ok: true; draft: FeatureDraft } | { ok: false; message: string; action?: string | undefined }> {
  const s = store.state.sessions[seed.caseId];
  if (!s) return { ok: false, message: 'This case is not open.' };
  try {
    const draft = await api<FeatureDraft>('features.draft', {
      caseId: seed.caseId, revision: s.summary.revision, recordId: seed.recordId, ref: seed.ref,
      ...(seed.ref === null && seed.col !== undefined && seed.colEnd !== undefined ? { colStart: seed.col, colEnd: seed.colEnd } : {}),
    });
    return { ok: true, draft };
  } catch (e) {
    const err = errorOf(e);
    return { ok: false, message: err.message, action: err.action };
  }
}

/**
 * What saving a feature would do, from the application layer: the one-line summary and any cautions. `feature` is the new
 * version, 'removed' to delete it, or null to put back the file's version (or to drop a feature made here).
 */
export async function previewFeature(caseId: string, recordId: string, ref: string | null, feature: FeatureInput | 'removed' | null): Promise<FeatureCheck> {
  const s = store.state.sessions[caseId];
  if (!s) return { ok: false, message: 'This case is not open.' };
  try {
    const operation = { kind: 'setFeature', recordId, ref, feature: feature && feature !== 'removed' ? { key: feature.key.trim(), location: feature.location.trim(), qualifiers: feature.qualifiers } : feature } as OperationInput;
    const preview = await api<PreviewResult>('edit.preview', { caseId, baseRevision: s.summary.revision, operation });
    return { ok: true, preview };
  } catch (e) {
    const err = errorOf(e);
    return { ok: false, message: err.message, action: err.action, code: err.code };
  }
}

/** Write a previewed feature edit as one revision. Undo takes it back in one step. */
export async function commitFeature(caseId: string, preview: PreviewResult, after = 'Undo takes it back.'): Promise<boolean> {
  const s = store.state.sessions[caseId];
  if (!s) return false;
  try {
    await ownWrite(caseId, async () => {
      const r = await api<CommitResult>('edit.commit', { caseId, requestId: requestId(), previewId: preview.previewId, baseRevision: preview.baseRevision });
      await applyResult(caseId, r, false);
      store.patchSession(caseId, { changed: true });
    });
    store.set({ annotationTick: store.state.annotationTick + 1 });
    schedulePersist(caseId);
    store.toast('info', `${preview.summary}. ${after}`);
    return true;
  } catch (e) {
    const err = errorOf(e);
    store.toast('error', err.message, err.action);
    return false;
  }
}

/** Delete a feature, or put the file's version back, in one step. Both are revisions that Undo reverses. */
export async function removeFeature(caseId: string, recordId: string, ref: string, how: 'delete' | 'restore'): Promise<boolean> {
  const check = await previewFeature(caseId, recordId, ref, how === 'delete' ? 'removed' : null);
  if (!check.ok) {
    store.toast('error', check.message, check.action);
    return false;
  }
  return commitFeature(caseId, check.preview, how === 'delete' ? 'Undo (Ctrl+Z) brings it back.' : 'Undo (Ctrl+Z) returns to the edited version.');
}

/**
 * The feature under the selection, by the same placement the track uses. One match opens it; none or several say so, so a key press
 * never edits a feature the person did not mean.
 */
export async function featureAtSelection(caseId: string): Promise<{ recordId: string; ref: string; key: string; label: string; origin: string } | 'none' | 'several' | null> {
  const s = store.state.sessions[caseId];
  if (!s?.sel) return null;
  try {
    const revision = s.summary.revision;
    const list = s.featureList && s.featureList.revision === revision ? s.featureList : await api<FeatureList>('features.list', { caseId, revision });
    const here = store.state.sessions[caseId];
    if (!here || here.summary.revision !== revision || !here.sel) return null;
    const hits = coveringAt(buildTrack(list, here.sel.recordId), here.sel.col);
    if (hits.length === 0) return 'none';
    if (hits.length > 1) return 'several';
    const f = hits[0]!;
    return { recordId: here.sel.recordId, ref: f.ref, key: f.key, label: f.label, origin: f.origin };
  } catch (e) {
    store.toast('error', errorOf(e).message, errorOf(e).action);
    return null;
  }
}

/** Edit or delete the feature under the selection, from the keyboard. */
export async function actOnFeatureAtSelection(caseId: string, what: 'edit' | 'delete'): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return;
  if (!s.sel) {
    store.toast('info', 'Select a place inside the feature first.');
    return;
  }
  const hit = await featureAtSelection(caseId);
  if (hit === null) return;
  if (hit === 'none') {
    store.toast('info', 'No feature covers the selected place.', 'Add one with Add a feature at the selection.');
    return;
  }
  if (hit === 'several') {
    store.toast('info', 'More than one feature covers the selected place.', 'Choose one in Annotated features, or click it in the track.');
    openPanel('features');
    return;
  }
  if (what === 'edit') openFeatureForm(caseId, hit.ref, hit.recordId);
  else await removeFeature(caseId, hit.recordId, hit.ref, 'delete');
}

/** Visit the next or previous deletion mark in reading order. Works even when the marks are hidden. */
export async function stepMark(caseId: string, direction: 'next' | 'previous'): Promise<MarkStep | null> {
  const s = store.state.sessions[caseId];
  if (!s) return null;
  try {
    // A mark sits on the left edge of a column. Stepping from a selection must not skip a mark on its own first column, unless
    // that mark is the one the person just arrived at.
    const here = s.sel ? { recordId: s.sel.recordId, col: s.sel.col, onFocused: s.markFocus === `${s.sel.recordId}:${s.sel.col}` } : null;
    const from = here ? { recordId: here.recordId, boundary: direction === 'next' && !here.onFocused ? here.col - 1 : here.col } : null;
    const step = await api<MarkStep>('marks.step', { caseId, revision: s.summary.revision, direction, from: from && from.boundary >= 0 ? from : (direction === 'next' ? null : from) });
    const now = store.state.sessions[caseId];
    if (!now || now.generation !== s.generation || now.summary.revision !== s.summary.revision) return null;
    if (!step.mark) {
      store.toast('info', 'No deletion marks in this case.');
      return step;
    }
    pushNav(caseId);
    const col = Math.min(step.mark.boundary, Math.max(0, now.summary.width - 1));
    store.patchSession(caseId, { sel: rangeSelection(step.mark.recordId, col, col), markFocus: step.mark.markId });
    requestScroll(caseId, 'center');
    void refreshReadout(caseId);
    void loadMarks(caseId);
    store.patchSession(caseId, { status: `Deletion mark ${step.index} of ${step.total}${step.wrapped ? ' (continued from the other end)' : ''}` });
    return step;
  } catch (e) {
    store.toast('error', errorOf(e).message, errorOf(e).action);
    return null;
  }
}

export async function setReference(caseId: string, recordId: string | null): Promise<void> {
  store.patchSession(caseId, { referenceId: recordId, dim: recordId ? (store.state.sessions[caseId]?.dim ?? false) : false });
  await refreshReference(caseId);
}

/** The pinned rows of a case that exist in its current revision, with their row numbers (zero-based). */
export function pinnedRows(s: Session): { id: string; row: number }[] {
  const present = new Set(s.summary.records.map((r) => r.id));
  return livePins(s.pinned, present).map((id) => ({ id, row: rowIndexOf(s, id) }));
}

/** Pin the record (default: the selected one) above the grid, or unpin it. Only the view changes; the content never does. */
export function togglePinRow(caseId: string, recordId?: string): void {
  const s = store.state.sessions[caseId];
  if (!s) return;
  const id = recordId ?? s.sel?.recordId;
  if (!id) { store.toast('info', 'Select a row first.', 'Click a cell, then pin its row.'); return; }
  const { next, result } = togglePin(s.pinned, new Set(s.summary.records.map((r) => r.id)), id);
  if (result === 'full') { store.toast('info', `At most ${MAX_PINNED_ROWS} rows can be pinned.`, 'Unpin one first.'); return; }
  if (result === 'unknown') return;
  store.patchSession(caseId, { pinned: next });
  schedulePersist(caseId);
}

// ---------------------------------------------------------------- hiding and filtering rows

/**
 * Hide exactly these records, replacing what was hidden before. The case itself is untouched: the records stay in it, in exports
 * and in every operation on the whole case. Refused when no record would be left. The selection, if it was on a record that is
 * now hidden, moves to the nearest shown record in the same column.
 */
export function setHiddenRows(caseId: string, hiddenIds: readonly string[], message?: string): boolean {
  const s = store.state.sessions[caseId];
  if (!s) return false;
  const present = new Set(s.summary.records.map((r) => r.id));
  const next = liveHidden(hiddenIds, present);
  if (next.length >= present.size) {
    store.toast('info', 'At least one record has to stay shown.', 'Choose conditions that some record meets, or show all rows.');
    return false;
  }
  const patch: Partial<Session> = { hidden: next };
  const anchorId = s.sel?.rowAnchor !== undefined ? s.summary.records[s.sel.rowAnchor]?.id : undefined;
  // A selection with an end on a hidden record is replaced by one cell on the nearest shown record.
  if (s.sel && (next.includes(s.sel.recordId) || (anchorId !== undefined && next.includes(anchorId)))) {
    const view = buildRowView(s.summary.records.map((r) => r.id), next);
    const row = view.nearest(rowIndexOf(s, s.sel.recordId));
    const rec = s.summary.records[row];
    if (rec) patch.sel = rangeSelection(rec.id, s.sel.col, s.sel.col);
    patch.preview = null;
  }
  store.patchSession(caseId, patch);
  schedulePersist(caseId);
  if (patch.sel) void refreshReadout(caseId);
  const shown = present.size - next.length;
  store.toast('info', message ?? (next.length === 0 ? `All ${present.size} rows are shown.` : `Showing ${shown} of ${present.size} records. The ${next.length} hidden ${next.length === 1 ? 'record is' : 'records are'} still in the case.`));
  return true;
}

/** The rows of the selection that are shown: one for an ordinary selection, several for a block. */
export function selectedRowIds(s: Session): string[] {
  const r = selectionRows(s);
  if (!r) return [];
  return rowViewOf(s).between(r.first, r.last).map((row) => (s.summary.records[row] as { id: string }).id);
}

/** Hide the selected rows, keeping the ones already hidden. */
export function hideSelectedRows(caseId: string): boolean {
  const s = store.state.sessions[caseId];
  if (!s) return false;
  const ids = selectedRowIds(s);
  if (ids.length === 0) { store.toast('info', 'Select a row first.', 'Click a cell, then hide its row.'); return false; }
  return setHiddenRows(caseId, [...s.hidden, ...ids]);
}

/** Hide every record except the selected rows. */
export function showOnlySelectedRows(caseId: string): boolean {
  const s = store.state.sessions[caseId];
  if (!s) return false;
  const keep = new Set(selectedRowIds(s));
  if (keep.size === 0) { store.toast('info', 'Select a row first.', 'Click a cell, then show only its row.'); return false; }
  return setHiddenRows(caseId, s.summary.records.filter((r) => !keep.has(r.id)).map((r) => r.id));
}

/** Hide every record except these (a clade of a tree, for one). Only the view changes. */
export function showOnlyRecords(caseId: string, ids: readonly string[], message?: string): boolean {
  const s = store.state.sessions[caseId];
  if (!s) return false;
  const keep = new Set(ids);
  if (!s.summary.records.some((r) => keep.has(r.id))) { store.toast('info', 'None of these records is in the case any more.'); return false; }
  return setHiddenRows(caseId, s.summary.records.filter((r) => !keep.has(r.id)).map((r) => r.id), message);
}

/** Hide these records, keeping the ones already hidden. Only the view changes. */
export function hideRecords(caseId: string, ids: readonly string[], message?: string): boolean {
  const s = store.state.sessions[caseId];
  if (!s) return false;
  return setHiddenRows(caseId, [...s.hidden, ...ids], message);
}

export function showAllRows(caseId: string): void {
  const s = store.state.sessions[caseId];
  if (!s) return;
  if (s.hidden.length === 0) { store.toast('info', 'All rows are already shown.'); return; }
  store.patchSession(caseId, { hidden: [] });
  schedulePersist(caseId);
  store.toast('info', `All ${s.summary.records.length} rows are shown.`);
}

// ---------------------------------------------------------------- residue groups (a view of the sequence, never an edit)

const schemeCache = new Map<string, Promise<GroupSchemeView[]>>();

/** The schemes for the case's alphabet. They are constants of the program, so one answer per alphabet is kept. */
export function loadGroupSchemes(caseId: string): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return Promise.resolve();
  const generation = s.generation;
  const alphabet = s.summary.alphabet;
  let job = schemeCache.get(alphabet);
  if (!job) {
    job = api<GroupSchemeView[]>('groups.schemes', { alphabet });
    schemeCache.set(alphabet, job);
    job.catch(() => schemeCache.delete(alphabet));
  }
  return job.then((defs) => {
    const now = store.state.sessions[caseId];
    if (!now || now.generation !== generation) return;
    const known = now.groupScheme ? defs.find((d) => d.id === now.groupScheme) : undefined;
    // A saved scheme that this alphabet does not have is dropped; a saved choice of groups is cut down to the ones that exist.
    store.patchSession(caseId, known
      ? { groupDefs: defs, groupsOn: resolveGroups(known, now.groupsOn) }
      : { groupDefs: defs, groupScheme: null, groupsOn: null });
  }).catch(() => { /* the panel says so when it is opened */ });
}

export function groupSchemeOf(s: Session): GroupSchemeView | null {
  return s.groupScheme && s.groupDefs ? s.groupDefs.find((d) => d.id === s.groupScheme) ?? null : null;
}

const paintMemo = new Map<string, { scheme: GroupSchemeView; on: string[]; paint: GroupPaint }>();
/** The tint table for what is highlighted, or null when nothing is. Rebuilt only when the scheme or the choice changes. */
export function groupPaintOf(s: Session): GroupPaint | null {
  const scheme = groupSchemeOf(s);
  if (!scheme || !s.groupsOn || s.groupsOn.length === 0) return null;
  const hit = paintMemo.get(s.caseId);
  if (hit && hit.scheme === scheme && hit.on === s.groupsOn) return hit.paint;
  const paint = buildGroupPaint(scheme, s.groupsOn);
  paintMemo.set(s.caseId, { scheme, on: s.groupsOn, paint });
  return paint;
}

/** Choose the scheme the grid is tinted by (null for none). Every group of it starts highlighted. Only the view changes. */
export async function chooseGroupScheme(caseId: string, schemeId: string | null): Promise<void> {
  let s = store.state.sessions[caseId];
  if (!s) return;
  if (schemeId !== null && !s.groupDefs) { await loadGroupSchemes(caseId); s = store.state.sessions[caseId]; if (!s) return; }
  const scheme = schemeId === null ? null : s.groupDefs?.find((d) => d.id === schemeId) ?? null;
  if (schemeId !== null && !scheme) { store.toast('error', 'That grouping does not exist for this kind of sequence.', 'Choose one from the list.'); return; }
  store.patchSession(caseId, { groupScheme: scheme ? scheme.id : null, groupsOn: scheme ? scheme.groups.map((g) => g.id) : null });
  schedulePersist(caseId);
}

/** Highlight or stop highlighting one group of the scheme. */
export function toggleGroup(caseId: string, groupId: string): void {
  const s = store.state.sessions[caseId];
  const scheme = s && groupSchemeOf(s);
  if (!s || !scheme) return;
  store.patchSession(caseId, { groupsOn: toggledGroups(scheme, s.groupsOn ?? [], groupId) });
  schedulePersist(caseId);
}

/** Highlight every group of the scheme, or none. */
export function setAllGroups(caseId: string, on: boolean): void {
  const s = store.state.sessions[caseId];
  const scheme = s && groupSchemeOf(s);
  if (!s || !scheme) return;
  store.patchSession(caseId, { groupsOn: on ? scheme.groups.map((g) => g.id) : [] });
  schedulePersist(caseId);
}

/** How many symbols of each group the case holds, and the selected record holds, for the scheme in use. Read-only. */
export function groupComposition(caseId: string): Promise<GroupComposition | null> {
  const s = store.state.sessions[caseId];
  if (!s || !s.groupScheme) return Promise.resolve(null);
  return api<GroupComposition>('groups.composition', { caseId, revision: s.summary.revision, schemeId: s.groupScheme, ...(s.sel ? { recordId: s.sel.recordId } : {}) });
}

/** Go to the next or previous stretch of the highlighted groups along the row of the selected cell. Navigation only. */
export async function stepGroups(caseId: string, dir: 1 | -1): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return;
  const scheme = groupSchemeOf(s);
  if (!scheme || !s.groupsOn || s.groupsOn.length === 0) { store.toast('info', 'Choose a grouping and at least one group first.', 'Open Residue groups from the View menu.'); return; }
  if (!s.sel) { store.toast('info', 'Select a cell first.', 'The walk runs along the row of the selected cell.'); return; }
  try {
    const r = await api<RowStep>('groups.step', { caseId, revision: s.summary.revision, recordId: s.sel.recordId, from: dir === 1 ? s.sel.colEnd : s.sel.col, direction: dir === 1 ? 'next' : 'previous', schemeId: scheme.id, groupIds: s.groupsOn });
    const now = store.state.sessions[caseId];
    if (!now || now.summary.revision !== s.summary.revision) return;
    const names = scheme.groups.filter((g) => s.groupsOn?.includes(g.id)).map((g) => g.label).join(', ');
    if (!r.stop) { store.toast('info', `This row has no ${names}.`); return; }
    gotoRange(caseId, { recordId: s.sel.recordId, col: r.stop.start, colEnd: r.stop.end - 1 });
    const len = r.stop.end - r.stop.start;
    store.toast('info', `${names}: ${len === 1 ? 'column' : 'columns'} ${r.stop.start + 1}${len === 1 ? '' : `–${r.stop.end}`}${r.stop.wrapped ? ` (came round to the ${dir === 1 ? 'first' : 'last'} one in this row)` : ''}.`);
  } catch (e) {
    const err = errorOf(e);
    store.toast('error', err.message, err.action);
  }
}

/** The values a filter compares, from the application layer, tied to the revision they were computed for. */
export interface FilterData { revision: string; values: FilterValues }

export async function loadFilterData(caseId: string, referenceId: string | null): Promise<FilterData | { error: string }> {
  const s = store.state.sessions[caseId];
  if (!s) return { error: 'This case is not open.' };
  try {
    const m = await api<RowMeasures>('analysis.measures', { caseId, revision: s.summary.revision, ...(referenceId ? { referenceId } : {}) });
    const map = <T,>(list: readonly T[] | null) => (list ? new Map(m.recordIds.map((id, i) => [id, list[i] as T] as const)) : null);
    return { revision: m.revision, values: { gapShare: map(m.gapShare), ambiguous: map(m.ambiguous), identity: map(m.identity) } };
  } catch (e) {
    return { error: errorOf(e).message };
  }
}

/** What a set of conditions would show, for the dialog. Nothing changes until `setHiddenRows` is called with its `hidden` list. */
export function previewRowFilter(s: Session, criteria: FilterCriteria, values: FilterValues): FilterOutcome {
  return applyFilter(s.summary.records, values, criteria);
}

export function needsMeasures(criteria: FilterCriteria): boolean {
  const n = neededMeasures(criteria);
  return n.gapShare || n.ambiguous || n.identity;
}

export type SortRequest = Pick<SortOperation, 'by' | 'direction'> & { referenceId?: string | undefined };

export type SortPreview = { ok: true; preview: PreviewResult } | { ok: false; message: string; action?: string | undefined };

/** What sorting would do, from the application layer. Nothing is written. A refusal is returned as words for the dialog. */
export async function previewSort(caseId: string, req: SortRequest): Promise<SortPreview> {
  const s = store.state.sessions[caseId];
  if (!s) return { ok: false, message: 'This case is not open.' };
  try {
    const operation: SortOperation = { kind: 'sortRecords', by: req.by, direction: req.direction, ...(req.by === 'identity' && req.referenceId ? { referenceId: req.referenceId } : {}) };
    const preview = await api<PreviewResult>('edit.preview', { caseId, baseRevision: s.summary.revision, operation });
    return { ok: true, preview };
  } catch (e) {
    const err = errorOf(e);
    return { ok: false, message: err.message, action: err.action };
  }
}

/** Write a previewed sort as one revision. Undo puts the rows back in one step. */
export async function commitSort(caseId: string, preview: PreviewResult): Promise<boolean> {
  const s = store.state.sessions[caseId];
  if (!s) return false;
  try {
    await ownWrite(caseId, async () => {
      const r = await api<CommitResult>('edit.commit', { caseId, requestId: requestId(), previewId: preview.previewId, baseRevision: preview.baseRevision });
      await applyResult(caseId, r, false);
      store.patchSession(caseId, { changed: true });
    });
    store.toast('info', `${preview.summary}. Undo puts the rows back.`);
    return true;
  } catch (e) {
    const err = errorOf(e);
    store.toast('error', err.message, err.action);
    return false;
  }
}

export type RemovePreview = { ok: true; preview: PreviewResult } | { ok: false; message: string; action?: string | undefined };

/** What taking these records out of the case would do, from the application layer. Nothing is written. */
export async function previewRemoveRecords(caseId: string, recordIds: readonly string[]): Promise<RemovePreview> {
  const s = store.state.sessions[caseId];
  if (!s) return { ok: false, message: 'This case is not open.' };
  try {
    const preview = await api<PreviewResult>('edit.preview', { caseId, baseRevision: s.summary.revision, operation: { kind: 'removeRecords', recordIds: [...recordIds] } });
    return { ok: true, preview };
  } catch (e) {
    const err = errorOf(e);
    return { ok: false, message: err.message, action: err.action };
  }
}

/** Write a previewed removal as one revision. Undo brings the records back, with every symbol and every measured quality value. */
export async function commitRemoveRecords(caseId: string, preview: PreviewResult): Promise<boolean> {
  const s = store.state.sessions[caseId];
  if (!s) return false;
  try {
    await ownWrite(caseId, async () => {
      const r = await api<CommitResult>('edit.commit', { caseId, requestId: requestId(), previewId: preview.previewId, baseRevision: preview.baseRevision });
      await applyResult(caseId, r, false);
      store.patchSession(caseId, { changed: true });
    });
    store.toast('info', `${preview.summary}. Undo brings ${preview.summary.startsWith('Remove record ') ? 'it' : 'them'} back.`);
    return true;
  } catch (e) {
    const err = errorOf(e);
    store.toast('error', err.message, err.action);
    return false;
  }
}

export type QualityOpInput = Extract<OperationInput, { kind: 'qualityTrim' | 'qualityRemove' }>;

/** What a change decided by measured quality would do to this case, from the application layer. Nothing is written. */
export async function previewQualityOp(caseId: string, operation: QualityOpInput): Promise<RemovePreview> {
  const s = store.state.sessions[caseId];
  if (!s) return { ok: false, message: 'This case is not open.' };
  try {
    const preview = await api<PreviewResult>('edit.preview', { caseId, baseRevision: s.summary.revision, operation });
    return { ok: true, preview };
  } catch (e) {
    const err = errorOf(e);
    return { ok: false, message: err.message, action: err.action };
  }
}

/** Write a previewed change on measured quality as one revision. Undo gives back every base and every read, with its measured quality. */
export async function commitQualityOp(caseId: string, preview: PreviewResult): Promise<boolean> {
  const s = store.state.sessions[caseId];
  if (!s) return false;
  try {
    await ownWrite(caseId, async () => {
      const r = await api<CommitResult>('edit.commit', { caseId, requestId: requestId(), previewId: preview.previewId, baseRevision: preview.baseRevision });
      await applyResult(caseId, r, false);
      store.patchSession(caseId, { changed: true });
    });
    store.toast('info', `${preview.summary}. Undo ${preview.kind === 'trimRecords' ? 'puts the cut bases back' : 'brings the reads back'}.`);
    return true;
  } catch (e) {
    const err = errorOf(e);
    store.toast('error', err.message, err.action);
    return false;
  }
}

/**
 * Make one change to the text of a case from the trace view: previewed by the application layer, then written as one revision with the
 * reason the person gave (kept with the revision and listed with the change). Undo reverses it. Returns the message of a refusal, or null.
 */
export async function commitTraceEdit(caseId: string, operation: OperationInput, reason: string): Promise<{ message: string; action?: string | undefined } | null> {
  const s = store.state.sessions[caseId];
  if (!s) return { message: 'This case is not open.' };
  try {
    const preview = await api<PreviewResult>('edit.preview', { caseId, baseRevision: s.summary.revision, operation });
    await ownWrite(caseId, async () => {
      const r = await api<CommitResult>('edit.commit', { caseId, requestId: requestId(), previewId: preview.previewId, baseRevision: preview.baseRevision, ...(reason.trim() ? { reason: reason.trim().slice(0, 500) } : {}) });
      await applyResult(caseId, r, false);
      store.patchSession(caseId, { changed: true });
    });
    schedulePersist(caseId);
    return null;
  } catch (e) {
    const err = errorOf(e);
    return { message: err.message, action: err.action };
  }
}

/** Offer the base calls of the trace being viewed as a new case: the usual import preview opens, and nothing is stored until it is confirmed. */
export async function traceToCase(): Promise<void> {
  const t = store.state.trace;
  const f = t?.files[t.index];
  if (!t || !f) return;
  store.set({ trace: { ...t, busy: true } });
  try {
    const p = await api<ImportPreview>('trace.baseCallCase', { grantId: f.grantId });
    store.set({ trace: null, importing: { previews: [p], index: 0, aligned: false, alphabet: p.detection.unambiguous ? p.suggested.alphabet : 'dna', busy: false, error: null } });
  } catch (e) {
    const err = errorOf(e);
    store.set({ trace: { ...t, busy: false } });
    store.toast('error', err.message, err.action);
  }
}

export async function addBookmark(caseId: string, note: string): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s?.sel) return;
  try {
    await api('bookmarks.add', { caseId, revision: s.summary.revision, recordId: s.sel.recordId, column: s.sel.col, note });
    await refreshSide(caseId);
  } catch (e) {
    store.toast('error', errorOf(e).message, errorOf(e).action);
  }
}

export async function exportCopy(kind: 'aligned-fasta' | 'original-copy' | 'change-report' | 'clustal' | 'phylip' | 'stockholm' | 'msf' | 'nexus' | 'genbank' | 'embl' | 'gff3' | 'fastq', opts: { includeSymbols?: boolean; includeHeaders?: boolean; nameMode?: 'whole' | 'first-word'; withSequences?: boolean; declaredQuality?: number } = {}): Promise<void> {
  const s = activeSession(store.state);
  if (!s) return;
  const base = fileStem(s.summary.alias);
  const suggested = kind === 'clustal' ? `${base}.aln` : kind === 'phylip' ? `${base}.phy` : kind === 'stockholm' ? `${base}.sto` : kind === 'msf' ? `${base}.msf` : kind === 'nexus' ? `${base}.nex` : kind === 'genbank' ? `${base}.gb` : kind === 'embl' ? `${base}.embl` : kind === 'gff3' ? `${base}.gff3` : kind === 'fastq' ? `${base}.fastq` : kind === 'aligned-fasta' ? `${base}-reviewed.fasta` : kind === 'original-copy' ? `${base}-original.fasta` : `${base}-changes.tsv`;
  store.set({ exporting: { result: null, error: null, busy: true, kind } });
  try {
    const picked = await api<PickSaveResult>('files.pickSave', { suggestedName: suggested, kind: kind === 'change-report' ? 'report' : kind === 'clustal' || kind === 'phylip' || kind === 'stockholm' || kind === 'msf' || kind === 'nexus' || kind === 'genbank' || kind === 'embl' || kind === 'gff3' || kind === 'fastq' ? kind : 'fasta' });
    if (picked.cancelled) {
      store.set({ exporting: null });
      return;
    }
    const result = await runJob('Writing the file', (jobId) => api<ExportResult>('export.run', {
      caseId: s.caseId, requestId: requestId(), grantId: picked.grant.grantId, kind, ...opts, jobId,
    }));
    store.set({ exporting: { result, error: null, busy: false, kind } });
    store.patchSession(s.caseId, { history: null });
  } catch (e) {
    if (wasStopped(e)) {
      store.set({ exporting: null });
      store.toast('info', 'Stopped. The file was not written.');
      return;
    }
    store.set({ exporting: { result: null, error: errorOf(e), busy: false, kind } });
  }
}

/**
 * Write a report of the open case (HTML, or one table as CSV). The file name that is suggested uses the name of the case, which is the
 * person's own choice of file name; the report itself holds that name only if names were asked for.
 */
export async function writeReport(format: 'html' | 'records-csv' | 'identity-csv' | 'runs-csv', opts: { includeNames: boolean; includeSequences: boolean; includeTime: boolean }): Promise<void> {
  const s = activeSession(store.state);
  if (!s) return;
  const base = fileStem(s.summary.alias);
  const suggested = format === 'html' ? `${base}.report.html` : `${base}.${format.replace('-csv', '')}.csv`;
  store.set({ exporting: { result: null, error: null, busy: true, kind: 'report' } });
  try {
    const picked = await api<PickSaveResult>('files.pickSave', { suggestedName: suggested, kind: format === 'html' ? 'html' : 'csv' });
    if (picked.cancelled) { store.set({ exporting: null }); return; }
    const result = await api<ExportResult>('report.write', { caseId: s.caseId, requestId: requestId(), grantId: picked.grant.grantId, format, ...opts });
    store.set({ exporting: { result, error: null, busy: false, kind: 'report' } });
  } catch (e) {
    store.set({ exporting: { result: null, error: errorOf(e), busy: false, kind: 'report' } });
  }
}

/** Save a checked copy of the whole case (original snapshot, every revision, bookmarks, review notes). */
export async function backupCase(): Promise<void> {
  const s = activeSession(store.state);
  if (!s) return;
  const base = fileStem(s.summary.alias);
  try {
    const picked = await api<PickSaveResult>('files.pickSave', { suggestedName: `${base}.ssbackup`, kind: 'backup' });
    if (picked.cancelled) return;
    const r = await api<BackupResult>('backup.create', { caseId: s.caseId, grantId: picked.grant.grantId });
    if (r.verified) store.toast('info', `Backup saved and checked: ${r.fileName}`);
    else store.toast('error', `The backup was written but did not pass its check: ${r.fileName}`, 'Save it again to another place.');
  } catch (e) {
    store.toast('error', errorOf(e).message, errorOf(e).action);
  }
}

/**
 * Give a case another display name. The name is a label for the list and the tabs only: it is not part of the history, the
 * sequences or any export. Resolves to a message when the name cannot be used, otherwise null.
 */
export async function renameCase(caseId: string, alias: string): Promise<string | null> {
  const name = alias.trim();
  if (!name) return 'Enter a name for the case.';
  if (name.length > 120) return 'Use at most 120 characters.';
  try {
    await api('cases.rename', { caseId, alias: name });
    const summary = await api<CaseSummary>('cases.open', { caseId });
    store.patchSession(caseId, { summary });
    await refreshCases();
    store.toast('info', `Case renamed to “${displayName(name)}”.`);
    return null;
  } catch (e) {
    return errorOf(e).message;
  }
}

/** Start a move of the selected record up or down, already reviewed so Enter confirms it. */
export function startMoveRow(caseId: string, by: -1 | 1): void {
  const s = store.state.sessions[caseId];
  if (!s?.sel) return;
  const from = s.summary.records.findIndex((r) => r.id === s.sel!.recordId);
  // The record changes places with the next shown record, so with a filter on the move is always visible.
  const to = from < 0 ? -1 : rowViewOf(s).step(from, by);
  if (from < 0 || to < 0 || to === from) {
    store.toast('info', by < 0 ? 'This record is already the first row.' : 'This record is already the last row.');
    return;
  }
  beginDraft(caseId, 'move');
  updateDraft(caseId, { count: to + 1 });
  void requestPreview(caseId);
}

/** Pin or unpin a case; pinned cases stay at the top of the recent list. */
export async function togglePinCase(caseId: string): Promise<void> {
  const cur = store.state.cases.find((c) => c.caseId === caseId);
  try {
    await api('cases.pin', { caseId, pinned: !cur?.pinned });
    await refreshCases();
  } catch (e) {
    store.toast('error', errorOf(e).message, errorOf(e).action);
  }
}

/** Reconnect the original file after the stored snapshot went missing. The file is accepted only when its digest matches. */
export async function locateOriginal(caseId: string): Promise<void> {
  try {
    const picked = await api<PickOpenResult>('files.pickOpen', { multiple: false });
    if (picked.cancelled) return;
    const first = picked.grants[0];
    if (!first) return;
    const check = await api<SourceCheck>('cases.locateSource', { caseId, grantId: first.grantId });
    await refreshCases();
    if (store.state.sessions[caseId]) {
      const summary = await api<CaseSummary>('cases.open', { caseId });
      store.patchSession(caseId, { summary, status: 'Original reconnected' });
    }
    store.toast(check.ok ? 'info' : 'error', check.message, check.action);
  } catch (e) {
    store.toast('error', errorOf(e).message, errorOf(e).action);
  }
}

/** Open the sample alignment that ships with the program (invented sequences, for learning). Opened again if it already exists. */
export async function openSample(): Promise<void> {
  try {
    const r = await api<{ caseId: string; created: boolean }>('sample.open', {});
    await refreshCases();
    await openCase(r.caseId);
    store.toast('info', r.created ? 'Sample alignment opened. The sequences are invented; change them freely, Undo (Ctrl+Z) takes each change back.' : 'Sample alignment opened again.');
  } catch (e) {
    store.toast('error', errorOf(e).message, errorOf(e).action);
  }
}

/** Open the sample alignment and start the guided tour on it. */
export async function startTour(): Promise<void> {
  await openSample();
  const s = activeSession(store.state);
  if (!s) return;
  store.set({ tour: { caseId: s.caseId, step: 0, base: s.summary.revision } });
}

export function endTour(): void {
  if (store.state.tour) store.set({ tour: null });
}

/** Move the tour to a step (never beyond the ends). The revision the step starts at is remembered for the edit and undo steps. */
export function tourGo(step: number): void {
  const t = store.state.tour;
  const s = t ? store.state.sessions[t.caseId] : undefined;
  if (!t || !s) return;
  const next = Math.max(0, Math.min(TOUR_STEPS.length - 1, step));
  store.set({ tour: { ...t, step: next, base: s.summary.revision } });
}

/** Finish the steps that the person has already completed by their own actions. Called whenever the case changes. */
export function tourSync(): void {
  const t = store.state.tour;
  const s = t ? store.state.sessions[t.caseId] : undefined;
  if (!t) return;
  if (!s) { store.set({ tour: null }); return; }
  const step = advance(t.step, {
    base: t.base, revision: s.summary.revision, hasSelection: !!s.sel, hasDraft: !!s.draft, hasPreview: !!s.preview, findOpen: store.state.panel === 'search',
  });
  if (step !== t.step) {
    // The base for the next step is the revision as it is now, except that "undo" compares with the revision before the edit.
    const keepBase = TOUR_STEPS[step]?.id === 'undo' ? t.base : s.summary.revision;
    store.set({ tour: { ...t, step, base: keepBase } });
  }
}

/** Restore a case from a backup. The file is validated on a copy first; an existing case with the same identity is kept. */
export async function restoreBackup(): Promise<void> {
  try {
    const picked = await api<PickOpenResult>('files.pickOpen', { multiple: false });
    if (picked.cancelled) return;
    const first = picked.grants[0];
    if (!first) return;
    const r = await api<{ caseId: string; alias: string; revisions: number }>('backup.restore', { grantId: first.grantId });
    await refreshCases();
    await openCase(r.caseId);
    store.toast('info', `Restored from backup with ${r.revisions} revision${r.revisions === 1 ? '' : 's'}. The content was checked against its record.`);
  } catch (e) {
    store.toast('error', errorOf(e).message, errorOf(e).action);
  }
}

export async function loadProviders(): Promise<void> {
  try {
    store.set({ providers: await api<ProviderInfo[]>('review.providers') });
  } catch {
    store.set({ providers: [] });
  }
}

export async function previewReview(caseId: string, reviewId: string, modified?: OperationInput): Promise<PreviewResult | null> {
  const s = store.state.sessions[caseId];
  if (!s) return null;
  try {
    return await api<PreviewResult>('review.preview', { caseId, reviewId, baseRevision: s.summary.revision, ...(modified ? { modified } : {}) });
  } catch (e) {
    const err = errorOf(e);
    store.toast('error', err.message, err.action);
    return null;
  }
}

export async function runReview(caseId: string, provider: 'deterministic' | 'test-fixture', checks: string[]): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return;
  try {
    const r = await api<{ items: number }>('review.run', { caseId, revision: s.summary.revision, provider, checks });
    await refreshSide(caseId);
    await refreshCases();
    store.toast('info', r.items === 0 ? 'The check found nothing to look at.' : `${r.items} ${r.items === 1 ? 'place' : 'places'} to review. Press F8 to visit them.`);
  } catch (e) {
    store.toast('error', errorOf(e).message, errorOf(e).action);
  }
}

export async function decideReview(
  caseId: string, reviewId: string, decision: 'accept' | 'modify' | 'reject' | 'defer' | 'resolve', modified?: OperationInput, reason?: string,
): Promise<void> {
  const s = store.state.sessions[caseId];
  if (!s) return;
  try {
    await ownWrite(caseId, async () => {
      const done = await api<ReviewDecisionResult>('review.decide', {
        caseId, requestId: requestId(), reviewId, baseRevision: s.summary.revision, decision, ...(modified ? { modified } : {}), ...(reason ? { reason } : {}),
      });
      if (done.commit) await applyResult(caseId, done.commit, true);
      else await refreshSide(caseId);
      return done;
    });
    await refreshCases();
    const now = store.state.sessions[caseId];
    if (now && store.state.settings.autoAdvance) {
      const m = nextMark(caseId, 1);
      if (m && marksOf(now).some((x) => x.kind === 'review')) gotoMark(caseId, m);
    }
  } catch (e) {
    const err = errorOf(e);
    store.toast('error', err.message, err.action);
  }
}

export function columnsHint(): number {
  return TILE_COLS;
}

/** Choose one sequence kind for every unclear file of the batch and refresh the list. */
export async function setBatchAlphabet(a: 'dna' | 'rna' | 'protein' | 'unknown', grantIds: string[]): Promise<void> {
  store.set({ batchAlphabet: a });
  try {
    store.set({ batch: await runJob('Checking the files', (jobId) => api<BatchItem[]>('import.batch', { grantIds, commit: false, assumeAlphabet: a, jobId })) });
  } catch (e) {
    store.toast('error', errorOf(e).message, errorOf(e).action);
  }
}

/** Open or close the second view. Closing it gives the keyboard back to the first view. */
export function toggleSplit(): void {
  const sp = store.state.split;
  store.set({ split: { ...sp, open: !sp.open, focus: 'main' } });
}

export function setSplit(patch: Partial<SplitState>): void {
  const sp = store.state.split;
  const frac = patch.frac === undefined ? sp.frac : Math.max(0.2, Math.min(0.8, Math.round(patch.frac * 100) / 100));
  store.set({ split: { ...sp, ...patch, frac } });
}
