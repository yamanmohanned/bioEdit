/**
 * Reports in the real window (Milestone 3, G3): the dialog writes the HTML report and the CSV tables through the save dialog, the file
 * holds no record name, no row text and no folder unless a box was ticked, writing it again or after the program was closed and opened
 * gives the same bytes, and the file is checked and never written over an existing one. Expected values come from the fixture text.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, launch, makeWork, openAligned, queueSave, writeText } from './launch.js';
import type { Session } from './launch.js';

const NAMES = ['Zq-Marker-Alpha', 'Zq-Marker-Beta', 'Zq-Marker-Gamma'];
const ROWS = ['ATGAAATTTGGGCCCAAATAGCCA', 'ATGAAATTCGGGCCCNAATAGCCA', 'ATGAAGTTTGGGCCTAAA-AGCCA'];
const FASTA = NAMES.map((n, i) => `>${n}\n${ROWS[i]}\n`).join('');

describe('write a report', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => {
    s = await launch({ profile: join(work, 'profile'), work });
    await openAligned(s, writeText(join(work, 'in', 'zq-input.fasta'), FASTA));
  });
  afterAll(async () => { await s?.close(); cleanup(work); });

  const write = async (name: string, opts: { format?: string; names?: boolean; sequences?: boolean; time?: boolean } = {}): Promise<string> => {
    const path = join(work, 'out', name);
    mkdirSync(join(work, 'out'), { recursive: true });
    await s.page.keyboard.press('Control+k');
    await s.page.getByTestId('command-input').fill('Write a report');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('report-dialog')).toBeVisible();
    if (opts.format) await s.page.getByTestId('report-format').selectOption(opts.format);
    if (opts.names) await s.page.getByTestId('report-names').check();
    if (opts.sequences) await s.page.getByTestId('report-sequences').check();
    if (opts.time) await s.page.getByTestId('report-time').check();
    await queueSave(s, path);
    await s.page.getByTestId('report-go').click();
    await expect(s.page.getByTestId('export-dialog')).toBeVisible();
    return path;
  };
  const closeResult = async () => { await s.page.getByTestId('export-close').click(); await expect(s.page.getByTestId('export-dialog')).toHaveCount(0); };

  it('the dialog says what is left out unless chosen, and the checked file has R001 and no name, row or folder', async () => {
    await s.page.keyboard.press('Control+k');
    await s.page.getByTestId('command-input').fill('Write a report');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('report-dialog')).toBeVisible();
    for (const id of ['report-names', 'report-sequences', 'report-time']) await expect(s.page.getByTestId(id)).not.toBeChecked();
    await expect(s.page.getByTestId('report-promise')).toContainText('A file location is never written');
    await s.page.keyboard.press('Escape');
    await expect(s.page.getByTestId('report-dialog')).toHaveCount(0);
    const path = await write('first.html');
    await expect(s.page.getByTestId('export-checks')).toContainText('Built twice with the same bytes');
    await expect(s.page.getByTestId('export-checks')).toContainText('Nothing left out is in the report');
    expect(await s.page.getByTestId('export-checks').locator('li.error').count()).toBe(0);
    await expect(s.page.getByTestId('export-notes')).toContainText('no record name is in the file');
    const html = readFileSync(path, 'utf8');
    expect(html).toContain('R001');
    expect(html).toContain('R003');
    for (const n of NAMES) expect(html).not.toContain(n);
    expect(html).not.toContain('zq-input');
    expect(html).not.toContain(work);
    for (const r of ROWS) expect(html).not.toContain(r.slice(0, 12));
    // 24 residues of the first record: counted by hand from the fixture
    expect(html).toMatch(/<th scope="row">R001<\/th><td class="n">24<\/td><td class="n">0<\/td>/);
    await closeResult();
  });

  it('writing it again gives the same bytes; the options put the names and the rows in; a CSV is a table', async () => {
    const first = readFileSync(join(work, 'out', 'first.html'));
    const again = await write('again.html');
    expect(readFileSync(again).equals(first)).toBe(true);
    await closeResult();
    const named = await write('named.html', { names: true, sequences: true });
    const t = readFileSync(named, 'utf8');
    for (const n of NAMES) expect(t).toContain(n);
    expect(t).toContain(ROWS[0]);
    expect(t).toContain('zq-input.fasta');
    expect(t).not.toContain(work);
    await closeResult();
    const csv = await write('records.csv', { format: 'records-csv' });
    // counted by hand from the fixture: R001 has 9 A, 5 C, 5 G, 5 T in 24 residues, GC = 10/24; R002 has 8 A, 6 C, 5 G, 4 T and one N, GC = 11/23, ambiguous 1/24;
    // R003 has 8 A, 4 C, 6 G, 5 T in 23 residues and one gap, GC = 10/23
    expect(readFileSync(csv, 'utf8')).toBe(
      'Record,Residues,Gaps,A,C,G,T/U,GC %,Ambiguous %\r\n'
      + 'R001,24,0,9,5,5,5,41.67,0\r\n'
      + 'R002,24,0,8,6,5,4,47.83,4.17\r\n'
      + 'R003,23,1,8,4,6,5,43.48,0\r\n',
    );
    await closeResult();
  });

  it('an existing file is not written over, and a table with nothing to say is refused with the reason', async () => {
    mkdirSync(join(work, 'out'), { recursive: true });
    const path = join(work, 'out', 'exists.html');
    writeFileSync(path, 'keep me');
    await write('exists.html');
    await expect(s.page.getByTestId('export-error')).toBeVisible();
    expect(readFileSync(path, 'utf8')).toBe('keep me');
    await closeResult();
    const none = await write('runs.csv', { format: 'runs-csv' });
    await expect(s.page.getByTestId('export-error')).toContainText('No analysis has been run');
    expect(existsSync(none)).toBe(false);
    await closeResult();
  });

  it('after the program is closed and opened, the report is the same bytes', async () => {
    const first = readFileSync(join(work, 'out', 'first.html'));
    await s.close();
    s = await launch({ profile: join(work, 'profile'), work });
    await s.page.getByTestId('recent-list').getByTestId('case-row').first().click();
    await s.page.getByTestId('sequence-grid').waitFor();
    const after = await write('restart.html');
    expect(readFileSync(after).equals(first)).toBe(true);
    await closeResult();
  });
});
