/**
 * Editing modes through the real window. Expected rows are written out by hand from the fixture text; the screen is only used
 * to drive the application, and what was written is read back from the core.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, clickCell, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

const FASTA = '>a\nACGTACGTAC\n>b\nACGTACGTAC\n>c\nacgtacgtac\n';

describe('Navigate, Quick edit and Review', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'q.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  // The three modes share one button when the pane strip is narrow, so the mode is read from `data-mode`, not from a button.
  const mode = () => s.page.locator('[data-mode]').first().getAttribute('data-mode');
  const pressed = async (id: string) => String((await mode()) === id);
  const chip = () => s.page.getByTestId('edit-chip');

  it('starts in Navigate; typing only stages an edit that nothing has written yet', async () => {
    expect(await pressed('navigation')).toBe('true');
    await expect(chip()).toHaveAttribute('data-state', 'ready');
    await clickCell(s.page, 0, 2);
    await s.page.keyboard.press('T');
    await expect(chip()).toHaveAttribute('data-state', 'pending');
    expect((await activeRows(s))[0]).toBe('ACGTACGTAC');
    await s.page.keyboard.press('Escape');
    await expect(chip()).toHaveAttribute('data-state', 'ready');
    expect(await pressed('navigation')).toBe('true');
  });

  it('Quick edit writes each typed symbol as its own revision and moves along the row; Undo takes back one key press', async () => {
    await s.page.keyboard.press('Control+Alt+e');
    expect(await pressed('quick')).toBe('true');
    await clickCell(s.page, 0, 2);
    await s.page.keyboard.type('TAG');
    await expect(chip()).toHaveAttribute('data-state', 'saved');
    await expect.poll(async () => (await activeRows(s))[0]).toBe('ACTAGCGTAC'); // columns 3-5: G T A → T A G
    expect(await s.page.getByTestId('st-col').textContent()).toContain('Column 6'); // the selection moved ahead
    const rows = await activeRows(s);
    expect(rows[1]).toBe('ACGTACGTAC'); // other rows untouched
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await activeRows(s))[0]).toBe('ACTAGCGTAC'.slice(0, 4) + 'A' + 'CGTAC'); // only the last key press (G) is undone
    await s.page.keyboard.press('Control+z');
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await activeRows(s))[0]).toBe('ACGTACGTAC');
    await expect(s.page.getByTestId('undo')).toBeDisabled();
  });

  it('keeps a lower-case run lower case', async () => {
    await clickCell(s.page, 2, 0);
    await s.page.keyboard.type('G');
    await expect.poll(async () => (await activeRows(s))[2]).toBe('gcgtacgtac');
  });

  it('a change that needs a decision is shown first, not written', async () => {
    await clickCell(s.page, 1, 4);
    await s.page.keyboard.type('-'); // a symbol becomes a gap: the sequence gets shorter
    await expect(chip()).toHaveAttribute('data-state', 'confirming');
    expect((await activeRows(s))[1]).toBe('ACGTACGTAC');
    await s.page.keyboard.press('Escape');
    await expect(chip()).not.toHaveAttribute('data-state', 'confirming');
    expect((await activeRows(s))[1]).toBe('ACGTACGTAC');
  });

  it('Escape without an unfinished edit returns to Navigate', async () => {
    expect(await pressed('quick')).toBe('true');
    await s.page.keyboard.press('Escape');
    expect(await pressed('navigation')).toBe('true');
  });

  it('Review mode refuses to edit and says why', async () => {
    const before = await activeRows(s);
    await s.page.keyboard.press('Control+Alt+r');
    expect(await pressed('review')).toBe('true');
    await clickCell(s.page, 0, 0);
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('draft-text')).toHaveCount(0);
    await expect(s.page.getByTestId('status-message')).toContainText('Review mode does not edit');
    expect(await activeRows(s)).toEqual(before);
    await s.page.keyboard.press('Control+Alt+r');
    expect(await pressed('navigation')).toBe('true');
  });
});

describe('dragging a record to another row', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'm.fasta'), '>a\nACGT\n>b\nTTTT\n>c\nGGGG\n>d\nCCCC\n')); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const names = async () => (await s.page.locator('[data-testid=gutter] .glabel .name').allInnerTexts()).map((t) => t.trim());
  const drag = async (from: number, to: number) => {
    const g = s.page.locator('[data-testid=gutter] .glabel');
    const a = await g.nth(from).boundingBox();
    const b = await g.nth(to).boundingBox();
    if (!a || !b) throw new Error('no gutter rows');
    await s.page.mouse.move(a.x + 10, a.y + a.height / 2);
    await s.page.mouse.down();
    await s.page.mouse.move(b.x + 10, b.y + b.height / 2 + (to > from ? 2 : -2), { steps: 8 });
    await s.page.mouse.up();
  };

  it('in Navigate a drag moves nothing and says how to move rows', async () => {
    await drag(0, 2);
    await expect(s.page.getByTestId('status-message')).toContainText('Rows are only moved by dragging in Quick edit');
    expect(await names()).toEqual(['a', 'b', 'c', 'd']);
    await expect(s.page.getByTestId('undo')).toBeDisabled();
  });

  it('in Quick edit the record lands where it is dropped, in one revision that Undo reverses', async () => {
    await s.page.keyboard.press('Control+Alt+e');
    await drag(0, 2);
    await expect.poll(names).toEqual(['b', 'c', 'a', 'd']);
    expect((await activeRows(s)).map((r) => r)).toEqual(['TTTT', 'GGGG', 'ACGT', 'CCCC']);
    await drag(3, 0);
    await expect.poll(names).toEqual(['d', 'b', 'c', 'a']);
    await s.page.getByTestId('undo').click();
    await expect.poll(names).toEqual(['b', 'c', 'a', 'd']);
    await s.page.getByTestId('undo').click();
    await expect.poll(names).toEqual(['a', 'b', 'c', 'd']);
    await expect(s.page.getByTestId('undo')).toBeDisabled();
  });
});
