/**
 * FASTQ reads as an editable case in the real window: open the reads as a case, see which bases have a measured quality, edit, undo,
 * redo, close the program and open it again, and write the case back as FASTQ. The expected file is written out by hand; the opened
 * file is never changed, and the file written equals the one the FASTQ viewer writes for the same edits.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import type { CaseSummary, QualityView } from '@seqstudio/contracts';
import { activeCaseId, activeRows, cleanup, clickCell, invoke, launch, makeWork, queueOpen, queueSave } from './launch.js';
import type { Session } from './launch.js';

// I = Q40, 5 = Q20, # = Q2
const FQ = '@r1 first read\nACGTACGTAA\n+\nIIII5555##\n@r2\nACGT\n+\nIIII\n';
const q = (s: string) => [...s].map((c) => c.charCodeAt(0) - 33);

describe('FASTQ reads as a case', () => {
  const work = makeWork();
  const profile = join(work, 'profile');
  let s: Session;
  beforeAll(async () => { s = await launch({ profile, work }); mkdirSync(join(work, 'out'), { recursive: true }); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const src = join(work, 'reads.fastq');
  const quality = async (recordIndex: number): Promise<(number | null)[]> => {
    const caseId = await activeCaseId(s.page);
    const sum = await invoke<CaseSummary>(s, 'cases.open', { caseId });
    return (await invoke<QualityView>(s, 'case.quality', { caseId, revision: sum.revision, recordId: sum.records[recordIndex]!.id, start: 0, end: 1000 })).values;
  };

  it('opens the reads as a case that keeps the measured quality, and says so for the base that is selected', async () => {
    writeFileSync(src, FQ);
    await queueOpen(s, [src]);
    await s.page.getByTestId('open-file').click();
    await s.page.getByTestId('trim-panel').locator('summary').click();
    await s.page.getByTestId('trim-cut5').fill('0');
    await s.page.getByTestId('trim-cut3').fill('0');
    await s.page.getByTestId('trim-minlen').fill('1');
    await s.page.getByTestId('trim-preview').click();
    await expect(s.page.getByTestId('trim-summary')).toContainText('Keeps 2 of 2 reads');
    await expect(s.page.getByTestId('trim-case')).toBeEnabled();
    await s.page.getByTestId('trim-case').click();
    await expect(s.page.getByTestId('import-dialog')).toContainText('reads.fasta');
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await s.page.waitForTimeout(250);
    expect(await activeRows(s)).toEqual(['ACGTACGTAA', 'ACGT']);
    expect(await quality(0)).toEqual(q('IIII5555##'));
    await clickCell(s.page, 0, 4);
    await expect(s.page.getByTestId('quality-readout')).toContainText('Quality: Q20, measured by the instrument.');
    await expect(s.page.getByTestId('quality-readout')).toContainText('This read: 10 bases measured, 0 unknown.');
    expect(readFileSync(src, 'latin1')).toBe(FQ);
  });

  it('a changed base has no quality and the others keep theirs; Undo and Redo bring each back', async () => {
    await s.page.keyboard.press('Control+Alt+e');
    await clickCell(s.page, 0, 2);
    await s.page.keyboard.type('T');
    await expect.poll(async () => (await activeRows(s))[0]).toBe('ACTTACGTAA');
    expect(await quality(0)).toEqual([40, 40, null, 40, 20, 20, 20, 20, 2, 2]);
    await clickCell(s.page, 0, 2);
    await expect(s.page.getByTestId('quality-readout')).toContainText('Quality: unknown. An edit changed or added this base');
    await expect(s.page.getByTestId('quality-readout')).toContainText('This read: 9 bases measured, 1 unknown.');
    await clickCell(s.page, 0, 3);
    await expect(s.page.getByTestId('quality-readout')).toContainText('Quality: Q40, measured by the instrument.');
    await s.page.getByTestId('undo').click();
    await expect.poll(async () => (await activeRows(s))[0]).toBe('ACGTACGTAA');
    expect(await quality(0)).toEqual(q('IIII5555##'));
    await s.page.getByTestId('redo').click();
    await expect.poll(async () => (await activeRows(s))[0]).toBe('ACTTACGTAA');
    expect(await quality(0)).toEqual([40, 40, null, 40, 20, 20, 20, 20, 2, 2]);
  });

  it('keeps the edit and which bases are measured after the program is closed and opened again', async () => {
    await s.close();
    s = await launch({ profile, work });
    const [item] = await invoke<{ caseId: string }[]>(s, 'cases.list');
    const caseId = item!.caseId;
    const sum = await invoke<CaseSummary>(s, 'cases.open', { caseId });
    expect(sum.quality).toMatchObject({ encoding: 'phred33', fileName: 'reads.fastq', readsInFile: 2, readsInCase: 2 });
    const v = await invoke<QualityView>(s, 'case.quality', { caseId, revision: sum.revision, recordId: sum.records[0]!.id, start: 0, end: 1000 });
    expect(v.values).toEqual([40, 40, null, 40, 20, 20, 20, 20, 2, 2]);
    expect(v).toMatchObject({ measured: 9, unknown: 1 });
  });

  it('refuses to write a base with no quality as if it had one, then writes the file once a quality is declared', async () => {
    // the program was closed and opened again: the case is opened from the list of saved cases
    await s.page.getByTestId('recent-list').getByTestId('case-row').first().click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    const out = join(work, 'out', 'edited.fastq');
    await s.page.getByTestId('export-menu').click();
    await s.page.getByTestId('export-fastq').click();
    await expect(s.page.getByTestId('export-fastq-dialog')).toBeVisible();
    // an empty declaration: the export stops and says why
    await queueSave(s, out);
    await s.page.getByTestId('export-fastq-go').click();
    await expect(s.page.getByTestId('export-error')).toContainText('1 base in r1 (1) has no measured quality');
    await expect(s.page.getByTestId('export-error')).toContainText('cannot hold an unknown quality. Nothing was written.');
    expect(existsSync(out)).toBe(false);
    await s.page.getByTestId('export-close').click();
    // a number outside 0 to 93 is not accepted
    await s.page.getByTestId('export-menu').click();
    await s.page.getByTestId('export-fastq').click();
    await s.page.getByTestId('export-fastq-declared').fill('94');
    await s.page.getByTestId('export-fastq-go').click();
    await expect(s.page.getByTestId('export-fastq-error')).toContainText('from 0 to 93');
    // a declared quality: written, read back, and stated in the notes
    await s.page.getByTestId('export-fastq-declared').fill('10');
    await queueSave(s, out);
    await s.page.getByTestId('export-fastq-go').click();
    await expect(s.page.getByTestId('export-dialog')).toContainText('Export finished and checked');
    await expect(s.page.getByTestId('export-notes')).toContainText('1 base had no measured quality after the edits and was written with the declared quality Q10');
    await expect(s.page.getByTestId('export-checks')).not.toContainText('Failed');
    // r1: ACGTACGTAA -> ACTTACGTAA, the changed base (the 3rd) carries the declared Q10 ('+')
    expect(readFileSync(out, 'latin1')).toBe('@r1 first read\nACTTACGTAA\n+\nII+I5555##\n@r2\nACGT\n+\nIIII\n');
    expect(readFileSync(src, 'latin1')).toBe(FQ);
    await s.page.getByTestId('export-close').click();
  });
});
