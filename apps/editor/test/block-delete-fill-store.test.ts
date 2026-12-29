/**
 * Deleting and filling the selected rows through the editor store, against the real application core: a block of rows is
 * selected, Delete or a typed symbol starts the edit, its effect is looked up at once, and one confirmation writes one revision
 * that Undo takes back whole. Expected rows are written out by hand from the fixture; what was written is read back from the core.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CaseSummary } from '@seqstudio/contracts';
import {
  beginBlockDraft, beginDraft, cancelDraft, confirmPreview, doUndo, extendBlock, hideSelectedRows, openCase, operationFromDraft, select, setMode, store, updateDraft, type Session,
} from '../src/store';
import { checkFillSymbol } from '../src/block-logic';
import { Env, until } from './env';

let env: Env;
beforeEach(async () => { env = await Env.start(); });
afterEach(async () => { await env.close(); });

const session = (id: string): Session => store.state.sessions[id] as Session;
const ids = (id: string): string[] => session(id).summary.records.map((r) => r.id);
async function rows(caseId: string): Promise<string[]> {
  const s = await env.ok<CaseSummary>('cases.open', { caseId });
  return (await env.ok<{ rows: string[] }>('case.window', { caseId, revision: s.revision, rowStart: 0, rowEnd: s.records.length, colStart: 0, colEnd: s.width })).rows;
}
const ORIGINAL = ['AC-GTACG--', 'ACGTTA--GT', 'A--CGTACGT', 'TTTTTTTTTT'];
const FASTA = '>a\nAC-GTACG--\n>b\nACGTTA--GT\n>c\nA--CGTACGT\n>d\nTTTTTTTTTT\n';
async function open(fasta = FASTA, opts: { aligned?: boolean } = {}): Promise<string> {
  const caseId = await env.importCase('blocks.fasta', fasta, opts);
  await openCase(caseId);
  return caseId;
}
const ready = (caseId: string) => until(() => session(caseId).preview !== null || session(caseId).error !== null, 'the effect of the edit');
/** Rows a..c, columns 3-6 (zero-based 2..5), selected as a rectangle. */
function block(caseId: string): void {
  const [a, , c] = ids(caseId) as [string, string, string];
  select(caseId, a, 2);
  select(caseId, a, 5, true);
  extendBlock(caseId, c, 5);
}

