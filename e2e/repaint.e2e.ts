/**
 * A change is visible at once. After a confirmed edit, an Undo and a Redo the pixels of the grid's text layer change (or return
 * to exactly what they were) within a bounded time, with no further input. This is the regression test for the report that
 * modifications were "not immediately visible" on Windows; it does not claim to be the cause of that report, only to show
 * that on every platform it runs on the drawn grid follows the content without a nudge.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, clickCell, launch, makeWork } from './launch.js';
import type { Session } from './launch.js';

const BOUND_MS = 1500;

describe('the grid is repainted without a nudge', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const pixels = () => s.page.locator('canvas[data-layer=text]').first().evaluate((c) => (c as HTMLCanvasElement).toDataURL());
  const untilPixels = async (differFrom: string | null, equalTo: string | null): Promise<number> => {
    const t0 = Date.now();
    await expect.poll(async () => { const p = await pixels(); return differFrom !== null ? p !== differFrom : p === equalTo; }, { timeout: BOUND_MS, intervals: [20, 20, 50, 100] }).toBe(true);
    return Date.now() - t0;
  };

  it('an edit, an Undo and a Redo are drawn within the bound, and Undo restores the exact pixels', async () => {
    await s.page.getByTestId('empty-sample').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await clickCell(s.page, 1, 20);
    await s.page.waitForTimeout(300);
    const original = await pixels();
    await s.page.keyboard.press('c');
    await s.page.keyboard.press('Enter');
    await s.page.keyboard.press('Enter');
    const afterEdit = await untilPixels(original, null);
    const pixelsEdited = await pixels();
    await s.page.keyboard.press('Control+z');
    const afterUndo = await untilPixels(null, original);
    await s.page.keyboard.press('Control+y');
    const afterRedo = await untilPixels(null, pixelsEdited);
    expect(Math.max(afterEdit, afterUndo, afterRedo)).toBeLessThan(BOUND_MS);
  });

  it('after the window is resized, and while the case is scrolled, an edit is still drawn', async () => {
    await s.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; if (w) w.setContentSize(1100, 700); });
    await s.page.waitForTimeout(400);
    await clickCell(s.page, 2, 10);
    await s.page.waitForTimeout(300);
    const before = await pixels();
    await s.page.keyboard.press('a');
    await s.page.keyboard.press('Enter');
    await s.page.keyboard.press('Enter');
    await untilPixels(before, null);
    await s.page.keyboard.press('Control+z');
    await untilPixels(null, before);
  });
});
