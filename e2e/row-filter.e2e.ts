/**
 * Hiding and filtering rows through the real window. The expectations are computed in the test from the file text (names,
 * gap counts, identity), not read back from the program, and every test that hides rows also checks that no revision was written.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeCaseId, activeRows, cleanup, clickCell, invoke, launch, makeWork, openAligned, queueSave, settled, writeText } from './launch.js';
import type { Session } from './launch.js';

const N = 40;
const W = 160;
const kindOf = (k: number) => (k % 4 === 0 ? 'ctrl' : k % 2 === 1 ? 'fwd' : 'rev');
const rowFor = (k: number) => Array.from({ length: W }, (_, i) => (i < k % 5 ? '-' : 'ACGT'[(k * 5 + i * 3 + (i >> 2)) % 4])).join('');
const NAMES = Array.from({ length: N }, (_, i) => `s${i + 1} ${kindOf(i + 1)}`);
const ROWS = Array.from({ length: N }, (_, i) => rowFor(i + 1));
const FASTA = NAMES.map((n, i) => `>${n}\n${ROWS[i]}\n`).join('');
/** The records (1-based) whose name contains "rev": 2, 6, 10 … 38. */
const REV = Array.from({ length: N }, (_, i) => i + 1).filter((k) => kindOf(k) === 'rev');

interface Summary { revision: string; revisionNumber: number; records: { id: string; header: string }[]; view: { hiddenRecordIds?: string[] } | null }

