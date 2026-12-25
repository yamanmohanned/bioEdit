/** Rectangular selection with the mouse and the keyboard, and copying it. Nothing here may write a revision. */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cellPoint, cleanup, clickCell, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

const FASTA = '>one\nAC-GTACGTAC\n>two\nTTTTTTTTTTT\n>three\nGGGGGGGGGGG\n>four\nCCCCCCCCCCC\n';

describe('rectangular selection', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'b.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const where = async () => (await s.page.getByTestId('st-col').textContent()) ?? '';
  const clip = () => s.app.evaluate(({ clipboard }) => clipboard.readText()).then((t) => t.replace(/\r\n/g, '\n'));

  it('Shift+Down grows a block by rows; the status bar says its size; Ctrl+C copies it as shown', async () => {
    await clickCell(s.page, 0, 1);
    await s.page.keyboard.press('Shift+ArrowRight');
    await s.page.keyboard.press('Shift+ArrowRight');
    await s.page.keyboard.press('Shift+ArrowDown');
    await s.page.keyboard.press('Shift+ArrowDown');
    await expect.poll(where).toContain('3 rows × 3 columns');
    await s.page.keyboard.press('Control+c');
    await expect.poll(clip).toBe('C-G\nTTT\nGGG');
    await s.page.keyboard.press('Control+Shift+c');
    await expect.poll(clip).toBe('one\tC-G\ntwo\tTTT\nthree\tGGG');
    await expect(s.page.getByTestId('undo')).toBeDisabled();
  });

  it('Enter on a block opens the fill form (nothing is written); Escape drops it, and a second Escape returns to one cell', async () => {
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('draft-text')).toHaveValue('');
    await expect(s.page.getByTestId('draft-target')).toContainText('Filling');
    await expect(s.page.getByTestId('undo')).toBeDisabled();
    await s.page.keyboard.press('Escape');
    await expect(s.page.getByTestId('draft-text')).toHaveCount(0);
    await expect.poll(where).toContain('rows ×');
    await s.page.keyboard.press('Escape');
    await expect.poll(where).not.toContain('rows ×');
  });

  it('dragging from one cell to another in a different row selects the rectangle between them', async () => {
    const a = await cellPoint(s.page, 1, 2);
    const b = await cellPoint(s.page, 3, 5);
    await s.page.mouse.move(a.x, a.y);
    await s.page.mouse.down();
    await s.page.mouse.move(b.x, b.y, { steps: 6 });
    await s.page.mouse.up();
    await expect.poll(where).toContain('3 rows × 4 columns');
    await s.page.keyboard.press('Control+c');
    await expect.poll(clip).toBe('TTTT\nGGGG\nCCCC');
    await expect(s.page.getByTestId('undo')).toBeDisabled();
  });
});
