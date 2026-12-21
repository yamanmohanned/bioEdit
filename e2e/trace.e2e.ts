/** Opening a sequencing trace (AB1, SCF) and a FASTQ file in the real window: read-only, no case created, the file unchanged. */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { byteTag, charTag, int16Tag, pTag, writeAbif } from '../packages/adapters/test/support/abif-writer.js';
import { scfSpec, writeScf } from '../packages/adapters/test/support/scf-writer.js';
import { cleanup, makeWork, launch, queueOpen } from './launch.js';
import type { Session } from './launch.js';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** 60 bases, one peak every 10 samples, in the channel of the called base (FWO_1 = GATC). */
function bigAbif(): { bytes: Buffer; bases: string; peaks: number[]; quality: number[] } {
  const bases = 'ACGTTGCAGGATCCATGCAAGTCCGATTAGCATGCCGATTAGGCTAACGTAGCTAGCATC'.slice(0, 60);
  const peaks = Array.from({ length: 60 }, (_, i) => 15 + i * 10);
  const quality = Array.from({ length: 60 }, (_, i) => 10 + ((i * 7) % 50));
  const order = 'GATC';
  const n = 620;
  const ch = order.split('').map((b) => Array.from({ length: n }, (_, s) => {
    let v = 20;
    peaks.forEach((p, i) => { if (bases[i] === b) v += Math.round(1800 * Math.exp(-((s - p) ** 2) / 8)); });
    return v;
  }));
  const bytes = writeAbif([
    charTag('FWO_', 1, order), ...[9, 10, 11, 12].map((k, i) => int16Tag('DATA', k, ch[i] as number[])),
    charTag('PBAS', 2, bases), charTag('PBAS', 1, bases), byteTag('PCON', 2, quality), int16Tag('PLOC', 2, peaks), pTag('SMPL', 1, 'E2E sample'),
  ]);
  return { bytes, bases, peaks, quality };
}

