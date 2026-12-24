import { describe, expect, it } from 'vitest';
import { restoredMode, restoredSearch, resumedCurrent, resumedOrder, savedMode, savedPanel, savedSearch, workspaceKey, type SearchQuestion } from '../src/session-resume';

const q = (patch: Partial<SearchQuestion> = {}): SearchQuestion => ({
  target: 'exact', query: 'ACGT', replacement: 'TT', caseSensitive: true, scope: 'file', scopeSelection: null, scopeRecords: [], action: 'replace',
  bothStrands: false, ambiguity: 'certain', current: 3, ...patch,
});

describe('what of a session is kept', () => {
  it('keeps only Navigate and Review: Quick edit is never brought back', () => {
    expect(savedMode('review')).toBe('review');
    expect(savedMode('quick')).toBe('navigation');
    expect(savedMode('navigation')).toBe('navigation');
    expect(restoredMode('review', false)).toBe('review');
    expect(restoredMode('review', true)).toBe('navigation');
    expect(restoredMode(undefined, false)).toBe('navigation');
  });

  it('reopens a side panel and never a dialog', () => {
    for (const p of ['search', 'history', 'bookmarks', 'features', 'review']) expect(savedPanel(p)).toBe(p);
    for (const p of ['goto', 'sort', 'filter', 'analysis', 'export-fastq', 'remove-records', 'rename-case', 'commands', 'help', 'about', 'report', 'bioedit-map', 'quality-trim']) expect(savedPanel(p), p).toBeNull();
    expect(savedPanel(null)).toBeNull();
  });

  it('keeps the question of a search and nothing for an empty one', () => {
    expect(savedSearch(q({ query: '' }))).toBeNull();
    const kept = savedSearch(q({ scope: 'selection', scopeSelection: { recordId: 'a', start: 2, end: 9 } }));
    expect(kept).toMatchObject({ target: 'exact', query: 'ACGT', replacement: 'TT', caseSensitive: true, scope: 'selection', scopeSelection: { recordId: 'a', start: 2, end: 9 }, current: 3 });
    // no hits, no revision, no unchecked matches and no busy flag are in what is kept
    expect(Object.keys(kept ?? {}).sort()).toEqual(['action', 'ambiguity', 'bothStrands', 'caseSensitive', 'current', 'query', 'replacement', 'scope', 'scopeRecords', 'scopeSelection', 'target']);
  });

  it('asks the question of the case that is open: a record that is gone is left out of the scope', () => {
    const ids = new Set(['a', 'b']);
    expect(restoredSearch(q({ scope: 'records', scopeRecords: ['a', 'zz'] }), ids)?.scopeRecords).toEqual(['a']);
    expect(restoredSearch(q({ scope: 'records', scopeRecords: ['zz'] }), ids)?.scope).toBe('file');
    expect(restoredSearch(q({ scope: 'selection', scopeSelection: { recordId: 'zz', start: 0, end: 1 } }), ids)).toMatchObject({ scope: 'file', scopeSelection: null });
    expect(restoredSearch(q({ scope: 'selection', scopeSelection: { recordId: 'b', start: 0, end: 1 } }), ids)).toMatchObject({ scope: 'selection', scopeSelection: { recordId: 'b', start: 0, end: 1 } });
    expect(restoredSearch(null, ids)).toBeNull();
    expect(restoredSearch(q({ query: '' }), ids)).toBeNull();
  });

  it('stands on the saved match when it still exists and on the last one when fewer are found', () => {
    expect(resumedCurrent(3, 10)).toBe(3);
    expect(resumedCurrent(3, 2)).toBe(1);
    expect(resumedCurrent(3, 0)).toBe(0);
    expect(resumedCurrent(-4, 5)).toBe(0);
  });

  it('a change of tabs, pins, the active tab or a side panel changes the key; a dialog and a pin of a closed tab do not', () => {
    const base = { tabs: ['a', 'b'], pinnedTabs: ['a'], active: 'a', panel: null as string | null };
    const k = workspaceKey(base);
    expect(workspaceKey({ ...base, tabs: ['b', 'a'] })).not.toBe(k);
    expect(workspaceKey({ ...base, pinnedTabs: [] })).not.toBe(k);
    expect(workspaceKey({ ...base, active: 'b' })).not.toBe(k);
    expect(workspaceKey({ ...base, panel: 'search' })).not.toBe(k);
    expect(workspaceKey({ ...base, panel: 'goto' })).toBe(k);
    expect(workspaceKey({ ...base, pinnedTabs: ['a', 'closed'] })).toBe(k);
  });

  it('puts the tabs back in the order they were saved and leaves out those that did not open', () => {
    expect(resumedOrder(['c', 'a', 'b'], new Set(['a', 'b', 'c']), [])).toEqual(['c', 'a', 'b']);
    expect(resumedOrder(['c', 'a', 'b'], new Set(['a', 'c']), [])).toEqual(['c', 'a']);
    // a tab opened by something else during the restore (a file named on the command line) stays, after the saved ones
    expect(resumedOrder(['c', 'a'], new Set(['a', 'c']), ['x', 'a'])).toEqual(['c', 'a', 'x']);
  });
});