describe('Delete with several rows selected', () => {
  it('starts a block delete that leaves gaps, shows its effect at once, and one confirmation writes one revision Undo takes back whole', async () => {
    const caseId = await open();
    const [a] = ids(caseId) as [string];
    block(caseId);
    beginDraft(caseId, 'delete');
    expect(session(caseId).draft).toMatchObject({ mode: 'deleteBlock', strategy: 'leave-gaps', target: { recordId: a, col: 2, colEnd: 5, rows: 3 } });
    expect(operationFromDraft(session(caseId)).op).toEqual({ kind: 'deleteBlock', recordId: a, rowCount: 3, start: 2, end: 6, strategy: 'leave-gaps' });
    await ready(caseId);
    expect(session(caseId).preview).toMatchObject({ kind: 'deleteBlock', widthDelta: 0, summary: 'Delete 10 symbols in 3 rows, columns 3–6, leaving gaps' });
    expect(session(caseId).preview!.effects).toHaveLength(3);
    expect(await rows(caseId)).toEqual(ORIGINAL); // looking is not writing
    expect(await confirmPreview(caseId)).toBe(true);
    expect(session(caseId).draft).toBeNull();
    expect(await rows(caseId)).toEqual(['AC----CG--', 'AC------GT', 'A-----ACGT', 'TTTTTTTTTT']);
    expect(session(caseId).summary.revisionNumber).toBe(1);
    await doUndo(caseId);
    expect(await rows(caseId)).toEqual(ORIGINAL);
  });

  it('a new strategy shows its effect again: closing up moves the rest left, removing columns is refused while another row has symbols there', async () => {
    const caseId = await open();
    block(caseId);
    beginDraft(caseId, 'delete');
    updateDraft(caseId, { strategy: 'close-up' });
    await until(() => session(caseId).preview?.summary.endsWith('closing up the rows') === true, 'the close-up effect');
    expect(await confirmPreview(caseId)).toBe(true);
    expect(await rows(caseId)).toEqual(['ACCG------', 'AC--GT----', 'A-ACGT----', 'TTTTTTTTTT']);
    await doUndo(caseId);
    block(caseId);
    beginDraft(caseId, 'delete');
    updateDraft(caseId, { strategy: 'remove-columns' });
    await until(() => session(caseId).error !== null, 'the refusal');
    expect(session(caseId).error?.message).toMatch(/has symbols in these columns/);
    expect(session(caseId).preview).toBeNull();
    expect(await rows(caseId)).toEqual(ORIGINAL);
  });

  it('is shown first in Quick edit too, where one row would be deleted at once', async () => {
    const caseId = await open();
    setMode(caseId, 'quick');
    block(caseId);
    beginDraft(caseId, 'delete');
    expect(session(caseId).draft?.mode).toBe('deleteBlock');
    await ready(caseId);
    expect(await rows(caseId)).toEqual(ORIGINAL);
  });

  it('one row keeps the delete it always was', async () => {
    const caseId = await open();
    const [a] = ids(caseId) as [string];
    select(caseId, a, 3);
    select(caseId, a, 5, true);
    beginDraft(caseId, 'delete');
    expect(session(caseId).draft).toMatchObject({ mode: 'delete', strategy: 'leave-gaps' });
    expect(session(caseId).draft!.target.rows).toBeUndefined();
  });

  it('in an unaligned case it asks for no strategy and the width follows the longest record', async () => {
    const caseId = await open('>x\nACGTACGT\n>y\nACG\n>z\nTTTTTTTTTTTT\n', { aligned: false });
    const [x, , z] = ids(caseId) as [string, string, string];
    expect(session(caseId).summary.aligned).toBe(false);
    select(caseId, x, 2);
    select(caseId, x, 5, true);
    extendBlock(caseId, z, 5);
    beginDraft(caseId, 'delete');
    expect(session(caseId).draft).toMatchObject({ mode: 'deleteBlock', strategy: '' });
    expect(operationFromDraft(session(caseId)).op).toEqual({ kind: 'deleteBlock', recordId: x, rowCount: 3, start: 2, end: 6 });
    await ready(caseId);
    expect(session(caseId).preview).toMatchObject({ widthDelta: -4 });
    expect(await confirmPreview(caseId)).toBe(true);
    expect(await rows(caseId)).toEqual(['ACGT', 'AC', 'TTTTTTTT']);
  });
});

