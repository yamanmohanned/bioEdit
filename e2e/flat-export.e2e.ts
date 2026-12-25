/** GenBank and EMBL export in the real window: features written with the sequence, an edit carried into the file, the result dialog saying what was left out. */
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
KEYWORDS    test.
FEATURES             Location/Qualifiers
     source          1..40
                     /organism="synthetic"
     gene            5..20
                     /gene="aaa"
     CDS             join(25..30,35..40)
                     /gene="aaa"
                     /product="a product"
                     /translation="MKVLAA"
ORIGIN
        1 ${seq.slice(0, 10)} ${seq.slice(10, 20)} ${seq.slice(20, 30)} ${seq.slice(30, 40)}
//
`;

describe('GenBank and EMBL export', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); mkdirSync(join(work, 'out'), { recursive: true }); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const palette = async (text: string) => { await s.page.keyboard.press('Control+k'); await s.page.keyboard.type(text); await s.page.keyboard.press('Enter'); };

  it('writes the sequence with its features, says what it wrote, and leaves the opened file as it was', async () => {
    const path = writeText(join(work, 'in', 'e.gb'), gb);
    await openAligned(s, path);
    const out = join(work, 'out', 'e-out.gb');
    await queueSave(s, out);
    await palette('Export GenBank flat file with features');
    const dlg = s.page.getByTestId('export-dialog');
    await expect(dlg).toContainText('Export finished and checked');
    await expect(s.page.getByTestId('export-notes')).toContainText('3 features written at their original place');
    await expect(s.page.getByTestId('export-checks')).toContainText('Features read back as written');
    await expect(s.page.getByTestId('export-checks')).not.toContainText('Failed');
    const text = readFileSync(out, 'utf8');
    expect(text).toContain('ACCESSION   E00001\nVERSION     E00001.1\n');
    expect(text).toContain('     CDS             join(25..30,35..40)\n                     /gene="aaa"\n                     /product="a product"\n                     /translation="MKVLAA"\n');
    expect(text).toContain('        1 acgtacgtac gtacgtacgt acgtacgtac gtacgtacgt\n//\n');
    expect(readFileSync(path, 'utf8')).toBe(gb);
    await s.page.getByTestId('export-close').click();
  });

  it('carries an edit into the file: moved features, no accession, and the feature that lost an end symbol named', async () => {
    const rowsBefore = await activeRows(s);
    await s.page.keyboard.press('Control+Alt+e'); // quick edit
    await clickCell(s.page, 0, 0);
    await s.page.keyboard.press('Delete');
    // Enter applies the effect that was shown; pressed before it is shown it would be ignored.
    await expect(s.page.getByTestId('edit-chip')).toHaveAttribute('data-state', 'confirming');
    await s.page.keyboard.press('Enter');
    await expect.poll(async () => (await activeRows(s))[0]).toBe(rowsBefore[0]?.slice(1));
    await s.page.keyboard.press('Control+Alt+e');
    const out = join(work, 'out', 'e-edited.embl');
    await queueSave(s, out);
    await palette('Export EMBL flat file with features');
    const dlg = s.page.getByTestId('export-dialog');
    await expect(dlg).toContainText('Export finished and checked');
    await expect(s.page.getByTestId('export-notes')).toContainText('2 features written (2 moved with the sequence)');
    await expect(s.page.getByTestId('export-notes')).toContainText('left out: source 1..40: an end symbol was removed');
    await expect(s.page.getByTestId('export-notes')).toContainText('ACCESSION and VERSION were not written');
    const text = readFileSync(out, 'utf8');
    expect(text.split('\n')[0]).toMatch(/^ID {3}EXPTEST; SV 1; linear; genomic DNA; STD; UNC; 39 BP\.$/);
    expect(text).not.toMatch(/^AC /m);
    expect(text).toContain('FT   gene            4..19\n');
    expect(text).toContain('FT   CDS             join(24..29,34..39)\n');
    expect(text).toContain('SQ   Sequence 39 BP;');
    await s.page.getByTestId('export-close').click();
    await s.page.keyboard.press('Control+z');
  });

  it('offers EMBL for DNA only: a protein case can go to GenBank but not to EMBL', async () => {
    await queueOpen(s, [writeText(join(work, 'in', 'p.fasta'), '>sp1 a protein\nMKVLAAKKLL\n')]);
    await s.page.getByTestId('open-file').click();
    await s.page.getByTestId('alpha-protein').check();
    await s.page.getByTestId('import-confirm').click();
    await s.page.getByTestId('sequence-grid').waitFor();
    await s.page.getByTestId('export-menu').click();
    await expect(s.page.getByTestId('export-genbank')).toBeEnabled();
    await expect(s.page.getByTestId('export-embl')).toBeDisabled();
    await expect(s.page.getByTestId('export-embl')).toContainText('Needs a DNA case');
    await s.page.keyboard.press('Escape');
    const out = join(work, 'out', 'p.gb');
    await queueSave(s, out);
    await palette('Export GenBank flat file with features');
    await expect(s.page.getByTestId('export-dialog')).toContainText('Export finished and checked');
    expect(readFileSync(out, 'utf8')).toMatch(/^LOCUS {7}sp1 +10 aa +linear/);
    expect(existsSync(join(work, 'out', 'p.embl'))).toBe(false);
    await s.page.getByTestId('export-close').click();
  });
});
