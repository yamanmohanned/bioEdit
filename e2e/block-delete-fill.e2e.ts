/**
 * Block delete and block fill through the real window: the symbols under a rectangle deleted (leaving gaps, closing up, or
 * removing columns) or replaced by one typed symbol. Each is shown first, written with one Enter as one revision, and taken back
 * whole by one Undo. Expected rows are written out by hand from the fixture; what was written is read back from the core.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterEach, afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, clickCell, invoke, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';
import type { CaseListItem } from '@seqstudio/contracts';

const FASTA = '>a\nAC-GTACG--\n>b\nACGTTA--GT\n>c\nA--CGTACGT\n>d\nTTTTTTTTTT\n';
const ORIGINAL = ['AC-GTACG--', 'ACGTTA--GT', 'A--CGTACGT', 'TTTTTTTTTT'];

describe('block delete and fill in the grid', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'b.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const chip = () => s.page.getByTestId('edit-chip');
  const rows = () => activeRows(s);
  const where = async () => (await s.page.getByTestId('st-col').textContent()) ?? '';
  const status = () => s.page.getByTestId('status-bar');
  const press = async (key: string, n = 1) => { for (let i = 0; i < n; i++) await s.page.keyboard.press(key); };
  const undoAll = async () => {
    while (await s.page.getByTestId('undo').isEnabled()) { await s.page.keyboard.press('Control+z'); await s.page.waitForTimeout(80); }
  };
  const reset = async () => {
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Escape');
    await undoAll();
    await s.page.keyboard.press('Escape');
    expect(await rows()).toEqual(ORIGINAL);
  };
  afterEach(async () => { await reset(); });
  /** Rows a to c, columns 3 to 6. */
  const selectBlock = async () => {
    await clickCell(s.page, 0, 2);
    await press('Shift+ArrowRight', 3);
    await press('Shift+ArrowDown', 2);
    await expect.poll(where).toContain('3 rows × 4 columns');
  };

  it('Delete with rows selected shows the deletion first; Enter writes it as one revision, and one Undo takes it back', async () => {
    await selectBlock();
    await press('Delete');
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    await expect(s.page.getByTestId('draft-target')).toContainText('Deleting the symbols in records 1–3 (3 rows), columns 3–6');
    await expect(s.page.getByTestId('preview-card')).toContainText('Delete 10 symbols in 3 rows, columns 3–6, leaving gaps');
    expect(await rows()).toEqual(ORIGINAL); // shown, not written
    await press('Enter');
    await expect.poll(rows).toEqual(['AC----CG--', 'AC------GT', 'A-----ACGT', 'TTTTTTTTTT']);
    await press('Control+z');
    await expect.poll(rows).toEqual(ORIGINAL);
    await expect(s.page.getByTestId('undo')).toBeDisabled(); // one revision, one Undo
  });

  it('closing up is one click: the rest of each row moves left, the gaps go to the right end, the width stays', async () => {
    await selectBlock();
    await press('Backspace');
    await s.page.getByLabel('Close up these rows: the rest moves left, gaps are added at the right end (width stays)').check();
    await expect(s.page.getByTestId('preview-card')).toContainText('Delete 10 symbols in 3 rows, columns 3–6, closing up the rows');
    await expect(s.page.getByTestId('preview-card')).toContainText('Rows outside the block keep their columns');
    await s.page.getByTestId('confirm').click();
    await expect.poll(rows).toEqual(['ACCG------', 'AC--GT----', 'A-ACGT----', 'TTTTTTTTTT']);
    await press('Control+z');
    await expect.poll(rows).toEqual(ORIGINAL);
  });

  it('removing the columns is refused while another row has symbols there, and says which kind of thing is in the way', async () => {
    await selectBlock();
    await press('Delete');
    await s.page.getByLabel('Remove the columns (only if the other rows hold only gaps there)').check();
    await expect(s.page.getByTestId('edit-error')).toContainText('has symbols in these columns');
    expect(await rows()).toEqual(ORIGINAL);
    await expect(s.page.getByTestId('preview-card')).toHaveCount(0);
  });

  it('typing a letter with rows selected fills the block with it, shown first; the gaps stay gaps', async () => {
    await selectBlock();
    await press('n');
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    await expect(s.page.getByTestId('draft-target')).toContainText('Filling records 1–3 (3 rows), columns 3–6');
    await expect(s.page.getByTestId('draft-text')).toHaveValue('N');
    await expect(s.page.getByTestId('preview-card')).toContainText("Fill 10 cells with 'N' in 3 rows, columns 3–6");
    expect(await rows()).toEqual(ORIGINAL);
    await press('Enter');
    await expect.poll(rows).toEqual(['AC-NNNCG--', 'ACNNNN--GT', 'A--NNNACGT', 'TTTTTTTTTT']);
    await press('Control+z');
    await expect.poll(rows).toEqual(ORIGINAL);
    await expect(s.page.getByTestId('undo')).toBeDisabled();
  });

  it('the gaps under a fill can be filled too, and the form says those sequences get longer', async () => {
    await selectBlock();
    await press('n');
    await s.page.getByLabel('Fill the gaps too (those sequences get longer)').check();
    await expect(s.page.getByTestId('preview-card')).toContainText("Fill 12 cells with 'N' in 3 rows, columns 3–6 (2 gaps included)");
    await expect(s.page.getByTestId('preview-card')).toContainText('so these sequences get longer by that many');
    await s.page.getByTestId('confirm').click();
    await expect.poll(rows).toEqual(['ACNNNNCG--', 'ACNNNN--GT', 'A-NNNNACGT', 'TTTTTTTTTT']);
  });

  it('a hyphen with rows selected turns the symbols into gaps, shown first like a delete', async () => {
    await selectBlock();
    await press('-');
    await expect(s.page.getByTestId('draft-target')).toContainText('Deleting the symbols in records 1–3 (3 rows), columns 3–6');
    await expect(s.page.getByLabel('Leave gaps where the symbols were (nothing moves)')).toBeChecked();
    await press('Enter');
    await expect.poll(rows).toEqual(['AC----CG--', 'AC------GT', 'A-----ACGT', 'TTTTTTTTTT']);
  });

  it('Enter on a block opens the fill form with no symbol yet; a wrong symbol is explained, not sent', async () => {
    await selectBlock();
    await press('Enter');
    await expect(s.page.getByTestId('draft-target')).toContainText('Filling records 1–3');
    await expect(s.page.getByTestId('draft-text')).toHaveValue('');
    await expect(s.page.getByTestId('edit-error')).toHaveCount(0);
    await s.page.getByTestId('draft-text').fill('X');
    await expect(s.page.getByTestId('edit-error')).toContainText("'X' is not a valid DNA symbol");
    await s.page.getByTestId('draft-text').fill('NN');
    await expect(s.page.getByTestId('edit-error')).toContainText('A block is filled with one symbol; 2 were entered.');
    await s.page.getByTestId('draft-text').fill('N');
    await expect(s.page.getByTestId('preview-card')).toContainText("Fill 10 cells with 'N'");
    await press('Escape');
    await expect(chip()).not.toHaveAttribute('data-state', 'confirming');
    expect(await rows()).toEqual(ORIGINAL);
    await expect(s.page.getByTestId('undo')).toBeDisabled();
  });

  it('the More menu starts a fill or a delete from a single cell, and the command search finds them', async () => {
    await clickCell(s.page, 3, 3);
    await s.page.getByTestId('more-menu').click();
    await s.page.getByTestId('fill-block').click();
    await expect(s.page.getByTestId('draft-target')).toContainText('Filling record 4, column 4');
    await s.page.getByTestId('draft-text').fill('N');
    await expect(s.page.getByTestId('preview-card')).toContainText("Fill 1 cell with 'N' in 1 row, column 4");
    await press('Enter');
    await expect.poll(rows).toEqual(['AC-GTACG--', 'ACGTTA--GT', 'A--CGTACGT', 'TTTNTTTTTT']);
    await press('Control+z');
    await expect.poll(rows).toEqual(ORIGINAL);
    await s.page.getByTestId('sequence-grid').focus();
    await press('Control+k');
    await s.page.keyboard.type('under the selection');
    await expect(s.page.getByText('Delete the symbols under the selection (in every selected row)…')).toBeVisible();
    await press('Escape');
  });

  it('is shown first in Quick edit too, where one cell would be deleted at once; Review mode and hidden rows refuse it', async () => {
    await s.page.getByTestId('sequence-grid').focus();
    await press('Control+Alt+e');
    try {
      await selectBlock();
      await press('Delete');
      await expect(chip()).toHaveAttribute('data-state', 'confirming');
      expect(await rows()).toEqual(ORIGINAL);
      await press('Escape');
      await expect(chip()).not.toHaveAttribute('data-state', 'confirming');
    } finally {
      await s.page.getByTestId('sequence-grid').focus();
      await press('Escape');
      await press('Escape');
    }
    // Hide row b; a block from a to c would also change it.
    await clickCell(s.page, 1, 0);
    await press('Control+Alt+k');
    await clickCell(s.page, 0, 3);
    await press('Shift+ArrowDown');
    await expect.poll(where).toContain('2 rows');
    await press('Delete');
    await expect(status()).toContainText('so symbols would also be deleted in rows you cannot see');
    await expect(chip()).not.toHaveAttribute('data-state', 'confirming');
    await press('n');
    await expect(status()).toContainText('so symbols would also be replaced in rows you cannot see');
    await press('Control+Alt+u');
    expect(await rows()).toEqual(ORIGINAL);
  });
});