describe('typing a symbol with several rows selected', () => {
  it('fills the block with it, shown first; the gaps stay gaps unless the form says otherwise', async () => {
    const caseId = await open();
    const [a] = ids(caseId) as [string];
    block(caseId);
    expect(beginBlockDraft(caseId, 'fillBlock', 'N')).toBe(true);
    expect(session(caseId).draft).toMatchObject({ mode: 'fillBlock', text: 'N', strategy: 'keep-gaps', target: { recordId: a, col: 2, colEnd: 5, rows: 3 } });
    expect(operationFromDraft(session(caseId)).op).toEqual({ kind: 'fillBlock', recordId: a, rowCount: 3, start: 2, end: 6, symbol: 'N', gaps: 'keep' });
    await ready(caseId);
    expect(session(caseId).preview).toMatchObject({ kind: 'fillBlock', summary: "Fill 10 cells with 'N' in 3 rows, columns 3–6" });
    expect(await rows(caseId)).toEqual(ORIGINAL);
    updateDraft(caseId, { strategy: 'fill-gaps' });
    await until(() => session(caseId).preview?.summary.includes('2 gaps included') === true, 'the fill with gaps');
    expect(await confirmPreview(caseId)).toBe(true);
    expect(await rows(caseId)).toEqual(['ACNNNNCG--', 'ACNNNN--GT', 'A-NNNNACGT', 'TTTTTTTTTT']);
    await doUndo(caseId);
    expect(await rows(caseId)).toEqual(ORIGINAL);
  });

  it('Enter on a block opens the fill form with no symbol yet: nothing is looked up or shown as an error until one is typed', async () => {
    const caseId = await open();
    block(caseId);
    beginDraft(caseId, 'overwrite');
    expect(session(caseId).draft).toMatchObject({ mode: 'fillBlock', text: '' });
    expect(operationFromDraft(session(caseId))).toEqual({ op: null, error: null });
    await new Promise((r) => setTimeout(r, 60));
    expect(session(caseId).preview).toBeNull();
    expect(session(caseId).error).toBeNull();
    updateDraft(caseId, { text: 'X' });
    await until(() => session(caseId).error !== null, 'the alphabet refusal');
    expect(session(caseId).error?.message).toBe("'X' is not a valid DNA symbol. Nothing was changed.");
    updateDraft(caseId, { text: 'NN' });
    expect(operationFromDraft(session(caseId))).toEqual({ op: null, error: 'A block is filled with one symbol; 2 were entered.' });
    updateDraft(caseId, { text: 'n' });
    await ready(caseId);
    await until(() => session(caseId).preview?.kind === 'fillBlock', 'the lower-case fill');
    expect(await confirmPreview(caseId)).toBe(true);
    expect(await rows(caseId)).toEqual(['AC-nnnCG--', 'ACnnnn--GT', 'A--nnnACGT', 'TTTTTTTTTT']);
  });

  it('is refused, with a reason, in Review mode, over hidden rows and with an unfinished edit', async () => {
    const caseId = await open();
    const [a, b, c] = ids(caseId) as [string, string, string];
    select(caseId, a, 3);
    extendBlock(caseId, c, 3);
    setMode(caseId, 'review');
    beginBlockDraft(caseId, 'fillBlock', 'N');
    expect(session(caseId).draft).toBeNull();
    expect(store.state.toasts.at(-1)?.message).toMatch(/Review mode does not edit/);
    setMode(caseId, 'navigation');
    select(caseId, b, 3);
    hideSelectedRows(caseId);
    select(caseId, a, 3);
    extendBlock(caseId, c, 3);
    beginBlockDraft(caseId, 'fillBlock', 'N');
    expect(session(caseId).draft).toBeNull();
    expect(store.state.toasts.at(-1)?.message).toMatch(/hidden, so symbols would also be replaced/);
    beginBlockDraft(caseId, 'deleteBlock');
    expect(session(caseId).draft).toBeNull();
    expect(store.state.toasts.at(-1)?.message).toMatch(/hidden, so symbols would also be deleted/);
    expect(await rows(caseId)).toEqual(ORIGINAL);
  });

  it('a fill is started with a single row selected too (the Fill command), and cancelling it writes nothing', async () => {
    const caseId = await open();
    const [a] = ids(caseId) as [string];
    select(caseId, a, 3);
    select(caseId, a, 6, true);
    expect(beginBlockDraft(caseId, 'fillBlock', 'N')).toBe(true);
    expect(session(caseId).draft!.target).toEqual({ recordId: a, col: 3, colEnd: 6, rows: 1 });
    await ready(caseId);
    expect(session(caseId).preview!.summary).toBe("Fill 4 cells with 'N' in 1 row, columns 4–7");
    cancelDraft(caseId);
    expect(await rows(caseId)).toEqual(ORIGINAL);
    expect(session(caseId).summary.canUndo).toBe(false);
  });

  it('in an unaligned case a fill asks nothing about gaps', async () => {
    const caseId = await open('>x\nACGTACGT\n>y\nAC\n', { aligned: false });
    const [x, y] = ids(caseId) as [string, string];
    select(caseId, x, 3);
    select(caseId, x, 5, true);
    extendBlock(caseId, y, 5);
    beginBlockDraft(caseId, 'fillBlock', 'N');
    expect(session(caseId).draft).toMatchObject({ strategy: '' });
    expect(operationFromDraft(session(caseId)).op).toEqual({ kind: 'fillBlock', recordId: x, rowCount: 2, start: 3, end: 6, symbol: 'N' });
    await ready(caseId);
    expect(await confirmPreview(caseId)).toBe(true);
    expect(await rows(caseId)).toEqual(['ACGNNNGT', 'AC']);
  });
});

describe('checkFillSymbol', () => {
  it('accepts nothing yet and one symbol, and counts the characters otherwise', () => {
    expect(checkFillSymbol('')).toBeNull();
    expect(checkFillSymbol('N')).toBeNull();
    expect(checkFillSymbol('NN')).toBe('A block is filled with one symbol; 2 were entered.');
    expect(checkFillSymbol('ACGT')).toBe('A block is filled with one symbol; 4 were entered.');
  });
});
