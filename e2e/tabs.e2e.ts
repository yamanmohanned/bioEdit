/**
 * Several cases at once, through the real window: a multi-file open puts every case in its own tab (twelve of them, with
 * duplicate and long and short names), the tab strip stays one row with the active tab in view, Ctrl+O / Ctrl+Tab / Ctrl+Shift+Tab /
 * Ctrl+W work from the keyboard, and closing a tab with an unfinished edit keeps or drops the draft as chosen. After a restart
 * the draft comes back in the tab the person asked for, on the record and column it began on.
 */
import { expect } from '@playwright/test';
import { join } from 'node:path';
import { afterEach, describe, it } from 'vitest';
import { cleanup, launch, makeWork, queueOpen, writeText } from './launch.js';
import type { Session } from './launch.js';
import { layoutProblems } from './layout-helpers.js';

let dirs: string[] = [];
const sessions: Session[] = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  for (const d of dirs.splice(0)) cleanup(d);
});

/** A small alignment that is different for every seed, so no two files are identical. */
function alignment(seed: number, records = 4, width = 40): string {
  const out: string[] = [];
  for (let r = 0; r < records; r++) {
    let row = '';
    for (let c = 0; c < width; c++) row += 'ACGT'[(r * 3 + c * 5 + seed * 7 + ((c * seed) >> 2)) % 4];
    out.push(`>rec-${r + 1}\n${row}`);
  }
  return `${out.join('\n')}\n`;
}

async function start(profileName = 'p', work = makeWork()): Promise<{ s: Session; work: string }> {
  if (!dirs.includes(work)) dirs.push(work);
  const s = await launch({ profile: join(work, profileName), work });
  sessions.push(s);
  return { s, work };
}

