import { join } from 'node:path';
import { afterAll, describe, it } from 'vitest';
import { syntheticAlignment } from '@seqstudio/test-support';
import type { Session } from '../launch.js';
import { cleanup, invoke, launch, makeWork, queueOpen, writeText } from '../launch.js';
import { record, workingSetMiB } from './measure.js';
import { expect } from '@playwright/test';

const work = makeWork('sstudio-bench-');
let s: Session;
afterAll(async () => { await s?.close(); cleanup(work); });
const painted = () => document.querySelector<HTMLCanvasElement>('canvas[data-layer=text]')!.getContext('2d')!.getImageData(0, 0, 200, 60).data.some((x, i) => i % 4 === 3 && x !== 0);

describe('10,000 rows × 1,500 columns (the shape the earlier study measured in BioEdit)', () => {
  it('opens, shows both ends, and keeps all records', async () => {
    const aln = syntheticAlignment({ rows: 10_000, cols: 1_500, plainNames: true, seed: 5 });
    const path = writeText(join(work, 'in', 'rows.fasta'), aln.fasta);
    s = await launch({ profile: join(work, 'p'), work });
    const idle = await workingSetMiB(s);
    await queueOpen(s, [path]);
    const t0 = performance.now();
    await s.page.getByTestId('empty-open').click();
    await s.page.getByTestId('import-dialog').waitFor({ timeout: 120000 });
    const preview = performance.now() - t0;
    await s.page.getByTestId('alpha-dna').check();
    const t1 = performance.now();
    await s.page.getByTestId('import-confirm').click();
    await s.page.getByTestId('sequence-grid').waitFor({ timeout: 120000 });
    await s.page.waitForFunction(painted, undefined, { polling: 'raf', timeout: 60000 });
    const open = performance.now() - t1;
    const caseId = (await invoke<{ caseId: string }[]>(s, 'cases.list'))[0]!.caseId;
    const sum = await invoke<{ width: number; records: unknown[]; revision: string }>(s, 'cases.open', { caseId });
    expect(sum.records).toHaveLength(10_000);
    expect(sum.width).toBe(1_500);
    const w = await invoke<{ rows: string[] }>(s, 'case.window', { caseId, revision: sum.revision, rowStart: 9_900, rowEnd: 9_901, colStart: 1_400, colEnd: 1_500 });
    expect(w.rows[0]).toBe(aln.rows[9_900]!.slice(1_400, 1_500));
    record('rows-10000x1500', {
      unit: 'ms', fileBytes: aln.fasta.length, records: sum.records.length, width: sum.width,
      selectionToPreview: Math.round(preview), confirmToFirstPaint: Math.round(open), idleWorkingSetMiB: idle, afterWorkingSetMiB: await workingSetMiB(s),
      note: 'Measured for reference only. The earlier study timed BioEdit on a different machine and operating system (EV-26), so no ratio is claimed.',
    });
  });
});