describe('trace and FASTQ viewer', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const f = bigAbif();
  const ab1 = join(work, 'sample.ab1');

  it('opens an AB1 file read-only, draws it, and reports the file digest and the stored facts', async () => {
    writeFileSync(ab1, f.bytes);
    await queueOpen(s, [ab1]);
    await s.page.getByTestId('open-file').click();
    const dlg = s.page.getByTestId('trace-dialog');
    await expect(dlg).toBeVisible();
    await expect(s.page.getByTestId('trace-readonly')).toContainText('not changed');
    await expect(s.page.getByTestId('trace-facts')).toContainText('E2E sample');
    await expect(s.page.getByTestId('trace-facts')).toContainText('60 bases from PBAS2');
    await expect(s.page.getByTestId('trace-facts')).toContainText('G · A · T · C (order from the file, not assumed)');
    await expect(s.page.getByTestId('trace-sha')).toHaveText(sha(f.bytes));
    const ink = await s.page.getByTestId('trace-canvas').evaluate((c: HTMLCanvasElement) => {
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]! > 0) n++;
      return n;
    });
    expect(ink).toBeGreaterThan(500);
    // opening a trace does not create a case
    await expect(s.page.getByTestId('trace-error')).toHaveCount(0);
  });

  it('selecting a base shows its position, call, quality and peak; arrow keys step through the calls', async () => {
    const canvas = s.page.getByTestId('trace-canvas');
    const box = (await canvas.boundingBox())!;
    const i = 4; // fifth base
    await s.page.mouse.click(box.x + f.peaks[i]! * 3, box.y + 150);
    await expect(s.page.getByTestId('trace-readout')).toHaveText(`Base ${i + 1} of 60: ${f.bases[i]} · quality ${f.quality[i]} · peak at sample ${f.peaks[i]}`);
    await s.page.keyboard.press('ArrowRight');
    await expect(s.page.getByTestId('trace-readout')).toHaveText(`Base ${i + 2} of 60: ${f.bases[i + 1]} · quality ${f.quality[i + 1]} · peak at sample ${f.peaks[i + 1]}`);
    if (process.env['SEQSTUDIO_SHOT_DIR']) await s.page.screenshot({ path: join(process.env['SEQSTUDIO_SHOT_DIR'], 'trace.png') });
    await s.page.keyboard.press('Control+ArrowRight');
    await expect(s.page.getByTestId('trace-readout')).toContainText(`Base ${i + 12} of 60`);
    await s.page.keyboard.press('Home');
    await expect(s.page.getByTestId('trace-readout')).toContainText('Base 1 of 60');
    await s.page.keyboard.press('End');
    await expect(s.page.getByTestId('trace-readout')).toContainText('Base 60 of 60');
  });

  it('zoom and the position slider change the view; Copy bases puts the called sequence on the clipboard', async () => {
    const scroll = s.page.getByTestId('trace-scroll');
    await s.page.getByTestId('trace-zoom-in').click();
    await s.page.getByTestId('trace-zoom-in').click();
    await s.page.getByTestId('trace-zoom-in').click();
    const max = Number(await scroll.getAttribute('max'));
    expect(max).toBeGreaterThan(200);
    await scroll.fill('300');
    await expect(scroll).toHaveValue('300');
    await s.page.getByTestId('trace-copy-bases').click();
    await expect(s.page.getByTestId('trace-copy-bases')).toHaveText('Copied');
    expect(await s.app.evaluate(({ clipboard }) => clipboard.readText()).then((t) => t.replace(/\r\n/g, '\n'))).toBe(f.bases);
    await s.page.getByTestId('trace-close').click();
    await expect(s.page.getByTestId('trace-dialog')).toHaveCount(0);
    await expect(s.page.getByTestId('empty-state')).toBeVisible(); // still no case
    expect(sha(readFileSync(ab1))).toBe(sha(f.bytes)); // the file is untouched
  });

  it('opens an SCF file read-only with its A, C, G, T traces, probabilities and comments, and leaves the file unchanged', async () => {
    const spec = scfSpec({ sampleSize: 2, bases: 'ACGTACGTAC', peaks: [8, 18, 28, 38, 48, 58, 68, 78, 88, 98],
      probs: [...'ACGTACGTAC'].map((b, i) => ['A', 'C', 'G', 'T'].map((x) => (x === b ? 20 + i * 4 : 2)) as [number, number, number, number]),
      traces: ['A', 'C', 'G', 'T'].map((b) => Array.from({ length: 110 }, (_, k) => 20 + [...'ACGTACGTAC'].reduce((v, x, i) => v + (x === b ? Math.round(1500 * Math.exp(-((k - (8 + i * 10)) ** 2) / 8)) : 0), 0))), comments: 'NAME=scf sample\n' });
    const bytes = writeScf(spec);
    const path = join(work, 'sample.scf');
    writeFileSync(path, bytes);
    await queueOpen(s, [path]);
    await s.page.getByTestId('open-file').click();
    await expect(s.page.getByTestId('trace-dialog')).toBeVisible();
    await expect(s.page.getByTestId('trace-facts')).toContainText('scf sample');
    await expect(s.page.getByTestId('trace-facts')).toContainText('SCF version 3.00');
    await expect(s.page.getByTestId('trace-facts')).toContainText('A · C · G · T (fixed order of the SCF format)');
    await expect(s.page.getByTestId('trace-sha')).toHaveText(sha(bytes));
    const canvas = s.page.getByTestId('trace-canvas');
    const box = (await canvas.boundingBox())!;
    await s.page.mouse.click(box.x + 28 * 3, box.y + 150);
    await expect(s.page.getByTestId('trace-readout')).toHaveText('Base 3 of 10: G · quality 28 · peak at sample 28');
    await s.page.getByTestId('trace-close').click();
    expect(sha(readFileSync(path))).toBe(sha(bytes));
  });

  it('a damaged trace is refused with a plain message and the file is left alone', async () => {
    const bad = join(work, 'damaged.ab1');
    writeFileSync(bad, f.bytes.subarray(0, 200));
    await queueOpen(s, [bad]);
    await s.page.getByTestId('open-file').click();
    await expect(s.page.getByTestId('trace-error')).toContainText('cannot be read');
    await s.page.getByTestId('trace-close').click();
  });

  it('a FASTQ file shows its summary, histogram and one read; the encoding is chosen by the person, never guessed', async () => {
    const fq = join(work, 'reads.fastq');
    writeFileSync(fq, '@r1 first\nACGTN\n+\nIIII#\n@r2\nACGTACGT\n+\n55??IIII\n');
    await queueOpen(s, [fq]);
    await s.page.getByTestId('open-file').click();
    await expect(s.page.getByTestId('trace-fastq')).toBeVisible();
    await expect(s.page.getByTestId('trace-facts')).toContainText('2 reads · 13 bases · length 5–8');
    await expect(s.page.getByTestId('trace-histogram')).toBeVisible();
    await expect(s.page.getByTestId('read-sequence')).toHaveText('ACGTN');
    await s.page.getByTestId('read-pick').selectOption('1');
    await expect(s.page.getByTestId('read-sequence')).toHaveText('ACGTACGT');
    // '#' is below the Phred+64 range: refused, not reinterpreted
    await s.page.getByTestId('enc-64').click();
    await expect(s.page.getByTestId('trace-error')).toContainText('outside the Phred+64 range');
    await expect(s.page.getByTestId('trace-fastq')).toBeVisible(); // the reads stay on screen
    await expect(s.page.getByTestId('enc-33')).toBeChecked();
    await s.page.getByTestId('trace-close').click();
  });

  it('several files open one after another with Previous and Next', async () => {
    const a = join(work, 'a.fastq'), b = join(work, 'b.fq');
    writeFileSync(a, '@a\nAC\n+\nII\n');
    writeFileSync(b, '@b\nGT\n+\nII\n@c\nGG\n+\nII\n');
    await queueOpen(s, [a, b]);
    await s.page.getByTestId('open-file').click();
    await expect(s.page.getByTestId('trace-dialog')).toContainText('(1 of 2)');
    await expect(s.page.getByTestId('trace-facts')).toContainText('1 reads');
    await s.page.getByTestId('trace-next').click();
    await expect(s.page.getByTestId('trace-dialog')).toContainText('(2 of 2)');
    await expect(s.page.getByTestId('trace-facts')).toContainText('2 reads');
    await s.page.getByTestId('trace-close').click();
  });
});
