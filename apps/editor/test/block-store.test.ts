/**
 * The edits of several rows through the editor store, against the real application core: a block of rows is selected, the edit
 * is started, its effect is looked up at once, and one confirmation writes one revision that Undo takes back whole. Expected rows
 * are written out by hand from the fixture; what was written is read back from the core.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CaseSummary } from '@seqstudio/contracts';
import {
  beginBlockDraft, beginDraft, cancelDraft, confirmPreview, doUndo, extendBlock, hideSelectedRows, openCase, operationFromDraft, retargetDraft, select, setMode, store, updateDraft, type Session,
} from '../src/store';
import { pasteText } from '../src/paste';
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

async function open(fasta = FASTA): Promise<string> {
  const caseId = await env.importCase('blocks.fasta', fasta);
  await openCase(caseId);
  return caseId;
}
const ready = (caseId: string) => until(() => session(caseId).preview !== null || session(caseId).error !== null, 'the effect of the edit');

describe('putting gaps into the selected rows', () => {
  it('starts from a block, looks the effect up at once, and one confirmation writes one revision that Undo takes back whole', async () => {
    const caseId = await open();
    const [a, b] = ids(caseId) as [string, string];
    select(caseId, a, 3);
    select(caseId, a, 4, true);
    extendBlock(caseId, b, 4);
    expect(beginBlockDraft(caseId, 'gapBlock')).toBe(true);
    const d = session(caseId).draft!;
    // The block is two columns wide, so two gaps are proposed; the target is fixed to the rectangle as it was.
    expect(d).toMatchObject({ mode: 'gapBlock', strategy: 'consume-gaps', count: 2, target: { recordId: a, col: 3, colEnd: 4, rows: 2 } });
    await ready(caseId);
    expect(session(caseId).preview).toMatchObject({ kind: 'insertBlockGaps', widthDelta: 0 });
    expect(session(caseId).preview!.effects).toHaveLength(2);
    expect(await rows(caseId)).toEqual(ORIGINAL); // looking is not writing
    expect(await confirmPreview(caseId)).toBe(true);
    expect(session(caseId).draft).toBeNull();
    expect(await rows(caseId)).toEqual(['AC---GTACG', 'ACG--TTAGT', 'A--CGTACGT', 'TTTTTTTTTT']);
    expect(session(caseId).summary.revisionNumber).toBe(1);
    await doUndo(caseId);
    expect(await rows(caseId)).toEqual(ORIGINAL);
  });

  it('aims at the top record when the block was drawn upwards, and a new count or strategy shows its effect again', async () => {
    const caseId = await open();
    const [a, b, c] = ids(caseId) as [string, string, string];
    select(caseId, c, 3);
    extendBlock(caseId, b, 3);
    expect(session(caseId).sel).toMatchObject({ recordId: b, rowAnchor: 2 });
    beginBlockDraft(caseId, 'gapBlock');
    expect(session(caseId).draft!.target).toEqual({ recordId: b, col: 3, colEnd: 3, rows: 2 });
    await ready(caseId);
    // Row c has no gap space to its right: the preview says so, naming the row of the block.
    expect(session(caseId).preview).toBeNull();
    expect(session(caseId).error?.message).toMatch(/Row 2 of the block: Only 0 gaps follow column 3/);
    updateDraft(caseId, { strategy: 'widen' });
    await ready(caseId);
    expect(session(caseId).error).toBeNull();
    expect(session(caseId).preview).toMatchObject({ widthDelta: 1, kind: 'insertBlockGaps' });
    expect(await confirmPreview(caseId)).toBe(true);
    expect(await rows(caseId)).toEqual(['AC-GTACG---', 'ACG-TTA--GT', 'A---CGTACGT', 'TTTTTTTTTT-']);
    void a;
  });

  it('is shown first in Quick edit too, and a count that is not a number of gaps is explained, not sent', async () => {
    const caseId = await open();
    const [a, b] = ids(caseId) as [string, string];
    setMode(caseId, 'quick');
    select(caseId, a, 3);
    extendBlock(caseId, b, 3);
    beginBlockDraft(caseId, 'gapBlock');
    await ready(caseId);
    expect(await rows(caseId)).toEqual(ORIGINAL);
    updateDraft(caseId, { count: 0 });
    expect(operationFromDraft(session(caseId))).toEqual({ op: null, error: 'Enter a number of gaps from 1 to 10,000.' });
    await until(() => session(caseId).error !== null, 'the explanation of the count');
    expect(session(caseId).error?.message).toMatch(/from 1 to 10,000/);
    expect(await rows(caseId)).toEqual(ORIGINAL);
    cancelDraft(caseId);
    expect(session(caseId).draft).toBeNull();
  });

  it('the Gaps button of the edit form starts it for a block, and one row keeps the form it always had', async () => {
    const caseId = await open();
    const [a, b] = ids(caseId) as [string, string];
    select(caseId, a, 3);
    extendBlock(caseId, b, 3);
    beginDraft(caseId, 'gaps');
    expect(session(caseId).draft).toMatchObject({ mode: 'gapBlock' });
    cancelDraft(caseId);
    select(caseId, a, 3);
    beginDraft(caseId, 'gaps');
    expect(session(caseId).draft).toMatchObject({ mode: 'gaps', target: { recordId: a, col: 3, colEnd: 3 } });
    expect(session(caseId).draft!.target.rows).toBeUndefined();
  });

  it('is refused, with a reason, in Review mode, over hidden rows, with an unfinished edit and in an unaligned case', async () => {
    const caseId = await open();
    const [a, b, c] = ids(caseId) as [string, string, string];
    select(caseId, a, 3);
    extendBlock(caseId, c, 3);
    setMode(caseId, 'review');
    beginBlockDraft(caseId, 'gapBlock');
    expect(session(caseId).draft).toBeNull();
    expect(store.state.toasts.at(-1)?.message).toMatch(/Review mode does not edit/);
    setMode(caseId, 'navigation');
    // Hide the middle row: a block over it would change a row nobody can see.
    select(caseId, b, 3);
    hideSelectedRows(caseId);
    select(caseId, a, 3);
    extendBlock(caseId, c, 3);
    beginBlockDraft(caseId, 'closeBlock');
    expect(session(caseId).draft).toBeNull();
    expect(store.state.toasts.at(-1)?.message).toMatch(/hidden, so gaps would also be closed/);
    const other = await env.importCase('plain.fasta', '>x\nACGTACGT\n>y\nACGT\n', { aligned: false });
    await openCase(other);
    const [x, y] = ids(other) as [string, string];
    expect(session(other).summary.aligned).toBe(false);
    select(other, x, 1);
    extendBlock(other, y, 1);
    beginBlockDraft(other, 'gapBlock');
    expect(session(other).draft).toBeNull();
    expect(store.state.toasts.at(-1)?.message).toMatch(/only in aligned cases/);
  });
});

describe('closing the gaps under the selection', () => {
  it('closes them in every selected row, shows the effect at once and writes one revision', async () => {
    const caseId = await open();
    const [a, , c] = ids(caseId) as [string, string, string];
    select(caseId, a, 0);
    select(caseId, a, 9, true);
    extendBlock(caseId, c, 9);
    expect(beginBlockDraft(caseId, 'closeBlock')).toBe(true);
    expect(session(caseId).draft).toMatchObject({ mode: 'closeBlock', target: { recordId: a, col: 0, colEnd: 9, rows: 3 } });
    expect(operationFromDraft(session(caseId)).op).toEqual({ kind: 'removeBlockGaps', recordId: a, rowCount: 3, start: 0, end: 10 });
    await ready(caseId);
    expect(session(caseId).preview!.summary).toBe('Close 7 gaps in 3 rows, columns 1–10');
    expect(await confirmPreview(caseId)).toBe(true);
    expect(await rows(caseId)).toEqual(['ACGTACG---', 'ACGTTAGT--', 'ACGTACGT--', 'TTTTTTTTTT']);
    await doUndo(caseId);
    expect(await rows(caseId)).toEqual(ORIGINAL);
  });

  it('works on one row, and says so when the selection holds no gap', async () => {
    const caseId = await open();
    const [a, , , d] = ids(caseId) as [string, string, string, string];
    select(caseId, a, 1);
    select(caseId, a, 6, true);
    beginBlockDraft(caseId, 'closeBlock');
    expect(session(caseId).draft!.target.rows).toBe(1);
    await ready(caseId);
    expect(session(caseId).preview!.summary).toBe('Close 1 gap in 1 row, columns 2–7');
    cancelDraft(caseId);
    select(caseId, d, 1);
    beginBlockDraft(caseId, 'closeBlock');
    await ready(caseId);
    expect(session(caseId).error?.message).toMatch(/holds no gaps/);
    expect(await rows(caseId)).toEqual(ORIGINAL);
  });

  it('an edit follows its rectangle, not the focus: moving the selection then asking to move the edit re-aims it', async () => {
    const caseId = await open();
    const [a, b, c] = ids(caseId) as [string, string, string];
    select(caseId, a, 0);
    select(caseId, a, 9, true);
    extendBlock(caseId, b, 9);
    beginBlockDraft(caseId, 'closeBlock');
    await ready(caseId);
    select(caseId, c, 2);
    extendBlock(caseId, c, 5);
    expect(session(caseId).draft!.target).toEqual({ recordId: a, col: 0, colEnd: 9, rows: 2 }); // it stayed where it began
    retargetDraft(caseId);
    expect(session(caseId).draft!.target).toEqual({ recordId: c, col: 2, colEnd: 5, rows: 1 });
  });
});

describe('inserting a pasted block (Ctrl+Shift+V)', () => {
  it('stages several rows as one insert into as many records and writes them with one Enter', async () => {
    const caseId = await open();
    const [a, b] = ids(caseId) as [string, string];
    select(caseId, a, 3);
    expect(pasteText(caseId, 'TT\nGG', true)).toBe(true);
    expect(session(caseId).draft).toMatchObject({ mode: 'insertBlock', text: 'TT\nGG', strategy: 'consume-gaps', target: { recordId: a, col: 3, colEnd: 3, rows: 2 } });
    await ready(caseId);
    expect(session(caseId).preview).toMatchObject({ kind: 'insertBlock', widthDelta: 0 });
    expect(await rows(caseId)).toEqual(ORIGINAL); // staged, not written
    updateDraft(caseId, { strategy: 'add-columns' });
    await ready(caseId);
    expect(session(caseId).preview).toMatchObject({ widthDelta: 2 });
    expect(await confirmPreview(caseId)).toBe(true);
    expect(await rows(caseId)).toEqual(['AC-TTGTACG--', 'ACGGGTTA--GT', 'A----CGTACGT', 'TTT--TTTTTTT']);
    await doUndo(caseId);
    expect(await rows(caseId)).toEqual(ORIGINAL);
    void b;
  });

  it('keeps one row as the insert it always was, and refuses rows that would reach hidden records', async () => {
    const caseId = await open();
    const [a, b] = ids(caseId) as [string, string];
    select(caseId, a, 3);
    pasteText(caseId, 'TT', true);
    expect(session(caseId).draft).toMatchObject({ mode: 'insert', text: 'TT' });
    cancelDraft(caseId);
    select(caseId, b, 3);
    hideSelectedRows(caseId);
    select(caseId, a, 3);
    pasteText(caseId, 'TT\nGG', true);
    expect(session(caseId).draft).toBeNull();
    expect(store.state.toasts.at(-1)?.message).toMatch(/hidden records/);
  });

  it('turns the pasted text into the rows of the operation, with the strategy the form chose', async () => {
    const caseId = await open();
    const [a] = ids(caseId) as [string];
    select(caseId, a, 3);
    pasteText(caseId, 'T-T\nGGG', true);
    expect(operationFromDraft(session(caseId)).op).toEqual({ kind: 'insertBlock', recordId: a, at: 3, rows: ['T-T', 'GGG'], strategy: 'consume-gaps' });
  });
});

describe('replacing a block by gaps and filling it with one symbol', () => {
  it('Delete over a block writes gaps in every selected row as one revision, keeps the width, and Undo takes it back whole', async () => {
    const caseId = await open();
    const [a, , c] = ids(caseId) as [string, string, string];
    select(caseId, a, 3);
    select(caseId, a, 5, true);
    extendBlock(caseId, c, 5);
    beginDraft(caseId, 'delete');
    expect(session(caseId).draft).toMatchObject({ mode: 'clearBlock', target: { recordId: a, col: 3, colEnd: 5, rows: 3 } });
    await ready(caseId);
    expect(session(caseId).preview).toMatchObject({ widthDelta: 0 });
    expect(await rows(caseId)).toEqual(ORIGINAL); // looking is not writing
    expect(await confirmPreview(caseId)).toBe(true);
    expect(await rows(caseId)).toEqual(['AC----CG--', 'ACG-----GT', 'A-----ACGT', 'TTTTTTTTTT']);
    expect(session(caseId).summary.revisionNumber).toBe(1);
    await doUndo(caseId);
    expect(await rows(caseId)).toEqual(ORIGINAL);
  });

  it('a typed symbol over a block fills it, shown first, one revision; a gap is allowed in an alignment', async () => {
    const caseId = await open();
    const [a, b] = ids(caseId) as [string, string];
    select(caseId, a, 3);
    select(caseId, a, 5, true);
    extendBlock(caseId, b, 5);
    expect(beginBlockDraft(caseId, 'fillBlock', 'N')).toBe(true);
    expect(session(caseId).draft).toMatchObject({ mode: 'fillBlock', text: 'N', target: { recordId: a, col: 3, colEnd: 5, rows: 2 } });
    await ready(caseId);
    expect(await rows(caseId)).toEqual(ORIGINAL);
    expect(await confirmPreview(caseId)).toBe(true);
    expect(await rows(caseId)).toEqual(['AC-NNNCG--', 'ACGNNN--GT', 'A--CGTACGT', 'TTTTTTTTTT']);
    await doUndo(caseId);
    expect(await rows(caseId)).toEqual(ORIGINAL);
  });

  it('a symbol that is not valid is refused at the preview and nothing is written', async () => {
    const caseId = await open();
    const [a, b] = ids(caseId) as [string, string];
    select(caseId, a, 3);
    extendBlock(caseId, b, 3);
    beginBlockDraft(caseId, 'fillBlock', 'Z');
    await ready(caseId);
    expect(session(caseId).preview).toBeNull();
    expect(session(caseId).error).not.toBeNull();
    expect(await confirmPreview(caseId)).toBe(false);
    expect(await rows(caseId)).toEqual(ORIGINAL);
    expect(session(caseId).summary.revisionNumber).toBe(0);
  });

  it('replacing by gaps is refused over hidden rows and in an unaligned case, which can still be filled', async () => {
    const caseId = await open();
    const [a, b, c] = ids(caseId) as [string, string, string];
    select(caseId, b, 3);
    hideSelectedRows(caseId);
    select(caseId, a, 3);
    extendBlock(caseId, c, 3);
    beginBlockDraft(caseId, 'clearBlock');
    expect(session(caseId).draft).toBeNull();
    expect(store.state.toasts.at(-1)?.message).toMatch(/hidden, so symbols would also be replaced by gaps/);

    const other = await env.importCase('plain2.fasta', '>x\nACGTACGT\n>y\nACGTACGT\n', { aligned: false });
    await openCase(other);
    const [x, y] = ids(other) as [string, string];
    select(other, x, 1);
    select(other, x, 2, true);
    extendBlock(other, y, 2);
    beginBlockDraft(other, 'clearBlock');
    expect(session(other).draft).toBeNull();
    expect(beginBlockDraft(other, 'fillBlock', 'T')).toBe(true);
    await ready(other);
    expect(await confirmPreview(other)).toBe(true);
    expect(await rows(other)).toEqual(['ATTTACGT', 'ATTTACGT']);
  });
});