describe('several cases, each in its own tab', () => {
  it('opens twelve files at once: one tab each, duplicates told apart, one row, active tab always in view', async () => {
    const { s, work } = await start();
    const names: [string, string][] = [
      ['a.fa', 'one'], ['a.fa', 'two'], ['b.fa', 'one'], ['sample.fasta', 'one'], ['sample.fasta', 'two'], [`${'long-'.repeat(14)}name.fasta`, 'one'],
      ['c7.fa', 'one'], ['c8.fa', 'one'], ['Case-9.FA', 'one'], ['ten.fa', 'one'], ['eleven.fasta', 'one'], ['z.fa', 'one'],
    ];
    const paths = names.map(([n, dir], i) => writeText(join(work, 'in', dir, n), alignment(i + 1)));
    // a thirteenth file with exactly the same content as the first, under another name
    paths.push(writeText(join(work, 'in', 'copy', 'same-as-first.fa'), alignment(1)));
    await queueOpen(s, paths);
    await s.page.keyboard.press('Control+o');
    await expect(s.page.getByTestId('batch-dialog')).toBeVisible();
    // short ACGT-only files fit more than one kind of sequence; the choice is made once for the batch
    await s.page.getByTestId('batch-alphabet').selectOption('dna');
    await s.page.getByTestId('batch-open').click();
    await expect(s.page.getByTestId('batch-close')).toBeVisible({ timeout: 30000 });
    const rows = await s.page.getByTestId('batch-list').locator('tr').allInnerTexts();
    expect(rows).toHaveLength(13);
    expect(rows.filter((r) => /opened/.test(r))).toHaveLength(12);
    expect(rows[12]).toMatch(/duplicate/);
    expect(rows[12]).toMatch(/earlier file in this batch/);
    await s.page.getByTestId('batch-close').click();
    await expect(s.page.getByTestId('tab')).toHaveCount(12);
    // names that repeat are told apart by a number, and every label is different
    const labels = await s.page.getByTestId('tab').evaluateAll((els) => els.map((e) => (e.querySelector('.tab-name') as HTMLElement).innerText.replace(/\s+/g, ' ').trim()));
    expect(new Set(labels).size).toBe(12);
    expect(labels.filter((l) => l.startsWith('a'))).toHaveLength(2);
    expect(labels.filter((l) => /\(2\)/.test(l)).length).toBeGreaterThanOrEqual(2);
    expect(await layoutProblems(s.page)).toEqual([]);
    // Ctrl+Tab goes through every tab and wraps; the active tab is whole inside the strip each time
    const active = async () => s.page.getByTestId('tab').evaluateAll((els) => els.findIndex((e) => e.getAttribute('aria-selected') === 'true'));
    const first = await active();
    expect(first).toBe(0);
    const seen: number[] = [first];
    for (let i = 0; i < 12; i++) {
      await s.page.keyboard.press('Control+Tab');
      seen.push(await active());
      expect(await layoutProblems(s.page)).toEqual([]);
    }
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0]);
    await s.page.keyboard.press('Control+Shift+Tab');
    expect(await active()).toBe(11);
    expect(await layoutProblems(s.page)).toEqual([]);
    // the searchable list reaches a tab that is scrolled out of view
    await s.page.getByTestId('tab-list').click();
    await s.page.getByTestId('tab-search').fill('long-');
    await s.page.getByTestId('tab-list-panel').locator('li button').first().click();
    expect(await active()).toBe(5);
    expect(await layoutProblems(s.page)).toEqual([]);
  });

  it('closes a tab with Ctrl+W, and an unfinished edit asks first', async () => {
    const { s, work } = await start();
    await queueOpen(s, [writeText(join(work, 'in', 'a.fa'), alignment(1)), writeText(join(work, 'in', 'b.fa'), alignment(2))]);
    await s.page.getByTestId('empty-open').click();
    await s.page.getByTestId('batch-alphabet').selectOption('dna');
    await s.page.getByTestId('batch-open').click();
    await s.page.getByTestId('batch-close').click();
    await expect(s.page.getByTestId('tab')).toHaveCount(2);
    await s.page.getByTestId('sequence-grid').focus();
    // a clean tab closes at once
    await s.page.keyboard.press('Control+w');
    await expect(s.page.getByTestId('tab')).toHaveCount(1);
    // an unfinished edit does not
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('ArrowRight');
    await s.page.keyboard.press('Enter');
    await s.page.keyboard.type('G');
    await expect(s.page.getByTestId('draft-text')).toHaveValue('G');
    await s.page.keyboard.press('Control+w');
    await expect(s.page.getByTestId('close-draft-dialog')).toBeVisible();
    await s.page.getByTestId('close-cancel').click();
    await expect(s.page.getByTestId('close-draft-dialog')).toHaveCount(0);
    await expect(s.page.getByTestId('tab')).toHaveCount(1);
    await expect(s.page.getByTestId('draft-text')).toHaveValue('G');
    // Discard Draft closes the tab and nothing is left of the edit
    await s.page.keyboard.press('Control+w');
    await s.page.getByTestId('close-discard').click();
    await expect(s.page.getByTestId('tab')).toHaveCount(0);
    await expect(s.page.getByTestId('empty-state')).toBeVisible();
  });

  it('Keep Draft survives a restart: the intended tab reopens with its draft on the record and column it began on', async () => {
    const { s, work } = await start();
    await queueOpen(s, [writeText(join(work, 'in', 'a.fa'), alignment(1)), writeText(join(work, 'in', 'b.fa'), alignment(2))]);
    await s.page.keyboard.press('Control+o');
    await s.page.getByTestId('batch-alphabet').selectOption('dna');
    await s.page.getByTestId('batch-open').click();
    await s.page.getByTestId('batch-close').click();
    await expect(s.page.getByTestId('tab')).toHaveCount(2);
    // a draft in the second tab, begun on record 3, column 6; then the selection moves away
    await s.page.getByTestId('tab').nth(1).click();
    const grid = s.page.getByTestId('sequence-grid');
    await grid.focus();
    for (let i = 0; i < 2; i++) await s.page.keyboard.press('ArrowDown');
    for (let i = 0; i < 5; i++) await s.page.keyboard.press('ArrowRight');
    await s.page.keyboard.press('Enter');
    await s.page.keyboard.type('T');
    await expect(s.page.getByTestId('draft-target')).toContainText('record 3');
    await expect(s.page.getByTestId('draft-target')).toContainText('column 6');
    await grid.focus();
    await s.page.keyboard.press('ArrowUp');
    await s.page.keyboard.press('ArrowRight');
    // the draft still says where it applies, and offers to move it
    await expect(s.page.getByTestId('draft-target')).toContainText('record 3');
    await expect(s.page.getByTestId('retarget-draft')).toBeVisible();
    await s.page.keyboard.press('Control+w');
    await s.page.getByTestId('close-keep').click();
    await expect(s.page.getByTestId('tab')).toHaveCount(1);
    await s.close();
    sessions.splice(sessions.indexOf(s), 1);
    // restart on the same profile and open the case again from the recent list
    const again = await launch({ profile: join(work, 'p'), work });
    sessions.push(again);
    const recent = again.page.getByTestId('recent-list').getByTestId('case-row');
    await expect(recent).toHaveCount(2);
    const names = await recent.allInnerTexts();
    const bIndex = names.findIndex((t) => t.startsWith('b'));
    await recent.nth(bIndex).click();
    await expect(again.page.getByTestId('draft-text')).toHaveValue('T');
    await expect(again.page.getByTestId('draft-target')).toContainText('record 3');
    await expect(again.page.getByTestId('draft-target')).toContainText('column 6');
    // it is still only a draft: nothing has been changed
    await expect(again.page.getByTestId('undo')).toBeDisabled();
  });
});