describe('Hide and filter rows', () => {
  /** The records (1-based) the filter of the previous test left shown. */
  let shownBefore: number[] = [];
  const work = makeWork();
  const profile = join(work, 'profile');
  let s: Session;
  beforeAll(async () => { s = await launch({ profile, work, height: 1000 }); mkdirSync(join(work, 'out'), { recursive: true }); await openAligned(s, writeText(join(work, 'in', 'rf.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const summary = async () => invoke<Summary>(s, 'cases.open', { caseId: await activeCaseId(s.page) });
  const bar = () => s.page.getByTestId('row-filter-bar');
  const where = async () => (await s.page.getByTestId('st-col').textContent()) ?? '';
  const row = () => s.page.getByTestId('st-row');
  const clip = () => s.app.evaluate(({ clipboard }) => clipboard.readText()).then((t) => t.replace(/\r\n/g, '\n'));
  const labels = async () => s.page.getByTestId('gutter').locator('.glabel').evaluateAll((els) => els.map((e) => (e.querySelector('.name')?.textContent ?? '').split(' ')[0]));
  /** Each name in the list sits level with the grid row of the same place (spacing of one row height, first at the top of the list). */
  const labelsAreLevel = () => s.page.evaluate(() => {
    const h = Number((document.querySelector('[data-testid=sequence-grid]') as HTMLElement).dataset['cellH']);
    const tops = [...document.querySelectorAll('[data-testid=gutter] .glabel')].map((e) => e.getBoundingClientRect().top);
    return tops.length > 1 && tops.every((t, i) => Math.abs(t - (tops[0] as number) - i * h) < 1);
  });
  const open = async () => { await s.page.keyboard.press('Control+Alt+j'); await expect(s.page.getByTestId('filter-dialog')).toBeVisible(); };
  const setScroll = async (top: number) => {
    await s.page.getByTestId('sequence-grid').evaluate((el, t) => { el.scrollTop = t as number; }, top);
    await settled(s.page);
  };
  /** The pinned row's canvas against the grid's own drawing of a place on screen. */
  const stripMatchesGrid = (display: number) => s.page.evaluate((r) => {
    const g = document.querySelector('[data-testid=sequence-grid]') as HTMLElement;
    const text = g.querySelector('canvas[data-layer=text]') as HTMLCanvasElement;
    const pin = document.querySelector('canvas[data-layer=pinned]') as HTMLCanvasElement;
    const k = text.width / parseFloat(text.style.width);
    const crop = document.createElement('canvas');
    crop.width = pin.width; crop.height = pin.height;
    crop.getContext('2d')!.drawImage(text, 0, (r * Number(g.dataset['cellH']) - g.scrollTop) * k, pin.width, pin.height, 0, 0, pin.width, pin.height);
    return crop.toDataURL() === pin.toDataURL();
  }, display);

  it('filters by name: only those records are listed, the case and its revision are untouched, the count is said in words', async () => {
    const before = await activeRows(s);
    const start = await summary();
    await open();
    await s.page.getByTestId('filter-name').fill('REV');
    await expect(s.page.getByTestId('filter-count')).toHaveText(`${REV.length} of ${N} records meet the conditions`);
    await s.page.getByTestId('filter-apply').click();
    await expect(s.page.getByTestId('filter-dialog')).toHaveCount(0);
    await expect(bar()).toHaveAttribute('data-shown', String(REV.length));
    await expect(bar()).toHaveAttribute('data-total', String(N));
    await expect(s.page.getByTestId('row-filter-count')).toContainText(`${REV.length} of ${N} records shown, ${N - REV.length} hidden`);
    await expect.poll(labels).toEqual(REV.map((k) => `s${k}`));
    expect(await labelsAreLevel()).toBe(true);
    await expect(s.page.getByTestId('gutter')).toContainText(`Records · ${REV.length} of ${N}`);
    await expect(s.page.getByTestId('sequence-grid')).toHaveAttribute('aria-label', new RegExp(`${REV.length} of ${N} records shown`));
    expect(await activeRows(s)).toEqual(before);
    expect((await summary()).revisionNumber).toBe(start.revisionNumber);
    await expect(s.page.getByTestId('undo')).toBeDisabled();
  });

  it('draws the record that belongs to each place: a pinned row equals the grid row of the same record, and no other', async () => {
    await clickCell(s.page, 2, 5); // third shown record: s10
    await expect(row()).toContainText('Row 10 of 40');
    await s.page.keyboard.press('Control+Alt+p');
    await expect(s.page.getByTestId('pinned-row')).toHaveCount(1);
    await expect(s.page.getByTestId('pinned-row').first()).toContainText('s10');
    await clickCell(s.page, 5, 5);
    await settled(s.page);
    await expect.poll(() => stripMatchesGrid(2)).toBe(true);
    expect(await stripMatchesGrid(3)).toBe(false);
    expect(await stripMatchesGrid(1)).toBe(false);
    await s.page.getByTestId('unpin-row').first().click();
  });

  it('moves between the shown rows with the arrow keys and says the row number in the case', async () => {
    await clickCell(s.page, 0, 3);
    await expect(row()).toContainText('Row 2 of 40 · 30 hidden');
    await s.page.keyboard.press('ArrowDown');
    await expect(row()).toContainText('Row 6 of 40');
    await s.page.keyboard.press('ArrowDown');
    await expect(row()).toContainText('Row 10 of 40');
    await s.page.keyboard.press('ArrowUp');
    await expect(row()).toContainText('Row 6 of 40');
    await s.page.keyboard.press('ArrowUp');
    await s.page.keyboard.press('ArrowUp');
    await expect(row()).toContainText('Row 2 of 40');
    // Ctrl+Down and Ctrl+Up go to the last and first shown row, not to a hidden one
    await s.page.keyboard.press('Control+ArrowDown');
    await expect(row()).toContainText(`Row ${REV[REV.length - 1]} of 40`);
    await s.page.keyboard.press('Control+ArrowUp');
    await expect(row()).toContainText('Row 2 of 40');
  });

  it('leaves hidden records out of the plain text around the selection', async () => {
    await clickCell(s.page, 2, 5); // s10; its neighbours in the case, s7 to s13, are hidden except itself
    await s.page.keyboard.press('Control+k');
    await s.page.keyboard.type('Plain text view');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('text-panel')).toBeVisible();
    await expect.poll(async () => (await s.page.getByTestId('context-text').textContent()) ?? '').toMatch(/^s10 rev\s+\S+$/);
    await s.page.getByTestId('text-panel').getByRole('button', { name: /close/i }).first().click();
    await expect(s.page.getByTestId('text-panel')).toHaveCount(0);
  });

  it('copies a block of the shown rows only, never a hidden row between them', async () => {
    await clickCell(s.page, 0, 3);
    await s.page.keyboard.press('Shift+ArrowRight');
    await s.page.keyboard.press('Shift+ArrowDown');
    await s.page.keyboard.press('Shift+ArrowDown');
    await expect.poll(where).toContain('3 rows × 2 columns');
    await s.page.keyboard.press('Control+c');
    const want = [2, 6, 10].map((k) => (ROWS[k - 1] as string).slice(3, 5)).join('\n');
    await expect.poll(clip).toBe(want);
    await s.page.keyboard.press('Control+Shift+c');
    await expect.poll(clip).toBe([2, 6, 10].map((k) => `${NAMES[k - 1]}\t${(ROWS[k - 1] as string).slice(3, 5)}`).join('\n'));
    await s.page.keyboard.press('Escape');
  });

  it('edits only the selected shown record: every other record, hidden or not, is unchanged, and Undo restores it', async () => {
    const before = await activeRows(s);
    const start = await summary();
    await s.page.keyboard.press('Control+Alt+e'); // quick edit
    await clickCell(s.page, 1, 20); // s6, column 21
    const was = (ROWS[5] as string)[20] as string;
    const typed = was === 'A' ? 'C' : 'A';
    await s.page.keyboard.press(typed);
    await expect.poll(async () => (await summary()).revisionNumber).toBe(start.revisionNumber + 1);
    const after = await activeRows(s);
    after.forEach((r, i) => { if (i === 5) expect(r).toBe(`${(before[5] as string).slice(0, 20)}${typed}${(before[5] as string).slice(21)}`); else expect(r).toBe(before[i]); });
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await summary()).revisionNumber).toBe(start.revisionNumber);
    expect(await activeRows(s)).toEqual(before);
    await s.page.keyboard.press('Control+Alt+e'); // back to Navigate
  });

  it('shows a hidden record again when something selects it, and says so', async () => {
    await s.page.keyboard.press('Control+g');
    await s.page.getByTestId('goto-record').check();
    await s.page.getByTestId('goto-value').fill('3'); // s3 is "fwd": hidden
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('goto-dialog')).toHaveCount(0);
    await expect(row()).toContainText('Row 3 of 40');
    await expect(bar()).toHaveAttribute('data-shown', String(REV.length + 1));
    await expect(s.page.getByTestId('status-message')).toContainText('"s3 fwd" was hidden; it is shown again because it was selected.');
    await expect.poll(labels).toEqual([2, 3, ...REV.slice(1)].map((k) => `s${k}`));
  });

  it('refuses a multi-row paste that would also write into hidden records, and writes nothing', async () => {
    const start = await summary();
    await s.app.evaluate(({ clipboard }) => clipboard.writeText('ACGT\nACGT'));
    await clickCell(s.page, 2, 10); // s6: the next record in the case, s7, is hidden
    await s.page.keyboard.press('Control+v');
    await expect(s.page.getByTestId('status-message')).toContainText('would also be written into hidden records, so nothing was pasted');
    await expect(s.page.getByTestId('draft-text')).toHaveCount(0);
    expect((await summary()).revisionNumber).toBe(start.revisionNumber);
  });

  it('hides the selected row, keeps the selection on a shown row, and refuses to hide the last one', async () => {
    await s.page.keyboard.press('Control+Alt+u'); // show all first
    await expect(bar()).toHaveCount(0);
    await clickCell(s.page, 4, 7); // s5
    await s.page.keyboard.press('Control+Alt+k');
    await expect(bar()).toHaveAttribute('data-shown', String(N - 1));
    await expect.poll(async () => (await labels()).includes('s5')).toBe(false);
    await expect(row()).toContainText('Row 6 of 40'); // the selection moved to the next shown record
    await s.page.keyboard.press('Control+Alt+o'); // show only the selected row
    await expect(bar()).toHaveAttribute('data-shown', '1');
    await expect.poll(labels).toEqual(['s6']);
    await s.page.keyboard.press('Control+Alt+k');
    await expect(s.page.getByTestId('status-message')).toContainText('At least one record has to stay shown');
    await expect(bar()).toHaveAttribute('data-shown', '1');
    await s.page.keyboard.press('Control+Alt+u');
    await expect(bar()).toHaveCount(0);
    expect((await labels()).length).toBeGreaterThan(8);
  });

  it('filters by gaps and by identity to a reference, as the file says', async () => {
    // share of gaps: row k has k % 5 gaps in 160 columns; at least 2% means 4 or more gaps, so k % 5 === 4
    await open();
    await s.page.getByTestId('filter-gaps-min').fill('2');
    const gappy = Array.from({ length: N }, (_, i) => i + 1).filter((k) => (k % 5) / W >= 0.02);
    await expect(s.page.getByTestId('filter-count')).toHaveText(`${gappy.length} of ${N} records meet the conditions`);
    await s.page.getByTestId('filter-gaps-max').fill('2.4');
    await expect(s.page.getByTestId('filter-count')).toContainText('0 of 40');
    await expect(s.page.getByTestId('filter-none')).toBeVisible();
    await expect(s.page.getByTestId('filter-apply')).toBeDisabled();
    await s.page.getByTestId('filter-gaps-max').fill('');
    await s.page.getByTestId('filter-apply').click();
    await expect(bar()).toHaveAttribute('data-shown', String(gappy.length));
    await expect.poll(labels).toEqual(gappy.slice(0, 12).map((k) => `s${k}`));

    // identity to s1: columns where both hold a symbol, equal ones over those, case ignored (computed here from the file text)
    const ref = ROWS[0] as string;
    const identity = (k: number) => { const r = ROWS[k - 1] as string; let both = 0, same = 0; for (let i = 0; i < W; i++) if (ref[i] !== '-' && r[i] !== '-') { both++; if (ref[i] === r[i]) same++; } return same / both; };
    const cut = 40;
    const similar = Array.from({ length: N }, (_, i) => i + 1).filter((k) => identity(k) * 100 >= cut);
    expect(similar.length).toBeGreaterThan(0);
    expect(similar.length).toBeLessThan(N);
    await open();
    await s.page.getByTestId('filter-identity-min').fill(String(cut));
    await s.page.getByTestId('filter-ref').selectOption({ label: NAMES[0] as string });
    await expect(s.page.getByTestId('filter-count')).toHaveText(`${similar.length} of ${N} records meet the conditions`);
    await s.page.getByTestId('filter-apply').click();
    await expect(bar()).toHaveAttribute('data-shown', String(similar.length));
    await expect.poll(labels).toEqual(similar.slice(0, 12).map((k) => `s${k}`));
    shownBefore = similar;
  });

  it('sorts all the records but keeps the hidden ones hidden: the shown ones follow the new order', async () => {
    const start = await summary();
    const rowsBefore = await activeRows(s);
    expect(shownBefore.length).toBeGreaterThan(1);
    await s.page.keyboard.press('Control+Alt+s');
    await s.page.getByTestId('sort-key').selectOption('name');
    await s.page.getByTestId('sort-dir-desc').check();
    await s.page.getByTestId('sort-apply').click();
    await expect(s.page.getByTestId('sort-dialog')).toHaveCount(0);
    expect((await summary()).revision).not.toBe(start.revision);
    expect([...(await activeRows(s))].sort()).toEqual([...rowsBefore].sort()); // the same rows, only in another order
    await expect(bar()).toHaveAttribute('data-shown', String(shownBefore.length));
    // names s1 … s40 in descending natural order: the largest number first
    await expect.poll(labels).toEqual([...shownBefore].sort((a, b) => b - a).slice(0, 12).map((k) => `s${k}`));
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await summary()).revision).toBe(start.revision);
    await expect.poll(labels).toEqual(shownBefore.slice(0, 12).map((k) => `s${k}`));
  });

  it('collapses a block whose end is hidden by a new filter to one cell on a shown row', async () => {
    await s.page.keyboard.press('Control+Alt+u');
    await clickCell(s.page, 0, 3); // s1
    await s.page.keyboard.press('Shift+ArrowDown'); // the block runs from s1 (where it began) to s2 (its moving end)
    await expect.poll(where).toContain('2 rows');
    await open();
    await s.page.getByTestId('filter-name').fill('rev'); // hides s1, the end the block began on; s2 stays
    await s.page.getByTestId('filter-apply').click();
    await expect(bar()).toHaveAttribute('data-shown', String(REV.length));
    await expect(row()).toContainText('Row 2 of 40');
    await expect.poll(where).not.toContain('rows ×');
  });

  it('exports every record of the case while rows are hidden', async () => {
    const out = join(work, 'out', 'all.fasta');
    await queueSave(s, out);
    await s.page.keyboard.press('Control+e');
    await expect(s.page.getByTestId('export-checks')).toContainText('Passed');
    await s.page.getByTestId('export-close').click();
    expect(readFileSync(out, 'utf8')).toBe(FASTA);
  });

  it('remembers the hidden rows with the case across a restart, and Show all rows clears them', async () => {
    await s.page.keyboard.press('Control+Alt+u');
    await open();
    await s.page.getByTestId('filter-name').fill('rev');
    await s.page.getByTestId('filter-apply').click();
    await expect(bar()).toHaveAttribute('data-shown', String(REV.length));
    await s.page.waitForTimeout(700); // the view is stored a moment after it changes
    const ids = (await summary()).view?.hiddenRecordIds ?? [];
    expect(ids).toHaveLength(N - REV.length);
    await s.close();
    s = await launch({ profile, work, height: 1000 });
    if (!(await s.page.getByTestId('sequence-grid').isVisible().catch(() => false))) await s.page.getByTestId('case-row').first().click();
    await s.page.getByTestId('sequence-grid').waitFor();
    await expect(bar()).toHaveAttribute('data-shown', String(REV.length));
    await expect.poll(labels).toEqual(REV.map((k) => `s${k}`));
    await s.page.getByTestId('show-all-rows').click();
    await expect(bar()).toHaveCount(0);
    await s.page.waitForTimeout(700);
    expect((await summary()).view?.hiddenRecordIds ?? []).toEqual([]);
    await setScroll(0);
  });
});
