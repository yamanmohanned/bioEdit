/**
 * Keys typed faster than the application answers. Quick edit shows the effect of a Delete before it is written, and one Enter
 * applies it. An Enter typed at once, before that preview arrived, used to reach the grid first and was lost (or started a
 * different edit). These tests type the keys with no pause and require that every one of them is applied, in order.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, clickCell, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

const ROW = 'ACGTACGTACGTACGTACGT';
const FASTA = `>a\n${ROW}\n>b\n${ROW}\n`;

describe('keys typed without a pause', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'k.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const chip = () => s.page.getByTestId('edit-chip');

  it('Delete then Enter at once applies the delete every time (30 trials, no waiting for the preview)', async () => {
    await s.page.keyboard.press('Control+Alt+e');
    let lost = 0;
    for (let i = 0; i < 30; i++) {
      await clickCell(s.page, 0, 3 + (i % 10));
      await s.page.keyboard.press('Delete');
      await s.page.keyboard.press('Enter');
      const col = 3 + (i % 10);
      try {
        await expect.poll(async () => (await activeRows(s))[0]?.[col], { timeout: 4000 }).toBe('-');
      } catch { lost++; }
      // put the row back for the next trial: Escape clears an unapplied edit, Undo takes back an applied one
      if ((await chip().getAttribute('data-state')) === 'confirming' || (await chip().getAttribute('data-state')) === 'pending') await s.page.keyboard.press('Escape');
      else { await s.page.keyboard.press('Control+z'); await expect.poll(async () => (await activeRows(s))[0]).toBe(ROW); }
    }
    expect(lost).toBe(0);
  });

  it('an Enter with an unfinished edit applies it and never replaces it with a new, empty one', async () => {
    await clickCell(s.page, 1, 5);
    await s.page.keyboard.press('Delete');
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    // Focus is put back on the grid on purpose: the key must still decide the staged edit.
    await s.page.locator('[data-testid="sequence-grid"]').focus();
    await s.page.keyboard.press('Enter');
    await expect.poll(async () => (await activeRows(s))[1]?.[5]).toBe('-');
    expect((await activeRows(s))[0]).toBe(ROW);
  });
});

describe('dialog shortcuts typed without a pause', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'd.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const dialog = () => s.page.getByTestId('goto-dialog');

  it('Ctrl+G typed while Go to is open keeps it open (it used to toggle it shut)', async () => {
    await clickCell(s.page, 0, 0);
    await s.page.keyboard.press('Control+g');
    await s.page.keyboard.press('Control+g');
    await expect(dialog()).toBeVisible(); // an even number of presses: a toggle would have shut it
    await s.page.getByTestId('goto-value').fill('4');
    await s.page.keyboard.press('Enter');
    await expect(dialog()).toHaveCount(0);
  });

  it('Escape that arrives in the same instant as Ctrl+G, before the dialog is on screen, still closes it (20 trials)', async () => {
    for (let i = 0; i < 20; i++) {
      // both key events are dispatched in one task, so the dialog cannot have been drawn when Escape is heard
      await s.page.evaluate(() => {
        const key = (k: string, ctrl: boolean) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, ctrlKey: ctrl, bubbles: true, cancelable: true }));
        (document.querySelector('[data-testid="sequence-grid"]') as HTMLElement | null)?.focus();
        key('g', true);
        key('Escape', false);
      });
      await expect(dialog()).toHaveCount(0);
      await expect.poll(() => s.page.evaluate(() => document.activeElement?.closest('[data-testid="sequence-grid"]') !== null)).toBe(true);
    }
  });
});

describe('typing straight after a shortcut', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 't.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('Ctrl+G puts the cursor in the position box, so the digits typed next go there (they used to land on a radio button)', async () => {
    await clickCell(s.page, 0, 0);
    await s.page.keyboard.press('Control+g');
    await expect(s.page.getByTestId('goto-value')).toBeFocused();
    await s.page.keyboard.type('12');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('st-col')).toContainText('Column 12');
  });

  it('every dialog that has a field for the first thing a person types puts the cursor there', async () => {
    for (const [open, field] of [['Control+g', 'goto-value']] as const) {
      await s.page.keyboard.press(open);
      await expect(s.page.getByTestId(field)).toBeFocused();
      await s.page.keyboard.press('Escape');
    }
  });
});

describe('typing right after a dialog closes', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'c.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('a symbol typed at once after Go to has closed starts an edit at the new place, every time (30 trials)', async () => {
    let lost = 0;
    for (let i = 0; i < 30; i++) {
      await clickCell(s.page, 0, 0);
      await s.page.keyboard.press('Control+g');
      await expect(s.page.getByTestId('goto-value')).toBeFocused();
      await s.page.keyboard.type(String(5 + (i % 10)));
      await s.page.keyboard.press('Enter');
      await s.page.keyboard.press('T'); // no wait: this is the key that used to be lost
      try {
        await expect(s.page.getByTestId('edit-chip')).toHaveAttribute('data-state', 'pending', { timeout: 1500 });
        await expect(s.page.getByTestId('st-col')).toContainText(`Column ${5 + (i % 10)}`);
      } catch { lost++; }
      await s.page.keyboard.press('Escape');
    }
    expect(lost).toBe(0);
  });
});
