/**
 * Residue groups through the editor store against the real application core: choosing a scheme and groups changes the view
 * only (no revision, no history), the choice is kept with the case and read back, a name that no longer exists is dropped,
 * and stepping selects the stretch it reports.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CaseSummary, HistoryEntry } from '@seqstudio/contracts';
import {
  chooseGroupScheme, closeTab, groupPaintOf, groupSchemeOf, openCase, persistView, select, setAllGroups, stepGroups, store, toggleGroup, type Session,
} from '../src/store';
import { Env, until } from './env';

let env: Env;
beforeEach(async () => { env = await Env.start(); });
afterEach(async () => { await env.close(); });

const session = (id: string): Session => store.state.sessions[id] as Session;
//                            0123456789
const DNA = '>one\nAGT--GGACC\n>two\nCCCCCCCCCC\n';
const A = 'A'.charCodeAt(0), C = 'C'.charCodeAt(0);

describe('choosing a grouping', () => {
  it('tints the chosen groups only, writes no revision and no history, and can be switched off again', async () => {
    const caseId = await env.importCase('g.fasta', DNA);
    await openCase(caseId);
    const before = await env.ok<CaseSummary>('cases.open', { caseId });
    const historyBefore = (await env.ok<HistoryEntry[]>('history.list', { caseId })).length;
    expect(groupPaintOf(session(caseId))).toBeNull();
    await chooseGroupScheme(caseId, 'purine-pyrimidine');
    expect(session(caseId).groupScheme).toBe('purine-pyrimidine');
    expect(session(caseId).groupsOn).toEqual(['purine', 'pyrimidine']);
    expect(groupSchemeOf(session(caseId))?.label).toBe('Purine or pyrimidine');
    let paint = groupPaintOf(session(caseId));
    expect([paint?.index[A], paint?.index[C]]).toEqual([0, 1]);
    toggleGroup(caseId, 'pyrimidine');
    paint = groupPaintOf(session(caseId));
    expect([paint?.index[A], paint?.index[C]]).toEqual([0, -1]);
    setAllGroups(caseId, false);
    expect(groupPaintOf(session(caseId))).toBeNull();
    expect(session(caseId).groupsOn).toEqual([]);
    setAllGroups(caseId, true);
    expect(session(caseId).groupsOn).toEqual(['purine', 'pyrimidine']);
    await chooseGroupScheme(caseId, null);
    expect(session(caseId).groupScheme).toBeNull();
    expect(groupPaintOf(session(caseId))).toBeNull();
    // nothing was written to the case
    const after = await env.ok<CaseSummary>('cases.open', { caseId });
    expect(after.revision).toBe(before.revision);
    expect((await env.ok<HistoryEntry[]>('history.list', { caseId })).length).toBe(historyBefore);
  });

  it('refuses a grouping that the alphabet does not have, in words, and changes nothing', async () => {
    const caseId = await env.importCase('g.fasta', DNA);
    await openCase(caseId);
    await chooseGroupScheme(caseId, 'hydropathy');
    expect(session(caseId).groupScheme).toBeNull();
    expect(store.state.toasts.at(-1)?.message).toMatch(/does not exist for this kind of sequence/);
  });
});

describe('the choice is part of the case\'s view', () => {
  it('comes back when the case is opened again, with the groups that were highlighted', async () => {
    const caseId = await env.importCase('g.fasta', DNA);
    await openCase(caseId);
    await chooseGroupScheme(caseId, 'strong-weak');
    toggleGroup(caseId, 'weak');
    await persistView(caseId);
    expect(await closeTab(caseId, 'keep')).toBe(true);
    expect(store.state.sessions[caseId]).toBeUndefined();
    await openCase(caseId);
    await until(() => groupSchemeOf(session(caseId)) !== null, 'the saved scheme');
    expect(session(caseId).groupScheme).toBe('strong-weak');
    expect(session(caseId).groupsOn).toEqual(['strong']);
    expect(groupPaintOf(session(caseId))?.index['G'.charCodeAt(0)]).toBe(0);
    expect(groupPaintOf(session(caseId))?.index[A]).toBe(-1);
  });

  // The view is written while the case is closed: closing a tab saves the tab's own view, which would replace what the test wrote.
  const VIEW = { recordId: null, column: null, scrollRow: 0, scrollColumn: 0, zoom: 1, pinnedRecordIds: [] };

  it('drops a saved scheme that no longer exists, and groups the scheme does not have', async () => {
    const caseId = await env.importCase('g.fasta', DNA);
    await openCase(caseId);
    expect(await closeTab(caseId, 'keep')).toBe(true);
    await env.ok('view.save', { caseId, view: { ...VIEW, residueScheme: 'ghost-scheme', residueGroups: ['purine'] } });
    await openCase(caseId);
    await until(() => session(caseId).groupDefs !== null, 'the schemes');
    expect(session(caseId).groupScheme).toBeNull();
    expect(session(caseId).groupsOn).toBeNull();
    expect(groupPaintOf(session(caseId))).toBeNull();
    // groups that the scheme does not have are cut, the others stay
    expect(await closeTab(caseId, 'keep')).toBe(true);
    await env.ok('view.save', { caseId, view: { ...VIEW, residueScheme: 'purine-pyrimidine', residueGroups: ['purine', 'ghost-group'] } });
    await openCase(caseId);
    await until(() => session(caseId).groupDefs !== null, 'the schemes');
    expect(session(caseId).groupScheme).toBe('purine-pyrimidine');
    expect(session(caseId).groupsOn).toEqual(['purine']);
  });

  it('a view with an unreadable scheme name still opens, without grouping', async () => {
    const caseId = await env.importCase('g.fasta', DNA);
    await openCase(caseId);
    expect(await closeTab(caseId, 'keep')).toBe(true);
    const r = await env.studio.facade.handle('view.save', { caseId, view: { ...VIEW, residueScheme: 'Not A Name!', residueGroups: ['also bad'] } });
    expect(r).toMatchObject({ ok: true });
    await openCase(caseId);
    expect(session(caseId).groupScheme).toBeNull();
    expect(session(caseId).groupsOn).toBeNull();
  });
});

describe('walking from stretch to stretch', () => {
  it('selects the next stretch of the highlighted groups in the row of the selected cell, and says when it came round', async () => {
    const caseId = await env.importCase('g.fasta', DNA);
    await openCase(caseId);
    await chooseGroupScheme(caseId, 'purine-pyrimidine');
    setAllGroups(caseId, false);
    toggleGroup(caseId, 'purine');
    select(caseId, 'r1', 0);
    await stepGroups(caseId, 1);
    await until(() => session(caseId).sel?.col === 5, 'the next stretch');
    expect([session(caseId).sel?.col, session(caseId).sel?.colEnd]).toEqual([5, 7]);
    expect(store.state.toasts.at(-1)?.message).toMatch(/Purine: columns 6–8/);
    await stepGroups(caseId, 1);
    await until(() => session(caseId).sel?.col === 0, 'the wrap');
    expect([session(caseId).sel?.col, session(caseId).sel?.colEnd]).toEqual([0, 1]);
    expect(store.state.toasts.at(-1)?.message).toMatch(/came round to the first one/);
    await stepGroups(caseId, -1);
    await until(() => session(caseId).sel?.col === 5, 'the previous stretch (wrapping back)');
    // a row without any stretch of the chosen groups says so and leaves the selection
    select(caseId, 'r2', 3);
    await stepGroups(caseId, 1);
    await until(() => /has no Purine/.test(store.state.toasts.at(-1)?.message ?? ''), 'the message');
    expect(session(caseId).sel?.recordId).toBe('r2');
  });

  it('asks for a selection and for a highlighted group first, instead of guessing', async () => {
    const caseId = await env.importCase('g.fasta', DNA);
    await openCase(caseId);
    await stepGroups(caseId, 1);
    expect(store.state.toasts.at(-1)?.message).toMatch(/Choose a grouping/);
    await chooseGroupScheme(caseId, 'purine-pyrimidine');
    await stepGroups(caseId, 1);
    expect(store.state.toasts.at(-1)?.message).toMatch(/Select a cell first/);
  });
});
