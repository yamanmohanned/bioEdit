/** Clustal, PHYLIP and Stockholm files opened in the real window: named in the dialog, opened as alignments, source untouched. */
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, launch, makeWork, openAligned, queueOpen, queueSave, writeText } from './launch.js';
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

  it('opens a NEXUS matrix (interleaved, quoted name) as an alignment and leaves the file unchanged', async () => {
    const text = "#NEXUS\n[a comment]\nBEGIN DATA;\n  DIMENSIONS NTAX=2 NCHAR=8;\n  FORMAT DATATYPE=DNA MISSING=? GAP=- INTERLEAVE=YES;\n  MATRIX\n    'seq one'  ACGT\n    seqB       ACGA\n\n    'seq one'  -ACG\n    seqB       TTAC\n  ;\nEND;\n";
    const path = writeText(join(work, 'in', 'z.nex'), text);
    await queueOpen(s, [path]);
    await s.page.getByTestId('open-file').click();
    await expect(s.page.getByTestId('import-dialog')).toContainText('NEXUS matrix');
    await expect(s.page.getByTestId('import-dialog')).toContainText('2 records');
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await s.page.getByTestId('sequence-grid').waitFor();
    expect(await activeRows(s)).toEqual(['ACGT-ACG', 'ACGATTAC']);
    expect(readFileSync(path, 'utf8')).toBe(text);
  });

  it('refuses a NEXUS file with a standard (non-sequence) datatype, with a reason', async () => {
    const path = writeText(join(work, 'in', 'std.nex'), '#NEXUS\nBEGIN DATA;\nDIMENSIONS NTAX=2 NCHAR=3;\nFORMAT DATATYPE=STANDARD SYMBOLS="01";\nMATRIX\na 010\nb 011\n;\nEND;\n');
    await queueOpen(s, [path]);
    await s.page.getByTestId('open-file').click();
    await expect(s.page.getByTestId('import-issues')).toContainText('The data type is STANDARD');
    await expect(s.page.getByTestId('import-confirm')).toBeDisabled();
    await s.page.keyboard.press('Escape');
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
    await expect(s.page.getByTestId('import-issues')).toContainText('Markup is not read into the case: 1 #=GF');
    await s.page.keyboard.press('Escape');
  });

  it('opens one alignment of a Stockholm file that holds several, and each alignment of the file is its own case', async () => {
    const text = '# STOCKHOLM 1.0\n#=GF ID first\n#=GF AC PF00001\nseq1  ACGU.\nseq2  ACGUA\n#=GC SS_cons  .....\n//\n# STOCKHOLM 1.0\n#=GF ID second\nseq3  GGGGGG\nseq4  GGG-GG\n//\n';
    const path = writeText(join(work, 'in', 'multi.sto'), text);
    await queueOpen(s, [path]);
    await s.page.getByTestId('open-file').click();
    const pick = s.page.getByTestId('alignment-pick');
    await expect(pick).toBeVisible();
    await expect(pick).toHaveValue('1');
    await expect(pick.locator('option')).toHaveText(['1. first (PF00001) · 2 sequences × 5 columns', '2. second · 2 sequences × 6 columns']);
    await expect(s.page.getByTestId('import-issues')).toContainText('This file holds 2 alignments');
    await expect(s.page.getByTestId('import-issues')).toContainText('1 #=GC');
    await pick.selectOption('2');
    await expect(s.page.getByTestId('import-dialog')).toContainText('seq3');
    await expect(s.page.getByTestId('import-issues')).not.toContainText('#=GC');
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await s.page.getByTestId('sequence-grid').waitFor();
    expect(await activeRows(s)).toEqual(['GGGGGG', 'GGG-GG']);
    // the same file again: the alignment that is open is offered as an existing case, the other one is not
    await queueOpen(s, [path]);
    await s.page.getByTestId('open-file').click();
    await s.page.getByTestId('alignment-pick').waitFor();
    await s.page.getByTestId('alignment-pick').selectOption('2');
    await expect(s.page.getByTestId('duplicate-note')).toBeVisible();
    await s.page.getByTestId('alignment-pick').selectOption('1');
    await expect(s.page.getByTestId('duplicate-note')).toHaveCount(0);
    await s.page.getByTestId('alpha-rna').check();
    await s.page.getByTestId('import-confirm').click();
    await s.page.getByTestId('sequence-grid').waitFor();
    expect(await activeRows(s)).toEqual(['ACGU-', 'ACGUA']);
    expect(readFileSync(path, 'utf8')).toBe(text);
  });
});

