/** Clustal, PHYLIP and Stockholm files opened in the real window: named in the dialog, opened as alignments, source untouched. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, launch, makeWork, queueOpen, writeText } from './launch.js';
import type { Session } from './launch.js';

describe('alignment files from other programs', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('opens a Clustal file as an alignment and leaves the file unchanged', async () => {
    const text = 'CLUSTAL W (1.81) multiple sequence alignment\n\n\nseqA   ACGT-A 5\nseqB   ACGTTA 6\n       **** *\n\nseqA   GG 7\nseqB   GG 8\n       **\n';
    const path = writeText(join(work, 'in', 'x.aln'), text);
    await queueOpen(s, [path]);
    await s.page.getByTestId('open-file').click();
    await expect(s.page.getByTestId('import-dialog')).toContainText('Clustal alignment');
    await expect(s.page.getByTestId('import-dialog')).toContainText('2 records');
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await s.page.getByTestId('sequence-grid').waitFor();
    expect(await activeRows(s)).toEqual(['ACGT-AGG', 'ACGTTAGG']);
    expect(readFileSync(path, 'utf8')).toBe(text);
  });

  it('refuses a damaged PHYLIP file with a reason, and creates nothing', async () => {
    const path = writeText(join(work, 'in', 'bad.phy'), ' 2 8\nhuman  ACGT\nmouse  ACGA\n\nTTAC\n');
    await queueOpen(s, [path]);
    await s.page.getByTestId('open-file').click();
    await expect(s.page.getByTestId('import-issues')).toContainText('do not match the counts');
    await expect(s.page.getByTestId('import-confirm')).toBeDisabled();
    await s.page.keyboard.press('Escape');
  });

  it('opens a Stockholm alignment and reports the annotation it ignored', async () => {
    const path = writeText(join(work, 'in', 'y.sto'), '# STOCKHOLM 1.0\n#=GF ID test\nseq1  ACGU-\nseq2  ACGUA\n//\n');
    await queueOpen(s, [path]);
    await s.page.getByTestId('open-file').click();
    await expect(s.page.getByTestId('import-dialog')).toContainText('Stockholm alignment');
    await expect(s.page.getByTestId('import-issues')).toContainText('annotation or comment line');
    await s.page.keyboard.press('Escape');
  });
});