describe('an unfinished block fill', () => {
  it('comes back after a crash aimed at the same rows with the same symbol and gap choice, and nothing is written until it is confirmed', async () => {
    const work = makeWork();
    const sessions: Session[] = [];
    try {
      const s1 = await launch({ profile: join(work, 'p'), work });
      sessions.push(s1);
      await openAligned(s1, writeText(join(work, 'in', 'b.fasta'), FASTA));
      const [item] = await invoke<CaseListItem[]>(s1, 'cases.list');
      const caseId = (item as CaseListItem).caseId;
      await clickCell(s1.page, 0, 2);
      await s1.page.keyboard.press('Shift+ArrowRight');
      await s1.page.keyboard.press('Shift+ArrowDown');
      await s1.page.keyboard.press('n');
      await s1.page.getByLabel('Fill the gaps too (those sequences get longer)').check();
      await expect(s1.page.getByTestId('preview-card')).toContainText("Fill 4 cells with 'N' in 2 rows, columns 3–4 (1 gap included)");
      await s1.page.waitForTimeout(900); // the view (with the draft) is saved shortly after it stops changing
      s1.app.process().kill('SIGKILL');
      await new Promise((r) => setTimeout(r, 500));

      const s2 = await launch({ profile: join(work, 'p'), work });
      sessions.push(s2);
      await s2.page.getByTestId('case-row').first().click();
      await expect(s2.page.getByTestId('sequence-grid')).toBeVisible();
      await expect(s2.page.getByTestId('save-status')).toContainText('Unfinished edit recovered');
      await expect(s2.page.getByTestId('draft-target')).toContainText('Filling records 1–2 (2 rows), columns 3–4');
      await expect(s2.page.getByTestId('draft-text')).toHaveValue('N');
      await expect(s2.page.getByLabel('Fill the gaps too (those sequences get longer)')).toBeChecked();
      expect(await activeRows(s2)).toEqual(ORIGINAL);
      expect((await invoke<unknown[]>(s2, 'history.list', { caseId }))).toHaveLength(1); // the draft is not a revision
      await s2.page.getByTestId('preview').click();
      await expect(s2.page.getByTestId('preview-card')).toContainText("Fill 4 cells with 'N' in 2 rows, columns 3–4 (1 gap included)");
      await s2.page.getByTestId('confirm').click();
      await expect.poll(() => activeRows(s2)).toEqual(['ACNNTACG--', 'ACNNTA--GT', 'A--CGTACGT', 'TTTTTTTTTT']);
    } finally {
      for (const x of sessions) await x.close();
      cleanup(work);
    }
  });
});
