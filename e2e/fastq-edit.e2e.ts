/**
 * Editing the bases of FASTQ reads in the real window: measured quality stays with its base, changed and added bases show that they
 * have none, undo and redo go back and forth, a file with such bases is not written without a declared quality, and the saved file and
 * report match what was done. The opened file is never changed.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, launch, makeWork, queueOpen, queueSave } from './launch.js';
import type { Session } from './launch.js';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
// I = Q40, 5 = Q20
const FQ = '@r1 first read\nACGTACGTAA\n+\nIIII5555II\n@r2\nTTGCA\n+\nIIIII\n';

describe('FASTQ base editing', () => {
  const work = makeWork();
  let s: Session;
  const src = join(work, 'reads.fastq');
  beforeAll(async () => {
    s = await launch({ profile: join(work, 'profile'), work });
    writeFileSync(src, FQ);
    await queueOpen(s, [src]);
    await s.page.getByTestId('open-file').click();
    await expect(s.page.getByTestId('trace-fastq')).toBeVisible();
    await s.page.getByTestId('fq-edit').locator('summary').click();
  });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const cell = (i: number) => s.page.getByTestId(`fq-cell-${i}`);
  const bases = async () => (await s.page.locator('[data-testid^="fq-cell-"]').allTextContents()).join('');

  it('shows every base with its measured quality', async () => {
    await expect.poll(bases).toBe('ACGTACGTAA');
    await expect(cell(0)).toHaveAttribute('data-quality', '40');
    await expect(cell(4)).toHaveAttribute('data-quality', '20');
    await expect(s.page.getByTestId('fq-edit-counts')).toContainText('0 without measured quality');
  });

  it('a replaced base and an added base show that they have no measured quality; the others keep theirs', async () => {
    await cell(2).click();
    await s.page.getByTestId('fq-edit-base').selectOption('T');
    await s.page.getByTestId('fq-edit-replace').click();
    await expect(cell(2)).toHaveText('T');
    await expect(cell(2)).toHaveAttribute('data-quality', 'unknown');
    await expect(cell(2)).toHaveAttribute('data-change', 'substituted');
    await expect(cell(3)).toHaveAttribute('data-quality', '40');
    await cell(5).click();
    await s.page.getByTestId('fq-edit-insert-text').fill('gg');
    await s.page.getByTestId('fq-edit-insert-after').click();
    await expect.poll(bases).toBe('ACTTACGGGTAA');
    await expect(cell(6)).toHaveAttribute('data-quality', 'unknown');
    await expect(cell(7)).toHaveAttribute('data-quality', 'unknown');
    await expect(cell(8)).toHaveAttribute('data-quality', '20'); // the old base 7 (G) keeps its own quality, shifted two places
    await expect(s.page.getByTestId('fq-edit-counts')).toContainText('1 changed · 2 added · 0 removed · 3 without measured quality');
  });

  it('the program refuses what it cannot apply and keeps the read as it was', async () => {
    await cell(0).click();
    await s.page.getByTestId('fq-edit-base').selectOption('A');
    await s.page.getByTestId('fq-edit-replace').click(); // base 1 is already A: nothing to do, nothing sent
    await expect.poll(bases).toBe('ACTTACGGGTAA');
  });

  it('cuts both ends with their qualities, and Undo and Redo walk back and forth through the edits', async () => {
    await cell(1).click();
    await cell(9).click({ modifiers: ['Shift'] });
    await s.page.getByTestId('fq-edit-trim5').click();
    await expect.poll(bases).toBe('CTTACGGGTAA');
    await s.page.getByTestId('fq-edit-undo').click();
    await expect.poll(bases).toBe('ACTTACGGGTAA');
    await s.page.getByTestId('fq-edit-redo').click();
    await expect.poll(bases).toBe('CTTACGGGTAA');
    // undo everything
    for (let i = 0; i < 3; i++) await s.page.getByTestId('fq-edit-undo').click();
    await expect.poll(bases).toBe('ACGTACGTAA');
    await expect(s.page.getByTestId('fq-edit-summary')).toContainText('No read has been edited.');
    await expect(s.page.getByTestId('fq-edit-save')).toBeDisabled();
    for (let i = 0; i < 3; i++) await s.page.getByTestId('fq-edit-redo').click();
    await expect.poll(bases).toBe('CTTACGGGTAA');
  });

  it('will not save bases without a measured quality until a quality is declared, then writes the file and the report', async () => {
    mkdirSync(join(work, 'out'), { recursive: true });
    const out = join(work, 'out', 'edited.fastq');
    const rep = join(work, 'out', 'edited.tsv');
    await expect(s.page.getByTestId('fq-edit-declare')).toContainText('3 bases without one');
    await expect(s.page.getByTestId('fq-edit-save')).toBeDisabled();
    await s.page.getByTestId('fq-edit-declared').fill('12');
    await expect(s.page.getByTestId('fq-edit-save')).toBeEnabled();
    await queueSave(s, out);
    await queueSave(s, rep);
    await s.page.getByTestId('fq-edit-save').click();
    await expect(s.page.getByTestId('fq-edit-saved')).toContainText('Read back and checked.');
    await expect(s.page.getByTestId('fq-edit-saved')).toContainText('3 bases written with the declared quality Q12');
    // C T T A C G G G T A A with the qualities I, 12 (replaced), I, 5, 5, 12, 12 (added), 5, 5, I, I; Q12 is the character '-'
    const text = readFileSync(out, 'latin1');
    const [r1, r2] = text.trim().split('\n').reduce<string[][]>((acc, l, i) => { (acc[Math.floor(i / 4)] ??= []).push(l); return acc; }, []);
    expect(r1).toEqual(['@r1 first read', 'CTTACGGGTAA', '+', 'I-I55--55II']);
    expect(r2).toEqual(['@r2', 'TTGCA', '+', 'IIIII']);
    expect(sha(readFileSync(src))).toBe(sha(Buffer.from(FQ)));
    const report = readFileSync(rep, 'utf8');
    expect(report).toContain('# declared quality\tQ12\twritten for 3 bases');
    expect(report).toContain('1\tr1\t1\tsubstitute\t3\t1\tG\tT\t40\tunknown');
  });
});
