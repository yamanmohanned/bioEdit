/**
 * Deletion marks through the real window. They come from the committed operations, so they follow undo and redo, survive a restart,
 * can be hidden, found with Alt+Up / Alt+Down, explain themselves on hover and in the review pane, and never change the
 * dimensions of the grid, the text view or an exported file.
 */
import { expect } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'vitest';
import { activeRows, cellPoint, cleanup, launch, makeWork, queueOpen, queueSave, writeText } from './launch.js';
import type { Session } from './launch.js';
import { layoutProblems } from './layout-helpers.js';

let dirs: string[] = [];
const sessions: Session[] = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  for (const d of dirs.splice(0)) cleanup(d);
});

const ROWS = [
  'ACGTACGTTGCAACGTTGCAAGCTTGCAACGTAGCTAGCTAGGATCGATCGTAGCTAGCTAGCATCGATCGATCGATTTAGCGATCGAT',
  'TTGACCGTAGCTAGCTGGATCGATTTAGCGCGATATCGCGATAGCTAGCTAACCGTTAGCTAGGCTAGCTAGCTAGCTTAGCGATGCA',
  'GGCATCGATCGTAGCTAGCTAGGCTAGCTAGCTAGCTAGCATGCATCGATGCTAGCTAGCTAGCTGATCGATCGTAGCTAGCTAGCAT',
];
const FASTA = `${ROWS.map((r, i) => `>row-${i + 1}\n${r}`).join('\n')}\n`;

async function openRecords(s: Session, work: string): Promise<void> {
  await queueOpen(s, [writeText(join(work, 'in', 'marks.fasta'), FASTA)]);
  await s.page.getByTestId('empty-open').click();
  await s.page.getByTestId('alpha-dna').check();
  await s.page.getByTestId('as-records').check();
  await s.page.getByTestId('import-confirm').click();
  await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
}

/** Delete one symbol through the keyboard: select it, Delete, review, confirm. */
async function deleteAt(s: Session, row: number, col: number): Promise<void> {
  const p = await cellPoint(s.page, row, col);
  await s.page.mouse.click(p.x, p.y);
  await s.page.keyboard.press('Delete');
  await expect(s.page.getByTestId('preview')).toBeFocused();
  await s.page.keyboard.press('Enter');
  await expect(s.page.getByTestId('preview-card')).toBeVisible();
  await s.page.keyboard.press('Enter');
  await expect(s.page.getByTestId('preview-card')).toHaveCount(0);
}

