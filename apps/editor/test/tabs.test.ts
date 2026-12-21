/**
 * Multi-case behaviour of the editor store against the real application core: a batch import puts every created case in its own
 * tab, tabs keep their own view, and closing a tab with an unfinished edit never loses or misplaces the draft.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  activeSession, beginDraft, cancelClosing, closeTab, cycleTab, moveTab, openBatch, openCase, patchSearch, previewGrants, rangeSelection,
  select, setZoom, store, switchTab, togglePinTab, updateDraft, type Session,
} from '../src/store';
import { Env, resetStore, until } from './env';

let env: Env;
beforeEach(async () => { env = await Env.start(); });
afterEach(async () => { await env.close(); });

const session = (id: string): Session => store.state.sessions[id] as Session;

/** A small DNA alignment whose content depends on `seed`, so no two cases are identical. */
function text(seed: number, records = 3, width = 24): string {
  const out: string[] = [];
  for (let r = 0; r < records; r++) {
    let row = '';
    for (let c = 0; c < width; c++) row += 'ACGT'[(r * 3 + c * 5 + seed * 7 + ((c * seed) >> 2)) % 4];
    out.push(`>rec-${r + 1}\n${row}`);
  }
  return `${out.join('\n')}\n`;
}

function grant(name: string, body: string, dir = ''): string {
  const folder = join(env.work, dir);
  mkdirSync(folder, { recursive: true });
  const path = join(folder, name);
  writeFileSync(path, body);
  return env.studio.facade.grants.grantOpen(path).grantId;
}

async function importMany(grants: string[]): Promise<void> {
  // Short ACGT-only files fit more than one kind of sequence; the batch dialog asks once for the whole batch.
  store.set({ batchAlphabet: 'dna' });
  await previewGrants(grants);
  await until(() => store.state.batch !== null, 'batch preview');
  await openBatch();
}

describe('a batch import opens every case in its own tab', () => {
  it('opens 12 cases, with duplicate and long and short names, each in a tab of its own', async () => {
    const names = [
      'a.fa', 'a.fa', 'b.fa', 'sample.fasta', 'sample.fasta', 'x'.repeat(70) + '.fasta', 'case-7.fa', 'case-8.fa', 'Case-9.FA', 'ten.fa', 'eleven.fasta', 'z.fa',
    ];
    const grants = names.map((n, i) => grant(n, text(i + 1), `d${i % 3}`));
    await importMany(grants);
    expect(store.state.tabs).toHaveLength(12);
    expect(new Set(store.state.tabs).size).toBe(12);
    expect(Object.keys(store.state.sessions)).toHaveLength(12);
    const items = store.state.batch ?? [];
    expect(items.every((i) => i.status === 'opened')).toBe(true);
    expect(items.every((i) => i.message === 'Opened in its own tab.')).toBe(true);
    // the first created case is the one shown
    expect(store.state.active).toBe(store.state.tabs[0]);
  });

  it('reuses a tab that is already open for an identical file, and says so', async () => {
    const one = grant('one.fa', text(3));
    await importMany([one, grant('two.fa', text(4))]);
    expect(store.state.tabs).toHaveLength(2);
    const before = [...store.state.tabs];
    // the same bytes again, under a different name, in another folder
    await importMany([grant('again.fa', text(3), 'other'), grant('three.fa', text(5), 'other')]);
    expect(store.state.tabs).toHaveLength(3);
    expect(before.every((t) => store.state.tabs.includes(t))).toBe(true);
    const dup = (store.state.batch ?? []).find((i) => i.status === 'duplicate');
    expect(dup?.message).toMatch(/already open; that tab was reused/);
    expect(store.state.tabs.filter((t) => t === dup?.caseId)).toHaveLength(1);
  });

  it('explains a file that cannot be opened by itself and still opens the others', async () => {
    await importMany([grant('good-1.fa', text(1)), grant('broken.fa', 'this is not a sequence file\n'), grant('good-2.fa', text(2))]);
    const items = store.state.batch ?? [];
    expect(items.map((i) => i.status).sort()).toEqual(['failed', 'opened', 'opened']);
    expect(items.find((i) => i.status === 'failed')?.message).toBeTruthy();
    expect(store.state.tabs).toHaveLength(2);
  });
});

