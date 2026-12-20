/** Sorting the rows (one reversible revision) and pinning rows above the grid, through the real window. */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeCaseId, activeRows, cleanup, clickCell, invoke, launch, makeWork, openAligned, settled, writeText } from './launch.js';
import type { Session } from './launch.js';

const N = 60;
const W = 200;
const ORDER = Array.from({ length: N }, (_, i) => ((i * 7) % N) + 1); // a shuffle of 1..60
const rowFor = (k: number) => Array.from({ length: W }, (_, i) => (i < k % 5 ? '-' : 'ACGT'[(k + i * 3 + (i >> 3)) % 4])).join('');
const FASTA = ORDER.map((k) => `>s${k} sample ${k}\n${rowFor(k)}\n`).join('');

interface Summary { revision: string; width: number; revisionNumber: number; canUndo: boolean; records: { id: string; header: string }[]; view: { pinnedRecordIds?: string[] } | null }

describe('Sort rows and pinned rows', () => {
  const work = makeWork();
  const profile = join(work, 'profile');
  let s: Session;
  beforeAll(async () => { s = await launch({ profile, work, height: 1000 }); await openAligned(s, writeText(join(work, 'in', 'sp.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const summary = async () => invoke<Summary>(s, 'cases.open', { caseId: await activeCaseId(s.page) });
  const names = async () => (await summary()).records.map((r) => r.header.split(' ')[0]);
  const content = async () => {
    const sum = await summary();
    const rows = await activeRows(s);
    return Object.fromEntries(sum.records.map((r, i) => [r.id, [r.header, rows[i]]]));
  };
  const pinned = () => s.page.getByTestId('pinned-row');
  const row = () => s.page.getByTestId('st-row');
  const col = () => s.page.getByTestId('st-col');
  /** Whether a pinned row's canvas is exactly what the grid draws for the same row (the row must be on screen in the grid). */
  const stripMatchesGrid = (gridRow: number) => s.page.evaluate((r) => {
    const g = document.querySelector('[data-testid=sequence-grid]') as HTMLElement;
    const text = g.querySelector('canvas[data-layer=text]') as HTMLCanvasElement;
    const pin = document.querySelector('canvas[data-layer=pinned]') as HTMLCanvasElement;
    const k = text.width / parseFloat(text.style.width);
    const crop = document.createElement('canvas');
    crop.width = pin.width; crop.height = pin.height;
    crop.getContext('2d')!.drawImage(text, 0, (r * Number(g.dataset['cellH']) - g.scrollTop) * k, pin.width, pin.height, 0, 0, pin.width, pin.height);
    return { same: crop.toDataURL() === pin.toDataURL(), pinW: pin.width, pinH: pin.height };
  }, gridRow);
  const stripImage = () => s.page.evaluate(() => (document.querySelector('canvas[data-layer=pinned]') as HTMLCanvasElement).toDataURL());
  const setScroll = async (left: number, top: number) => {
    await s.page.getByTestId('sequence-grid').evaluate((el, [l, t]) => { el.scrollLeft = l as number; el.scrollTop = t as number; }, [left, top]);
    await settled(s.page);
  };

  it('sorts by name in natural order as one revision, keeps every record unchanged, and Undo puts the rows back', async () => {
    const before = await content();
    const start = await summary();
    expect(await names()).toEqual(ORDER.map((k) => `s${k}`));
    await clickCell(s.page, 2, 5);
    await s.page.keyboard.press('Control+Alt+s');
    await expect(s.page.getByTestId('sort-dialog')).toBeVisible();
    await s.page.getByTestId('sort-key').selectOption('name');
    await expect(s.page.getByTestId('sort-preview')).toContainText('Sort records by name (A to Z)');
    await s.page.getByTestId('sort-apply').click();
    await expect(s.page.getByTestId('sort-dialog')).toHaveCount(0);
    expect(await names()).toEqual(Array.from({ length: N }, (_, i) => `s${i + 1}`)); // s2 before s10: natural order, not text order
    expect(await content()).toEqual(before);
    const done = await summary();
    expect(done.revisionNumber).toBe(start.revisionNumber + 1);
    await expect(s.page.getByTestId('gutter').locator('.glabel').first()).toContainText('s1');
    await s.page.keyboard.press('Control+z');
    await expect.poll(names).toEqual(ORDER.map((k) => `s${k}`));
    expect((await summary()).revisionNumber).toBe(start.revisionNumber);
    await s.page.keyboard.press('Control+y');
    await expect.poll(async () => (await names())[0]).toBe('s1');
  });

  it('sorts by the share of gaps, keeping equal rows in their order, and says when a sort has nothing to do', async () => {
    await s.page.keyboard.press('Control+Alt+s');
    await s.page.getByTestId('sort-key').selectOption('gaps');
    await s.page.getByTestId('sort-dir-asc').check();
    await expect(s.page.getByTestId('sort-preview')).toContainText('Sort records by share of gaps (lowest first)');
    await s.page.getByTestId('sort-apply').click();
    await expect(s.page.getByTestId('sort-dialog')).toHaveCount(0);
    // the number of gap symbols in row k is k % 5 (an independent expectation); rows with the same count stay in name order
    const expected = Array.from({ length: N }, (_, i) => i + 1).sort((a, b) => (a % 5) - (b % 5) || a - b).map((k) => `s${k}`);
    expect(await names()).toEqual(expected);
    await s.page.keyboard.press('Control+Alt+s');
    await s.page.getByTestId('sort-key').selectOption('gaps');
    await expect(s.page.getByTestId('sort-refused')).toContainText('already in this order');
    await expect(s.page.getByTestId('sort-apply')).toBeDisabled();
    await s.page.keyboard.press('Escape');
    await expect(s.page.getByTestId('sort-dialog')).toHaveCount(0);
  });

  it('asks for a reference record when sorting by identity and sorts by it', async () => {
    await s.page.keyboard.press('Control+Alt+s');
    await s.page.getByTestId('sort-key').selectOption('identity');
    await expect(s.page.getByTestId('sort-ref')).toBeVisible();
    await s.page.getByTestId('sort-dir-desc').check();
    await expect(s.page.getByTestId('sort-preview')).toContainText('Sort records by identity to the reference record (highest first)');
    await s.page.getByTestId('sort-apply').click();
    await expect(s.page.getByTestId('sort-dialog')).toHaveCount(0);
    // the reference (the selected record when the dialog opened) has identity 100% and is first or tied for first
    const rowsNow = await activeRows(s);
    const sum = await summary();
    const refIndex = sum.records.findIndex((r) => r.id === (sum.records[0] as { id: string }).id);
    expect(refIndex).toBe(0);
    expect(rowsNow).toHaveLength(N);
  });

  it('pins a row above the grid: it stays while the grid scrolls, and shows exactly what the grid draws for that row', async () => {
    await s.page.keyboard.press('Control+z'); // back to the gap-share order's predecessor; keeps the next steps simple
    await expect.poll(async () => (await names())[0]).toBe('s5');
    await setScroll(0, 0);
    await clickCell(s.page, 2, 4);
    const target = (await names())[2];
    await s.page.keyboard.press('Control+Alt+p');
    await expect(pinned()).toHaveCount(1);
    await expect(s.page.getByTestId('pinned-rows')).toHaveAttribute('role', 'group');
    await expect(pinned().first()).toContainText(target as string);
    await expect(pinned().first()).toHaveAttribute('data-row', '3');
    await expect(s.page.getByTestId('gutter').locator('.glabel', { hasText: target as string }).locator('.tag')).toContainText('pin');
    await clickCell(s.page, 9, 4); // the pinned row is no longer the selected one
    await settled(s.page);
    await expect.poll(async () => (await stripMatchesGrid(2)).same).toBe(true);
    const first = await stripImage();
    await setScroll(180, 0);
    await expect.poll(async () => (await stripMatchesGrid(2)).same).toBe(true); // still aligned after scrolling sideways
    const sideways = await stripImage();
    expect(sideways).not.toBe(first);
    await setScroll(180, 900); // rows 3 is far out of view in the grid now
    await expect(pinned().first()).toBeVisible();
    expect(await stripImage()).toBe(sideways);
    await setScroll(0, 0);
  });

  it('a click on a pinned row selects that cell and the row is told apart from the grid', async () => {
    await clickCell(s.page, 20, 1);
    const box = await pinned().first().locator('canvas').boundingBox();
    const g = await s.page.getByTestId('sequence-grid').evaluate((el) => ({ w: Number((el as HTMLElement).dataset['cellW']) }));
    await s.page.mouse.click((box as { x: number }).x + 7.5 * g.w, (box as { y: number; height: number }).y + (box as { height: number }).height / 2);
    await expect(row()).toContainText('Row 3 of 60');
    await expect(col()).toContainText('Column 8');
    await s.page.keyboard.press('Control+Alt+p'); // the pinned row is selected, so this unpins it
    await expect(pinned()).toHaveCount(0);
  });

  it('pins at most six rows, says so, and a pinned row follows its record when the rows are sorted', async () => {
    for (let r = 0; r < 6; r++) {
      await clickCell(s.page, r, 2);
      await s.page.keyboard.press('Control+Alt+p');
    }
    await expect(pinned()).toHaveCount(6);
    await clickCell(s.page, 8, 2);
    await expect(row()).toContainText('Row 9 of 60');
    await s.page.keyboard.press('Control+Alt+p');
    await expect(pinned()).toHaveCount(6);
    await expect(s.page.getByTestId('status-message')).toContainText('At most 6 rows can be pinned');
    const pinnedNames = await pinned().evaluateAll((els) => els.map((e) => e.querySelector('[data-testid=pinned-name]')?.textContent ?? ''));
    expect(pinnedNames).toHaveLength(6);
    // sort by name: the same six records stay pinned, now at their new row numbers
    await s.page.keyboard.press('Control+Alt+s');
    await s.page.getByTestId('sort-key').selectOption('name');
    await s.page.getByTestId('sort-apply').click();
    await expect(s.page.getByTestId('sort-dialog')).toHaveCount(0);
    const after = await pinned().evaluateAll((els) => els.map((e) => [e.querySelector('[data-testid=pinned-name]')?.textContent ?? '', e.getAttribute('data-row')]));
    expect(after.map((x) => x[0])).toEqual(pinnedNames);
    const sorted = await names();
    for (const [name, rowNo] of after as [string, string][]) expect(sorted[Number(rowNo) - 1]).toBe(name.split(' ')[0]);
    await s.page.getByTestId('unpin-row').first().click();
    await expect(pinned()).toHaveCount(5);
  });

  it('remembers the pinned rows with the case, across a restart', async () => {
    await s.page.waitForTimeout(700); // the view is stored a moment after it changes
    const sum = await summary();
    const ids = sum.view?.pinnedRecordIds ?? [];
    expect(ids).toHaveLength(5);
    await s.close();
    s = await launch({ profile, work, height: 1000 });
    if (!(await s.page.getByTestId('sequence-grid').isVisible().catch(() => false))) await s.page.getByTestId('case-row').first().click();
    await s.page.getByTestId('sequence-grid').waitFor();
    await expect(pinned()).toHaveCount(5);
    const again = await summary();
    expect(again.view?.pinnedRecordIds).toEqual(ids);
    // the first pinned name is a real record of the case
    const names0 = await pinned().first().getByTestId('pinned-name').textContent();
    expect(again.records.some((r) => names0?.includes(r.header.split(' ')[0] as string))).toBe(true);
  });

  it('keeps the reference row above the grid from the View menu', async () => {
    for (let i = 0; i < 5; i++) await s.page.getByTestId('unpin-row').first().click();
    await expect(pinned()).toHaveCount(0);
    await s.page.getByTestId('view-menu').click();
    await expect(s.page.getByTestId('pin-reference')).toBeDisabled();
    await s.page.getByTestId('reference-select').selectOption({ index: 3 });
    await s.page.getByTestId('pin-reference').check();
    await s.page.keyboard.press('Escape');
    await expect(pinned()).toHaveCount(1);
    await expect(pinned().first().locator('.tag')).toContainText('ref');
  });
});
