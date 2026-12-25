/**
 * The BioEdit map in the real window (Milestone 3, G1): the panel lists every row, none names a command that is not in the live command
 * list, a row's button runs its command, a function that is not offered has no button, and the command search is found by a BioEdit name.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { BIOEDIT_MAP } from '../apps/editor/src/bioedit-map.js';
import { cleanup, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

describe('Coming from BioEdit', () => {
  const work = makeWork();
  let s: Session;
  const errors: string[] = [];
  beforeAll(async () => {
    s = await launch({ profile: join(work, 'profile'), work });
    s.page.on('pageerror', (e) => errors.push(e.message));
    await openAligned(s, writeText(join(work, 'in', 'm.fasta'), '>one\nACGT-ACGT\n>two\nACGTTACGT\n>three\nACG--ACGT\n'));
  });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('lists every row, names no command that is missing from the command list, and gives a button to the ones that can run now', async () => {
    await s.page.getByTestId('more-menu').click();
    await s.page.getByTestId('bioedit-map-open').click();
    await expect(s.page.getByTestId('bioedit-map')).toBeVisible();
    const rows = s.page.getByTestId('bioedit-row');
    await expect(rows).toHaveCount(BIOEDIT_MAP.length);
    await expect(s.page.getByTestId('bioedit-count')).toHaveText(`${BIOEDIT_MAP.length} of ${BIOEDIT_MAP.length} functions`);
    expect(await s.page.locator('[data-testid=bioedit-row][data-state=missing]').count()).toBe(0);
    // kinds in the window are those of the data
    expect(await s.page.locator('[data-testid=bioedit-row][data-kind=not-offered]').count()).toBe(BIOEDIT_MAP.filter((r) => r.kind === 'not-offered').length);
    expect(await s.page.locator('[data-testid=bioedit-row][data-kind=command]').count()).toBe(BIOEDIT_MAP.filter((r) => r.kind === 'command').length);
    // a function that is not offered has no button; a command that can run has an enabled one
    const dot = s.page.locator('[data-testid=bioedit-row]', { hasText: 'Dot plot' });
    await expect(dot).toHaveAttribute('data-kind', 'not-offered');
    await expect(dot.getByTestId('bioedit-run')).toHaveCount(0);
    await expect(dot).toContainText('Not offered');
    const open = s.page.locator('[data-testid=bioedit-row]', { hasText: 'Open FASTA' });
    await expect(open.getByTestId('bioedit-run')).toBeEnabled();
    // every row that can run shows an enabled button, every other command row a disabled one, and the two counts agree with the live state
    const ready = await s.page.locator('[data-testid=bioedit-row][data-state=ready]').count();
    expect(await s.page.locator('[data-testid=bioedit-row] [data-testid=bioedit-run]:not([disabled])').count()).toBe(ready);
    expect(ready).toBeGreaterThan(15);
    expect(errors).toEqual([]);
  });

  it('searches the table, and a row\'s button runs its command', async () => {
    await s.page.getByTestId('bioedit-q').fill('sort');
    await expect(s.page.getByTestId('bioedit-row')).toHaveCount(BIOEDIT_MAP.filter((r) => `${r.bioedit} ${r.where} ${r.differs ?? ''} ${r.group}`.toLowerCase().includes('sort')).length);
    const row = s.page.locator('[data-testid=bioedit-row]', { hasText: 'Sort (title' });
    await expect(row).toHaveCount(1);
    await row.getByTestId('bioedit-run').click();
    await expect(s.page.getByTestId('sort-dialog')).toBeVisible();
    await expect(s.page.getByTestId('bioedit-map')).toHaveCount(0);
    await s.page.keyboard.press('Escape');
    await expect(s.page.getByTestId('sort-dialog')).toHaveCount(0);
  });

  it('the command search finds a command by the name of the BioEdit function', async () => {
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+k');
    await s.page.getByTestId('command-input').fill('Degap');
    const opts = s.page.getByRole('option');
    await expect(opts).toHaveCount(1);
    await expect(opts.first()).toContainText('Make an unaligned copy without gaps');
    await expect(s.page.getByTestId('alias-hit')).toHaveText(' (BioEdit: Degap)');
    // a command whose own name matches comes first; one that only a BioEdit name leads to comes after it ("Analysed channels" leads to Open)
    await s.page.getByTestId('command-input').fill('Analyse');
    const first = s.page.getByRole('option').first();
    await expect(first).toContainText('Analyse: composition');
    await expect(first.getByTestId('alias-hit')).toHaveCount(0);
    await expect(s.page.getByTestId('alias-hit').first()).toContainText('BioEdit: Analysed channels');
    expect(await s.page.getByRole('option').count()).toBeGreaterThan(1);
    // a name that is the command's own label does not show the alias
    await s.page.getByTestId('command-input').fill('Sort rows');
    await expect(s.page.getByTestId('alias-hit')).toHaveCount(0);
    await s.page.getByTestId('command-input').fill('Coming from BioEdit');
    await expect(s.page.getByRole('option').first()).toContainText('Coming from BioEdit: where each function is');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('bioedit-map')).toBeVisible();
    await s.page.keyboard.press('Escape');
    await expect(s.page.getByTestId('bioedit-map')).toHaveCount(0);
  });

  it('is reachable with no case open', async () => {
    await s.page.keyboard.press('Control+w');
    await expect(s.page.getByTestId('sequence-grid')).toHaveCount(0);
    await s.page.keyboard.press('Control+k');
    await s.page.getByTestId('command-input').fill('BioEdit');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('bioedit-map')).toBeVisible();
    // with no case open, the commands that need one cannot run, and none is missing
    expect(await s.page.locator('[data-testid=bioedit-row][data-state=missing]').count()).toBe(0);
    await expect(s.page.locator('[data-testid=bioedit-row]', { hasText: 'Sort (title' }).getByTestId('bioedit-run')).toBeDisabled();
    await expect(s.page.locator('[data-testid=bioedit-row]', { hasText: 'Open FASTA' }).getByTestId('bioedit-run')).toBeEnabled();
    expect(errors).toEqual([]);
  });
});
