/**
 * Number fields in the edit forms (a caret call on them used to throw and blank the whole window), row order and case names
 * through the real window: Alt+Shift+Down starts a move that is reviewed before it is confirmed, one
 * undo puts the row back, and "Rename this case…" changes the tab's label while the sequences stay as they are.
 */
import { expect } from '@playwright/test';
import { join } from 'node:path';
import { afterEach, describe, it } from 'vitest';
import { activeRows, cleanup, clickCell, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';
import { layoutProblems } from './layout-helpers.js';

let dirs: string[] = [];
const sessions: Session[] = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  for (const d of dirs.splice(0)) cleanup(d);
});

const THREE = '>one\nACGTACGTAC\n>two\nTTTTTTTTTT\n>three\nGGGGGGGGGG\n';

async function start(): Promise<Session> {
  const work = makeWork();
  dirs.push(work);
  const s = await launch({ profile: join(work, 'p'), work });
  sessions.push(s);
  await openAligned(s, writeText(join(work, 'in', 'three.fasta'), THREE));
  return s;
}

describe('row order and case name', () => {
  it('the Gaps and Slide forms, which use number fields, open and review without blanking the window', async () => {
    const s = await start();
    const { page } = s;
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await clickCell(page, 1, 4);
    await page.getByTestId('mode-gaps').click();
    const count = page.getByLabel('Number of gaps');
    await expect(count).toBeFocused();
    await count.fill('2');
    // these three rows have no gaps to use, so the default "use gaps to the right" could not apply; adding columns can
    await page.getByLabel('Add alignment columns for every record').check();
    await count.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('preview-card')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('draft-target')).toHaveCount(0);
    await page.getByTestId('mode-slide').click();
    await expect(page.getByLabel(/Columns to slide/)).toBeFocused();
    await page.getByLabel(/Columns to slide/).fill('-1');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('app')).toBeVisible();
    await page.keyboard.press('Escape');
    expect(errors).toEqual([]);
    expect(await layoutProblems(page)).toEqual([]);
  });

  it('moves a record with the keyboard after a review, and one undo puts it back', async () => {
    const s = await start();
    const { page } = s;
    await clickCell(page, 0, 3);
    await page.keyboard.press('Alt+Shift+ArrowDown');
    await expect(page.getByTestId('draft-target')).toContainText('Moving record 1');
    await expect(page.getByTestId('preview-card')).toBeVisible();
    expect(await activeRows(s)).toEqual(['ACGTACGTAC', 'TTTTTTTTTT', 'GGGGGGGGGG']); // nothing moved before the confirmation
    expect(await layoutProblems(page)).toEqual([]);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('preview-card')).toHaveCount(0);
    expect(await activeRows(s)).toEqual(['TTTTTTTTTT', 'ACGTACGTAC', 'GGGGGGGGGG']);
    await page.getByTestId('sequence-grid').focus();
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);
    expect(await activeRows(s)).toEqual(['ACGTACGTAC', 'TTTTTTTTTT', 'GGGGGGGGGG']);
  });

  it('the Move row form takes a row number and refuses one that does not exist', async () => {
    const s = await start();
    const { page } = s;
    await clickCell(page, 0, 3);
    await page.getByTestId('mode-move').click();
    const row = page.getByTestId('draft-row');
    await row.fill('7');
    await page.getByTestId('preview').click();
    await expect(page.getByTestId('edit-error')).toContainText('row from 1 to 3');
    await row.fill('3');
    await page.getByTestId('preview').click();
    await expect(page.getByTestId('preview-card')).toBeVisible();
    await page.getByTestId('confirm').click();
    expect(await activeRows(s)).toEqual(['TTTTTTTTTT', 'GGGGGGGGGG', 'ACGTACGTAC']);
  });

  it('renames the case from the palette: the tab shows the new name, the sequences stay', async () => {
    const s = await start();
    const { page } = s;
    await page.keyboard.press('Control+k');
    await page.getByTestId('command-input').fill('rename this case');
    await page.keyboard.press('Enter');
    const input = page.getByTestId('rename-case-input');
    await expect(input).toBeFocused();
    await input.fill('   ');
    await page.getByTestId('rename-case-save').click();
    await expect(page.getByTestId('rename-case-error')).toContainText('Enter a name');
    await input.fill('Plate 2, second pass');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('rename-case-dialog')).toHaveCount(0);
    await expect(page.getByTestId('tab').first()).toContainText('Plate 2, second pass');
    expect(await activeRows(s)).toEqual(['ACGTACGTAC', 'TTTTTTTTTT', 'GGGGGGGGGG']);
    expect(await layoutProblems(page)).toEqual([]);
  });
});
