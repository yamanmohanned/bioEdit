/**
 * What of an edit session is kept when the program is closed, and how it is brought back (Milestone 3, G4). Pure, so that the rules are
 * tested without a window: the question of a search is kept and the answer is not, Quick edit is never brought back, and a dialog is
 * never reopened.
 */
import type { ViewStateInput } from '@seqstudio/contracts';

export type SavedSearch = NonNullable<ViewStateInput['search']>;
export type SavedMode = NonNullable<ViewStateInput['mode']>;
export type SavedPanel = 'search' | 'history' | 'bookmarks' | 'features' | 'review';

/** The side panels that are reopened. Everything else (a dialog, the command list, help, an export) is not. */
export const RESUMED_PANELS: ReadonlySet<string> = new Set<SavedPanel>(['search', 'history', 'bookmarks', 'features', 'review']);

export function savedPanel(panel: string | null): SavedPanel | null {
  return panel !== null && RESUMED_PANELS.has(panel) ? (panel as SavedPanel) : null;
}

/** Navigate is the default and Quick edit writes at once, so only Review is kept. */
export function savedMode(mode: string): SavedMode {
  return mode === 'review' ? 'review' : 'navigation';
}

/** Review only comes back when nothing is waiting to be applied: an unfinished edit and Review exclude each other. */
export function restoredMode(saved: SavedMode | undefined, hasDraft: boolean): 'navigation' | 'review' {
  return saved === 'review' && !hasDraft ? 'review' : 'navigation';
}

export interface SearchQuestion {
  target: SavedSearch['target'];
  query: string;
  replacement: string;
  caseSensitive: boolean;
  scope: SavedSearch['scope'];
  scopeSelection: SavedSearch['scopeSelection'];
  scopeRecords: string[];
  action: SavedSearch['action'];
  bothStrands: boolean;
  ambiguity: SavedSearch['ambiguity'];
  current: number;
}

/** The question of the find box; nothing is kept for an empty one. The hits are not kept: they belong to one revision. */
export function savedSearch(st: SearchQuestion): SavedSearch | null {
  if (st.query === '') return null;
  return {
    target: st.target, query: st.query, replacement: st.replacement, caseSensitive: st.caseSensitive, scope: st.scope,
    scopeSelection: st.scopeSelection ? { ...st.scopeSelection } : null, scopeRecords: st.scopeRecords.slice(0, 1000),
    action: st.action, bothStrands: st.bothStrands, ambiguity: st.ambiguity, current: Math.max(0, Math.floor(st.current)),
  };
}

/**
 * The question as it can be asked of the case that is open now. A record that no longer exists is left out of the scope, and a scope that
 * has nothing left to point at becomes the whole file (the person sees that in the search panel).
 */
export function restoredSearch(saved: SavedSearch | null | undefined, recordIds: ReadonlySet<string>): SearchQuestion | null {
  if (!saved || saved.query === '') return null;
  const scopeRecords = saved.scopeRecords.filter((r) => recordIds.has(r));
  const scopeSelection = saved.scopeSelection && recordIds.has(saved.scopeSelection.recordId) ? { ...saved.scopeSelection } : null;
  let scope = saved.scope;
  if (scope === 'selection' && !scopeSelection) scope = 'file';
  if (scope === 'records' && scopeRecords.length === 0) scope = 'file';
  return { ...saved, scopeRecords, scopeSelection, scope };
}

/** The match to stand on once the question has been asked again: the saved one when it still exists, else the last one. */
export function resumedCurrent(saved: number, found: number): number {
  return found <= 0 ? 0 : Math.min(Math.max(0, saved), found - 1);
}

export interface WorkspaceShape {
  tabs: readonly string[];
  pinnedTabs: readonly string[];
  active: string | null;
  panel: string | null;
}

/** The part of the window that is kept. Two states with the same key need no save. */
export function workspaceKey(w: WorkspaceShape): string {
  return JSON.stringify([w.tabs, w.pinnedTabs.filter((p) => w.tabs.includes(p)), w.active, savedPanel(w.panel)]);
}

/** Tabs in the order they were saved, leaving out any that did not open. */
export function resumedOrder(saved: readonly string[], opened: ReadonlySet<string>, extra: readonly string[]): string[] {
  const inOrder = saved.filter((id) => opened.has(id));
  const rest = extra.filter((id) => !inOrder.includes(id));
  return [...inOrder, ...rest];
}
