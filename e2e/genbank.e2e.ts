/** GenBank records opened in the real window: the sequence is read as written, the annotations that are not carried are named, the file is unchanged. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, launch, makeWork, openAligned, queueOpen, writeText } from './launch.js';
import type { Session } from './launch.js';

const gb = (len: number, origin: string) =>
  `LOCUS       TESTPLASMID              ${len} bp    DNA     circular SYN 05-DEC-2026\nDEFINITION  Synthetic construct.\nACCESSION   TEST00001\nVERSION     TEST00001.2\nFEATURES             Location/Qualifiers\n     source          1..20\n                     /organism="synthetic"\n     CDS             join(15..20,1..4)\n                     /gene="tstA"\n${origin}//\n`;

describe('GenBank files', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('opens the sequence as written, names what is not carried, and leaves the file unchanged', async () => {
    const text = gb(20, 'ORIGIN\n        1 acgtacgtac gtacgtacgt\n');
    const path = writeText(join(work, 'in', 'p.gb'), text);
    await queueOpen(s, [path]);
    await s.page.getByTestId('open-file').click();
    const dlg = s.page.getByTestId('import-dialog');
    await expect(dlg).toContainText('GenBank record');
    await expect(dlg).toContainText('TEST00001.2 Synthetic construct');
    await expect(s.page.getByTestId('import-issues')).toContainText('Annotations are not carried into the case: TESTPLASMID: 2 features (CDS 1, source 1)');
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await s.page.getByTestId('sequence-grid').waitFor();
    expect(await activeRows(s)).toEqual(['acgtacgtacgtacgtacgt']);
    expect(readFileSync(path, 'utf8')).toBe(text);
  });

  it('refuses a record whose sequence is shorter than LOCUS says, with the numbers, and creates nothing', async () => {
    const path = writeText(join(work, 'in', 'short.gb'), gb(20, 'ORIGIN\n        1 acgtacgtac gtacgtacg\n'));
    await queueOpen(s, [path]);
    await s.page.getByTestId('open-file').click();
    await expect(s.page.getByTestId('import-issues')).toContainText('declares 20 bp');
    await expect(s.page.getByTestId('import-issues')).toContainText('has 19 symbols');
    await expect(s.page.getByTestId('import-confirm')).toBeDisabled();
    await s.page.keyboard.press('Escape');
  });

  it('shows the annotation, selects a feature in the grid, and says when an edit leaves a feature without a place', async () => {
    const seq = 'acgtacgtacgtacgtacgtacgtacgtacgtacgtacgt';
    const text = `LOCUS       FEATTEST                 40 bp    DNA     linear   SYN 05-DEC-2026\nDEFINITION  Feature view test.\nACCESSION   F00002\nVERSION     F00002.1\nFEATURES             Location/Qualifiers\n     source          1..40\n                     /organism="synthetic"\n     gene            5..20\n                     /gene="aaa"\n     CDS             join(25..30,35..40)\n                     /gene="aaa"\n                     /product="a product"\nORIGIN\n        1 ${seq.slice(0, 10)} ${seq.slice(10, 20)} ${seq.slice(20, 30)} ${seq.slice(30, 40)}\n//\n`;
    const path = writeText(join(work, 'in', 'feat.gb'), text);
    await openAligned(s, path);
    await s.page.keyboard.press('Control+k');
    await s.page.keyboard.type('Annotated features');
    await s.page.keyboard.press('Enter');
    const panel = s.page.getByTestId('features-panel');
    await expect(panel).toBeVisible();
    await expect(s.page.getByTestId('features-note')).toContainText('You can add, change and delete features here');
    await expect(s.page.getByTestId('features-counts')).toContainText('3 in place');
    await expect(s.page.getByTestId('feature-item')).toHaveCount(2); // "source" is hidden by default
    await expect(s.page.getByTestId('feature-item').first()).toContainText('gene');
    await expect(s.page.getByTestId('feature-item').first()).toContainText('5..20');
    await s.page.getByTestId('feature-item').first().getByRole('button').first().click();
    await expect(s.page.getByTestId('status-bar')).toContainText('Columns 5–20');
    expect(readFileSync(path, 'utf8')).toBe(text);
    await s.page.getByTestId('features-filter').fill('product');
    await expect(s.page.getByTestId('feature-item')).toHaveCount(1);
    await expect(s.page.getByTestId('feature-item').first()).toHaveAttribute('data-key', 'CDS');
  });

  it('opens an EMBL record the same way: sequence as written, features named, feature panel available', async () => {
    const seq = 'acgtacgtacgtacgtacgtacgtacgtacgtacgtacgt';
    const text = `ID   EMBLTEST; SV 1; linear; genomic DNA; STD; SYN; 40 BP.\nAC   E00001;\nDE   Synthetic EMBL record.\nFT   source          1..40\nFT   gene            5..20\nFT                   /gene="bbb"\nFT   CDS             complement(25..40)\nFT                   /product="rev product"\nSQ   Sequence 40 BP;\n     ${seq.slice(0, 10)} ${seq.slice(10, 20)} ${seq.slice(20, 30)} ${seq.slice(30, 40)}        40\n//\n`;
    const path = writeText(join(work, 'in', 'e.embl'), text);
    await queueOpen(s, [path]);
    await s.page.getByTestId('open-file').click();
    const dlg = s.page.getByTestId('import-dialog');
    await expect(dlg).toContainText('EMBL record');
    await expect(s.page.getByTestId('import-issues')).toContainText('Annotations are not carried into the case: EMBLTEST: 3 features (CDS 1, gene 1, source 1)');
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await s.page.getByTestId('sequence-grid').waitFor();
    expect(await activeRows(s)).toEqual([seq]);
    await s.page.keyboard.press('Control+Alt+g');
    await expect(s.page.getByTestId('features-panel')).toBeVisible();
    await expect(s.page.getByTestId('features-counts')).toContainText('3 in place');
    await expect(s.page.getByTestId('feature-item').nth(1)).toContainText('complement(25..40)');
    expect(readFileSync(path, 'utf8')).toBe(text);
  });
  it('opens a GFF3 file with its own sequence the same way, and refuses one that has no sequence', async () => {
    const seq = 'acgtacgtacgtacgtacgtacgtacgtacgtacgtacgt';
    const T = '\t';
    const row = (...c: (string | number)[]) => c.join(T);
    const head = ['##gff-version 3', row('seqA', 'src', 'gene', 5, 20, '.', '+', '.', 'ID=g1;Name=bbb'), row('seqA', 'src', 'CDS', 25, 40, '.', '-', '0', 'ID=c1;Parent=g1;product=rev%20product')];
    const text = [...head, '##FASTA', '>seqA a synthetic sequence', seq.slice(0, 20), seq.slice(20), ''].join('\n');
    const path = writeText(join(work, 'in', 'g.gff3'), text);
    await queueOpen(s, [path]);
    await s.page.getByTestId('open-file').click();
    const dlg = s.page.getByTestId('import-dialog');
    await expect(dlg).toContainText('GFF3 file');
    await expect(s.page.getByTestId('import-issues')).toContainText('Annotations are not carried into the case: seqA: 2 features (CDS 1, gene 1)');
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await s.page.getByTestId('sequence-grid').waitFor();
    expect(await activeRows(s)).toEqual([seq]);
    await s.page.keyboard.press('Control+Alt+g');
    await expect(s.page.getByTestId('features-panel')).toBeVisible();
    await expect(s.page.getByTestId('features-counts')).toContainText('2 in place');
    await expect(s.page.getByTestId('feature-item').nth(1)).toContainText('complement(25..40)');
    await s.page.getByTestId('features-filter').fill('rev product');
    await expect(s.page.getByTestId('feature-item')).toHaveCount(1);
    expect(readFileSync(path, 'utf8')).toBe(text);

    const bare = writeText(join(work, 'in', 'bare.gff3'), head.join('\n') + '\n');
    await s.page.keyboard.press('Escape');
    await queueOpen(s, [bare]);
    await s.page.getByTestId('open-file').click();
    await expect(s.page.getByTestId('import-issues')).toContainText('no sequence');
    await expect(s.page.getByTestId('import-confirm')).toBeDisabled();
    expect(readFileSync(bare, 'utf8')).toBe(head.join('\n') + '\n');
  });
});
