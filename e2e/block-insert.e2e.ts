/**
 * Block insert through the real window: gaps put into the selected rows, the gaps under a block closed, and a pasted block inserted
 * into several rows. Each is shown first, written with one Enter as one revision, and taken back whole by one Undo. Expected rows
 * are written out by hand from the fixture; what was written is read back from the core, not from the screen.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterEach, afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, clickCell, invoke, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';
import type { CaseListItem } from '@seqstudio/contracts';

const FASTA = '>a\nAC-GTACG--\n>b\nACGTTA--GT\n>c\nA--CGTACGT\n>d\nTTTTTTTTTT\n';
const ORIGINAL = ['AC-GTACG--', 'ACGTTA--GT', 'A--CGTACGT', 'TTTTTTTTTT'];

describe('block edits in the grid', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'b.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const chip = () => s.page.getByTestId('edit-chip');
  const rows = () => activeRows(s);
  const where = async () => (await s.page.getByTestId('st-col').textContent()) ?? '';
  const clip = (text: string) => s.app.evaluate(({ clipboard }, t) => clipboard.writeText(t), text);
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

  it('Space with rows selected shows the gaps first; Enter writes them as one revision, and one Undo takes them back', async () => {
    await clickCell(s.page, 0, 3);
    await press('Shift+ArrowRight');
    await press('Shift+ArrowDown');
    await expect.poll(where).toContain('2 rows × 2 columns');
    await press('Space');
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    await expect(s.page.getByTestId('draft-target')).toContainText('Putting gaps into records 1–2 (2 rows), columns 4–5');
    await expect(s.page.getByTestId('draft-count')).toHaveValue('2');
    await expect(s.page.getByTestId('preview-card')).toContainText('Insert 2 gaps into 2 rows before column 4');
    expect(await rows()).toEqual(ORIGINAL); // shown, not written
    await press('Enter');
    await expect.poll(rows).toEqual(['AC---GTACG', 'ACG--TTAGT', 'A--CGTACGT', 'TTTTTTTTTT']);
    await press('Control+z');
    await expect.poll(rows).toEqual(ORIGINAL);
    await expect(s.page.getByTestId('undo')).toBeDisabled(); // one revision, one Undo
  });

  it('a row without room is named at once; widening and a new count are looked up again; one Enter writes it', async () => {
    await clickCell(s.page, 2, 3);
    await press('Shift+ArrowDown');
    await press('Space');
    await expect(s.page.getByTestId('edit-error')).toContainText('Row 1 of the block: Only 0 gaps follow column 3; 1 needed');
    expect(await rows()).toEqual(ORIGINAL);
    await s.page.getByLabel('Widen the alignment; the other rows get gaps at their right end').check();
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    await expect(s.page.getByTestId('preview-card')).toContainText('Alignment width changes by +1 columns');
    await s.page.getByTestId('draft-count').fill('3');
    await expect(s.page.getByTestId('preview-card')).toContainText('Insert 3 gaps into 2 rows before column 4');
    await expect(s.page.getByTestId('preview-card')).toContainText('Alignment width changes by +3 columns');
    await s.page.getByTestId('draft-count').press('Enter');
    await expect.poll(rows).toEqual(['AC-GTACG-----', 'ACGTTA--GT---', 'A-----CGTACGT', 'TTT---TTTTTTT']);
  });

  it('Close the gaps under the selection takes the gaps out of every selected row and keeps every sequence', async () => {
    await clickCell(s.page, 0, 0);
    await press('Shift+ArrowRight', 9);
    await press('Shift+ArrowDown', 2);
    await expect.poll(where).toContain('3 rows × 10 columns');
    await s.page.getByTestId('gaps-menu').click();
    await s.page.getByTestId('close-gaps').click();
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    await expect(s.page.getByTestId('preview-card')).toContainText('Close 7 gaps in 3 rows, columns 1–10');
    expect(await rows()).toEqual(ORIGINAL);
    await press('Enter');
    await expect.poll(rows).toEqual(['ACGTACG---', 'ACGTTAGT--', 'ACGTACGT--', 'TTTTTTTTTT']);
    await press('Control+z');
    await expect.poll(rows).toEqual(ORIGINAL);
  });

  it('Ctrl+Shift+V inserts a pasted block into several rows: a row without room is named, adding columns is one click', async () => {
    await clip('GG\nCC');
    await clickCell(s.page, 2, 2); // rows c and d; c has one gap to its right and needs two
    await press('Control+Shift+v');
    await expect(s.page.getByTestId('edit-error')).toContainText('Row 1 of the block: Only 1 gap follows column 2; 2 needed');
    await expect(s.page.getByTestId('block-info')).toContainText('2 rows × 2 columns');
    expect(await rows()).toEqual(ORIGINAL);
    await s.page.getByLabel('Add alignment columns; rows outside the block get gaps there').check();
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    await expect(s.page.getByTestId('preview-card')).toContainText('Insert 2 rows × 2 columns before column 3');
    await s.page.getByTestId('confirm').click();
    await expect.poll(rows).toEqual(['AC---GTACG--', 'AC--GTTA--GT', 'A-GG-CGTACGT', 'TTCCTTTTTTTT']);
    await press('Control+z');
    await expect.poll(rows).toEqual(ORIGINAL);
    await expect(s.page.getByTestId('undo')).toBeDisabled();
  });

  it('Escape drops the edit unwritten; Review mode and hidden rows refuse it and say what to do', async () => {
    await clickCell(s.page, 0, 3);
    await press('Shift+ArrowDown');
    await press('Space');
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    await press('Escape');
    await expect(chip()).not.toHaveAttribute('data-state', 'confirming');
    expect(await rows()).toEqual(ORIGINAL);
    await s.page.getByTestId('sequence-grid').focus();
    await press('Control+Alt+r');
    await clickCell(s.page, 0, 3); // Review mode opens its list; the grid takes the keys again with a click
    await press('Shift+ArrowDown');
    await press('Space');
    await expect(status()).toContainText('Review mode does not edit');
    await expect(chip()).not.toHaveAttribute('data-state', 'confirming');
    await press('Control+Alt+r');
    // Hide row b; a block from a to c would also change it.
    await clickCell(s.page, 1, 0);
    await press('Control+Alt+k');
    await clickCell(s.page, 0, 3);
    await press('Shift+ArrowDown');
    await expect.poll(where).toContain('2 rows');
    await press('Space');
    await expect(status()).toContainText('Some of the selected rows are hidden');
    await expect(chip()).not.toHaveAttribute('data-state', 'confirming');
    await press('Control+Alt+u');
    expect(await rows()).toEqual(ORIGINAL);
  });
});

describe('an unfinished block edit', () => {
  it('comes back after a crash as a draft that is still aimed at the same rows, and nothing is written until it is confirmed', async () => {
    const work = makeWork();
    const sessions: Session[] = [];
    try {
      const s1 = await launch({ profile: join(work, 'p'), work });
      sessions.push(s1);
      await openAligned(s1, writeText(join(work, 'in', 'b.fasta'), FASTA));
      const [item] = await invoke<CaseListItem[]>(s1, 'cases.list');
      const caseId = (item as CaseListItem).caseId;
      await s1.app.evaluate(({ clipboard }, t) => clipboard.writeText(t), 'G\nC');
      await clickCell(s1.page, 0, 2);
      await s1.page.keyboard.press('Control+Shift+v');
      await expect(s1.page.getByTestId('edit-chip')).toHaveAttribute('data-state', 'confirming');
      await s1.page.waitForTimeout(900); // the view (with the draft) is saved shortly after it stops changing
      s1.app.process().kill('SIGKILL');
      await new Promise((r) => setTimeout(r, 500));

      const s2 = await launch({ profile: join(work, 'p'), work });
      sessions.push(s2);
      await s2.page.getByTestId('case-row').first().click();
      await expect(s2.page.getByTestId('sequence-grid')).toBeVisible();
      await expect(s2.page.getByTestId('save-status')).toContainText('Unfinished edit recovered');
      await expect(s2.page.getByTestId('block-info')).toContainText('2 rows × 1 column');
      await expect(s2.page.getByTestId('draft-target')).toContainText('Inserting into records 1–2 (2 rows), at column 3');
      expect(await activeRows(s2)).toEqual(ORIGINAL);
      expect((await invoke<unknown[]>(s2, 'history.list', { caseId }))).toHaveLength(1); // the draft is not a revision
      await s2.page.getByTestId('preview').click();
      await expect(s2.page.getByTestId('preview-card')).toContainText('Insert 2 rows × 1 column before column 3');
      await s2.page.getByTestId('confirm').click();
      await expect.poll(() => activeRows(s2)).toEqual(['ACGGTACG--', 'ACCGTTA-GT', 'A--CGTACGT', 'TTTTTTTTTT']);
    } finally {
      for (const x of sessions) await x.close();
      cleanup(work);
    }
  });
});
