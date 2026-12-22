/**
 * Changes decided by measured quality, in the real window, on a case made from FASTQ reads: trim the low-quality ends, remove reads by
 * mean quality, read what each would do before anything is written, Undo and Redo, and write the reads that remain. A setting with no
 * rule, and settings that change nothing, are refused in words. The expected values are written out by hand.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import type { CaseSummary, QualityView } from '@seqstudio/contracts';
import { activeCaseId, activeRows, cleanup, invoke, launch, makeWork, queueOpen, queueSave } from './launch.js';
import type { Session } from './launch.js';

// I = Q40, # = Q2
const READS = [
  '@t1 low ends\nACGTACGTAC\n+\n##IIIIII##\n',
  '@t2 good\nACGTACGTAC\n+\nIIIIIIIIII\n',
  '@t3 all bad\nACGT\n+\n####\n',
  '@t4 bad tail\nACGTACGTAC\n+\nIIIIIII###\n',
].join('');
const q = (s: string) => [...s].map((c) => c.charCodeAt(0) - 33);

describe('Changes decided by measured quality', () => {
  const work = makeWork();
  const profile = join(work, 'profile');
  let s: Session;
  beforeAll(async () => { s = await launch({ profile, work, height: 1000 }); mkdirSync(join(work, 'out'), { recursive: true }); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const summary = async () => invoke<CaseSummary>(s, 'cases.open', { caseId: await activeCaseId(s.page) });
  const runCommand = async (label: string) => {
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+k');
    await s.page.getByTestId('command-input').fill(label);
    await s.page.keyboard.press('Enter');
  };
  const qualityOf = async (index: number) => {
    const sum = await summary();
    return (await invoke<QualityView>(s, 'case.quality', { caseId: sum.caseId, revision: sum.revision, recordId: sum.records[index]!.id, start: 0, end: 100 })).values;
  };

  it('opens the reads as a case', async () => {
    const src = join(work, 'reads.fastq');
    writeFileSync(src, READS);
    await queueOpen(s, [src]);
    await s.page.getByTestId('open-file').click();
    await s.page.getByTestId('trim-panel').locator('summary').click();
    await s.page.getByTestId('trim-cut5').fill('0');
    await s.page.getByTestId('trim-cut3').fill('0');
    await s.page.getByTestId('trim-minlen').fill('1');
    await s.page.getByTestId('trim-preview').click();
    await expect(s.page.getByTestId('trim-summary')).toContainText('Keeps 4 of 4 reads');
    await s.page.getByTestId('trim-case').click();
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await s.page.waitForTimeout(300);
    expect(await activeRows(s)).toEqual(['ACGTACGTAC', 'ACGTACGTAC', 'ACGT', 'ACGTACGTAC']);
  });

  it('trims the ends: says what it would do, writes nothing until confirmed, and Undo and Redo give the bases back and cut them again', async () => {
    const start = await summary();
    await runCommand('Trim the reads by quality');
    await expect(s.page.getByTestId('quality-trim-dialog')).toBeVisible();
    // no rule at all: refused in words, nothing can be applied
    await s.page.getByTestId('qt-cut3').fill('0');
    await expect(s.page.getByTestId('quality-problem')).toContainText('Choose at least one rule');
    await expect(s.page.getByTestId('quality-apply')).toBeDisabled();
    await s.page.getByTestId('qt-cut5').fill('10');
    await s.page.getByTestId('qt-cut3').fill('10');
    await expect(s.page.getByTestId('quality-summary')).toContainText('Trim 2 records: by quality (start below Q10, end below Q10); 1 read left alone, nothing would remain');
    await expect(s.page.getByTestId('quality-report')).toContainText('2 reads of 4 would be cut: 2 bases at the start and 5 at the end.');
    await expect(s.page.getByTestId('quality-report')).toContainText('1 read would have no base left, so it is left as it is.');
    await expect(s.page.getByTestId('quality-examples')).toContainText('t1');
    await expect(s.page.getByTestId('quality-examples')).toContainText('10 → 6 bases');
    await expect(s.page.getByTestId('quality-examples')).toContainText('t4');
    expect((await summary()).revision).toBe(start.revision); // nothing written yet
    await s.page.getByTestId('quality-apply').click();
    await expect(s.page.getByTestId('quality-trim-dialog')).toHaveCount(0);
    expect(await activeRows(s)).toEqual(['GTACGT', 'ACGTACGTAC', 'ACGT', 'ACGTACG']);
    expect((await summary()).revisionNumber).toBe(start.revisionNumber + 1);
    await expect(s.page.getByTestId('status-message')).toContainText('Undo puts the cut bases back.');
    expect(await qualityOf(0)).toEqual(q('IIIIII'));
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await activeRows(s))[0]).toBe('ACGTACGTAC');
    expect(await qualityOf(0)).toEqual(q('##IIIIII##'));
    await s.page.keyboard.press('Control+y');
    await expect.poll(async () => (await activeRows(s))[0]).toBe('GTACGT');
  });

  it('settings that change nothing are refused in words', async () => {
    const before = await summary();
    await runCommand('Trim the reads by quality');
    await expect(s.page.getByTestId('quality-trim-dialog')).toBeVisible();
    await s.page.getByTestId('qt-cut5').fill('10');
    await s.page.getByTestId('qt-cut3').fill('10');
    // the reads were cut already: nothing is left to cut
    await expect(s.page.getByTestId('quality-refused')).toContainText('No read is changed by these settings');
    await expect(s.page.getByTestId('quality-apply')).toBeDisabled();
    await s.page.keyboard.press('Escape');
    await expect(s.page.getByTestId('quality-trim-dialog')).toHaveCount(0);
    expect((await summary()).revision).toBe(before.revision);
  });

  it('removes reads by mean quality, and Undo brings the read back with its measured quality', async () => {
    const start = await summary();
    await runCommand('Remove reads by quality, length or N');
    await expect(s.page.getByTestId('quality-remove-dialog')).toBeVisible();
    await expect(s.page.getByTestId('quality-summary')).toContainText('Remove record “t3”: mean quality below Q20');
    await expect(s.page.getByTestId('quality-report')).toContainText('1 read of 4 would be removed.');
    await expect(s.page.getByTestId('quality-examples')).toContainText('mean quality 2.0');
    // a length rule as well: the cut reads are 6, 10, 4 and 7 bases, so shorter than 7 takes t1 and t3
    await s.page.getByTestId('qr-short-on').check();
    await s.page.getByTestId('qr-short').fill('7');
    await expect(s.page.getByTestId('quality-summary')).toContainText('Remove 2 records: mean quality below Q20, shorter than 7 bases');
    await expect(s.page.getByTestId('quality-report')).toContainText('1 below the mean quality; 2 shorter than 7 bases');
    await s.page.getByTestId('qr-short-on').uncheck();
    await expect(s.page.getByTestId('quality-summary')).toContainText('Remove record “t3”');
    expect((await summary()).revision).toBe(start.revision);
    await s.page.getByTestId('quality-apply').click();
    await expect(s.page.getByTestId('quality-remove-dialog')).toHaveCount(0);
    expect(await activeRows(s)).toEqual(['GTACGT', 'ACGTACGTAC', 'ACGTACG']);
    await expect(s.page.getByTestId('status-message')).toContainText('Undo brings the reads back.');
    // the file written holds the reads that remain, cut, each with its measured quality
    const out = join(work, 'out', 'rest.fastq');
    await queueSave(s, out);
    await s.page.getByTestId('export-menu').click();
    await s.page.getByTestId('export-fastq').click();
    await expect(s.page.getByTestId('export-fastq-dialog')).toBeVisible();
    await s.page.getByTestId('export-fastq-go').click();
    await expect(s.page.getByTestId('export-dialog')).toContainText('Export finished and checked');
    expect(readFileSync(out, 'latin1')).toBe('@t1 low ends\nGTACGT\n+\nIIIIII\n@t2 good\nACGTACGTAC\n+\nIIIIIIIIII\n@t4 bad tail\nACGTACG\n+\nIIIIIII\n');
    expect(readFileSync(join(work, 'reads.fastq'), 'latin1')).toBe(READS);
    await s.page.getByTestId('export-close').click();
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await activeRows(s)).length).toBe(4);
    expect(await activeRows(s)).toEqual(['GTACGT', 'ACGTACGTAC', 'ACGT', 'ACGTACG']);
    expect(await qualityOf(2)).toEqual(q('####'));
  });

  it('is still there after the program is closed and opened again', async () => {
    await s.close();
    s = await launch({ profile, work, height: 1000 });
    await s.page.getByTestId('recent-list').getByTestId('case-row').first().click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await s.page.waitForTimeout(300);
    expect(await activeRows(s)).toEqual(['GTACGT', 'ACGTACGTAC', 'ACGT', 'ACGTACG']);
    expect(await qualityOf(0)).toEqual(q('IIIIII'));
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await activeRows(s))[0]).toBe('ACGTACGTAC');
    expect(await qualityOf(0)).toEqual(q('##IIIIII##'));
  });
});
