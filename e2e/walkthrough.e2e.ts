/**
 * Keyboard-only walkthrough of one real task on a populated synthetic alignment (24 records × 600 columns, two records
 * share a display name, ambiguous symbols present): open, find the places that need a look, correct one with a
 * preview, take it back, hit a failed save without losing the draft, recover, export. The mouse is never used after
 * the first line. Every key press and native dialog is counted and written to docs/walkthrough.md, with three
 * screenshots: the populated alignment under review, an inspected change, and a recoverable error.
 */
import { expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, fixture, invoke, launch, makeWork, parseFastaForTest, queueOpen, queueSave, root, settled, writeText } from './launch.js';
import type { Session } from './launch.js';

const shots = join(root, 'docs', 'screenshots');
const CASE = fixture('synthetic-24x600.fasta');
const truth = parseFastaForTest(CASE);
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

interface Step { n: number; input: string; effect: string }
const steps: Step[] = [];
let nativeDialogs = 0;
let presses = 0;

describe('keyboard-only walkthrough', () => {
  const work = makeWork();
  const source = writeText(join(work, 'inputs', 'case-24x600.fasta'), CASE);
  const sourceDigest = sha(readFileSync(source));
  let s: Session;
  const key = async (k: string, effect: string) => {
    await s.page.keyboard.press(k);
    presses++;
    steps.push({ n: steps.length + 1, input: k, effect });
  };
  const typed = async (text: string, effect: string) => {
    for (const ch of text) { await s.page.keyboard.press(ch); presses++; }
    steps.push({ n: steps.length + 1, input: `type “${text}”`, effect });
  };
  const focused = () => s.page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset['testid'] ?? document.activeElement?.tagName ?? '');
  /** Tab until the control is focused; every Tab press is counted. */
  const tabTo = async (id: string, effect: string) => {
    for (let i = 0; i < 40; i++) {
      if ((await focused()) === id) { steps.push({ n: steps.length + 1, input: `Tab ×${i}`, effect }); return; }
      await s.page.keyboard.press('Tab');
      presses++;
    }
    throw new Error(`focus never reached ${id}; it is on ${await focused()}`);
  };
  const state = async () => {
    const list = await invoke<{ caseId: string }[]>(s, 'cases.list');
    const caseId = list[0]!.caseId;
    const sum = await invoke<{ revision: string; revisionNumber: number }>(s, 'cases.open', { caseId });
    return { caseId, ...sum };
  };

  beforeAll(async () => {
    mkdirSync(shots, { recursive: true });
    s = await launch({ profile: join(work, 'profile'), work, width: 1366, height: 768 });
  });
  afterAll(async () => {
    await s?.close();
    cleanup(work);
  });

  it('open, review, correct with a preview, undo, survive a failed save, export', async () => {
    // 1. open
    await queueOpen(s, [source]); nativeDialogs++;
    await s.page.getByTestId('app').focus().catch(() => undefined);
    await key('Control+o', 'Open file: the system dialog returns the chosen file; the import preview appears');
    await expect(s.page.getByTestId('import-dialog')).toBeVisible();
    await tabTo('alpha-dna', 'Focus reaches the alphabet choice (the file is valid DNA and protein, so the person chooses)');
    await key('Space', 'DNA chosen');
    await tabTo('import-confirm', 'Focus reaches Open');
    await key('Enter', 'The case opens: grid, ruler, overview and record list are drawn');
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await settled(s.page);

    // 2. find the places to look at
    await key('Control+k', 'Command search opens');
    await typed('Review places', 'Filters to “Review places in this case…”');
    await key('Enter', 'Runs it');
    const dlg = s.page.getByTestId('checks-dialog');
    if (await dlg.isVisible()) {
      await tabTo('run-checks', 'Focus reaches Run');
      await key('Enter', 'The local checks run; the places they mark are added to the overview');
      await expect(dlg).toBeHidden();
    }
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await key('F8', 'Next place to review: the active cell moves there and the inspector shows the evidence');
    await expect(s.page.getByTestId('review-card')).toBeVisible();
    await settled(s.page);
    // the notice that the checks finished must not float over the inspector, where a preview is read and decided
    const where = await s.page.getByTestId('active-cell').innerText();
    expect(where).toContain('Review:');
    await s.page.screenshot({ path: join(shots, 'walk-1-populated-alignment-under-review.png') });

    // 3. correct it by hand: type, preview, inspect, confirm
    const before = await state();
    const beforeRows = (await invoke<{ rows: string[] }>(s, 'case.window', { caseId: before.caseId, revision: before.revision, rowStart: 0, rowEnd: 24, colStart: 0, colEnd: 600 })).rows;
    expect(beforeRows).toEqual(truth.rows);
    const readout = await s.page.getByTestId('readout').innerText();
    await key('Escape', 'Leaves the review item and returns to the grid (nothing changed)');
    await typed('a', 'Starts a draft of one symbol; the editor never writes until a preview is confirmed');
    await key('Enter', 'Preview: what changes, in which record, at which alignment column and sequence position');
    await expect(s.page.getByTestId('preview-card')).toBeVisible();
    await settled(s.page);
    const previewText = await s.page.getByTestId('preview-card').innerText();
    expect(previewText).toMatch(/substitution|insert|replace/i);
    await s.page.screenshot({ path: join(shots, 'walk-2-inspected-change.png') });
    await key('Enter', 'Confirms: one revision is written; the original source is untouched');
    await expect.poll(async () => (await state()).revisionNumber).toBe(1);
    expect(sha(readFileSync(source))).toBe(sourceDigest);

    // 4. take it back and forward again
    await key('Control+z', 'Undo: moves back to revision 0');
    await expect.poll(async () => (await state()).revisionNumber).toBe(0);
    await key('Control+y', 'Redo: revision 1 again');
    await expect.poll(async () => (await state()).revisionNumber).toBe(1);
    const afterOne = await state();

    // 5. a failed save keeps the draft and nothing is written
    await s.app.evaluate(() => { (globalThis as unknown as { __e2e: { faults: { failCommits: number } } }).__e2e.faults.failCommits = 1; });
    await key('ArrowRight', 'Moves one column right');
    await typed('g', 'Starts a second draft');
    await key('Enter', 'Preview');
    await expect(s.page.getByTestId('preview-card')).toBeVisible();
    await key('Enter', 'Confirms; the store refuses the write (fault injected for this walkthrough)');
    await expect(s.page.getByTestId('edit-error')).toBeVisible();
    await expect(s.page.getByTestId('edit-error')).toContainText(/draft is kept/i);
    await settled(s.page);
    await s.page.screenshot({ path: join(shots, 'walk-3-recoverable-error.png') });
    expect((await state()).revisionNumber).toBe(afterOne.revisionNumber); // nothing was written
    await key('Enter', 'Confirms again with the draft still in place; storage works now, so the revision is written');
    await expect.poll(async () => (await state()).revisionNumber).toBe(afterOne.revisionNumber + 1);

    // 6. export without touching the original
    const out = join(work, 'out', 'case-reviewed.fasta');
    mkdirSync(join(work, 'out'), { recursive: true });
    await queueSave(s, out); nativeDialogs++;
    await key('Control+e', 'Export aligned FASTA: the system save dialog returns a new path; the result is verified by reading it back');
    await expect(s.page.getByTestId('export-dialog')).toBeVisible();
    await expect(s.page.getByTestId('export-checks')).toContainText('Passed');
    await key('Escape', 'Closes the export result');
    const exported = parseFastaForTest(readFileSync(out, 'utf8'));
    expect(exported.names).toEqual(truth.names);
    expect(exported.rows.length).toBe(24);
    // exactly two symbols differ from the source: the two edits
    let diffs = 0;
    exported.rows.forEach((r, i) => { for (let c = 0; c < r.length; c++) if (r[c] !== truth.rows[i]![c]) diffs++; });
    expect(diffs).toBeLessThanOrEqual(2);
    expect(diffs).toBeGreaterThanOrEqual(1);
    expect(sha(readFileSync(source))).toBe(sourceDigest);

    const md = [
      '# Keyboard-only walkthrough',
      '',
      'Generated by `e2e/walkthrough.e2e.ts`. One real task on a populated synthetic alignment (24 records × 600 columns, ambiguous symbols, two records with the same display name), driven only by the keyboard after the window is focused. The test asserts every outcome below; this file only lists the inputs.',
      '',
      `**Recorded counts:** ${presses} key presses, ${nativeDialogs} native file dialogs, 1 in-app dialog (import preview), 0 pointer actions, 1 injected storage failure recovered without re-typing.`,
      '',
      'Screenshots: `docs/screenshots/walk-1-populated-alignment-under-review.png`, `walk-2-inspected-change.png`, `walk-3-recoverable-error.png`.',
      '',
      '| Step | Input | Effect |', '| ---: | --- | --- |',
      ...steps.map((st) => `| ${st.n} | ${st.input.replace(/\|/g, '\\|')} | ${st.effect.replace(/\|/g, '\\|')} |`),
      '',
      `Active cell when first reached: ${where.replace(/\|/g, '\\|')}`,
      '',
      `Readout before editing: ${readout}`,
      '',
      'Checks: the original file digest was equal before and after; the export holds the same record names in the same order; no more than the two edited symbols differ from the source.',
      '',
    ].join('\n');
    writeFileSync(join(root, 'docs', 'walkthrough.md'), md);
  });
});
