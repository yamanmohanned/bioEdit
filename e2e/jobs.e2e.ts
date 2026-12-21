/**
 * Long tasks in the real window: progress is shown, Stop ends the task with nothing created, and the program stays usable.
 * The alignment is big enough to run for many seconds in its worker thread, so there is time to press Stop while it works.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeCaseId, cleanup, invoke, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

function rnd(n: number, seed: number): string { let x = seed; let s = ''; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; s += 'ACGT'[(x >> 12) % 4]; } return s; }
const FASTA = Array.from({ length: 9 }, (_, i) => `>long${i + 1}\n${rnd(3300, i + 1)}\n`).join('');

describe('stopping a long alignment', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'long.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('shows progress, Stop ends it, no case is created, and the window answers at once afterwards', async () => {
    const parent = await activeCaseId(s.page);
    const casesBefore = (await invoke<unknown[]>(s, 'cases.list')).length;
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-align').click();
    await s.page.getByTestId('an-engine-centre-star').check();
    await s.page.getByTestId('an-align-run').click();
    // progress appears in the dialog, with a label and a percentage that moves
    const strip = s.page.getByTestId('analysis-dialog').getByTestId('job-strip');
    await expect(strip).toBeVisible();
    await expect(strip.getByTestId('job-label')).toHaveText('Aligning');
    await expect.poll(async () => Number.parseInt((await strip.getByTestId('job-pct').textContent()) ?? '0', 10), { timeout: 30_000 }).toBeGreaterThan(0);
    // the window is not blocked while the worker runs: a key press is answered at once
    const t0 = Date.now();
    await s.page.getByTestId('an-tab-align').focus();
    expect(Date.now() - t0).toBeLessThan(1500);
    await strip.getByTestId('job-stop').click();
    await expect(s.page.getByTestId('an-error')).toContainText('Stopped. Nothing was changed and no case was created.');
    await expect(s.page.getByTestId('job-strip')).toHaveCount(0);
    expect(await activeCaseId(s.page)).toBe(parent);
    expect((await invoke<unknown[]>(s, 'cases.list')).length).toBe(casesBefore);
    // the run button works again
    await expect(s.page.getByTestId('an-align-run')).toBeEnabled();
  });
});
