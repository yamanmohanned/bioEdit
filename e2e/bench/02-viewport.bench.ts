import { expect } from '@playwright/test';
import { join } from 'node:path';
import { afterAll, describe, it } from 'vitest';
import { syntheticAlignment } from '@seqstudio/test-support';
import type { Session } from '../launch.js';
import { cleanup, launch, makeWork, queueOpen, writeText } from '../launch.js';
import { record, stats, workingSetMiB } from './measure.js';

const ROWS = 100;
const COLS = 10_000;
const work = makeWork('sstudio-bench-');
let truthRows: string[] = [];
let s: Session;
afterAll(async () => { await s?.close(); cleanup(work); });

/** True once the text layer has painted something that is not background. */
const painted = () => document.querySelector<HTMLCanvasElement>('canvas[data-layer=text]')!.getContext('2d')!.getImageData(0, 0, 200, 60).data.some((x, i) => i % 4 === 3 && x !== 0);

describe(`${ROWS} rows × ${COLS} columns`, () => {
  it('first usable viewport after file selection, 5 runs with a new profile each', async () => {
    const aln = syntheticAlignment({ rows: ROWS, cols: COLS, plainNames: true, seed: 7 });
    truthRows = aln.rows;
    const path = writeText(join(work, 'in', 'big.fasta'), aln.fasta);
    const previews: number[] = [];
    const opens: number[] = [];
    const totals: number[] = [];
    let idle = 0;
    let after = 0;
    for (let i = 0; i < 5; i++) {
      await s?.close();
      s = await launch({ profile: join(work, `p${i}`), work });
      idle = await workingSetMiB(s);
      await queueOpen(s, [path]);
      const t0 = performance.now();
      await s.page.getByTestId('empty-open').click(); // the system dialog returns the file here
      await s.page.getByTestId('import-dialog').waitFor();
      const preview = performance.now() - t0; // read, parse, validate, describe
      await s.page.getByTestId('alpha-dna').check();
      const t1 = performance.now();
      await s.page.getByTestId('import-confirm').click();
      await s.page.getByTestId('sequence-grid').waitFor();
      await s.page.waitForFunction(painted, undefined, { polling: 'raf' });
      const open = performance.now() - t1; // store, first window, first paint
      previews.push(Math.round(preview)); opens.push(Math.round(open)); totals.push(Math.round(preview + open));
      after = await workingSetMiB(s);
    }
    record('viewport-100x10000', {
      unit: 'ms', fileBytes: aln.fasta.length, runs: 5,
      selectionToPreview: { values: previews, ...stats(previews) }, confirmToFirstPaint: { values: opens, ...stats(opens) },
      selectionToUsableViewportExcludingPersonTime: { values: totals, ...stats(totals) },
      idleWorkingSetMiB: idle, workingSetMiB: after,
      note: 'The time the person spends choosing the alphabet in the dialog is excluded. Each run is a new program start with a new profile.',
    });
  });

  it('key to next paint over more than 100 interactions', async () => {
    // an event listener in the page notes when a key went down and when the frame after the update began
    await s.page.evaluate(() => {
      const w = window as unknown as { __kp: number[] };
      w.__kp = [];
      window.addEventListener('keydown', () => {
        const t = performance.now();
        requestAnimationFrame(() => requestAnimationFrame(() => w.__kp.push(performance.now() - t)));
      }, true);
    });
    await s.page.getByTestId('sequence-grid').focus();
    // the floor of this method: a key that changes nothing still waits for two animation frames
    let sent = 0;
    for (let i = 0; i < 100; i++) {
      await s.page.keyboard.press('Shift');
      sent++;
      await s.page.waitForFunction((c) => (window as unknown as { __kp: number[] }).__kp.length >= c, sent);
    }
    const floor = (await s.page.evaluate(() => (window as unknown as { __kp: number[] }).__kp)).slice(0, sent);
    const plan: [string, number][] = [['ArrowRight', 220], ['ArrowDown', 60], ['ArrowLeft', 60], ['ArrowUp', 60]];
    const paintCost: number[] = [];
    for (const [k, n] of plan) {
      for (let i = 0; i < n; i++) {
        await s.page.keyboard.press(k);
        sent++;
        await s.page.waitForFunction((c) => (window as unknown as { __kp: number[] }).__kp.length >= c, sent);
        paintCost.push(await s.page.evaluate(() => (window as unknown as { __lastPaintMs: number }).__lastPaintMs));
      }
    }
    const values = (await s.page.evaluate(() => (window as unknown as { __kp: number[] }).__kp)).slice(floor.length);
    const st = stats(values.map((x) => Math.round(x * 10) / 10));
    const col = await s.page.getByTestId('readout').innerText();
    const r1 = (x: number) => Math.round(x * 10) / 10;
    record('key-to-paint-100x10000', { unit: 'ms', interactions: values.length, ...st, noChangeFloor: { values: floor.map(r1), ...stats(floor.map(r1)) }, appDrawTime: { ...stats(paintCost.map(r1)), note: 'time the editor itself spent drawing the frame, from its own counter' }, rawValues: values.map((x) => Math.round(x * 10) / 10), finalReadout: col, note: 'Measured inside the page from the key event to the start of the second animation frame after it; it excludes display scan-out. The 220 ArrowRight presses cross the right edge of the viewport and scroll.' });
    expect(values.length).toBeGreaterThanOrEqual(100);
  });
});

