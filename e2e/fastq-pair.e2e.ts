/** Paired FASTQ files in the real window: choose the second file, see what trimming does to the pair, save two files that are read back, and have files that do not fit refused. */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, launch, makeWork, queueOpen, queueSave } from './launch.js';
import type { Session } from './launch.js';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const R1 = '@p1/1\nACGTACGTAA\n+\nIIII5555##\n@p2/1\nACGT\n+\nIIII\n@p3/1\nTTGCATTGCA\n+\nIIIIIIIIII\n@p4/1\nGGGG\n+\n####\n';
const R2 = '@p1/2\nTTTTACGTAC\n+\nIIIIIIII55\n@p2/2\nACGTAC\n+\nIIIII#\n@p3/2\nCC\n+\nII\n@p4/2\nAAAA\n+\nIIII\n';

describe('paired FASTQ files', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const a = join(work, 'x_R1.fastq'), b = join(work, 'x_R2.fastq.gz');

  it('trims the pair together, says which pairs are lost and why, and saves two files that stay in step', async () => {
    writeFileSync(a, R1);
    writeFileSync(b, gzipSync(Buffer.from(R2, 'latin1')));
    await queueOpen(s, [a, b]);
    await s.page.getByTestId('open-file').click();
    await expect(s.page.getByTestId('trace-dialog')).toContainText('(1 of 2)');
    await s.page.getByTestId('trim-panel').locator('summary').click();
    await s.page.getByTestId('trim-minlen').fill('3');
    await s.page.getByTestId('trim-mate').selectOption({ label: 'x_R2.fastq.gz' });
    await expect(s.page.getByTestId('trim-save')).toBeDisabled();
    await s.page.getByTestId('trim-preview').click();
    await expect(s.page.getByTestId('pair-summary')).toContainText('Keeps 2 of 4 pairs (50.0%)');
    await expect(s.page.getByTestId('pair-summary')).toContainText('1 because only the first read is dropped, 1 because only the second read is dropped, 0 because both are');
    await expect(s.page.getByTestId('pair-summary')).toContainText('by "/1" and "/2" at the end of the names');
    await expect(s.page.getByTestId('pair-first-summary')).toContainText('and 1 more because their mate was dropped');
    await expect(s.page.getByTestId('pair-second-changes')).toContainText('Dropped: its mate was dropped');
    await expect(s.page.getByTestId('trim-case')).toBeDisabled();
    await expect(s.page.getByTestId('trim-save')).toBeEnabled();
    // changing a setting makes the result stale
    await s.page.getByTestId('trim-minlen').fill('4');
    await expect(s.page.getByTestId('trim-stale')).toBeVisible();
    await expect(s.page.getByTestId('trim-save')).toBeDisabled();
    await s.page.getByTestId('trim-minlen').fill('3');
    await s.page.getByTestId('trim-preview').click();
    await expect(s.page.getByTestId('trim-save')).toBeEnabled();
    const o1 = join(work, 'o_R1.fastq'), o2 = join(work, 'o_R2.fastq.gz');
    await queueSave(s, o1);
    await queueSave(s, o2);
    await s.page.getByTestId('trim-save').click();
    await expect(s.page.getByTestId('pair-saved')).toContainText('Saved o_R1.fastq and o_R2.fastq.gz: 2 pairs.');
    await expect(s.page.getByTestId('pair-saved')).toContainText('Passed: The two written files are a pair');
    await expect(s.page.getByTestId('pair-saved')).toContainText('Passed: The two FASTQ files that were read are unchanged');
    expect(readFileSync(o1, 'latin1')).toBe('@p1/1\nACGTACGTAA\n+\nIIII5555##\n@p2/1\nACGT\n+\nIIII\n'.replace('ACGTACGTAA', 'ACGTACGT').replace('IIII5555##', 'IIII5555'));
    expect(gunzipSync(readFileSync(o2)).toString('latin1')).toBe('@p1/2\nTTTTACGTAC\n+\nIIIIIIII55\n@p2/2\nACGTA\n+\nIIIII\n');
    expect(readFileSync(a, 'latin1')).toBe(R1);
    expect(sha(readFileSync(b))).toBe(sha(gzipSync(Buffer.from(R2, 'latin1'))));
  });

  it('a pair that is not a pair is refused with the read where it stops, and nothing is written', async () => {
    const swapped = join(work, 'y_R2.fastq');
    writeFileSync(swapped, '@p2/2\nACGTAC\n+\nIIIII#\n@p1/2\nTTTTACGTAC\n+\nIIIIIIII55\n@p3/2\nCC\n+\nII\n@p4/2\nAAAA\n+\nIIII\n');
    await s.page.getByTestId('trace-close').click();
    await queueOpen(s, [a, swapped]);
    await s.page.getByTestId('open-file').click();
    await s.page.getByTestId('trim-panel').locator('summary').click();
    await s.page.getByTestId('trim-mate').selectOption({ label: 'y_R2.fastq' });
    await s.page.getByTestId('trim-preview').click();
    await expect(s.page.getByTestId('trim-error')).toContainText('These two files are not a pair');
    await expect(s.page.getByTestId('trim-error')).toContainText('Read 1 is "p1/1" in the first file and "p2/2" in the second');
    await expect(s.page.getByTestId('trim-save')).toBeDisabled();
    expect(readFileSync(swapped, 'latin1')).toContain('@p2/2');
  });
});
