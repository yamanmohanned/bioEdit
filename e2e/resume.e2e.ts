/**
 * The session between runs (Milestone 3, G4), in the real window: the program is closed and opened twice, and once it is killed, and each
 * time the same tabs are open in the same order with the same one active and pinned, the side panel is open, the selection and scroll
 * position are where they were left, the search is asked again of the open revision, the unfinished edit and Review mode are back and a
 * review item decided before the close does not return. Expected values come from the fixture text, not from anything the program saved.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, clickCell, invoke, killApp, launch, makeWork, openAligned, removeTree, settled, writeText } from './launch.js';
import type { Session } from './launch.js';

const COLS = 400;
const UNITS = ['ACGTTGCA', 'GGATCCAT', 'TTAACCGG', 'CATGCATG'];
const row = (i: number): string => Array.from({ length: COLS / 8 }, (_, j) => UNITS[(i + j) % 4]).join('');
const withN = (s: string, col: number): string => `${s.slice(0, col)}N${s.slice(col + 1)}`;
// case A: four rows, an ambiguous N in row 1 at column 41 and in row 2 at column 301 (one-based), found by the program's own production check
const A_ROWS = [withN(row(0), 40), withN(row(1), 300), row(2), row(3)];
const fasta = (names: string[], rows: string[]): string => names.map((n, i) => `>${n}\n${rows[i]}\n`).join('');
const A_TEXT = fasta(['Aa1', 'Aa2', 'Aa3', 'Aa4'], A_ROWS);
const B_TEXT = fasta(['Bb1', 'Bb2', 'Bb3'], [row(0), row(1), row(2)]);
const C_TEXT = fasta(['Cc1', 'Cc2', 'Cc3'], [row(3), row(2), row(1)]);
const QUERY = 'ACGT';
// non-overlapping count of the query in the rows of A, made here and not by the program
const EXPECTED_HITS = A_ROWS.reduce((n, r) => n + (r.split(QUERY).length - 1), 0);
const SECOND_N = `Alignment 301 · Sequence 301 · N`;

describe('the session between runs', () => {
  const work = makeWork();
  const profile = join(work, 'profile');
  let s: Session;
  let ids: { a: string; b: string; c: string };
  let order: string[];
  const open = async (): Promise<Session> => launch({ profile, work, resume: true });
  beforeAll(async () => { s = await open(); });
  afterAll(async () => { await s?.close(); cleanup(work); });

  const tabIds = async (): Promise<string[]> => s.page.getByTestId('tab').evaluateAll((els) => els.map((e) => e.getAttribute('data-tab') ?? ''));
  const activeTab = async (): Promise<string> => (await s.page.locator('[role=tab][aria-selected=true]').getAttribute('data-tab')) ?? '';
  const tab = (id: string) => s.page.locator(`[data-testid=tab][data-tab="${id}"]`);
  const hitsText = async (): Promise<number> => Number(/(\d+) match/.exec(await s.page.getByTestId('search-count').innerText())?.[1] ?? NaN);
  const currentHit = async (): Promise<number> => s.page.getByTestId('match-list').locator('li').evaluateAll((els) => els.findIndex((e) => e.classList.contains('cur')));
  // The three modes share one button when the pane strip is narrow, so the mode is read from `data-mode`, not from a button.
  const mode = async (): Promise<string | null> => s.page.locator('[data-mode]').first().getAttribute('data-mode');
  const scrollLeft = async (): Promise<number> => s.page.getByTestId('sequence-grid').evaluate((el) => el.scrollLeft);

  it('is set up: three cases, an unfinished edit in C, C pinned, Review in B, and in A a decided review item, a search and a place', async () => {
    mkdirSync(join(work, 'in'), { recursive: true });
    await openAligned(s, writeText(join(work, 'in', 'a.fasta'), A_TEXT));
    await openAligned(s, writeText(join(work, 'in', 'b.fasta'), B_TEXT));
    await openAligned(s, writeText(join(work, 'in', 'c.fasta'), C_TEXT));
    const all = await tabIds();
    expect(all).toHaveLength(3);
    ids = { a: all[0] as string, b: all[1] as string, c: all[2] as string };
    // C: an unfinished edit begun on record 3, column 6, and the tab pinned (a pinned tab moves to the front)
    const grid = s.page.getByTestId('sequence-grid');
    await grid.focus();
    for (let i = 0; i < 2; i++) await s.page.keyboard.press('ArrowDown');
    for (let i = 0; i < 5; i++) await s.page.keyboard.press('ArrowRight');
    await s.page.keyboard.press('Enter');
    await s.page.keyboard.type('T');
    await expect(s.page.getByTestId('draft-text')).toHaveValue('T');
    await tab(ids.c).getByTestId('tab-pin').click();
    await expect(tab(ids.c)).toHaveClass(/pinned/);
    // B: Review, which refuses every edit
    await tab(ids.b).click();
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+Alt+r');
    await expect.poll(mode).toBe('review');
    // A: the program's own production check finds the two N; the first is decided, the second stays pending
    await tab(ids.a).click();
    await s.page.getByTestId('view-menu').click();
    await s.page.getByTestId('open-checks').click();
    await s.page.getByTestId('run-checks').click();
    await expect(s.page.getByTestId('checks-dialog')).toBeHidden();
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('F8');
    await expect(s.page.getByTestId('review-card')).toContainText('2 places');
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 41 · Sequence 41 · N');
    await s.page.getByTestId('resolve').click();
    await expect(s.page.getByTestId('review-card')).toContainText('1 place');
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('F8');
    await expect(s.page.getByTestId('readout')).toHaveText(SECOND_N);
    // the search: the question is asked, the second match is made current, and then the person clicks a cell
    await s.page.keyboard.press('Control+f');
    await s.page.getByTestId('search-input').fill(QUERY);
    await s.page.getByTestId('search-run').click();
    await expect(s.page.getByTestId('search-count')).toBeVisible();
    expect(await hitsText()).toBe(EXPECTED_HITS);
    await s.page.getByTestId('search-run').click();
    await expect.poll(currentHit).toBe(1);
    await s.page.getByTestId('sequence-grid').evaluate((el) => { el.scrollLeft = 1200; });
    await settled(s.page);
    await clickCell(s.page, 2, 1210 / 12 | 0);
    await expect(s.page.getByTestId('review-card')).toBeVisible();
    order = await tabIds();
    expect(order).toEqual([ids.c, ids.a, ids.b]);
    expect(await activeTab()).toBe(ids.a);
  });

  const expectSessionBack = async (when: string): Promise<void> => {
    expect(await tabIds(), `${when}: tabs and their order`).toEqual(order);
    await expect(tab(ids.c), `${when}: C is pinned`).toHaveClass(/pinned/);
    await expect(tab(ids.a)).not.toHaveClass(/pinned/);
    expect(await activeTab(), `${when}: active tab`).toBe(ids.a);
    await expect(s.page.getByTestId('search-panel'), `${when}: the side panel`).toBeVisible();
    await expect(s.page.getByTestId('search-input')).toHaveValue(QUERY);
    // the hits are asked for again of the open revision, and the current one is the one that was current
    await expect.poll(hitsText, { message: `${when}: hits` }).toBe(EXPECTED_HITS);
    await expect.poll(currentHit, { message: `${when}: current hit` }).toBe(1);
    // the review item that was decided does not come back; the one that was pending is still the one shown
    await expect(s.page.getByTestId('review-card')).toContainText('To review · 1 place');
    await expect(s.page.getByTestId('review-observation')).toContainText('N is recorded here');
    expect(await scrollLeft(), `${when}: scroll`).toBeGreaterThan(1200 - 60);
    expect(await scrollLeft()).toBeLessThan(1200 + 60);
    await expect(s.page.getByTestId('notices')).toHaveAttribute('data-empty', 'true');
  };

  it('closed and opened the first time: everything is back', async () => {
    await s.close();
    s = await open();
    await expect(s.page.getByTestId('tab')).toHaveCount(3);
    await expectSessionBack('first restart');
    // the cell that was clicked is still the selection
    await expect(s.page.getByTestId('readout')).toContainText('Alignment 101 · Sequence 101');
    // B is in Review and C has its unfinished edit, where it began
    await tab(ids.b).click();
    await expect.poll(mode).toBe('review');
    await tab(ids.c).click();
    await expect(s.page.getByTestId('draft-text')).toHaveValue('T');
    await expect(s.page.getByTestId('draft-target')).toContainText('record 3');
    await expect(s.page.getByTestId('draft-target')).toContainText('column 6');
    await expect(s.page.getByTestId('undo')).toBeDisabled(); // still only a draft: nothing was written
  });

  it('closed and opened the second time, with C active and no side panel: that is what comes back', async () => {
    // switching to C closed the side panel, and the draft in C is still there
    await s.close();
    s = await open();
    await expect(s.page.getByTestId('tab')).toHaveCount(3);
    expect(await tabIds()).toEqual(order);
    expect(await activeTab()).toBe(ids.c);
    await expect(s.page.getByTestId('draft-text')).toHaveValue('T');
    await expect(s.page.getByTestId('search-panel')).toHaveCount(0);
    // A still has its question (the panel was not open for C)
    await tab(ids.a).click();
    await s.page.keyboard.press('Control+f');
    await expect(s.page.getByTestId('search-input')).toHaveValue(QUERY);
    await expect.poll(hitsText).toBe(EXPECTED_HITS);
  });

  it('killed without a close: a tab closed a moment before is still closed, and the others are as they were', async () => {
    const saveFailures: string[] = [];
    s.page.on('console', (m) => { if (m.text().includes('workspace.save')) saveFailures.push(m.text()); });
    await s.page.keyboard.press('Escape'); // closes the search panel
    await tab(ids.b).getByTestId('tab-close').click();
    await expect(s.page.getByTestId('tab')).toHaveCount(2);
    await tab(ids.a).click();
    await s.page.waitForTimeout(900); // the session is saved shortly after a change, not only when the window closes
    const kept = async (): Promise<string> => {
      const w = await invoke<{ tabs: { caseId: string }[]; pinned: string[]; active: string | null }>(s, 'workspace.load');
      const name = (id: string): string => (id === ids.a ? 'A' : id === ids.b ? 'B' : id === ids.c ? 'C' : id);
      return `tabs ${w.tabs.map((t) => name(t.caseId)).join(',')} pinned ${w.pinned.map(name).join(',') || 'none'} active ${name(w.active ?? '')}`;
    };
    // what was kept, and what the window shows, at the moment the program is ended (printed so that a failure after it can be read)
    console.log(`before the end: kept ${await kept()}; window shows ${(await tabIds()).map((i) => (i === ids.a ? 'A' : i === ids.b ? 'B' : 'C')).join(',')}; save failures ${saveFailures.length}`);
    killApp(s);
    s = await open();
    console.log(`after the start: kept ${await kept()}; window shows ${(await tabIds()).map((i) => (i === ids.a ? 'A' : i === ids.b ? 'B' : 'C')).join(',')}`);
    await expect(s.page.getByTestId('tab')).toHaveCount(2);
    expect(await tabIds()).toEqual([ids.c, ids.a]);
    expect(await activeTab()).toBe(ids.a);
    await expect(tab(ids.c)).toHaveClass(/pinned/);
  });

  it('a case that is gone is named and the others open; and a program with a fresh profile starts at the list of cases', async () => {
    await s.close();
    // damage the case C by removing its folder (what a person deleting files by hand would do)
    await removeTree(join(profile, 'cases', ids.c));
    s = await open();
    await expect(s.page.getByTestId('tab')).toHaveCount(1);
    expect(await tabIds()).toEqual([ids.a]);
    await expect(s.page.getByTestId('notices')).toContainText('Some tabs of the last session were not reopened');
    await s.close();
    const fresh = await launch({ profile: join(work, 'other-profile'), work, resume: true });
    await expect(fresh.page.getByTestId('tab')).toHaveCount(0);
    await expect(fresh.page.getByTestId('empty-open')).toBeVisible();
    await fresh.close();
    s = await open();
    writeFileSync(join(work, 'done.txt'), 'ok');
  });
});
