/**
 * W01, W02, W04 and W07 through the real window. W03, W05, W06 and W08 are covered against the application layer in
 * packages/application/test/workflows.test.ts and, for their views, by e2e/v.e2e.ts. Expected values come from the
 * fixture text read by an independent parser.
 */
import { expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'vitest';
import { clickCell, cleanup, fixture, invoke, launch, makeWork, openAligned, parseFastaForTest, queueOpen, settled, writeText } from './launch.js';
import type { Session } from './launch.js';

const CASE = fixture('synthetic-24x600.fasta');
const truth = parseFastaForTest(CASE);
const A01 = fixture('a01.fasta');
let dirs: string[] = [];
const sessions: Session[] = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  for (const d of dirs.splice(0)) cleanup(d);
});
async function start(): Promise<{ s: Session; work: string }> {
  const work = makeWork();
  dirs.push(work);
  const s = await launch({ profile: join(work, 'p'), work });
  sessions.push(s);
  return { s, work };
}

describe('W01 tabs keep each case separate', () => {
  it('A → B → A after independent selection, zoom, scroll and an unfinished draft', async () => {
    const { s, work } = await start();
    await openAligned(s, writeText(join(work, 'in', 'a.fasta'), CASE));
    const grid = s.page.getByTestId('sequence-grid');
    const cellW = () => grid.evaluate((el) => (el as HTMLElement).dataset['cellW']);
    await clickCell(s.page, 4, 20);
    await s.page.keyboard.press('Control+=');
    await s.page.keyboard.press('Control+=');
    await grid.evaluate((el) => { el.scrollLeft = 900; });
    await settled(s.page);
    await clickCell(s.page, 3, 100 - Math.floor(900 / Number(await cellW())) + Math.floor(900 / Number(await cellW())));
    const aCell = await s.page.getByTestId('active-cell').innerText();
    const aW = await cellW();
    const aScroll = await grid.evaluate((el) => el.scrollLeft);
    // second case, with an unfinished draft
    await openAligned(s, writeText(join(work, 'in', 'b.fasta'), A01));
    await expect(s.page.getByTestId('tab')).toHaveCount(2);
    await clickCell(s.page, 1, 5);
    await s.page.keyboard.press('Enter');
    await s.page.keyboard.type('G');
    const bDraft = s.page.getByTestId('draft-text');
    await expect(bDraft).toHaveValue('G');
    expect(await cellW()).not.toBe(aW); // B is at its own zoom
    // back to A: its selection, zoom and scroll are its own; nothing of B's draft leaks
    await s.page.getByTestId('tab').first().locator('span').first().click();
    await expect(s.page.getByTestId('draft-text')).toHaveCount(0);
    await expect(s.page.getByTestId('active-cell')).toHaveText(aCell);
    expect(await cellW()).toBe(aW);
    expect(await grid.evaluate((el) => el.scrollLeft)).toBe(aScroll);
    // and back to B: the draft is still there, uncommitted
    await s.page.getByTestId('tab').nth(1).locator('span').first().click();
    await expect(s.page.getByTestId('draft-text')).toHaveValue('G');
    await expect(s.page.getByTestId('undo')).toBeDisabled();
  });

  it('an edit in one tab never changes the other', async () => {
    const { s, work } = await start();
    await openAligned(s, writeText(join(work, 'in', 'a.fasta'), CASE));
    await openAligned(s, writeText(join(work, 'in', 'b.fasta'), A01));
    // edit B (the active tab): N → C at alignment column 6 of row A
    await clickCell(s.page, 0, 5);
    await s.page.keyboard.press('Enter');
    await s.page.keyboard.type('C');
    await s.page.keyboard.press('Enter');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('undo')).toBeEnabled();
    await s.page.getByTestId('tab').first().locator('span').first().click();
    await expect(s.page.getByTestId('undo')).toBeDisabled(); // A has no edits
    const list = await invoke<{ caseId: string; alias: string }[]>(s, 'cases.list');
    expect(list).toHaveLength(2);
  });
});

describe('W02 search in the window', () => {
  it('lists records with the same name separately with both coordinates, and each hit opens its own row', async () => {
    const { s, work } = await start();
    await openAligned(s, writeText(join(work, 'in', 'a.fasta'), CASE));
    const dupName = truth.names[13]!;
    expect(truth.names[14]).toBe(dupName);
    await s.page.keyboard.press('Control+f');
    await s.page.getByTestId('search-input').fill(dupName.split(' | ')[0]!);
    await s.page.getByText('Names', { exact: true }).click();
    await s.page.getByTestId('search-input').press('Enter');
    const hits = s.page.getByTestId('search-hit');
    await expect(hits).toHaveCount(2);
    await expect(hits.nth(0)).toContainText('Record 14');
    await expect(hits.nth(1)).toContainText('Record 15');
    await hits.nth(1).click();
    await expect(s.page.getByTestId('active-cell')).toContainText('Record 15 of 24');
    await s.page.getByTestId('search-input').focus();
    await hits.nth(0).click();
    await expect(s.page.getByTestId('active-cell')).toContainText('Record 14 of 24');
    // a symbol hit across the column-10 separator: pick 8 symbols of record 2 around columns 7-14 that hold no gap
    let from = 6;
    while (truth.rows[1]!.slice(from, from + 8).includes('-')) from++;
    const needle = truth.rows[1]!.slice(from, from + 8);
    const expectCols = truth.rows[1]!.indexOf(needle);
    await s.page.getByTestId('search-input').fill(needle);
    await s.page.getByText('Sequence', { exact: true }).click();
    await s.page.getByTestId('search-input').press('Enter');
    const symbolHits = s.page.getByTestId('search-hit');
    await expect(symbolHits.first()).toBeVisible();
    const target = symbolHits.filter({ hasText: 'Record 2 ·' }).first();
    await expect(target).toContainText(`columns ${expectCols + 1}–${expectCols + 8}`);
    await target.click();
    await expect(s.page.getByTestId('active-cell')).toContainText('Record 2 of 24');
    await expect(s.page.getByTestId('active-cell')).toContainText(`Alignment ${expectCols + 1} ·`);
  });
});

