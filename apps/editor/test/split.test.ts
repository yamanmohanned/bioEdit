/**
 * The second view of the grid: its state (open, linked columns, share of the height), the link between the columns of the two
 * views, and the reading of deletion marks for both windows, against the real application core.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registerPane, syncColumns } from '../src/scroll-sync';
import { beginDraft, confirmPreview, openCase, requestMarks, requestPreview, select, setSplit, store, toggleSplit, type Session } from '../src/store';
import { Env, until } from './env';

describe('state of the second view', () => {
  afterEach(() => store.set({ split: { open: false, sync: true, focus: 'main', frac: 0.4 } }));
  it('opens and closes, and closing gives the keyboard back to the first view', () => {
    expect(store.state.split.open).toBe(false);
    toggleSplit();
    setSplit({ focus: 'split' });
    expect(store.state.split).toMatchObject({ open: true, focus: 'split', sync: true });
    toggleSplit();
    expect(store.state.split).toMatchObject({ open: false, focus: 'main' });
  });
  it('keeps the divider between a fifth and four fifths of the height', () => {
    setSplit({ frac: 0.05 });
    expect(store.state.split.frac).toBe(0.2);
    setSplit({ frac: 0.95 });
    expect(store.state.split.frac).toBe(0.8);
    setSplit({ frac: 0.455 });
    expect(store.state.split.frac).toBeCloseTo(0.46, 2);
  });
});

describe('link between the columns of the two views', () => {
  const el = (left: number) => ({ scrollLeft: left }) as unknown as HTMLElement;
  it('copies the horizontal position to the other view, only when linked, and stops when they are equal', () => {
    const a = el(120);
    const b = el(0);
    const offA = registerPane('main', a);
    const offB = registerPane('split', b);
    expect(syncColumns('main', false)).toBe(false);
    expect(b.scrollLeft).toBe(0);
    expect(syncColumns('main', true)).toBe(true);
    expect(b.scrollLeft).toBe(120);
    expect(syncColumns('main', true)).toBe(false); // already equal: nothing to do, so two views never chase each other
    b.scrollLeft = 300;
    expect(syncColumns('split', true)).toBe(true);
    expect(a.scrollLeft).toBe(300);
    offA();
    offB();
    expect(syncColumns('main', true)).toBe(false); // a view that is gone is not written to
  });
});

describe('deletion marks for the windows of both views', () => {
  let env: Env;
  beforeEach(async () => { env = await Env.start(); });
  afterEach(async () => { await env.close(); });
  const session = (id: string): Session => store.state.sessions[id] as Session;

  it('reads the marks of both windows and merges them, each mark once; one window gives only its own', async () => {
    const fasta = Array.from({ length: 8 }, (_, i) => `>r${i}\nACGTACGTAC\n`).join('');
    const caseId = await env.importCase('split-marks.fasta', fasta, { aligned: false });
    await openCase(caseId);
    const ids = session(caseId).summary.records.map((r) => r.id);
    for (const row of [0, 7]) {
      select(caseId, ids[row] as string, 2);
      beginDraft(caseId, 'delete');
      await requestPreview(caseId);
      await until(() => session(caseId).preview !== null || session(caseId).error !== null, 'the effect of the delete');
      expect(session(caseId).error).toBeNull();
      expect(await confirmPreview(caseId)).toBe(true);
    }
    const win = (rowStart: number, rowEnd: number) => ({ rowStart, rowEnd, colStart: 0, colEnd: 10 });
    const marksNow = () => session(caseId).marks?.marks.map((k) => k.recordId).sort() ?? [];
    requestMarks(caseId, 'main', win(0, 2));
    await until(() => marksNow().length === 1, 'the marks of the first window');
    expect(marksNow()).toEqual([ids[0]]);
    requestMarks(caseId, 'split', win(6, 8));
    await until(() => marksNow().length === 2, 'the marks of both windows');
    expect(marksNow()).toEqual([ids[0], ids[7]].sort());
    // the second view is gone: its window is not asked for again
    requestMarks(caseId, 'split', null);
    requestMarks(caseId, 'main', win(0, 2));
    await until(() => marksNow().length === 1, 'the marks of the first window alone');
    expect(marksNow()).toEqual([ids[0]]);
    await env.settle();
  });
});
