/** GenBank records opened in the real window: the sequence is read as written, the annotations that are not carried are named, the file is unchanged. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, launch, makeWork, queueOpen, writeText } from './launch.js';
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
});
