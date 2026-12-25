/** Stepping through the columns that differ from a reference row with F7 and Shift+F7. */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, clickCell, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

// row 1 is the reference; rows differ from it in columns 3, 7 and 10 (one-based 4, 8, 11)
const FASTA = '>ref\nACGTACGTACGT\n>b\nACGAACGTACGT\n>c\nACGTACGAACGT\n>d\nACGTACGTACTT\n';

describe('next and previous difference', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'd.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const col = async () => (await s.page.getByTestId('st-col').textContent()) ?? '';

  it('says what to do when no reference row is chosen', async () => {
    await clickCell(s.page, 1, 0);
    await s.page.keyboard.press('F7');
    await expect(s.page.getByTestId('status-message')).toContainText('Choose a reference row first');
  });

  it('F7 and Shift+F7 visit exactly the differing columns in order and wrap round', async () => {
    await s.page.getByTestId('view-menu').click();
    await s.page.getByTestId('reference-select').selectOption({ index: 1 });
    await s.page.keyboard.press('Escape');
    await clickCell(s.page, 1, 0);
    for (const expected of [4, 8, 11]) {
      await s.page.keyboard.press('F7');
      await expect.poll(col).toContain(`Column ${expected}`);
    }
    await s.page.keyboard.press('F7');
    await expect.poll(col).toContain('Column 4');
    await expect(s.page.getByTestId('status-message')).toContainText('wrapped round');
    await s.page.keyboard.press('Shift+F7');
    await expect.poll(col).toContain('Column 11');
    await s.page.keyboard.press('Shift+F7');
    await expect.poll(col).toContain('Column 8');
    // the view only moves; no revision was created
    await expect(s.page.getByTestId('undo')).toBeDisabled();
  });
});
