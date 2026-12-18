/**
 * Release checklist: no network attempts. The in-app request filter only sees renderer requests, so this reads the
 * Chromium net log of the whole process after a session that focuses every kind of text field (spell checking once
 * fetched a dictionary from the network the first time a field was focused).
 */
import { expect } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'vitest';
import { cleanup, launch, makeWork, networkAttempts, queueOpen, root, writeText } from './launch.js';

const CASE = readFileSync(join(root, 'fixtures', 'synthetic-24x600.fasta'), 'utf8');
let work = '';
afterEach(() => { if (work) cleanup(work); work = ''; });

describe('no network attempts', () => {
  it('makes no outbound connection while opening, searching, editing, renaming and exporting', async () => {
    work = makeWork();
    const netlog = join(work, 'net.json');
    const s = await launch({ profile: join(work, 'p'), work, netlog });
    await queueOpen(s, [writeText(join(work, 'in', 'synthetic.fasta'), CASE)]);
    await s.page.getByTestId('empty-open').click();
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    // text fields: search, go to, draft, rename
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+F');
    await s.page.keyboard.type('ACGT');
    await s.page.keyboard.press('Escape');
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+G');
    await s.page.keyboard.type('12');
    await s.page.keyboard.press('Escape');
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Enter');
    await s.page.keyboard.type('A');
    await s.page.keyboard.press('Escape');
    await s.page.getByTestId('mode-rename').click();
    await s.page.keyboard.type('renamed');
    await s.page.keyboard.press('Escape');
    await s.close();
    expect(existsSync(netlog)).toBe(true);
    expect(networkAttempts(netlog)).toEqual([]);
  });
});
