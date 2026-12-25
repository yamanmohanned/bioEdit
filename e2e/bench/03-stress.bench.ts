import { expect } from '@playwright/test';
import { join } from 'node:path';
import { afterAll, describe, it } from 'vitest';
import { syntheticAlignment } from '@seqstudio/test-support';
import type { Session } from '../launch.js';
import { cleanup, invoke, launch, makeWork, queueOpen, writeText } from '../launch.js';
import { record, workingSetMiB } from './measure.js';

const ROWS = 1000;
const COLS = 50_000;
const work = makeWork('sstudio-bench-');
let s: Session;
afterAll(async () => { await s?.close(); cleanup(work); });
const painted = () => document.querySelector<HTMLCanvasElement>('canvas[data-layer=text]')!.getContext('2d')!.getImageData(0, 0, 200, 60).data.some((x, i) => i % 4 === 3 && x !== 0);

describe(`${ROWS} rows × ${COLS} columns (stress)`, () => {
  it('loads without truncation, reads both ends correctly, and paints the far end', async () => {
    const tg = performance.now();
    const aln = syntheticAlignment({ rows: ROWS, cols: COLS, plainNames: true, seed: 11 });
    const generate = performance.now() - tg;
    const path = writeText(join(work, 'in', 'stress.fasta'), aln.fasta);
    s = await launch({ profile: join(work, 'p'), work });
    const idle = await workingSetMiB(s);
    let peak = idle;
    const sampler = setInterval(() => { void workingSetMiB(s).then((m) => { if (m > peak) peak = m; }).catch(() => undefined); }, 250);
    await queueOpen(s, [path]);
    const t0 = performance.now();
    await s.page.getByTestId('empty-open').click();
    await s.page.getByTestId('import-dialog').waitFor({ timeout: 120000 });
    const preview = performance.now() - t0;
    await s.page.getByTestId('alpha-dna').check();
    const t1 = performance.now();
    await s.page.getByTestId('import-confirm').click();
    await s.page.getByTestId('sequence-grid').waitFor({ timeout: 300000 });
    await s.page.waitForFunction(painted, undefined, { polling: 'raf', timeout: 60000 });
    const open = performance.now() - t1;

    // nothing was cut: counts, and rows compared with the generator's rows at both ends and in the middle
    const list = await invoke<{ caseId: string }[]>(s, 'cases.list');
    const caseId = list[0]!.caseId;
    const sum = await invoke<{ width: number; records: unknown[]; revision: string }>(s, 'cases.open', { caseId });
    expect(sum.width).toBe(COLS);
    expect(sum.records).toHaveLength(ROWS);
    let checked = 0;
    for (const row of [0, 499, 999]) {
      for (const [a, b] of [[0, 64], [24968, 25032], [COLS - 64, COLS]] as const) {
        const w = await invoke<{ rows: string[] }>(s, 'case.window', { caseId, revision: sum.revision, rowStart: row, rowEnd: row + 1, colStart: a, colEnd: b });
        expect(w.rows[0]).toBe(aln.rows[row]!.slice(a, b));
        checked++;
      }
    }

    // the far end is reachable and drawn: Go to the last column and read the cell back
    await s.page.keyboard.press('Control+g');
    await s.page.getByTestId('goto-alignment').check();
    await s.page.getByTestId('goto-value').fill(String(COLS));
    const t2 = performance.now();
    await s.page.getByTestId('goto-go').click();
    await expect(s.page.getByTestId('readout')).toContainText(`Alignment ${COLS}`);
    await s.page.waitForFunction(painted, undefined, { polling: 'raf', timeout: 60000 });
    const farMove = performance.now() - t2;
    const sym = aln.rows[0]![COLS - 1]!;
    if (sym !== '-') {
      const seqPos = aln.rows[0]!.slice(0, COLS).replace(/-/g, '').length;
      await expect(s.page.getByTestId('readout')).toHaveText(`Alignment ${COLS} · Sequence ${seqPos} · ${sym}`);
    }
    clearInterval(sampler);
    record('stress-1000x50000', {
      unit: 'ms', fileBytes: aln.fasta.length, generatorMs: Math.round(generate),
      selectionToPreview: Math.round(preview), confirmToFirstPaint: Math.round(open), goToLastColumnToPaint: Math.round(farMove),
      idleWorkingSetMiB: idle, peakSampledWorkingSetMiB: peak, afterWorkingSetMiB: await workingSetMiB(s),
      comparisons: { windowsComparedWithGenerator: checked, rows: [0, 499, 999] }, width: sum.width, records: sum.records.length,
      note: 'Working set is the sum over all program processes, sampled every 250 ms; Linux gives no true peak. No cancel control exists for reading a file in this release (known limit); the parsing worker itself can be cancelled and is tested.',
    });
  });
});