describe('each tab keeps its own view', () => {
  it('keeps selection, zoom, search text and draft per tab through 200 rapid switches', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) ids.push(await env.importCase(`t${i}.fa`, text(i + 1)));
    for (const id of ids) await openCase(id);
    ids.forEach((id, i) => {
      select(id, session(id).summary.records[i % 3]?.id ?? '', i);
      setZoom(id, 1 + i / 20);
      patchSearch(id, { query: 'ACGT'.slice(0, 1 + (i % 4)) });
      if (i % 2 === 0) { beginDraft(id, 'overwrite'); updateDraft(id, { text: 'GT'[i % 2] ?? 'G' }); }
    });
    for (let n = 0; n < 200; n++) {
      const id = ids[(n * 7) % ids.length] as string;
      switchTab(id);
      expect(store.state.active).toBe(id);
    }
    ids.forEach((id, i) => {
      const s = session(id);
      expect(s.sel).toMatchObject({ recordId: s.summary.records[i % 3]?.id, col: i });
      expect(s.zoom).toBeCloseTo(1 + i / 20, 5);
      expect(s.search.query).toBe('ACGT'.slice(0, 1 + (i % 4)));
      expect(!!s.draft).toBe(i % 2 === 0);
      if (s.draft) expect(s.draft.target).toMatchObject({ recordId: s.sel?.recordId, col: i });
    });
    // 233 ms on Linux but 18 s on a hosted Windows runner and 31.7 s once under load (over the 30 s default). Which part is slow there
    // (the 12 real imports or the 200 switches) has not been isolated; the budget only keeps a loaded runner from failing a correct test.
  }, 120_000);

  it('cycles with Ctrl+Tab order and wraps, and pinned tabs stay together at the left', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) { const id = await env.importCase(`c${i}.fa`, text(i + 1)); ids.push(id); await openCase(id); }
    switchTab(ids[0] as string);
    cycleTab(1);
    expect(store.state.active).toBe(ids[1]);
    cycleTab(-1); cycleTab(-1);
    expect(store.state.active).toBe(ids[3]);
    cycleTab(1);
    expect(store.state.active).toBe(ids[0]);
    togglePinTab(ids[2] as string);
    expect(store.state.tabs[0]).toBe(ids[2]);
    // an ordinary tab cannot be dragged in front of a pinned one, and a pinned one cannot leave the pinned block
    moveTab(ids[3] as string, 0);
    expect(store.state.tabs[0]).toBe(ids[2]);
    moveTab(ids[2] as string, 3);
    expect(store.state.tabs[0]).toBe(ids[2]);
    togglePinTab(ids[2] as string);
    expect(store.state.pinnedTabs).toEqual([]);
  });
});

describe('closing a tab with an unfinished edit', () => {
  async function withDraft(): Promise<{ caseId: string; a: string; b: string }> {
    const caseId = await env.importCase('draft.fa', text(2));
    await openCase(caseId);
    const [a, b] = session(caseId).summary.records.map((r) => r.id) as [string, string];
    select(caseId, a, 4);
    beginDraft(caseId, 'overwrite');
    updateDraft(caseId, { text: 'G' });
    // the person clicks elsewhere afterwards; the edit must still belong to where it began
    select(caseId, b, 9);
    return { caseId, a, b };
  }

  it('asks first and does nothing until the person chooses', async () => {
    const { caseId } = await withDraft();
    expect(await closeTab(caseId)).toBe(false);
    expect(store.state.closing).toMatchObject({ caseId, busy: false, error: null });
    expect(store.state.tabs).toContain(caseId);
    cancelClosing();
    expect(store.state.closing).toBeNull();
    expect(store.state.tabs).toContain(caseId);
    expect(session(caseId).draft?.text).toBe('G');
  });

  it('Keep Draft closes the tab, and the draft returns to its original place after a restart', async () => {
    const { caseId, a } = await withDraft();
    expect(await closeTab(caseId)).toBe(false);
    expect(await closeTab(caseId, 'keep')).toBe(true);
    expect(store.state.tabs).not.toContain(caseId);
    expect(store.state.sessions[caseId]).toBeUndefined();
    // a restart: nothing of the page survives, only what the core stored
    resetStore();
    await openCase(caseId);
    const s = session(caseId);
    expect(s.draft).toMatchObject({ mode: 'overwrite', text: 'G', target: { recordId: a, col: 4, colEnd: 4 } });
    // the draft is only a draft: the data are unchanged
    expect(s.summary.canUndo).toBe(false);
  });

  it('Discard Draft closes the tab and the draft is gone when the case is opened again', async () => {
    const { caseId } = await withDraft();
    expect(await closeTab(caseId, 'discard')).toBe(true);
    resetStore();
    await openCase(caseId);
    expect(session(caseId).draft).toBeNull();
  });

  it('keeps the tab open and says why when the draft cannot be saved', async () => {
    const { caseId } = await withDraft();
    const w = (globalThis as unknown as { window: { studio: { invoke: (c: string, p?: unknown) => Promise<unknown> } } }).window;
    const real = w.studio.invoke;
    w.studio.invoke = (c, p) => (c === 'view.save' ? Promise.resolve({ ok: false, error: { code: 'STORAGE_FAILED', message: 'disk full' } }) : real(c, p));
    try {
      // without the dialog open the reason is shown as an error notice that stays until dismissed
      expect(await closeTab(caseId, 'keep')).toBe(false);
      expect(store.state.tabs).toContain(caseId);
      expect(store.state.toasts.some((t) => t.kind === 'error' && /could not be saved/.test(t.message))).toBe(true);
      // with the dialog open the reason is shown inside it, and the dialog stays
      expect(await closeTab(caseId)).toBe(false);
      expect(await closeTab(caseId, 'keep')).toBe(false);
      expect(session(caseId).draft?.text).toBe('G');
      expect(store.state.closing?.error?.message).toMatch(/could not be saved/);
      expect(store.state.closing?.busy).toBe(false);
    } finally {
      w.studio.invoke = real;
    }
    // once saving works again the same request closes it
    expect(await closeTab(caseId, 'keep')).toBe(true);
    expect(store.state.tabs).not.toContain(caseId);
  });

  it('closes a tab with no unfinished edit at once and activates its neighbour', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) { const id = await env.importCase(`n${i}.fa`, text(i + 1)); ids.push(id); await openCase(id); }
    switchTab(ids[1] as string);
    expect(await closeTab(ids[1] as string)).toBe(true);
    expect(store.state.tabs).toEqual([ids[0], ids[2]]);
    expect(store.state.active).toBe(ids[2]);
    expect(activeSession(store.state)?.caseId).toBe(ids[2]);
  });
});

describe('selection helper', () => {
  it('builds an anchored range', () => {
    expect(rangeSelection('r', 3, 6)).toMatchObject({ recordId: 'r', col: 3, colEnd: 6 });
  });
});
