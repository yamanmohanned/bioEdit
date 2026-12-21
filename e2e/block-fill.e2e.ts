/**
 * Block delete and block fill through the real window: with rows selected, Delete replaces the block by gaps and a typed symbol
 * fills it. Each is shown first, written with one Enter as one revision, and taken back whole by one Undo. Expected rows are
 * written out by hand from the fixture; what was written is read back from the core, not from the screen.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterEach, afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, clickCell, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

const FASTA = '>a\nAC-GTACG--\n>b\nACGTTA--GT\n>c\nA--CGTACGT\n>d\nTTTTTTTTTT\n';
const ORIGINAL = ['AC-GTACG--', 'ACGTTA--GT', 'A--CGTACGT', 'TTTTTTTTTT'];

describe('block delete and block fill in the grid', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'b.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const rows = () => activeRows(s);
  const where = async () => (await s.page.getByTestId('st-col').textContent()) ?? '';
  const press = async (key: string, n = 1) => { for (let i = 0; i < n; i++) await s.page.keyboard.press(key); };
  afterEach(async () => {
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Escape');
    while (await s.page.getByTestId('undo').isEnabled()) { await s.page.keyboard.press('Control+z'); await s.page.waitForTimeout(80); }
    await s.page.keyboard.press('Escape');
    expect(await rows()).toEqual(ORIGINAL);
  });

  it('Delete with rows selected shows gaps first; Enter writes them as one revision; one Undo takes them back', async () => {
    await clickCell(s.page, 0, 3);
    await press('Shift+ArrowRight', 2);
    await press('Shift+ArrowDown', 2);
    await expect.poll(where).toContain('3 rows × 3 columns');
    await press('Delete');
    await expect(s.page.getByTestId('edit-chip')).toHaveAttribute('data-state', 'confirming');
    await expect(s.page.getByTestId('draft-target')).toContainText('Replacing by gaps records 1–3 (3 rows), columns 4–6');
    expect(await rows()).toEqual(ORIGINAL); // shown, not written
    await press('Enter');
    await expect.poll(rows).toEqual(['AC----CG--', 'ACG-----GT', 'A-----ACGT', 'TTTTTTTTTT']);
    await press('Control+z');
    await expect.poll(rows).toEqual(ORIGINAL);
    await expect(s.page.getByTestId('undo')).toBeDisabled();
  });

  it('a typed symbol with rows selected fills the block after a preview; Escape drops it and writes nothing', async () => {
    await clickCell(s.page, 0, 3);
    await press('Shift+ArrowRight', 2);
    await press('Shift+ArrowDown');
    await press('n');
    await expect(s.page.getByTestId('draft-text')).toHaveValue('N');
    await expect(s.page.getByTestId('edit-chip')).toHaveAttribute('data-state', 'confirming');
    expect(await rows()).toEqual(ORIGINAL);
    await press('Escape');
    expect(await rows()).toEqual(ORIGINAL);
    await press('n');
    await expect(s.page.getByTestId('edit-chip')).toHaveAttribute('data-state', 'confirming');
    await press('Enter');
    await expect.poll(rows).toEqual(['AC-NNNCG--', 'ACGNNN--GT', 'A--CGTACGT', 'TTTTTTTTTT']);
    await press('Control+z');
    await expect.poll(rows).toEqual(ORIGINAL);
  });
});
