/**
 * Saved analysis runs in the real window (Milestone 3, G2): each analysis that is run is kept with the case; the list says which are
 * current and which are stale and names the records that changed; Undo makes them current again; showing a run gives back the
 * result that was shown; running one again adds a run beside it; and after the program is closed and opened the list is the same.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, clickCell, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

const SEQS = ['ATGAAACCCGGGTTTTAA', 'ATGAAACCCCGGGTTTTAA', 'ATGAAACCGGGTTTTAA', 'ATGAAGCCCGGGTTTTAA'];
const FASTA = SEQS.map((q, i) => `>r${i + 1}\n${q}\n`).join('');

describe('saved analysis runs', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => {
    s = await launch({ profile: join(work, 'profile'), work });
    await openAligned(s, writeText(join(work, 'in', 'dna.fasta'), FASTA));
  });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const rows = () => s.page.getByTestId('run-row');
  const states = async () => rows().evaluateAll((els) => els.map((e) => `${e.getAttribute('data-task')}:${e.getAttribute('data-state')}`));
  const openRuns = async () => {
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-runs').click();
    await expect(s.page.getByTestId('runs-loading')).toHaveCount(0);
  };
  const closeAnalysis = async () => { await s.page.getByTestId('analysis-close').click(); await expect(s.page.getByTestId('analysis-dialog')).toHaveCount(0); };
  let digests: string[] = [];

  it('says there is nothing yet, and keeps each analysis that is run, saying so in the result', async () => {
    await openRuns();
    await expect(s.page.getByTestId('runs-empty')).toBeVisible();
    await s.page.getByTestId('an-tab-composition').click();
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-table')).toBeVisible();
    await expect(s.page.getByTestId('an-provenance')).toContainText('kept with the case as a saved run');
    await s.page.getByTestId('an-tab-translate').click();
    await s.page.getByTestId('an-record').selectOption({ index: 0 });
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-block-0')).toHaveText('MKPGF*');
    await s.page.getByTestId('an-tab-runs').click();
    await expect(rows()).toHaveCount(2);
    // the newest first, both current, each with the program and its version
    expect(await states()).toEqual(['translate:current', 'composition:current']);
    await expect(rows().first().getByTestId('run-meta')).toContainText('Sequence Studio (built-in code)');
    await expect(rows().first().getByTestId('run-meta')).toContainText('UTC');
    await expect(rows().first().getByTestId('run-digests')).toContainText('Rows read');
    digests = await rows().evaluateAll((els) => els.map((e) => e.querySelector('[data-testid=run-digests]')?.textContent ?? ''));
    await closeAnalysis();
  });

  it('an edit to a row the run read makes it stale and names the record; a run on another record stays current; Undo makes it current again', async () => {
    await s.page.keyboard.press('Control+Alt+e');
    await clickCell(s.page, 3, 2);
    await s.page.keyboard.type('T');
    await expect(s.page.getByTestId('edit-chip')).toHaveAttribute('data-state', 'saved');
    await openRuns();
    expect(await states()).toEqual(['translate:current', 'composition:stale']);
    await expect(rows().nth(1).getByTestId('run-state')).toHaveText('Stale');
    await expect(rows().first().getByTestId('run-state')).toHaveText('Current');
    await expect(rows().nth(1).getByTestId('run-why')).toContainText('Changed since: r4');
    // the digests of the runs themselves did not change
    expect(await rows().evaluateAll((els) => els.map((e) => e.querySelector('[data-testid=run-digests]')?.textContent ?? ''))).toEqual(digests);
    await closeAnalysis();
    await s.page.keyboard.press('Control+z');
    await expect(s.page.getByTestId('edit-chip')).toHaveAttribute('data-state', 'ready');
    await openRuns();
    expect(await states()).toEqual(['translate:current', 'composition:current']);
    await closeAnalysis();
    await s.page.keyboard.press('Control+y');
    await openRuns();
    expect(await states()).toEqual(['translate:current', 'composition:stale']);
  });

  it('shows the result that was shown, marks it as belonging to an earlier revision, and runs again beside the old run', async () => {
    await rows().nth(1).getByTestId('run-show').click();
    await expect(s.page.getByTestId('an-table')).toBeVisible();
    // r1 is untouched by the edit to r4: A 6, C 3, G 4, T 5 of 18, as when it was run
    expect(await s.page.getByTestId('an-table').locator('tbody tr').first().locator('td').allTextContents()).toEqual(['r1', '18', '0', '6', '3', '4', '5', '38.89', '0']);
    await expect(s.page.getByTestId('an-stale')).toContainText('earlier revision');
    await rows().nth(1).getByTestId('run-again').click();
    await expect(rows()).toHaveCount(3);
    expect(await states()).toEqual(['composition:current', 'translate:current', 'composition:stale']);
    await expect(rows().first().getByTestId('run-meta')).toContainText('a repeat of an earlier run');
    // the old run is still there, still stale, with the digests it had
    const after = await rows().evaluateAll((els) => els.map((e) => e.querySelector('[data-testid=run-digests]')?.textContent ?? ''));
    expect(after[2]).toBe(digests[1]);
    expect(after[1]).toBe(digests[0]);
    expect(after[0]).not.toBe(digests[1]);
    await closeAnalysis();
  });

  it('after the program is closed and opened the runs, their order, their states and their digests are the same', async () => {
    await openRuns();
    const before = await rows().evaluateAll((els) => els.map((e) => [e.getAttribute('data-task'), e.getAttribute('data-state'), e.querySelector('[data-testid=run-digests]')?.textContent ?? ''].join('|')));
    expect(before).toHaveLength(3);
    await closeAnalysis();
    await s.close();
    s = await launch({ profile: join(work, 'profile'), work });
    await s.page.getByTestId('recent-list').getByTestId('case-row').first().click();
    await s.page.getByTestId('sequence-grid').waitFor();
    await openRuns();
    await expect(rows()).toHaveCount(3);
    expect(await rows().evaluateAll((els) => els.map((e) => [e.getAttribute('data-task'), e.getAttribute('data-state'), e.querySelector('[data-testid=run-digests]')?.textContent ?? ''].join('|')))).toEqual(before);
    // and a result can still be shown after the restart
    await rows().nth(2).getByTestId('run-show').click();
    await expect(s.page.getByTestId('an-table')).toBeVisible();
    await closeAnalysis();
  });
});
