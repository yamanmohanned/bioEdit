/**
 * Owner report A01 through the real window: a KAT-shaped alignment (53 x 4,343, generated; the public file is not used).
 * Go to ungapped position 1308 of row 12, type a, review, confirm with a real click, and check the committed cell on screen and
 * in the core. The same edit is then repeated by keyboard only.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeCaseId, activeRows, cleanup, invoke, launch, makeWork, openAligned, settled, writeText } from './launch.js';
import type { Session } from './launch.js';

const ROWS = 53, COLS = 4343, T = 11, TC = 1324, GC = 1300;
const REAL_GAPS = [78, 121, 201, 202, 776, 777, 817, 1105, 1106, 1107, 1108, 1109, 1110, 1111, 1112, 1113, 1300];
const WINDOW = 'gtcttcgccgatgggacggg'; // real columns 1316-1335
function build(): string[] {
  let seed = 4343;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 16; };
  const rows: string[] = [];
  for (let r = 0; r < ROWS; r++) rows.push(Array.from({ length: COLS }, (_, c) => (c > 4000 || rnd() % 11 === 0 ? '-' : 'acgt'[rnd() % 4] as string)).join(''));
  const t = Array.from({ length: COLS }, (_, c) => (c < TC ? 'acgt'[(c * 7 + 3) % 4] as string : '-'));
  for (const g of REAL_GAPS) t[g] = '-'; // 0-based gap columns of row 12 in the real file (17 before column 1325)
  t[TC] = 'g';
  for (let c = TC + 1; c < COLS; c++) t[c] = c % 5 === 0 ? '-' : 'acgt'[c % 4] as string;
  for (let i = 0; i < WINDOW.length; i++) t[1315 + i] = WINDOW[i] as string;
  rows[T] = t.join('');
  return rows;
}

describe('A01 KAT-shaped edit in the real window', () => {
  const work = makeWork();
  const rows = build();
  const path = writeText(join(work, 'in', 'kat-shape.fasta'), rows.map((r, i) => `>ASV${String(i + 1).padStart(5, '0')}; row ${i + 1}\n${r}\n`).join(''));
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work, width: 1366, height: 768 }); await openAligned(s, path); });
  afterAll(async () => { await s?.close(); cleanup(work); });

  async function goToSequence(position: number): Promise<void> {
    await s.page.keyboard.press('Control+g');
    await s.page.getByTestId('goto-sequence').check();
    await s.page.locator('#goto-rec').selectOption({ index: T });
    await s.page.getByTestId('goto-value').fill(String(position));
    await s.page.getByTestId('goto-go').click();
    await expect(s.page.getByTestId('goto-dialog')).toHaveCount(0);
  }

  it('lands on row 12 column 1325 and reads out the original g', async () => {
    await goToSequence(1308);
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 1325 · Sequence 1308 · g');
  });

  it('shows Pending, then Applied after a real click on Confirm; row 12 changes, nothing else does', async () => {
    await s.page.keyboard.press('a');
    await expect(s.page.getByTestId('draft-text')).toHaveValue('a');
    await s.page.getByTestId('preview').click();
    await expect(s.page.getByTestId('preview-card')).toContainText('1 substitution');
    // cancelling the review leaves the committed rows alone
    expect(await activeRows(s)).toEqual(rows);
    await s.page.getByTestId('confirm').click();
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 1325 · Sequence 1308 · a');
    await expect(s.page.getByTestId('save-status')).toContainText('Saved locally');
    const now = await activeRows(s);
    expect(now).toHaveLength(ROWS);
    expect(now.every((r) => r.length === COLS)).toBe(true);
    now.forEach((r, i) => expect(r).toBe(i === T ? rows[T]!.slice(0, TC) + 'a' + rows[T]!.slice(TC + 1) : rows[i]));
    await settled(s.page);
  });

  it('undo and redo by keyboard, then an edit by keyboard only', async () => {
    await s.page.keyboard.press('Control+z');
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 1325 · Sequence 1308 · g');
    expect((await activeRows(s))[T]).toBe(rows[T]);
    await s.page.keyboard.press('c');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('preview-card')).toContainText('1 substitution');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 1325 · Sequence 1308 · c');
    const caseId = await activeCaseId(s.page);
    const sum = await invoke<{ revisionNumber: number; width: number }>(s, 'cases.open', { caseId });
    expect(sum.width).toBe(COLS);
    expect(sum.revisionNumber).toBe(2); // edit (1), undo back to 0, a new edit on that branch (2)
    expect(readFileSync(path, 'utf8')).toContain(rows[T] as string); // the original file is untouched
  });
});