describe('deletion marks', () => {
  it('appear where symbols were deleted, follow undo and redo, are found by keyboard, explain themselves, and never change dimensions', async () => {
    const work = makeWork();
    dirs.push(work);
    const s = await launch({ profile: join(work, 'p'), work });
    sessions.push(s);
    await openRecords(s, work);
    const grid = s.page.getByTestId('sequence-grid');
    await expect(s.page.getByTestId('st-marks')).toHaveCount(0);
    const dims = async () => grid.evaluate((el) => ({ sw: el.scrollWidth, sh: el.scrollHeight, w: (el as HTMLElement).dataset['cellW'], h: (el as HTMLElement).dataset['cellH'] }));
    const before = await dims();
    await deleteAt(s, 0, 10);
    await deleteAt(s, 1, 30);
    await deleteAt(s, 2, 50);
    await expect(s.page.getByTestId('st-marks')).toHaveText('3 deletion marks');
    const rows = await activeRows(s);
    expect(rows[0]).toBe(ROWS[0]!.slice(0, 10) + ROWS[0]!.slice(11));
    expect(rows[1]).toBe(ROWS[1]!.slice(0, 30) + ROWS[1]!.slice(31));
    expect(rows[2]).toBe(ROWS[2]!.slice(0, 50) + ROWS[2]!.slice(51));
    // dimensions follow the data (each row is one symbol shorter), and showing or hiding marks changes nothing
    await grid.focus();
    const shown = await dims();
    await s.page.getByTestId('toggle-marks').click();
    await expect(s.page.getByTestId('toggle-marks')).toHaveAttribute('aria-pressed', 'false');
    expect(await dims()).toEqual(shown);
    await s.page.getByTestId('toggle-marks').click();
    await expect(s.page.getByTestId('toggle-marks')).toHaveAttribute('aria-pressed', 'true');
    expect(await dims()).toEqual(shown);
    expect(shown.w).toBe(before.w);
    expect(shown.h).toBe(before.h);
    // Alt+Down and Alt+Up go through the marks in reading order and wrap
    await grid.focus();
    await s.page.keyboard.press('Control+Home');
    const where = async () => (await s.page.getByTestId('st-row').innerText()).replace(/\s+/g, ' ') + ' | ' + (await s.page.getByTestId('st-col').innerText());
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) {
      await s.page.keyboard.press('Alt+ArrowDown');
      await expect(s.page.getByTestId('mark-details')).toBeVisible();
      await expect(s.page.getByTestId('mark-details')).toContainText('1 removed here');
      seen.push(await where());
    }
    expect(new Set(seen).size).toBe(3);
    await s.page.keyboard.press('Alt+ArrowDown');
    expect(await where()).toBe(seen[0]);
    await s.page.keyboard.press('Alt+ArrowUp');
    expect(await where()).toBe(seen[2]);
    // the toolbar buttons do the same
    await s.page.getByTestId('next-mark').click();
    expect(await where()).toBe(seen[0]);
    await s.page.getByTestId('prev-mark').click();
    expect(await where()).toBe(seen[2]);
    // hovering a mark explains it
    const p0 = await cellPoint(s.page, 2, 50);
    const cellW = Number(shown.w);
    await s.page.mouse.move(p0.x - cellW / 2, p0.y);
    await expect(s.page.getByTestId('mark-tip')).toContainText('1 removed here');
    await expect(s.page.getByTestId('mark-tip')).toContainText('Revision');
    // the text view shows the committed text, with no mark in it
    await s.page.getByTestId('more-menu').click();
    await s.page.getByText('Plain text view').click();
    await expect(s.page.getByTestId('context-text')).not.toHaveText('Loading…');
    const lines = (await s.page.getByTestId('context-text').innerText()).split('\n').map((l) => l.trim()).filter(Boolean);
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const line of lines) {
      const m = /^(row-(\d))\s+([ACGTN-]+)$/.exec(line);
      expect(m, `a name and symbols only: ${line}`).not.toBeNull();
      // exactly the committed text of that row, around the mark
      expect(rows[Number(m![2]) - 1]!.includes(m![3]!)).toBe(true);
    }
    await s.page.keyboard.press('Escape');
    expect(await layoutProblems(s.page)).toEqual([]);
    // undo removes the last mark with its change, redo brings both back
    await grid.focus();
    await s.page.keyboard.press('Control+z');
    await expect(s.page.getByTestId('st-marks')).toHaveText('2 deletion marks');
    await s.page.keyboard.press('Control+y');
    await expect(s.page.getByTestId('st-marks')).toHaveText('3 deletion marks');
    // an export is exactly the committed rows: no marker of any kind in the file
    const out = join(work, 'out', 'marks.fasta');
    mkdirSync(join(work, 'out'), { recursive: true });
    await queueSave(s, out);
    await s.page.keyboard.press('Control+e');
    await expect(s.page.getByTestId('export-checks')).toContainText('Passed');
    await s.page.getByTestId('export-close').click();
    expect(readFileSync(out, 'utf8')).toBe(`${rows.map((r, i) => `>row-${i + 1}\n${r}`).join('\n')}\n`);
  });

  it('are still there after a restart, because they come from the stored history', async () => {
    const work = makeWork();
    dirs.push(work);
    const s = await launch({ profile: join(work, 'p'), work });
    sessions.push(s);
    await openRecords(s, work);
    await deleteAt(s, 0, 20);
    await deleteAt(s, 0, 40);
    await expect(s.page.getByTestId('st-marks')).toHaveText('2 deletion marks');
    await s.close();
    sessions.splice(sessions.indexOf(s), 1);
    const again = await launch({ profile: join(work, 'p'), work });
    sessions.push(again);
    await again.page.getByTestId('recent-list').getByTestId('case-row').first().click();
    await expect(again.page.getByTestId('sequence-grid')).toBeVisible();
    await expect(again.page.getByTestId('st-marks')).toHaveText('2 deletion marks');
    await again.page.getByTestId('sequence-grid').focus();
    await again.page.keyboard.press('Alt+ArrowDown');
    await expect(again.page.getByTestId('mark-details')).toContainText('1 removed here');
  });
});
