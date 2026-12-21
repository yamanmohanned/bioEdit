/**
 * B03: measured workflows. Each task has a stated start and end condition, is driven through the real window, and counts what the
 * person would have to do: key presses (one per key, a typed text counts each character), pointer actions (a click or a drag), in-app
 * dialogs opened, native file dialogs, and elapsed time. Correctness is checked at the end against the core, so a count only
 * means something if the task was really done: a wrong-position event is any cell other than the intended one that changed.
 *
 * The result is written to docs/update-2.1/workflow-measurements.json. It contains only Sequence Studio numbers. BioEdit could not
 * be run here, so no comparison with it is made or implied: the comparison column of the report says "unknown".
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import type { Locator } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, clickCell, cleanup, launch, makeWork, queueOpen, queueSave, root, writeText } from './launch.js';
import type { Session } from './launch.js';

interface Counts { keys: number; pointer: number; inAppDialogs: number; nativeDialogs: number; ms: number }
const results: Record<string, { task: string; start: string; end: string; counts: Counts; wrongPositionEvents: number; note: string }> = {};

class Meter {
  keys = 0; pointer = 0; inAppDialogs = 0; nativeDialogs = 0;
  private t0 = 0;
  constructor(private readonly s: Session) {}
  begin(): void { this.keys = this.pointer = this.inAppDialogs = this.nativeDialogs = 0; this.t0 = Date.now(); }
  async key(k: string): Promise<void> { this.keys++; await this.s.page.keyboard.press(k); }
  async type(text: string): Promise<void> { this.keys += text.length; await this.s.page.keyboard.type(text); }
  async click(l: Locator): Promise<void> { this.pointer++; await l.click(); }
  async cell(row: number, col: number): Promise<void> { this.pointer++; await clickCell(this.s.page, row, col); }
  dialog(kind: 'in-app' | 'native'): void { if (kind === 'in-app') this.inAppDialogs++; else this.nativeDialogs++; }
  end(): Counts { return { keys: this.keys, pointer: this.pointer, inAppDialogs: this.inAppDialogs, nativeDialogs: this.nativeDialogs, ms: Date.now() - this.t0 }; }
}

const ROWS = 6, COLS = 1400;
function rnd(n: number, seed: number): string { let x = seed; let s = ''; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; s += 'ACGT'[(x >> 12) % 4]; } return s; }
const base = Array.from({ length: ROWS }, (_, r) => rnd(COLS, r + 7).toLowerCase());
// the cell to correct: row 3 (zero based 2), column 1325 (one based) holds a wrong base
const TARGET = { row: 2, col: 1324 };
const WRONG = base[TARGET.row]![TARGET.col]!;
const RIGHT = WRONG === 'g' ? 'a' : 'g';
// twenty flagged places: ambiguity code N in row 5, spaced along the row
const FLAGS = Array.from({ length: 20 }, (_, i) => 40 + i * 65);
const flagged = base.map((r, i) => (i === 4 ? [...r].map((c, k) => (FLAGS.includes(k) ? 'N' : c)).join('') : r));
const FASTA = flagged.map((r, i) => `>read${i + 1}\n${r}\n`).join('');

describe('B03 measured workflows (Sequence Studio only)', () => {
  const work = makeWork();
  let s: Session;
  let m: Meter;
  const file = () => join(work, 'in', 'w.fasta');
  const reopen = async () => {
    if (s) await s.close();
    s = await launch({ profile: join(work, 'profile'), work });
    m = new Meter(s);
    await queueOpen(s, [writeText(file(), FASTA)]);
    await s.page.getByTestId('empty-open').click();
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await s.page.getByTestId('sequence-grid').waitFor();
    await s.page.waitForTimeout(250);
  };
  beforeAll(async () => { await reopen(); });
  afterAll(async () => {
    await s?.close();
    cleanup(work);
    const out = join(root, 'docs', 'update-2.1');
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'workflow-measurements.json'), `${JSON.stringify({
      environment: { platform: process.platform, note: 'Linux container, Xvfb, Electron; times include the automation round trips and are only a rough bound' },
      comparison: 'unknown: BioEdit was not run; no figure for it is claimed',
      tasks: results,
    }, null, 2)}\n`);
  });

  const diffCells = async (): Promise<number> => {
    const rows = await activeRows(s);
    let wrong = 0;
    rows.forEach((r, ri) => { for (let c = 0; c < r.length; c++) { if (r[c] !== flagged[ri]![c] && !(ri === TARGET.row && c === TARGET.col)) wrong++; } });
    return wrong;
  };

  it('T1 correct one base at a known alignment column, Quick edit (start: case open, grid focused; end: base changed and saved)', async () => {
    await clickCell(s.page, 0, 0);
    m.begin();
    await m.cell(TARGET.row, 0);
    await m.key('Control+g');
    m.dialog('in-app');
    await expect(s.page.getByTestId('goto-value')).toBeFocused();
    await m.type(String(TARGET.col + 1));
    await m.key('Enter');
    await expect(s.page.getByTestId('st-col')).toContainText(`Column ${(TARGET.col + 1).toLocaleString('en-US')}`);
    await m.key('Control+Alt+e');
    await expect(s.page.getByTestId('st-col')).toContainText(`Column ${(TARGET.col + 1).toLocaleString('en-US')}`);
    await m.type(RIGHT);
    await expect(s.page.getByTestId('edit-chip')).toHaveAttribute('data-state', 'saved');
    const counts = m.end();
    const rows = await activeRows(s);
    expect(rows[TARGET.row]![TARGET.col]).toBe(RIGHT);
    results['T1-quick-edit'] = { task: 'Correct one base at alignment column 1325 of row 3', start: 'case open, grid focused', end: 'the base is changed, saved locally, and can be undone', counts, wrongPositionEvents: await diffCells(), note: 'Quick edit writes at once; the edit is one undoable revision' };
    expect(results['T1-quick-edit']!.wrongPositionEvents).toBe(0);
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await activeRows(s))[TARGET.row]![TARGET.col]).toBe(flagged[TARGET.row]![TARGET.col]);
    await s.page.keyboard.press('Escape');
    await expect(s.page.locator('[data-mode]').first()).toHaveAttribute('data-mode', 'navigation');
  });

  it('T1b the same correction in Navigate (preview and confirm)', async () => {
    await expect.poll(async () => (await activeRows(s))[TARGET.row]![TARGET.col]).toBe(flagged[TARGET.row]![TARGET.col]);
    await clickCell(s.page, 0, 0);
    m.begin();
    await m.cell(TARGET.row, 0);
    await m.key('Control+g');
    m.dialog('in-app');
    await expect(s.page.getByTestId('goto-value')).toBeFocused();
    await m.type(String(TARGET.col + 1));
    await m.key('Enter');
    await expect(s.page.getByTestId('st-col')).toContainText(`Column ${(TARGET.col + 1).toLocaleString('en-US')}`);
    await m.type(RIGHT);
    await expect(s.page.getByTestId('edit-chip')).toHaveAttribute('data-state', 'pending');
    await m.key('Enter');
    await expect(s.page.getByTestId('edit-chip')).toHaveAttribute('data-state', 'confirming');
    await m.key('Enter');
    await expect(s.page.getByTestId('edit-chip')).toHaveAttribute('data-state', 'saved');
    const counts = m.end();
    expect((await activeRows(s))[TARGET.row]![TARGET.col]).toBe(RIGHT);
    results['T1b-navigate'] = { task: 'Correct one base at alignment column 1325 of row 3 with a preview', start: 'case open, grid focused', end: 'the base is changed, saved locally, and can be undone', counts, wrongPositionEvents: await diffCells(), note: 'Navigate stages the edit, shows the preview and applies on Enter' };
    expect(results['T1b-navigate']!.wrongPositionEvents).toBe(0);
  });

  it('T2 review 20 flagged places and resolve each (start: case open; end: all 20 resolved, no revision written)', async () => {
    await reopen();
    await s.page.getByTestId('sequence-grid').focus();
    m.begin();
    await m.key('Control+k');
    m.dialog('in-app');
    await m.type('Review places');
    await m.key('Enter');
    await expect(s.page.getByTestId('checks-dialog')).toBeVisible();
    m.dialog('in-app');
    await m.click(s.page.getByTestId('run-checks'));
    await expect(s.page.getByTestId('checks-dialog')).toBeHidden();
    await s.page.getByTestId('sequence-grid').focus();
    let resolved = 0;
    for (let guard = 0; guard < 60 && resolved < 20; guard++) {
      if (!(await s.page.getByTestId('review-card').count())) {
        await s.page.getByTestId('sequence-grid').focus();
        await m.key('F8');
      }
      await expect(s.page.getByTestId('review-card')).toBeVisible();
      await m.click(s.page.getByTestId('resolve'));
      resolved++;
      await s.page.waitForTimeout(60);
    }
    expect(resolved).toBe(20);
    const counts = m.end();
    await expect(s.page.getByTestId('undo')).toBeDisabled();
    results['T2-review-20'] = { task: 'Visit and resolve 20 flagged ambiguity codes', start: 'case open', end: '20 places resolved; the sequence is unchanged and no revision exists', counts, wrongPositionEvents: await diffCells(), note: 'one key press (F8) and one click (Resolve) per place, after a one-time setup of 3 key groups and one click; focus is returned to the grid by the harness, not counted' };
    expect(results['T2-review-20']!.wrongPositionEvents).toBe(0);
  });

  it('T3 export an aligned FASTA copy and open it again (start: case open; end: the exported file is open as a new case with the same rows)', async () => {
    await reopen();
    mkdirSync(join(work, 'out'), { recursive: true });
    const out = join(work, 'out', 'copy.fasta');
    await queueSave(s, out);
    await s.page.getByTestId('sequence-grid').focus();
    m.begin();
    await m.key('Control+e');
    m.dialog('native');
    await expect(s.page.getByTestId('export-dialog')).toBeVisible({ timeout: 15_000 });
    m.dialog('in-app'); // the finished-and-checked report
    await expect(s.page.getByTestId('export-checks')).toBeVisible();
    await m.key('Escape');
    await expect(s.page.getByTestId('export-dialog')).toBeHidden();
    await queueOpen(s, [out]);
    await m.key('Control+o');
    m.dialog('native');
    await expect(s.page.getByTestId('import-confirm')).toBeVisible();
    m.dialog('in-app');
    await s.page.getByTestId('alpha-dna').check();
    m.keys++; // Space on the radio, as the keyboard path does
    await m.click(s.page.getByTestId('import-confirm'));
    await s.page.getByTestId('sequence-grid').waitFor();
    const counts = m.end();
    expect(readFileSync(out, 'utf8').replace(/\r\n/g, '\n')).toBe(FASTA);
    expect(await activeRows(s)).toEqual(flagged);
    results['T3-export-reopen'] = { task: 'Export an aligned FASTA copy and open it again', start: 'case open', end: 'exported bytes equal the source; the copy opens as a case with identical rows', counts, wrongPositionEvents: 0, note: 'one key press exports (the save dialog is native); the report of the checks is dismissed with Escape; the copy then goes through the import preview' };
  });
});
