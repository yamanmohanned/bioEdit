/**
 * Quick keys for gaps, sliding and deleting, through the real window. Expected rows are written out by hand from the fixture
 * text; the screen only drives the application, and what was written is read back from the core.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, clickCell, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

const FASTA = '>a\nACGT--ACGT\n>b\nACGTACGTAC\n';

describe('Quick keys: gap, slide, delete', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'g.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const chip = () => s.page.getByTestId('edit-chip');
  const rows = () => activeRows(s);
  const undoAll = async () => {
    while (await s.page.getByTestId('undo').isEnabled()) { await s.page.keyboard.press('Control+z'); await s.page.waitForTimeout(80); }
  };

  it('Space in Quick edit uses gap space to the right at once, and asks before it adds a column to every row', async () => {
    await s.page.keyboard.press('Control+Alt+e');
    await clickCell(s.page, 0, 2);
    await s.page.keyboard.press('Space');
    await expect.poll(rows).toEqual(['AC-GT-ACGT', 'ACGTACGTAC']);
    expect(await s.page.getByTestId('st-col').textContent()).toContain('Column 4'); // the selection stays on the G it moved with
    await s.page.keyboard.press('Space');
    await expect.poll(rows).toEqual(['AC--GTACGT', 'ACGTACGTAC']);
    // No gap space is left to the right of the G: one more gap would add a column to every row, so it is shown first.
    await s.page.keyboard.press('Space');
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    expect(await rows()).toEqual(['AC--GTACGT', 'ACGTACGTAC']);
    await s.page.keyboard.press('Enter');
    await expect.poll(rows).toEqual(['AC---GTACGT', 'ACGT-ACGTAC']);
    await undoAll();
    expect(await rows()).toEqual(['ACGT--ACGT', 'ACGTACGTAC']);
  });

  it('Alt+Shift+Left and Right slide the symbols through gaps, follow them, and say why a slide over a symbol is refused', async () => {
    await clickCell(s.page, 0, 6);
    await s.page.keyboard.press('Alt+Shift+ArrowLeft');
    await expect.poll(rows).toEqual(['ACGT-A-CGT', 'ACGTACGTAC']);
    await s.page.keyboard.press('Alt+Shift+ArrowLeft');
    await expect.poll(rows).toEqual(['ACGTA--CGT', 'ACGTACGTAC']);
    expect(await s.page.getByTestId('st-col').textContent()).toContain('Column 5');
    await s.page.keyboard.press('Alt+Shift+ArrowLeft'); // the T is in the way
    await expect(s.page.getByTestId('edit-error')).toContainText('pass over a symbol');
    expect(await rows()).toEqual(['ACGTA--CGT', 'ACGTACGTAC']);
    await s.page.keyboard.press('Escape');
    await s.page.keyboard.press('Alt+Shift+ArrowRight');
    await expect.poll(rows).toEqual(['ACGT-A-CGT', 'ACGTACGTAC']);
    await undoAll();
    expect(await rows()).toEqual(['ACGT--ACGT', 'ACGTACGTAC']);
  });

  it('in Navigate a slide is shown first and Enter applies it', async () => {
    await s.page.keyboard.press('Control+Alt+e');
    await clickCell(s.page, 0, 6);
    await s.page.keyboard.press('Alt+Shift+ArrowLeft');
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    expect(await rows()).toEqual(['ACGT--ACGT', 'ACGTACGTAC']);
    await s.page.keyboard.press('Enter');
    await expect.poll(rows).toEqual(['ACGT-A-CGT', 'ACGTACGTAC']);
    await undoAll();
  });

  it('Delete in Quick edit shows the effect at once and one Enter applies it; Escape drops it', async () => {
    await s.page.keyboard.press('Control+Alt+e');
    await clickCell(s.page, 1, 3);
    await s.page.keyboard.press('Delete');
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    expect(await rows()).toEqual(['ACGT--ACGT', 'ACGTACGTAC']);
    await s.page.keyboard.press('Escape');
    await expect(chip()).not.toHaveAttribute('data-state', 'confirming');
    await s.page.keyboard.press('Delete');
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    await s.page.keyboard.press('Enter');
    await expect.poll(rows).toEqual(['ACGT--ACGT', 'ACG-ACGTAC']);
    await undoAll();
    expect(await rows()).toEqual(['ACGT--ACGT', 'ACGTACGTAC']);
  });
});
