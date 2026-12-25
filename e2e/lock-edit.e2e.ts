/**
 * A locked range is read-only for ordinary edits as well as for Find and replace (independent review, Milestone 1 A). In the real window
 * a Delete inside a range locked with Ctrl+Alt+L is refused with a message naming the range and writes nothing; outside it the same
 * key still works, and Undo returns to the original rows.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, clickCell, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

const ROW = 'ACGTACGTACGTACGTACGT';
const FASTA = `>a\n${ROW}\n>b\n${ROW}\n`;

describe('a locked range in the window', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'l.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('refuses Delete inside the lock, names the range, and still edits outside it', async () => {
    await s.page.keyboard.press('Control+Alt+e');
    await clickCell(s.page, 0, 4);
    await s.page.keyboard.press('Shift+ArrowRight');
    await s.page.keyboard.press('Shift+ArrowRight');
    await s.page.keyboard.press('Control+Alt+l');
    await expect(s.page.getByText(/locked/i).first()).toBeVisible();
    await clickCell(s.page, 0, 5);
    await s.page.keyboard.press('Delete');
    await expect(s.page.getByText(/write into a locked range/i).first()).toBeVisible();
    expect(await activeRows(s)).toEqual([ROW, ROW]);
    await s.page.keyboard.press('Escape');
    await clickCell(s.page, 0, 12);
    await s.page.keyboard.press('Delete');
    await s.page.keyboard.press('Enter');
    await expect.poll(async () => (await activeRows(s))[0]?.[12]).toBe('-');
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await activeRows(s))[0]).toBe(ROW);
  });
});
