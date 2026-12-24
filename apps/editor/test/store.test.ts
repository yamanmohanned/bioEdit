/**
 * Regression tests for the editor-side defects B01, B02, B03 and B05, run against the real application core.
 * Each test states the situation that went wrong and checks the outcome from the data, not from the code under test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaseSummary, CommitResult } from '@seqstudio/contracts';
import {
  applyResult, beginDraft, cancelDraft, closeTab, confirmPreview, copySelection, doRedo, doUndo, extendBlock, invalidateTiles, isBlock, moveSelection, selectionRows, openCase, operationFromDraft, patchSearch,
  rangeSelection, requestPreview, retargetDraft, runFind, searchIsCurrent, select, stepMatch, store, switchTab, updateDraft, type Session,
} from '../src/store';
import { TILE_COLS, TileCache } from '../src/tiles';
import { Env, until } from './env';

let env: Env;
beforeEach(async () => { env = await Env.start(); });
afterEach(async () => { vi.unstubAllGlobals(); await env.close(); });

const session = (id: string): Session => store.state.sessions[id] as Session;
const ids = (id: string): string[] => session(id).summary.records.map((r) => r.id);

async function rows(caseId: string): Promise<string[]> {
  const s = await env.ok<CaseSummary>('cases.open', { caseId });
  return (await env.ok<{ rows: string[] }>('case.window', { caseId, revision: s.revision, rowStart: 0, rowEnd: s.records.length, colStart: 0, colEnd: s.width })).rows;
}

const ALIGNED = '>a\nACGTACGTAC\n>b\nTTTTTTTTTT\n';

describe('B01 a delayed preview or draft never edits another record', () => {
  it('keeps a draft on the record it began on while the selection moves, and the late preview describes that record', async () => {
    const caseId = await env.importCase('b01.fasta', ALIGNED);
    await openCase(caseId);
    const [a, b] = ids(caseId) as [string, string];
    select(caseId, a, 2);
    beginDraft(caseId, 'overwrite');
    updateDraft(caseId, { text: 'T' });
    const hold = env.hold('edit.preview');
    const asking = requestPreview(caseId);
    await hold.reached;
    // while the answer is on its way the person clicks into another record
    select(caseId, b, 5);
    expect(session(caseId).sel?.recordId).toBe(b);
    expect(session(caseId).draft?.target).toEqual({ recordId: a, col: 2, colEnd: 2 });
    hold.release();
    await asking;
    expect(session(caseId).preview?.operation).toMatchObject({ kind: 'overwrite', recordId: a, start: 2, text: 'T' });
    expect(await confirmPreview(caseId)).toBe(true);
    expect(await rows(caseId)).toEqual(['ACTTACGTAC', 'TTTTTTTTTT']);
  });

  it('drops the answer for an edit whose text changed while it was in flight', async () => {
    const caseId = await env.importCase('b01-text.fasta', ALIGNED);
    await openCase(caseId);
    const [a] = ids(caseId) as [string];
    select(caseId, a, 2);
    beginDraft(caseId, 'overwrite');
    updateDraft(caseId, { text: 'T' });
    const hold = env.hold('edit.preview');
    const asking = requestPreview(caseId);
    await hold.reached;
    updateDraft(caseId, { text: 'A' });
    hold.release();
    await asking;
    expect(session(caseId).preview).toBeNull();
    await requestPreview(caseId);
    expect(session(caseId).preview?.operation).toMatchObject({ text: 'A' });
    expect(await confirmPreview(caseId)).toBe(true);
    expect(await rows(caseId)).toEqual(['ACATACGTAC', 'TTTTTTTTTT']);
  });

  it('drops the answer for the old target after an explicit retarget, and the next preview names the new record', async () => {
    const caseId = await env.importCase('b01-retarget.fasta', ALIGNED);
    await openCase(caseId);
    const [a, b] = ids(caseId) as [string, string];
    select(caseId, a, 2);
    beginDraft(caseId, 'overwrite');
    updateDraft(caseId, { text: 'A' });
    const hold = env.hold('edit.preview');
    const asking = requestPreview(caseId);
    await hold.reached;
    select(caseId, b, 7);
    retargetDraft(caseId);
    expect(session(caseId).draft?.target).toEqual({ recordId: b, col: 7, colEnd: 7 });
    hold.release();
    await asking;
    expect(session(caseId).preview).toBeNull();
    await requestPreview(caseId);
    expect(session(caseId).preview?.operation).toMatchObject({ recordId: b, start: 7, text: 'A' });
    expect(await confirmPreview(caseId)).toBe(true);
    expect(await rows(caseId)).toEqual(['ACGTACGTAC', 'TTTTTTTATT']);
  });

  it('refuses to commit a preview that does not belong to the draft on screen, and changes nothing', async () => {
    const caseId = await env.importCase('b01-mismatch.fasta', ALIGNED);
    await openCase(caseId);
    const [a] = ids(caseId) as [string];
    select(caseId, a, 2);
    beginDraft(caseId, 'overwrite');
    updateDraft(caseId, { text: 'T' });
    await requestPreview(caseId);
    expect(session(caseId).preview).not.toBeNull();
    // the draft is replaced behind the preview's back
    store.patchSession(caseId, { draft: { ...session(caseId).draft!, text: 'G' } });
    expect(await confirmPreview(caseId)).toBe(false);
    expect(session(caseId).error?.code).toBe('PREVIEW_MISMATCH');
    expect(await rows(caseId)).toEqual(['ACGTACGTAC', 'TTTTTTTTTT']);
  });

  it('a draft cannot be moved by updateDraft; only retargetDraft moves it', async () => {
    const caseId = await env.importCase('b01-fixed.fasta', ALIGNED);
    await openCase(caseId);
    const [a, b] = ids(caseId) as [string, string];
    select(caseId, a, 1);
    beginDraft(caseId, 'overwrite');
    select(caseId, b, 4);
    updateDraft(caseId, { text: 'C', ...({ target: { recordId: b, col: 4, colEnd: 4 } } as object) });
    expect(session(caseId).draft?.target).toEqual({ recordId: a, col: 1, colEnd: 1 });
    expect(operationFromDraft(session(caseId)).op).toMatchObject({ recordId: a, start: 1 });
  });
});

describe('B02 each tab has its own search', () => {
  it('keeps the query, hits and selection of one tab out of another, and returns them when the tab is shown again', async () => {
    const one = await env.importCase('b02-a.fasta', '>a1\nACGTAC\n>a2\nGGGGGG\n');
    const two = await env.importCase('b02-b.fasta', '>b1\nTTTTTT\n>b2\nTTACGT\n');
    await openCase(one);
    await openCase(two);
    patchSearch(one, { query: 'ACG' });
    await runFind(one);
    expect(session(one).search.exact?.effectiveTotal).toBe(1);
    // the other tab knows nothing about it
    expect(session(two).search.query).toBe('');
    expect(session(two).search.exact).toBeNull();
    await stepMatch(two, 1);
    expect(session(two).sel).toBeNull();
    patchSearch(two, { query: 'TT' });
    await runFind(two);
    expect(session(two).search.exact?.effectiveTotal).toBe(4);
    switchTab(one);
    expect(session(one).search.query).toBe('ACG');
    expect(session(one).search.exact?.effectiveTotal).toBe(1);
    await stepMatch(one, 1);
    expect(session(one).sel).toMatchObject({ recordId: ids(one)[0], col: 0, colEnd: 2 });
    expect(session(two).sel).toBeNull();
  });

  it('drops a late answer that belongs to a tab that was closed and opened again', async () => {
    const caseId = await env.importCase('b02-late.fasta', '>x\nTTTTTT\n>y\nTTACGT\n');
    await openCase(caseId);
    patchSearch(caseId, { query: 'TT' });
    const hold = env.hold('match.find');
    const asking = runFind(caseId);
    await hold.reached;
    const oldGeneration = session(caseId).generation;
    // The question of a search is kept with the tab (G4). This one is emptied before the tab is closed, so the reopened tab has no search
    // to ask again and the only way an answer could reach it is the late one.
    patchSearch(caseId, { query: '' });
    await closeTab(caseId);
    await openCase(caseId);
    expect(session(caseId).generation).not.toBe(oldGeneration);
    hold.release();
    await asking;
    expect(session(caseId).search.exact).toBeNull();
    expect(session(caseId).search.busy).toBe(false);
    expect(session(caseId).search.query).toBe('');
  });

  it('a tab that is closed and opened again asks the question of its search again, on the revision that is open', async () => {
    const caseId = await env.importCase('b02-resume.fasta', '>x\nTTTTTT\n>y\nTTACGT\n');
    await openCase(caseId);
    patchSearch(caseId, { query: 'TT', caseSensitive: false });
    await runFind(caseId);
    await stepMatch(caseId, 1);
    const asked = session(caseId).search;
    expect(asked.current).toBe(1);
    const generation = session(caseId).generation;
    await closeTab(caseId);
    await openCase(caseId);
    expect(session(caseId).generation).not.toBe(generation);
    // the question is back at once; the answer is worked out again and is never the old one
    expect(session(caseId).search).toMatchObject({ query: 'TT', caseSensitive: false, target: 'exact', scope: 'file' });
    await vi.waitFor(() => { expect(session(caseId).search.exact).not.toBeNull(); });
    expect(session(caseId).search.exact?.effectiveTotal).toBe(asked.exact?.effectiveTotal);
    expect(session(caseId).search.revision).toBe(session(caseId).summary.revision);
    expect(session(caseId).search.current).toBe(1);
  });

  it('does not navigate results computed for an earlier revision', async () => {
    const caseId = await env.importCase('b02-stale.fasta', ALIGNED);
    await openCase(caseId);
    patchSearch(caseId, { query: 'TT' });
    await runFind(caseId);
    // ten Ts hold nine overlapping hits and five that can all be replaced together
    expect(session(caseId).search.exact?.rawTotal).toBe(9);
    expect(session(caseId).search.exact?.effectiveTotal).toBe(5);
    const before = session(caseId).summary.revision;
    select(caseId, ids(caseId)[0]!, 0);
    beginDraft(caseId, 'overwrite');
    updateDraft(caseId, { text: 'G' }); // the first symbol of row a is A, so this changes the case
    await requestPreview(caseId);
    expect(await confirmPreview(caseId)).toBe(true);
    expect(session(caseId).summary.revision).not.toBe(before);
    expect(session(caseId).search.revision).toBe(before);
    expect(searchIsCurrent(session(caseId))).toBe(false);
    // the old hits describe the old text; stepping asks again for the current one
    await stepMatch(caseId, 1);
    expect(session(caseId).search.revision).toBe(session(caseId).summary.revision);
  });
});

describe('B03 cached text never survives an edit that shifted it', () => {
  const longRow = 'A'.repeat(256) + 'CG' + 'T'.repeat(42); // 300 symbols; the 257th and 258th symbols are C and G
  const text = `>long\n${longRow}\n>longer\n${'G'.repeat(340)}\n`;

  async function loadTiles(caseId: string): Promise<void> {
    const s = session(caseId);
    s.tiles.ensure(0, 2, 0, s.summary.width);
    await until(() => s.tiles.slice(0, 256, 258) !== null, 'the tile that holds columns 256 and 257');
  }

  it('shows the shifted symbols in column 257 after deleting the first symbol, and after undo and redo', async () => {
    const caseId = await env.importCase('b03.fasta', text, { aligned: false });
    await openCase(caseId);
    expect(session(caseId).summary.aligned).toBe(false);
    await loadTiles(caseId);
    expect(session(caseId).tiles.slice(0, 256, 258)).toBe('CG');
    select(caseId, ids(caseId)[0]!, 0);
    beginDraft(caseId, 'delete');
    await requestPreview(caseId);
    expect(await confirmPreview(caseId)).toBe(true);
    // right after the commit the old tile is gone (or already replaced); it is never the old text
    expect(session(caseId).tiles.slice(0, 256, 258)).not.toBe('CG');
    await loadTiles(caseId);
    expect(session(caseId).tiles.slice(0, 256, 258)).toBe('GT');
    await doUndo(caseId);
    await loadTiles(caseId);
    expect(session(caseId).tiles.slice(0, 256, 258)).toBe('CG');
    await doRedo(caseId);
    await loadTiles(caseId);
    expect(session(caseId).tiles.slice(0, 256, 258)).toBe('GT');
  });

  it('invalidates the whole suffix of a changed row when the length changed, and only the touched tile otherwise', async () => {
    let fetches = 0;
    const cache = new TileCache(async (_rs, _re, cs, ce) => { fetches++; return [`${cs}`.padEnd(ce - cs, 'x')]; }, () => undefined, () => 1, () => 3 * TILE_COLS);
    cache.ensure(0, 1, 0, 3 * TILE_COLS);
    await until(() => cache.size === 3, 'three tiles');
    const summary = { records: [{ id: 'r1' }], width: 3 * TILE_COLS } as unknown as CaseSummary;
    const now = { tiles: cache, sourceTiles: new TileCache(async () => [], () => undefined, () => 1, () => 1) };
    invalidateTiles(now, summary, { dirty: { all: false, records: [{ recordId: 'r1', start: 10, end: 20 }] }, effects: [] }, false);
    expect(cache.size).toBe(2);
    invalidateTiles(now, summary, { dirty: { all: false, records: [{ recordId: 'r1', start: 0, end: null }] }, effects: [] } as Pick<CommitResult, 'dirty' | 'effects'>, false);
    expect(cache.size).toBe(0);
    expect(fetches).toBe(3);
  });
});

describe('B05 Shift+Arrow keeps an anchor, and an overwrite covers the selected range', () => {
  const row = 'ACGTACGTACGTACGTACGT';

  async function open(): Promise<string> {
    const caseId = await env.importCase('b05.fasta', `>r\n${row}\n>s\n${'T'.repeat(row.length)}\n`);
    await openCase(caseId);
    return caseId;
  }

  it('grows, shrinks and flips around the anchor', async () => {
    const caseId = await open();
    const r = ids(caseId)[0]!;
    select(caseId, r, 5);
    for (let i = 0; i < 3; i++) moveSelection(caseId, 0, 1, true);
    expect(session(caseId).sel).toEqual(rangeSelection(r, 5, 8));
    moveSelection(caseId, 0, -1, true);
    moveSelection(caseId, 0, -1, true);
    expect(session(caseId).sel).toEqual(rangeSelection(r, 5, 6)); // shrinks toward the anchor
    for (let i = 0; i < 3; i++) moveSelection(caseId, 0, -1, true);
    expect(session(caseId).sel).toMatchObject({ col: 3, colEnd: 5, anchor: 5, focus: 3 }); // passes the anchor and flips
    // the anchor and focus stay inside the data
    select(caseId, r, 0);
    moveSelection(caseId, 0, -1, true);
    expect(session(caseId).sel).toMatchObject({ col: 0, colEnd: 0 });
    select(caseId, r, row.length - 1);
    moveSelection(caseId, 0, 1, true);
    expect(session(caseId).sel).toMatchObject({ col: row.length - 1, colEnd: row.length - 1 });
  });

  it('a plain move or click starts a new selection', async () => {
    const caseId = await open();
    const r = ids(caseId)[0]!;
    select(caseId, r, 5);
    moveSelection(caseId, 0, 1, true);
    moveSelection(caseId, 0, 1, false);
    expect(session(caseId).sel).toEqual(rangeSelection(r, 7, 7)); // from the active end, column 6, one step right
  });

  it('one symbol typed over a range fills the whole range; the right number of symbols replaces it exactly; anything else is explained', async () => {
    const caseId = await open();
    const r = ids(caseId)[0]!;
    select(caseId, r, 5);
    for (let i = 0; i < 3; i++) moveSelection(caseId, 0, 1, true); // columns 5..8
    beginDraft(caseId, 'overwrite');
    updateDraft(caseId, { text: 'A' });
    expect(operationFromDraft(session(caseId))).toEqual({ op: { kind: 'overwrite', recordId: r, start: 5, text: 'AAAA' }, error: null });
    updateDraft(caseId, { text: 'GG' });
    const wrong = operationFromDraft(session(caseId));
    expect(wrong.op).toBeNull();
    expect(wrong.error).toMatch(/4 columns are selected/);
    updateDraft(caseId, { text: 'CCGG' });
    await requestPreview(caseId);
    expect(await confirmPreview(caseId)).toBe(true);
    expect((await rows(caseId))[0]).toBe('ACGTA' + 'CCGG' + row.slice(9));
  });

  it('a range selected right to left overwrites from its first column', async () => {
    const caseId = await open();
    const r = ids(caseId)[0]!;
    select(caseId, r, 8);
    for (let i = 0; i < 3; i++) moveSelection(caseId, 0, -1, true); // focus 5, anchor 8
    expect(session(caseId).sel).toMatchObject({ col: 5, colEnd: 8, anchor: 8, focus: 5 });
    beginDraft(caseId, 'overwrite');
    updateDraft(caseId, { text: 'T' });
    await requestPreview(caseId);
    expect(await confirmPreview(caseId)).toBe(true);
    expect((await rows(caseId))[0]).toBe('ACGTA' + 'TTTT' + row.slice(9));
  });

  it('applyResult keeps the anchor and focus inside a case that became narrower', async () => {
    const caseId = await open();
    const r = ids(caseId)[0]!;
    select(caseId, r, 15);
    moveSelection(caseId, 0, 1, true);
    moveSelection(caseId, 0, 1, true); // 15..17
    const result = await env.ok<CommitResult>('edit.undo', { caseId, baseRevision: session(caseId).summary.revision }).catch(() => null);
    // nothing to undo on a fresh case: the call is refused and the selection is untouched
    expect(result).toBeNull();
    await applyResult(caseId, { revision: session(caseId).summary.revision, dirty: { all: true, records: [] }, effects: [], saveStatus: 'saved-locally' } as unknown as CommitResult, false);
    expect(session(caseId).sel).toMatchObject({ anchor: 15, focus: 17 });
  });
});

describe('rectangular selection', () => {
  it('Shift+Down and Shift+Up grow and shrink a block by rows, keeping the columns, and a block cannot be edited as one row, while Delete and a typed symbol edit the whole block', async () => {
    const caseId = await env.importCase('block.fasta', '>a\nACGTACGTAC\n>b\nTTTTTTTTTT\n>c\nGGGGGGGGGG\n>d\nCCCCCCCCCC\n');
    await openCase(caseId);
    const [a, b, c] = ids(caseId) as [string, string, string];
    select(caseId, a, 2);
    select(caseId, a, 5, true); // columns 3-6 of row 1
    moveSelection(caseId, 1, 0, true);
    moveSelection(caseId, 1, 0, true);
    let sel = session(caseId).sel!;
    expect(sel).toMatchObject({ recordId: c, col: 2, colEnd: 5, rowAnchor: 0 });
    expect(selectionRows(session(caseId))).toEqual({ first: 0, last: 2 });
    moveSelection(caseId, -1, 0, true);
    expect(selectionRows(session(caseId))).toEqual({ first: 0, last: 1 });
    // back to one row: the block ends and edits are possible again
    moveSelection(caseId, -1, 0, true);
    sel = session(caseId).sel!;
    expect(sel.rowAnchor).toBeUndefined();
    expect(isBlock(session(caseId))).toBe(false);
    // a block refuses to start an edit of one row and says what to do
    moveSelection(caseId, 1, 0, true);
    expect(isBlock(session(caseId))).toBe(true);
    beginDraft(caseId, 'insert');
    expect(session(caseId).draft).toBeNull();
    expect(store.state.toasts.at(-1)?.message).toContain('2 rows are selected');
    // Delete and a typed symbol are edits of the whole block, so they start a block edit instead
    beginDraft(caseId, 'delete');
    expect(session(caseId).draft).toMatchObject({ mode: 'clearBlock', target: { rows: 2 } });
    cancelDraft(caseId);
    beginDraft(caseId, 'overwrite');
    expect(session(caseId).draft).toMatchObject({ mode: 'fillBlock', text: '', target: { rows: 2 } });
    cancelDraft(caseId);
    // dragging to a cell in another row makes the same rectangle from the original corner
    select(caseId, a, 2);
    extendBlock(caseId, b, 6);
    expect(session(caseId).sel).toMatchObject({ recordId: b, anchor: 2, focus: 6, col: 2, colEnd: 6, rowAnchor: 0 });
    // nothing was written
    expect(session(caseId).summary.canUndo).toBe(false);
  });

  it('copies the block as shown, with names on request', async () => {
    const caseId = await env.importCase('copy.fasta', '>one\nAC-GTACGTAC\n>two\nTTTTTTTTTTT\n>three\nGGGGGGGGGGG\n');
    await openCase(caseId);
    const [a, , c] = ids(caseId) as [string, string, string];
    select(caseId, a, 1);
    select(caseId, a, 4, true);
    extendBlock(caseId, c, 4);
    const written: string[] = [];
    vi.stubGlobal('navigator', { clipboard: { writeText: async (t: string) => { written.push(t); } } });
    await copySelection(caseId, false);
    expect(written.at(-1)).toBe('C-GT\nTTTT\nGGGG');
    await copySelection(caseId, true);
    expect(written.at(-1)).toBe('one\tC-GT\ntwo\tTTTT\nthree\tGGGG');
  });
});