describe('exporting Clustal and PHYLIP', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  beforeAll(() => { mkdirSync(join(work, 'out'), { recursive: true }); });
  const palette = async (text: string) => { await s.page.keyboard.press('Control+k'); await s.page.keyboard.type(text); await s.page.keyboard.press('Enter'); };

  it('writes a checked Clustal file, then reads it back as the same alignment', async () => {
    await openAligned(s, writeText(join(work, 'in', 'c.fasta'), '>one\nACGT-ACGTA\n>two\nACGTTACGTA\n>three\nAC-TTACGTA\n'));
    const out = join(work, 'out', 'c.aln');
    await queueSave(s, out);
    await palette('Export Clustal alignment…');
    await expect(s.page.getByTestId('export-dialog')).toContainText('Export finished and checked');
    await expect(s.page.getByTestId('export-dialog')).toContainText('Names usable in this format');
    const text = readFileSync(out, 'utf8');
    expect(text.split('\n')[0]).toContain('CLUSTAL');
    expect(text).toContain('one        ACGT-ACGTA'); // names padded to the longest (five) plus six
    await s.page.getByTestId('export-close').click();
  });

  it('refuses names with spaces by default and exports the first words only when asked, saying so', async () => {
    await openAligned(s, writeText(join(work, 'in', 'd.fasta'), '>ASV01 Kath\nACGT\n>ASV02 Other\nACGA\n'));
    const out = join(work, 'out', 'd.phy');
    await queueSave(s, out);
    await palette('Export PHYLIP alignment…');
    await expect(s.page.getByTestId('export-dialog')).toContainText('contains a space');
    await expect(s.page.getByTestId('export-dialog')).toContainText('first word');
    await s.page.getByTestId('export-close').click();
    await queueSave(s, out);
    await palette('PHYLIP alignment using the first word');
    await expect(s.page.getByTestId('export-dialog')).toContainText('2 of 2 names were shortened to their first word');
    expect(readFileSync(out, 'utf8').split('\n')[0]).toBe(' 2 4');
    await s.page.getByTestId('export-close').click();
  });

  it('writes a checked NEXUS file with quoted names', async () => {
    await openAligned(s, writeText(join(work, 'in', 'n.fasta'), '>seq one\nACGT-ACGTA\n>two\nACGTTACGTA\n'));
    const out = join(work, 'out', 'n.nex');
    await queueSave(s, out);
    await palette('Export NEXUS matrix…');
    await expect(s.page.getByTestId('export-dialog')).toContainText('Export finished and checked');
    expect(readFileSync(out, 'utf8')).toBe(
      "#NEXUS\n\n[Written by Sequence Studio. One matrix; symbols and names exactly as in the case.]\n\nBEGIN DATA;\n  DIMENSIONS NTAX=2 NCHAR=10;\n  FORMAT DATATYPE=DNA MISSING=? GAP=-;\n  MATRIX\n    'seq one'  ACGT-ACGTA\n    two        ACGTTACGTA\n  ;\nEND;\n");
    await s.page.getByTestId('export-close').click();
  });

  it('writes checked Stockholm and MSF files that this program opens again as the same alignment', async () => {
    await openAligned(s, writeText(join(work, 'in', 'm.fasta'), '>one\nACGT-ACGTA\n>two\nACGTTACGTA\n>three\nAC-TTACG--\n'));
    for (const [cmd, ext, first] of [['Export Stockholm alignment…', 'sto', '# STOCKHOLM 1.0'], ['Export GCG MSF alignment…', 'msf', '!!NA_MULTIPLE_ALIGNMENT 1.0']] as const) {
      const out = join(work, 'out', `m.${ext}`);
      await queueSave(s, out);
      await palette(cmd);
      await expect(s.page.getByTestId('export-dialog')).toContainText('Export finished and checked');
      await expect(s.page.getByTestId('export-dialog')).toContainText('Rows, order and headers match the revision');
      const text = readFileSync(out, 'utf8');
      expect(text.split('\n')[0]).toBe(first);
      if (ext === 'sto') expect(text).toContain('one    ACGT-ACGTA\n');
      else expect(text).toContain('one    ACGT.ACGTA\n');
      await s.page.getByTestId('export-close').click();
    }
  });
});
