/** Trimming FASTQ reads in the real window: look at what it does, save a new FASTQ file, open the reads as a case. The opened file is never changed. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, makeWork, launch, queueOpen, queueSave } from './launch.js';
import type { Session } from './launch.js';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
// I = Q40, # = Q2
const FQ = '@r1 first read\nACGTACGTAA\n+\nIIIIIIII##\n@r2\nACGT\n+\nIIII\n@r3\nNNNN\n+\nIIII\n@r4\nAC\n+\n##\n';

describe('FASTQ trimming', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const src = join(work, 'reads.fastq');

  async function openAndFill(): Promise<void> {
    writeFileSync(src, FQ);
    await queueOpen(s, [src]);
    await s.page.getByTestId('open-file').click();
    await expect(s.page.getByTestId('trace-fastq')).toBeVisible();
    await s.page.getByTestId('trim-panel').locator('summary').click();
    await s.page.getByTestId('trim-minlen').fill('3');
    await s.page.getByTestId('trim-maxn-on').check();
  }

  it('shows what trimming would do before anything is written, and the opened file stays as it was', async () => {
    await openAndFill();
    await expect(s.page.getByTestId('trim-save')).toBeDisabled();
    await s.page.getByTestId('trim-preview').click();
    await expect(s.page.getByTestId('trim-summary')).toContainText('Keeps 2 of 4 reads (50.0%)');
    await expect(s.page.getByTestId('trim-summary')).toContainText('2 reads are dropped (1 too short, 1 with too many N)');
    await expect(s.page.getByTestId('trim-compare')).toContainText('Reads');
    await expect(s.page.getByTestId('trim-chart')).toBeVisible();
    await expect(s.page.getByTestId('trim-save')).toBeEnabled();
    expect(sha(readFileSync(src))).toBe(sha(Buffer.from(FQ)));
    // changing a setting makes the result stale: it cannot be saved until it is shown again
    await s.page.getByTestId('trim-cut3').fill('30');
    await expect(s.page.getByTestId('trim-stale')).toBeVisible();
    await expect(s.page.getByTestId('trim-save')).toBeDisabled();
    await expect(s.page.getByTestId('trim-case')).toBeDisabled();
    await s.page.getByTestId('trim-cut3').fill('20');
    await s.page.getByTestId('trim-preview').click();
    await expect(s.page.getByTestId('trim-save')).toBeEnabled();
  });

  it('saves a new FASTQ file with the qualities kept, checked by reading it back', async () => {
    const out = join(work, 'out.fastq');
    await queueSave(s, out);
    await s.page.getByTestId('trim-save').click();
    await expect(s.page.getByTestId('trim-saved')).toContainText('Saved out.fastq: 2 reads');
    await expect(s.page.getByTestId('trim-saved')).toContainText('Passed: The FASTQ file that was read is unchanged');
    expect(readFileSync(out, 'latin1')).toBe('@r1 first read\nACGTACGT\n+\nIIIIIIII\n@r2\nACGT\n+\nIIII\n');
    expect(readFileSync(src, 'latin1')).toBe(FQ);
    // a destination that already exists is refused, and the earlier file is untouched
    await queueSave(s, out);
    await s.page.getByTestId('trim-save').click();
    await expect(s.page.getByTestId('trim-error')).toContainText('already exists');
    expect(readFileSync(out, 'latin1')).toContain('@r1 first read');
  });

  it('a cancelled save writes nothing', async () => {
    const out = join(work, 'cancelled.fastq');
    await queueSave(s, null);
    await s.page.getByTestId('trim-save').click();
    await expect(s.page.getByTestId('trim-preview')).toBeEnabled();
    expect(existsSync(out)).toBe(false);
  });

  it('opens the trimmed reads as a case through the usual import preview', async () => {
    await s.page.getByTestId('trim-case').click();
    await expect(s.page.getByTestId('trace-dialog')).toBeHidden();
    await expect(s.page.getByTestId('import-dialog')).toContainText('reads (trimmed).fasta');
    await expect(s.page.getByTestId('import-dialog')).toContainText('r1 first read [trimmed to bases 1-8 of 10]');
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    expect((await activeRows(s)).map((r) => r.length)).toEqual([8, 4]);
    expect(readFileSync(src, 'latin1')).toBe(FQ);
  });
});