describe('review 20 prepared locations', () => {
  it('each next-location action is one shortcut from the focused editor; the cell reached is a marked one', async () => {
    await s.page.keyboard.press('Control+k');
    await s.page.keyboard.type('Review places');
    await s.page.keyboard.press('Enter');
    const dlg = s.page.getByTestId('checks-dialog');
    const t0 = performance.now();
    await expect(dlg).toBeVisible();
    await s.page.getByTestId('run-checks').click();
    await expect(dlg).toBeHidden();
    await expect(s.page.getByTestId('next-review')).toContainText(/Review · \d+/, { timeout: 60000 }); // the pending count appears when the checks are done
    const checkMs = performance.now() - t0;
    await s.page.getByTestId('sequence-grid').focus();
    const steps: number[] = [];
    const seen = new Set<string>();
    let wrong = 0;
    let reopenings = 0;
    for (let i = 0; i < 20; i++) {
      const t = performance.now();
      await s.page.keyboard.press('F8'); // one shortcut per location
      await expect(s.page.getByTestId('active-cell')).toContainText('Review:');
      steps.push(performance.now() - t);
      const text = await s.page.getByTestId('active-cell').innerText();
      const m = /Record (\d+) of \d+, .*Alignment (\d+) · /.exec(text);
      if (!m) { wrong++; continue; }
      const row = Number(m[1]) - 1;
      const col = Number(m[2]) - 1;
      const ch = truthRows[row]?.[col] ?? '';
      if (!/[A-Za-z]/.test(ch) || 'ACGT'.includes(ch.toUpperCase())) wrong++;
      seen.add(`${row}:${col}`);
      if (await s.page.getByTestId('import-dialog').count() && await s.page.getByTestId('import-dialog').isVisible()) reopenings++;
    }
    record('review-20-locations', {
      unit: 'ms', shortcutsPerLocation: 1, locationsVisited: 20, distinctLocations: seen.size, wrongPositionDecisions: wrong, dialogReopenings: reopenings,
      checkRunMs: Math.round(checkMs), perStepMs: stats(steps.map((x) => Math.round(x))),
      note: 'A step is the F8 press until the active cell announces a review place. Wrong position = the cell reached holds no ambiguous symbol in the generator\'s own rows.',
    });
    expect(wrong).toBe(0);
    expect(seen.size).toBe(20);
  });
});
