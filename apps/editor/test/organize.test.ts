/**
 * Case rename and row order, driven through the editor store against the real application core. A rename changes a label only;
 * a move changes the order of the rows only, goes through the same review-then-confirm path as any edit, and undoes in one step.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CaseSummary } from '@seqstudio/contracts';
import {
  beginDraft, confirmPreview, doRedo, doUndo, openCase, operationFromDraft, refreshCases, renameCase, requestPreview, select, startMoveRow, store, updateDraft, type Session,
} from '../src/store';
import { Env, until } from './env';

let env: Env;
beforeEach(async () => { env = await Env.start(); });
afterEach(async () => { await env.close(); });

const session = (id: string): Session => store.state.sessions[id] as Session;
const names = (id: string): string[] => session(id).summary.records.map((r) => r.header);
const ids = (id: string): string[] => session(id).summary.records.map((r) => r.id);
const THREE = '>one\nACGT\n>two\nTTTT\n>three\nGGGG\n';

async function rows(caseId: string): Promise<string[]> {
  const s = await env.ok<CaseSummary>('cases.open', { caseId });
  return (await env.ok<{ rows: string[] }>('case.window', { caseId, revision: s.revision, rowStart: 0, rowEnd: s.records.length, colStart: 0, colEnd: s.width })).rows;
}

describe('moving a record to another row', () => {
  it('the move command asks for a review, then moves exactly that record and nothing else', async () => {
    const caseId = await env.importCase('move.fasta', THREE);
    await openCase(caseId);
    const [one] = ids(caseId) as [string];
    select(caseId, one, 1);
    startMoveRow(caseId, 1);
    await until(() => session(caseId).preview !== null, 'the move preview');
    expect(session(caseId).draft?.mode).toBe('move');
    expect(session(caseId).preview?.operation).toMatchObject({ kind: 'moveRecord', recordId: one, toIndex: 1 });
    expect(names(caseId)).toEqual(['one', 'two', 'three']); // nothing changes before the confirmation
    expect(await confirmPreview(caseId)).toBe(true);
    expect(names(caseId)).toEqual(['two', 'one', 'three']);
    expect(await rows(caseId)).toEqual(['TTTT', 'ACGT', 'GGGG']); // each name still has its own sequence
  });

  it('is one revision: a single undo puts the row back and redo moves it again', async () => {
    const caseId = await env.importCase('move-undo.fasta', THREE);
    await openCase(caseId);
    const [one] = ids(caseId) as [string];
    select(caseId, one, 0);
    beginDraft(caseId, 'move');
    updateDraft(caseId, { count: 3 });
    await requestPreview(caseId);
    expect(await confirmPreview(caseId)).toBe(true);
    expect(names(caseId)).toEqual(['two', 'three', 'one']);
    await doUndo(caseId);
    expect(names(caseId)).toEqual(['one', 'two', 'three']);
    await doRedo(caseId);
    expect(names(caseId)).toEqual(['two', 'three', 'one']);
  });

  it('refuses a row that does not exist and treats "stay where it is" as no change', async () => {
    const caseId = await env.importCase('move-range.fasta', THREE);
    await openCase(caseId);
    const [, two] = ids(caseId) as [string, string];
    select(caseId, two, 0);
    beginDraft(caseId, 'move');
    expect(operationFromDraft(session(caseId))).toEqual({ op: null, error: null }); // starts at its own row
    updateDraft(caseId, { count: 9 });
    expect(operationFromDraft(session(caseId)).error).toMatch(/row from 1 to 3/);
    updateDraft(caseId, { count: 0 });
    expect(operationFromDraft(session(caseId)).error).toMatch(/row from 1 to 3/);
  });

  it('at the first or last row the command says so and starts nothing', async () => {
    const caseId = await env.importCase('move-edge.fasta', THREE);
    await openCase(caseId);
    const [one, , three] = ids(caseId) as [string, string, string];
    select(caseId, one, 0);
    startMoveRow(caseId, -1);
    expect(session(caseId).draft).toBeNull();
    expect(store.state.toasts.at(-1)?.message).toMatch(/first row/);
    select(caseId, three, 0);
    startMoveRow(caseId, 1);
    expect(session(caseId).draft).toBeNull();
    expect(store.state.toasts.at(-1)?.message).toMatch(/last row/);
  });
});

describe('renaming a case', () => {
  it('changes the label of the tab and the list, not the revision, the records or the sequences', async () => {
    const caseId = await env.importCase('rename.fasta', THREE);
    await openCase(caseId);
    const before = session(caseId).summary;
    expect(await renameCase(caseId, '  Pilot run, plate 2  ')).toBeNull();
    const after = session(caseId).summary;
    expect(after.alias).toBe('Pilot run, plate 2');
    expect(after.revision).toBe(before.revision);
    expect(after.records.map((r) => r.header)).toEqual(['one', 'two', 'three']);
    expect(await rows(caseId)).toEqual(['ACGT', 'TTTT', 'GGGG']);
    await refreshCases();
    expect(store.state.cases.find((c) => c.caseId === caseId)?.alias).toBe('Pilot run, plate 2');
  });

  it('refuses an empty or too long name with a reason and keeps the old one', async () => {
    const caseId = await env.importCase('rename-bad.fasta', THREE);
    await openCase(caseId);
    const old = session(caseId).summary.alias;
    expect(await renameCase(caseId, '   ')).toMatch(/Enter a name/);
    expect(await renameCase(caseId, 'x'.repeat(121))).toMatch(/at most 120/);
    expect(session(caseId).summary.alias).toBe(old);
  });

  it('is stored with the case, so it is read back unchanged', async () => {
    const caseId = await env.importCase('rename-keep.fasta', THREE);
    await openCase(caseId);
    expect(await renameCase(caseId, 'Kept name')).toBeNull();
    const reopened = await env.ok<CaseSummary>('cases.open', { caseId });
    expect(reopened.alias).toBe('Kept name');
  });
});