describe('W03 reference view', () => {
  it('pinning a reference and dimming only change the view', async () => {
    const { s, work } = await start();
    await openAligned(s, writeText(join(work, 'in', 'a.fasta'), CASE));
    await s.page.getByTestId('view-menu').click();
    await s.page.getByTestId('reference-select').selectOption({ index: 1 });
    await s.page.getByTestId('dim-matching').check();
    await s.page.keyboard.press('Escape');
    await expect(s.page.getByTestId('undo')).toBeDisabled();
    const list = await invoke<{ caseId: string }[]>(s, 'cases.list');
    const sum = await invoke<{ revisionNumber: number }>(s, 'cases.open', { caseId: list[0]!.caseId });
    expect(sum.revisionNumber).toBe(0); // no revision was created by looking at differences
  });
});

describe('W04 safe editing', () => {
  it('an invalid paste creates no partial edit and keeps the draft; Escape leaves the revision unchanged', async () => {
    const { s, work } = await start();
    await openAligned(s, writeText(join(work, 'in', 'a.fasta'), CASE));
    await clickCell(s.page, 2, 9);
    await s.page.keyboard.press('Enter');
    await s.page.getByTestId('draft-text').fill('');
    await s.page.keyboard.insertText('AC!G');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('edit-error')).toBeVisible();
    await expect(s.page.getByTestId('edit-error')).toContainText('Your draft is kept');
    await expect(s.page.getByTestId('preview-card')).toHaveCount(0);
    await expect(s.page.getByTestId('undo')).toBeDisabled();
    // the same paste fixed: one preview, nothing applied until confirmed
    await s.page.getByTestId('draft-text').fill('ACCG');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('preview-card')).toBeVisible();
    await expect(s.page.getByTestId('undo')).toBeDisabled();
    await s.page.keyboard.press('Escape');
    await expect(s.page.getByTestId('draft-text')).toHaveCount(0);
    await expect(s.page.getByTestId('undo')).toBeDisabled();
    const list = await invoke<{ caseId: string }[]>(s, 'cases.list');
    expect((await invoke<{ revisionNumber: number }>(s, 'cases.open', { caseId: list[0]!.caseId })).revisionNumber).toBe(0);
  });
});

describe('W07 folder batch in the window', () => {
  it('lists a damaged file and a duplicate, creates the rest, and a stop leaves completed and skipped lists', async () => {
    const { s, work } = await start();
    const dir = join(work, 'folder');
    mkdirSync(dir, { recursive: true });
    const files: string[] = [];
    const N = 40;
    for (let i = 0; i < N; i++) {
      const body = truth.names.map((n, k) => `>f${i}-${k} ${n}\n${truth.rows[k]}\n`).join('');
      files.push(writeText(join(dir, `file-${String(i).padStart(2, '0')}.fasta`), body));
    }
    files.splice(5, 0, writeText(join(dir, 'damaged.fasta'), ''));
    files.push(writeText(join(dir, 'copy-of-0.fasta'), truth.names.map((n, k) => `>f0-${k} ${n}\n${truth.rows[k]}\n`).join('')));
    await queueOpen(s, files);
    await s.page.getByTestId('empty-open').click();
    await expect(s.page.getByTestId('batch-dialog')).toBeVisible();
    await expect(s.page.getByTestId('batch-list').locator('tr')).toHaveCount(files.length);
    // unclear kind: nothing is guessed, the files are listed as skipped until a kind is chosen for the batch
    await expect(s.page.getByTestId('batch-list').locator('tr[data-status=skipped]').first()).toBeVisible();
    await s.page.getByTestId('batch-alphabet').selectOption('dna');
    await expect(s.page.getByTestId('batch-list').locator('tr[data-status=ready]')).toHaveCount(N);
    await expect(s.page.getByTestId('batch-list').locator('tr[data-status=failed]')).toHaveCount(1);
    await expect(s.page.getByTestId('batch-list').locator('tr[data-status=duplicate]')).toHaveCount(1);
    await s.page.getByTestId('batch-open').click();
    await expect(s.page.getByTestId('batch-list').locator('tr[data-status=opened]').first()).toBeVisible();
    await s.page.getByTestId('batch-stop').click();
    await expect(s.page.getByTestId('batch-open')).toHaveCount(0);
    await expect(s.page.getByTestId('batch-close')).toBeVisible();
    const count = (st: string) => s.page.getByTestId('batch-list').locator(`tr[data-status=${st}]`).count();
    const opened = await count('opened');
    const skipped = await count('skipped');
    expect(opened).toBeGreaterThan(0);
    expect(opened + skipped).toBe(N);
    expect(skipped).toBeGreaterThan(0); // the stop took effect before the end
    await expect(s.page.getByTestId('batch-list').locator('tr[data-status=skipped]').first()).toContainText('Not processed');
    await expect(s.page.getByTestId('batch-list').locator('tr[data-status=failed]')).toHaveCount(1);
    // the store agrees with the list, case by case
    const list = await invoke<{ caseId: string; status: string }[]>(s, 'cases.list');
    expect(list).toHaveLength(opened);
    expect(list.every((c) => c.status === 'ok')).toBe(true);
  });
});
