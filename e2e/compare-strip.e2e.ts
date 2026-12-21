/**
 * The original and the current text of the selected record, one under the other, scrolling with the grid. Compared as drawn
 * pixels: identical while nothing was changed, different after a change, identical again after Undo.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, clickCell, launch, makeWork } from './launch.js';
import type { Session } from './launch.js';

describe('original and current strips', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const pixels = (id: string) => s.page.getByTestId(id).locator('canvas').evaluate((c) => (c as HTMLCanvasElement).toDataURL());

  it('shows both rows for the selected record and tells a change from no change', async () => {
    await s.page.getByTestId('empty-sample').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await s.page.getByTestId('view-menu').click();
    await s.page.getByTestId('pin-source').check();
    await s.page.keyboard.press('Escape');
    await clickCell(s.page, 1, 20);
    await expect(s.page.getByTestId('compare-pair')).toBeVisible();
    await expect(s.page.getByTestId('source-strip')).toContainText('Original');
    await expect(s.page.getByTestId('current-strip')).toContainText('Current');
    const w = async (id: string) => (await s.page.getByTestId(id).locator('canvas').boundingBox())?.width;
    expect(await w('source-strip')).toBe(await w('current-strip'));
    expect(await pixels('source-strip')).toBe(await pixels('current-strip'));
    // a change: the current row now differs from the original row
    await s.page.keyboard.press('c');
    await s.page.keyboard.press('Enter');
    await s.page.keyboard.press('Enter');
    await expect.poll(async () => (await pixels('source-strip')) !== (await pixels('current-strip'))).toBe(true);
    // Undo: the two rows are the same again
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await pixels('source-strip')) === (await pixels('current-strip'))).toBe(true);
  });
});
