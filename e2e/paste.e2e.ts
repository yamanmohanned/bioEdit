/**
 * Paste with preview through the real window. The clipboard is filled by the main process; expected rows are written out by
 * hand from the fixture text, and what was written is read back from the core.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeCaseId, activeRows, cleanup, clickCell, invoke, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

const FASTA = '>a\nACGT-ACGT\n>b\nACGTTACGT\n>c\nTTTTTTTTT\n';

describe('Paste with preview', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'p.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const chip = () => s.page.getByTestId('edit-chip');
  const rows = () => activeRows(s);
  const names = async () => (await invoke<{ records: { header: string }[] }>(s, 'cases.open', { caseId: await activeCaseId(s.page) })).records.map((r) => r.header);
  const clip = (text: string) => s.app.evaluate(({ clipboard }, t) => clipboard.writeText(t), text);
  const undoAll = async () => {
    while (await s.page.getByTestId('undo').isEnabled()) { await s.page.keyboard.press('Control+z'); await s.page.waitForTimeout(80); }
  };

  it('a block is shown first, not written; Enter writes it as one revision and Undo takes all of it back', async () => {
    await clip('GG\nCC');
    await clickCell(s.page, 0, 1);
    await s.page.keyboard.press('Control+v');
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    await expect(s.page.getByTestId('paste-info')).toContainText('2 rows × 2 columns');
    await expect(s.page.getByTestId('preview-card')).toContainText('Paste 2 rows × 2 columns');
    expect(await rows()).toEqual(['ACGT-ACGT', 'ACGTTACGT', 'TTTTTTTTT']);
    await s.page.keyboard.press('Enter');
    await expect.poll(rows).toEqual(['AGGT-ACGT', 'ACCTTACGT', 'TTTTTTTTT']);
    await s.page.keyboard.press('Control+z');
    await expect.poll(rows).toEqual(['ACGT-ACGT', 'ACGTTACGT', 'TTTTTTTTT']); // one Undo, both rows
    await expect(s.page.getByTestId('undo')).toBeDisabled();
  });

  it('Escape drops a pasted block without writing it', async () => {
    await clip('GGG');
    await clickCell(s.page, 2, 0);
    await s.page.keyboard.press('Control+v');
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    await s.page.keyboard.press('Escape');
    await expect(chip()).not.toHaveAttribute('data-state', 'confirming');
    expect(await rows()).toEqual(['ACGT-ACGT', 'ACGTTACGT', 'TTTTTTTTT']);
  });

  it('copied text with spaces is accepted; a block over a gap says that the sequence length changes', async () => {
    await clip('TA CG');
    await clickCell(s.page, 0, 3);
    await s.page.keyboard.press('Control+v');
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    await expect(s.page.getByTestId('preview-card')).toContainText('Sequence length changes by +1');
    await s.page.keyboard.press('Enter');
    await expect.poll(rows).toEqual(['ACGTACGGT', 'ACGTTACGT', 'TTTTTTTTT']);
    await undoAll();
  });

  it('refuses text that is not rows of symbols, and a block that does not fit, with the reason', async () => {
    const notices = s.page.getByTestId('notices');
    await clickCell(s.page, 0, 1);
    for (const [text, said] of [['AC\n>name\nGT', 'FASTA name line'], ['a\tACGT', 'record names'], ['AC\n\nGT', 'Line 2'], ['', 'nothing to paste']] as const) {
      await clip(text);
      await s.page.keyboard.press('Control+v');
      await expect(notices).toContainText(said);
      await s.page.getByTestId('notice-dismiss').first().click();
      await clickCell(s.page, 0, 1);
    }
    await clip('AAAA\nAAAA\nAAAA\nAAAA'); // four rows, three records
    await s.page.keyboard.press('Control+v');
    await expect(s.page.getByTestId('edit-error')).toContainText('4 rows but only 3 records follow');
    expect(await rows()).toEqual(['ACGT-ACGT', 'ACGTTACGT', 'TTTTTTTTT']);
    await s.page.keyboard.press('Escape');
  });

  it('Ctrl+Shift+V inserts one row of symbols using gap space; a block is inserted row by row and says which row has no room', async () => {
    await clip('G');
    await clickCell(s.page, 0, 2);
    await s.page.keyboard.press('Control+Shift+v');
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    await s.page.keyboard.press('Enter');
    await expect.poll(rows).toEqual(['ACGGTACGT', 'ACGTTACGT', 'TTTTTTTTT']);
    await undoAll();
    await clip('GG\nCC');
    await clickCell(s.page, 0, 2);
    await s.page.keyboard.press('Control+Shift+v');
    // Row 1 has one gap to its right and needs two: said at once, nothing written (block insert is covered in block-insert.e2e.ts).
    await expect(s.page.getByTestId('edit-error')).toContainText('Row 1 of the block: Only 1 gap follows column 2; 2 needed');
    expect(await rows()).toEqual(['ACGT-ACGT', 'ACGTTACGT', 'TTTTTTTTT']);
    await s.page.keyboard.press('Escape');
  });

  it('Review mode and an unfinished edit both refuse a paste and say what to do', async () => {
    await clip('GG');
    await s.page.keyboard.press('Control+Alt+r');
    await clickCell(s.page, 0, 1);
    await s.page.keyboard.press('Control+v');
    await expect(s.page.getByTestId('status-bar')).toContainText('Review mode does not edit');
    await s.page.keyboard.press('Control+Alt+r');
    await s.page.keyboard.press('T'); // an unfinished edit
    await expect(chip()).toHaveAttribute('data-state', 'pending');
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+v');
    await expect(s.page.getByTestId('status-bar')).toContainText('An edit is unfinished');
    await s.page.keyboard.press('Escape');
    expect(await rows()).toEqual(['ACGT-ACGT', 'ACGTTACGT', 'TTTTTTTTT']);
  });

  it('FASTA text pastes its sequences (wrapped lines joined) and says its names were not applied', async () => {
    await clip('>x one\nGG\n>y\nC\nC\n');
    await clickCell(s.page, 0, 1);
    await s.page.keyboard.press('Control+v');
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    await expect(s.page.getByTestId('paste-info')).toContainText('2 rows × 2 columns');
    await expect(s.page.getByTestId('status-bar')).toContainText('2 names in the text were not applied');
    await s.page.keyboard.press('Enter');
    await expect.poll(rows).toEqual(['AGGT-ACGT', 'ACCTTACGT', 'TTTTTTTTT']);
    expect(await names()).toEqual(['a', 'b', 'c']);
    await undoAll();
  });

  it('Paste names: the command waits for Ctrl+V, shows old and new names, one Enter renames, Undo restores; sequences never change', async () => {
    await clip('>first from fasta\nACGT\n>second\nAC\n');
    await clickCell(s.page, 1, 3);
    await s.page.keyboard.press('Control+Alt+v');
    await expect(s.page.getByTestId('status-bar')).toContainText('Press Ctrl+V to paste the names');
    await s.page.keyboard.press('Control+v');
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    await expect(s.page.getByTestId('names-info')).toContainText('first from fasta');
    expect(await names()).toEqual(['a', 'b', 'c']); // shown, not written
    await s.page.keyboard.press('Enter');
    await expect.poll(names).toEqual(['a', 'first from fasta', 'second']);
    expect(await rows()).toEqual(['ACGT-ACGT', 'ACGTTACGT', 'TTTTTTTTT']);
    await s.page.keyboard.press('Control+z');
    await expect.poll(names).toEqual(['a', 'b', 'c']);
    // too many names for the records that follow: refused with the reason, nothing written
    await clip('p\nq\nr\n');
    await clickCell(s.page, 1, 3);
    await s.page.keyboard.press('Control+Alt+v');
    await s.page.keyboard.press('Control+v');
    await expect(s.page.getByTestId('notices')).toContainText('3 names do not fit: only 2 records');
    expect(await names()).toEqual(['a', 'b', 'c']);
    await undoAll();
  });
});
