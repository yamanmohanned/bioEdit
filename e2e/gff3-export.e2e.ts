/** GFF3 export in the real window: menu entries, features with or without the sequences, an edit carried into the file, the result dialog. */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, clickCell, launch, makeWork, openAligned, queueOpen, queueSave, writeText } from './launch.js';
import type { Session } from './launch.js';

const seq = 'acgtacgtacgtacgtacgtacgtacgtacgtacgtacgt';
const gb = `LOCUS       EXPTEST                  40 bp    DNA     linear   SYN 05-DEC-2026
DEFINITION  Export test.
ACCESSION   E00001
VERSION     E00001.1
FEATURES             Location/Qualifiers
     source          1..40
                     /organism="synthetic"
     gene            5..20
                     /gene="aaa"
     CDS             complement(join(25..30,35..40))
                     /gene="aaa"
                     /codon_start=2
                     /product="a product"
                     /translation="MKVLAA"
ORIGIN
        1 ${seq.slice(0, 10)} ${seq.slice(10, 20)} ${seq.slice(20, 30)} ${seq.slice(30, 40)}
//
`;
const T = '\t';

describe('GFF3 export', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); mkdirSync(join(work, 'out'), { recursive: true }); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const palette = async (text: string) => { await s.page.keyboard.press('Control+k'); await s.page.keyboard.type(text); await s.page.keyboard.press('Enter'); };

  it('writes the features and the sequence, says what it wrote, and leaves the opened file as it was', async () => {
    const path = writeText(join(work, 'in', 'e.gb'), gb);
    await openAligned(s, path);
    await s.page.getByTestId('export-menu').click();
    await expect(s.page.getByTestId('export-gff3')).toBeEnabled();
    await expect(s.page.getByTestId('export-gff3-features')).toBeEnabled();
    await s.page.keyboard.press('Escape');
    const out = join(work, 'out', 'e-out.gff3');
    await queueSave(s, out);
    await s.page.getByTestId('export-menu').click();
    await s.page.getByTestId('export-gff3').click();
    const dlg = s.page.getByTestId('export-dialog');
    await expect(dlg).toContainText('Export finished and checked');
    await expect(s.page.getByTestId('export-notes')).toContainText('3 features written at their original place');
    await expect(s.page.getByTestId('export-notes')).toContainText('The phase of 1 CDS feature was worked out from /codon_start');
    await expect(s.page.getByTestId('export-checks')).toContainText('Features read back as written');
    await expect(s.page.getByTestId('export-checks')).not.toContainText('Failed');
    const text = readFileSync(out, 'utf8');
    const rows = text.split('\n');
    expect(rows[0]).toBe('##gff-version 3');
    expect(rows).toContain('##sequence-region E00001.1 1 40');
    expect(rows).toContain(['E00001.1', '.', 'gene', 5, 20, '.', '+', '.', 'gene=aaa'].join(T));
    // codon_start 2: the first base is skipped (phase 1); the second part, after 6 bases, starts a codon after 5 are used: phase 1 again
    expect(rows).toContain(['E00001.1', '.', 'CDS', 25, 30, '.', '-', '1', 'ID=CDS_1;gene=aaa;codon_start=2;product=a product;translation=MKVLAA'].join(T));
    expect(rows).toContain(['E00001.1', '.', 'CDS', 35, 40, '.', '-', '1', 'ID=CDS_1;gene=aaa;codon_start=2;product=a product;translation=MKVLAA'].join(T));
    expect(text).toContain(`##FASTA\n>E00001.1 Export test\n${seq}\n`);
    expect(readFileSync(path, 'utf8')).toBe(gb);
    await s.page.getByTestId('export-close').click();
  });

  it('writes the annotation alone from the command palette', async () => {
    const out = join(work, 'out', 'e-features.gff3');
    await queueSave(s, out);
    await palette('Export GFF3 annotation only');
    await expect(s.page.getByTestId('export-dialog')).toContainText('Export finished and checked');
    await expect(s.page.getByTestId('export-notes')).toContainText('as annotation only: no sequences were written');
    await expect(s.page.getByTestId('export-checks')).toContainText('No sequences in the file');
    const text = readFileSync(out, 'utf8');
    expect(text).not.toContain('##FASTA');
    expect(text).toContain('##sequence-region E00001.1 1 40\n');
    await s.page.getByTestId('export-close').click();
  });

  it('carries an edit into the file: moved features, the feature that lost an end symbol named', async () => {
    const rowsBefore = await activeRows(s);
    await s.page.keyboard.press('Control+Alt+e'); // quick edit
    await clickCell(s.page, 0, 0);
    await s.page.keyboard.press('Delete');
    // Enter applies the effect that was shown; pressed before it is shown it would be ignored.
    await expect(s.page.getByTestId('edit-chip')).toHaveAttribute('data-state', 'confirming');
    await s.page.keyboard.press('Enter');
    await expect.poll(async () => (await activeRows(s))[0]).toBe(rowsBefore[0]?.slice(1));
    await s.page.keyboard.press('Control+Alt+e');
    const out = join(work, 'out', 'e-edited.gff3');
    await queueSave(s, out);
    await palette('Export GFF3 file with features and sequences');
    await expect(s.page.getByTestId('export-dialog')).toContainText('Export finished and checked');
    await expect(s.page.getByTestId('export-notes')).toContainText('2 features written (2 moved with the sequence)');
    await expect(s.page.getByTestId('export-notes')).toContainText('left out: source 1..40: an end symbol was removed');
    const text = readFileSync(out, 'utf8');
    expect(text).toContain('##sequence-region E00001.1 1 39\n');
    expect(text.split('\n')).toContain(['E00001.1', '.', 'gene', 4, 19, '.', '+', '.', 'gene=aaa'].join(T));
    expect(text).toContain(['E00001.1', '.', 'CDS', 24, 29].join(T));
    expect(text).toContain(`##FASTA\n>E00001.1 Export test\n${seq.slice(1)}\n`);
    await s.page.getByTestId('export-close').click();
    await s.page.keyboard.press('Control+z');
  });

  it('is not offered for a protein case, and nothing is written', async () => {
    await queueOpen(s, [writeText(join(work, 'in', 'p.fasta'), '>sp1 a protein\nMKVLAAKKLL\n')]);
    await s.page.getByTestId('open-file').click();
    await s.page.getByTestId('alpha-protein').check();
    await s.page.getByTestId('import-confirm').click();
    await s.page.getByTestId('sequence-grid').waitFor();
    await s.page.getByTestId('export-menu').click();
    await expect(s.page.getByTestId('export-gff3')).toBeDisabled();
    await expect(s.page.getByTestId('export-gff3')).toContainText('Needs a nucleotide case');
    await expect(s.page.getByTestId('export-gff3-features')).toBeDisabled();
    await s.page.keyboard.press('Escape');
    expect(existsSync(join(work, 'out', 'p.gff3'))).toBe(false);
  });
});
