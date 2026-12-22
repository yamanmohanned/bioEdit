/** Compressed FASTQ in the real window: a .fastq.gz opens like the plain file, trimmed reads are saved compressed and checked, a damaged file is refused. */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, launch, makeWork, queueOpen, queueSave } from './launch.js';
import type { Session } from './launch.js';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const FQ = '@r1 first read\nACGTACGTAA\n+\nIIIIIIII##\n@r2\nACGT\n+\nIIII\n@r3\nAC\n+\n##\n';

describe('compressed FASTQ', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const gz = join(work, 'reads.fastq.gz');

  it('opens a .fastq.gz like the plain file and says that it is compressed', async () => {
    writeFileSync(gz, gzipSync(Buffer.from(FQ, 'latin1')));
    await queueOpen(s, [gz]);
    await s.page.getByTestId('open-file').click();
    await expect(s.page.getByTestId('trace-fastq')).toBeVisible();
    await expect(s.page.getByTestId('trace-fastq')).toContainText('compressed');
    await expect(s.page.getByTestId('trace-fastq')).toContainText('3 reads');
    await expect(s.page.getByTestId('trace-sha')).toHaveText(sha(readFileSync(gz)));
  });

  it('saves the trimmed reads to a name ending in .gz, compressed, and checks them by expanding the file', async () => {
    await s.page.getByTestId('trim-panel').locator('summary').click();
    await s.page.getByTestId('trim-minlen').fill('3');
    await s.page.getByTestId('trim-preview').click();
    await expect(s.page.getByTestId('trim-summary')).toContainText('Keeps 2 of 3 reads');
    const out = join(work, 'trimmed.fastq.gz');
    await queueSave(s, out);
    await s.page.getByTestId('trim-save').click();
    await expect(s.page.getByTestId('trim-saved')).toContainText('Saved trimmed.fastq.gz: 2 reads');
    await expect(s.page.getByTestId('trim-saved')).toContainText('Passed: The compressed file expands to the FASTQ text that was meant');
    expect(gunzipSync(readFileSync(out)).toString('latin1')).toBe('@r1 first read\nACGTACGT\n+\nIIIIIIII\n@r2\nACGT\n+\nIIII\n');
    expect(sha(readFileSync(gz))).toBe(sha(gzipSync(Buffer.from(FQ, 'latin1'))));
  });

  it('refuses a truncated compressed file and says why, and the file stays as it was', async () => {
    await s.page.getByTestId('trace-close').click();
    await expect(s.page.getByTestId('trace-dialog')).toHaveCount(0);
    const bad = join(work, 'cut.fastq.gz');
    const good = gzipSync(Buffer.from(FQ, 'latin1'));
    writeFileSync(bad, good.subarray(0, good.length - 7));
    await queueOpen(s, [bad]);
    await s.page.getByTestId('open-file').click();
    await expect(s.page.getByTestId('trace-error')).toContainText('ends too early');
    expect(readFileSync(bad).length).toBe(good.length - 7);
  });
});
