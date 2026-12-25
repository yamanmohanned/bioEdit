/**
 * The bundled sample alignment through the real window: one click on the start screen opens it with no file dialog, the first
 * lesson works on it (type a base, Undo), and opening it again does not make a second copy.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, clickCell, launch, makeWork } from './launch.js';
import type { Session } from './launch.js';

describe('sample alignment', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('opens from the start screen, can be edited and undone, and is not duplicated', async () => {
    await s.page.getByTestId('empty-sample').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    const rows = await activeRows(s);
    expect(rows).toHaveLength(6);
    expect(rows[1]).toBe('TTTCCTCATGCAATTCAAAAGCATGTCCGTAATGTAGGCGAAATAGTAAACCATTTTACGGAGGATACCAAA');
    // first lesson: set the one difference of Sample_A back to the reference base, in Quick edit; Undo restores it
    await s.page.keyboard.press('Control+Alt+e');
    await clickCell(s.page, 1, 20);
    await s.page.keyboard.press('c');
    await expect.poll(async () => (await activeRows(s))[1]).toBe(rows[0]);
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await activeRows(s))[1]).toBe(rows[1]);
    // the tab list holds one sample case, however often it is opened
    await s.page.keyboard.press('Control+w');
    await expect(s.page.getByTestId('empty-state')).toBeVisible();
    await s.page.getByTestId('empty-sample').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await s.page.keyboard.press('Control+w');
    await expect(s.page.getByTestId('recent-list').getByText('Sample alignment (synthetic)')).toHaveCount(1);
  });
});
