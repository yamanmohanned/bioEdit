/**
 * Removing whole records in the real window: select rows, read what would go, confirm, see the case without them, Undo and Redo,
 * close the program and open it again. A locked record is refused in words. A case made from FASTQ reads gets the reads back with
 * the quality the instrument measured, and writes the reads that remain. The expected values are written out by hand.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import type { CaseSummary, QualityView } from '@seqstudio/contracts';
import { activeCaseId, activeRows, cleanup, clickCell, invoke, launch, makeWork, openAligned, queueOpen, queueSave, writeText } from './launch.js';
import type { Session } from './launch.js';

const FASTA = '>one first\nACGTACGTAC\n>two second\nAC--ACGTTT\n>three third\nTTTTACGTAC\n>four fourth\nACGTAAAAAC\n>five fifth\nGGGGGGGGGG\n';
// I = Q40, 5 = Q20, # = Q2
const FQ = '@r1 first read\nACGTACGTAA\n+\nIIII5555##\n@r2\nACGT\n+\nIIII\n@r3 third\nTTGCA\n+\n#5I5#\n';
const q = (s: string) => [...s].map((c) => c.charCodeAt(0) - 33);

describe('Remove records', () => {
  const work = makeWork();
  const profile = join(work, 'profile');
  let s: Session;
  beforeAll(async () => { s = await launch({ profile, work, height: 1000 }); mkdirSync(join(work, 'out'), { recursive: true }); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const summary = async () => invoke<CaseSummary>(s, 'cases.open', { caseId: await activeCaseId(s.page) });
  const names = async () => (await summary()).records.map((r) => r.header.split(' ')[0]);
  const runCommand = async (label: string) => {
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+k');
    await s.page.getByTestId('command-input').fill(label);
    await s.page.keyboard.press('Enter');
  };

  it('names the records that would go, writes one revision when confirmed, and Undo and Redo put them back and take them out', async () => {
    await openAligned(s, writeText(join(work, 'in', 'rm.fasta'), FASTA));
    const start = await summary();
    expect(await names()).toEqual(['one', 'two', 'three', 'four', 'five']);
    // select rows two and three: a click, then Shift+Down
    await clickCell(s.page, 1, 3);
    await s.page.keyboard.press('Shift+ArrowDown');
    await runCommand('Remove the selected records');
    await expect(s.page.getByTestId('remove-records-dialog')).toBeVisible();
    await expect(s.page.getByTestId('remove-records-list')).toContainText('two second');
    await expect(s.page.getByTestId('remove-records-list')).toContainText('three third');
    await expect(s.page.getByTestId('remove-records-size')).toContainText('18 symbols in these 2 records. The case keeps 3 of its 5 records.');
    await expect(s.page.getByTestId('remove-records-preview')).toContainText('Remove 2 records');
    // nothing is written until the button is pressed
    expect((await summary()).revision).toBe(start.revision);
    await s.page.getByTestId('remove-records-apply').click();
    await expect(s.page.getByTestId('remove-records-dialog')).toHaveCount(0);
    expect(await names()).toEqual(['one', 'four', 'five']);
    expect(await activeRows(s)).toEqual(['ACGTACGTAC', 'ACGTAAAAAC', 'GGGGGGGGGG']);
    expect((await summary()).revisionNumber).toBe(start.revisionNumber + 1);
    await expect(s.page.getByTestId('status-message')).toContainText('Remove 2 records. Undo brings them back.');
    // the selection is on a record that exists, so a key press acts on it
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await names()).length).toBe(5);
    expect(await names()).toEqual(['one', 'two', 'three', 'four', 'five']);
    expect(await activeRows(s)).toEqual(['ACGTACGTAC', 'AC--ACGTTT', 'TTTTACGTAC', 'ACGTAAAAAC', 'GGGGGGGGGG']);
    await s.page.keyboard.press('Control+y');
    await expect.poll(async () => (await names()).length).toBe(3);
    expect(await names()).toEqual(['one', 'four', 'five']);
  });

  it('is still removed after the program is closed and opened again, and Undo then brings the records back', async () => {
    await s.close();
    s = await launch({ profile, work, height: 1000 });
    // the case is opened from the list of saved cases
    await s.page.getByTestId('recent-list').getByTestId('case-row').first().click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await s.page.waitForTimeout(300);
    expect(await names()).toEqual(['one', 'four', 'five']);
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await names()).length).toBe(5);
    expect(await activeRows(s)).toEqual(['ACGTACGTAC', 'AC--ACGTTT', 'TTTTACGTAC', 'ACGTAAAAAC', 'GGGGGGGGGG']);
  });

  it('refuses a record with a locked range in words, writes nothing, and the dialog can be left with Escape', async () => {
    const before = await summary();
    await clickCell(s.page, 4, 2);
    await s.page.keyboard.press('Shift+ArrowRight');
    await s.page.keyboard.press('Shift+ArrowRight');
    await s.page.keyboard.press('Control+Alt+l');
    await expect.poll(async () => (await invoke<unknown[]>(s, 'protect.list', { caseId: await activeCaseId(s.page), revision: before.revision })).length).toBe(1);
    await clickCell(s.page, 3, 2);
    await s.page.keyboard.press('Shift+ArrowDown');
    await runCommand('Remove the selected records');
    await expect(s.page.getByTestId('remove-records-dialog')).toBeVisible();
    await expect(s.page.getByTestId('remove-records-refused')).toContainText('locked range (five fifth');
    await expect(s.page.getByTestId('remove-records-apply')).toBeDisabled();
    await s.page.keyboard.press('Escape');
    await expect(s.page.getByTestId('remove-records-dialog')).toHaveCount(0);
    expect((await summary()).revision).toBe(before.revision);
    expect(await names()).toEqual(['one', 'two', 'three', 'four', 'five']);
  });

  it('a case made from FASTQ reads: a read is removed, the file written has the reads that remain, and Undo restores the measured quality', async () => {
    const src = join(work, 'reads.fastq');
    writeFileSync(src, FQ);
    await queueOpen(s, [src]);
    await s.page.getByTestId('open-file').click();
    await s.page.getByTestId('trim-panel').locator('summary').click();
    await s.page.getByTestId('trim-cut5').fill('0');
    await s.page.getByTestId('trim-cut3').fill('0');
    await s.page.getByTestId('trim-minlen').fill('1');
    await s.page.getByTestId('trim-preview').click();
    await expect(s.page.getByTestId('trim-summary')).toContainText('Keeps 3 of 3 reads');
    await s.page.getByTestId('trim-case').click();
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await s.page.waitForTimeout(300);
    expect(await activeRows(s)).toEqual(['ACGTACGTAA', 'ACGT', 'TTGCA']);
    // remove the second read
    await clickCell(s.page, 1, 1);
    await runCommand('Remove the selected records');
    await expect(s.page.getByTestId('remove-records-list')).toContainText('r2');
    await expect(s.page.getByTestId('remove-records-dialog')).toContainText('quality values');
    await s.page.getByTestId('remove-records-apply').click();
    await expect(s.page.getByTestId('remove-records-dialog')).toHaveCount(0);
    expect(await activeRows(s)).toEqual(['ACGTACGTAA', 'TTGCA']);
    // the file written holds the two reads that remain, each with its measured quality
    const out = join(work, 'out', 'rest.fastq');
    await queueSave(s, out);
    await s.page.getByTestId('export-menu').click();
    await s.page.getByTestId('export-fastq').click();
    await expect(s.page.getByTestId('export-fastq-dialog')).toBeVisible();
    await s.page.getByTestId('export-fastq-go').click();
    await expect(s.page.getByTestId('export-dialog')).toContainText('Export finished and checked');
    expect(readFileSync(out, 'latin1')).toBe('@r1 first read\nACGTACGTAA\n+\nIIII5555##\n@r3 third\nTTGCA\n+\n#5I5#\n');
    expect(readFileSync(src, 'latin1')).toBe(FQ);
    await s.page.getByTestId('export-close').click();
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await activeRows(s)).length).toBe(3);
    const caseId = await activeCaseId(s.page);
    const sum = await summary();
    const second = await invoke<QualityView>(s, 'case.quality', { caseId, revision: sum.revision, recordId: sum.records[1]!.id, start: 0, end: 100 });
    expect(second.values).toEqual(q('IIII'));
  });
});
