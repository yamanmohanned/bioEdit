/** Go to (ranges, moves, rows, names) and the next/previous gap and ambiguity code, through the real window. Nothing here edits. */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, clickCell, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

const ROWS = ['AC--GTNNA-C', 'ACGTACGTACG', 'TTTTTTTTTTT'];
const FASTA = `>one\n${ROWS[0]}\n>two\n${ROWS[1]}\n>three_sample\n${ROWS[2]}\n`;

describe('Go to and run-to-run navigation', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'g.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const col = () => s.page.getByTestId('st-col');
  const row = () => s.page.getByTestId('st-row');
  const goto = async (value: string) => {
    await s.page.keyboard.press('Control+g');
    await s.page.getByTestId('goto-value').fill(value);
    await s.page.keyboard.press('Enter');
  };
  const dialog = () => s.page.getByTestId('goto-dialog');

  it('a range selects those columns; a move goes from the selected cell; a bare number goes there', async () => {
    await clickCell(s.page, 1, 0);
    await goto('5-8');
    await expect(dialog()).toHaveCount(0);
    await expect(col()).toContainText('Columns 5–8');
    await goto('3');
    await expect(col()).toContainText('Column 3');
    await goto('+4');
    await expect(col()).toContainText('Column 7');
    await goto('-2');
    await expect(col()).toContainText('Column 5');
    expect(await row().textContent()).toContain('Row 2 of 3'); // the row stays
    expect(await activeRows(s)).toEqual(ROWS);
  });

  it('counts sequence positions of one record, as a point or a range, across gaps', async () => {
    await s.page.keyboard.press('Control+g');
    await s.page.getByTestId('goto-sequence').check();
    await s.page.locator('#goto-rec').selectOption({ index: 0 });
    await s.page.getByTestId('goto-value').fill('3-5'); // G, T, N of AC--GTNNA-C
    await s.page.keyboard.press('Enter');
    await expect(col()).toContainText('Columns 5–7');
    await s.page.keyboard.press('Control+g');
    await s.page.getByTestId('goto-sequence').check();
    await s.page.locator('#goto-rec').selectOption({ index: 0 });
    await s.page.getByTestId('goto-value').fill('9'); // the row has 8 symbols
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('goto-error')).toContainText('This sequence has 8 symbols');
    await s.page.keyboard.press('Escape');
  });

  it('goes to a record by row number or by part of its name, and says when a name is not unique', async () => {
    await s.page.keyboard.press('Control+g');
    await s.page.getByTestId('goto-record').check();
    await s.page.getByTestId('goto-value').fill('three');
    await s.page.keyboard.press('Enter');
    await expect(dialog()).toHaveCount(0);
    expect(await row().textContent()).toContain('Row 3 of 3');
    await s.page.keyboard.press('Control+g');
    await s.page.getByTestId('goto-record').check();
    await s.page.getByTestId('goto-value').fill('o'); // one, two
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('goto-error')).toContainText('2 records match');
    await s.page.getByTestId('goto-value').fill('-1');
    await s.page.keyboard.press('Enter');
    await expect(dialog()).toHaveCount(0);
    expect(await row().textContent()).toContain('Row 2 of 3');
  });

  it('refuses what is not a position, with the reason, and leaves the selection where it was', async () => {
    const before = await col().textContent();
    for (const [text, said] of [['250-100', 'runs backwards'], ['99', 'This alignment has 11 columns'], ['5-99', 'ends at 99'], ['abc', 'is not a position'], ['0', 'start at 1']] as const) {
      await s.page.keyboard.press('Control+g');
      await s.page.getByTestId('goto-value').fill(text);
      await s.page.keyboard.press('Enter');
      await expect(s.page.getByTestId('goto-error')).toContainText(said);
      await s.page.keyboard.press('Escape');
      await expect(dialog()).toHaveCount(0); // closed, so the next Ctrl+G opens it again rather than racing the close
      await expect.poll(() => s.page.evaluate(() => !!document.activeElement?.closest('[data-testid="alignment-grid"], .grid, [role="grid"]'))).toBe(true);
    }
    expect(await col().textContent()).toBe(before);
  });

  it('F6 and Shift+F6 go from gap run to gap run along the row, F9 to ambiguity codes, and each says when it came round', async () => {
    await clickCell(s.page, 0, 0);
    await s.page.keyboard.press('F6');
    await expect(col()).toContainText('Columns 3–4');
    await s.page.keyboard.press('F6');
    await expect(col()).toContainText('Column 10');
    await s.page.keyboard.press('F6');
    await expect(col()).toContainText('Columns 3–4');
    await expect(s.page.getByTestId('status-bar')).toContainText('came round');
    await s.page.keyboard.press('Shift+F6');
    await expect(col()).toContainText('Column 10');
    await s.page.keyboard.press('F9');
    await expect(col()).toContainText('Columns 7–8'); // NN, one stop
    await s.page.keyboard.press('Shift+F9');
    await expect(col()).toContainText('Columns 7–8');
    await expect(s.page.getByTestId('status-bar')).toContainText('came round');
    await clickCell(s.page, 1, 0);
    await s.page.keyboard.press('F6');
    await expect(s.page.getByTestId('status-bar')).toContainText('This row has no gaps');
    expect(await activeRows(s)).toEqual(ROWS);
    await expect(s.page.getByTestId('undo')).toBeDisabled();
  });
});
