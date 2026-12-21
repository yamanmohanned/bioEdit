/**
 * Local BLAST+ in the real window: availability, a search of a FASTA file, hits whose columns match a hand-derived mapping across
 * gaps, "Go to this hit", the saved hit table, and Stop. Skipped (and said so) where BLAST+ is not installed.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeCaseId, cleanup, invoke, launch, makeWork, openAligned, queueOpen, queueSave, writeText } from './launch.js';
import type { Session } from './launch.js';

function haveBlast(): boolean {
  try { execFileSync('blastn', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; }
}
function rnd(n: number, seed: number): string { let x = seed; let s = ''; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; s += 'ACGT'[(x >> 12) % 4]; } return s; }

const REF = rnd(900, 7);
const OTHER = rnd(900, 8);
// a 200-residue query taken from REF[300..500) with 5 gap columns before it and 3 more after its 60th residue
const QSEG = REF.slice(300, 500);
const ROW_Q = `-----${QSEG.slice(0, 60)}---${QSEG.slice(60)}`;
const ROW_PAD = rnd(ROW_Q.length, 99);
const ALIGNED = `>query-row\n${ROW_Q}\n>padding\n${ROW_PAD}\n`;
const SUBJECTS = `>chrA reference\n${REF}\n>chrB other\n${OTHER}\n`;

describe.skipIf(!haveBlast())('local BLAST+ search', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => {
    s = await launch({ profile: join(work, 'profile'), work });
    await openAligned(s, writeText(join(work, 'in', 'aligned.fasta'), ALIGNED));
  });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('reports BLAST+ as available with its version, and offers only programs for this case', async () => {
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-blast').click();
    await expect(s.page.getByTestId('blast-status')).toContainText('is available');
    await expect(s.page.getByTestId('blast-run')).toBeDisabled(); // no subject yet
    expect(await s.page.getByTestId('blast-program').locator('option').allTextContents()).toEqual(['blastn', 'blastx']);
  });

  it('searches a FASTA file, lists the hit with coordinates in ungapped residues and the alignment columns across gaps', async () => {
    await queueOpen(s, [writeText(join(work, 'in', 'subjects.fasta'), SUBJECTS)]);
    await s.page.getByTestId('blast-choose').click();
    await expect(s.page.getByTestId('blast-subject')).toHaveText('subjects.fasta');
    // no row is selected, so every record is a query; the second is random and has no hit
    await s.page.getByTestId('blast-run').click();
    await expect(s.page.getByTestId('blast-result')).toBeVisible({ timeout: 60_000 });
    const row = s.page.getByTestId('blast-row-0');
    const cells = await row.locator('td').allTextContents();
    // query, subject, identity, length, mismatches, gap opens, query range, subject range, E-value, bit score, columns
    expect(cells[0]).toContain('query-row');
    expect(cells[1]).toContain('chrA');
    expect(cells[2]).toBe('100.00');
    expect(cells[3]).toBe('200');
    expect(cells[4]).toBe('0');
    expect(cells[5]).toBe('0');
    expect(cells[6]).toBe('1–200');
    expect(cells[7]).toBe('301–500');
    // 5 leading gap columns + 200 residues + 3 gap columns inside: columns 6..208, one-based
    expect(cells[10]).toBe('6–208');
    await expect(s.page.getByTestId('blast-provenance')).toContainText('BLAST+');
    await expect(s.page.getByTestId('blast-provenance')).toContainText('-outfmt 5');
    await expect(s.page.getByTestId('blast-nohits')).toContainText('padding');
    await expect(s.page.getByTestId('blast-align')).toContainText(QSEG.slice(0, 20));
    // no other subject matched
    await expect(s.page.getByTestId('blast-table').locator('tbody tr')).toHaveCount(1);
  });

  it('saves the hit table and checks it by reading it back', async () => {
    mkdirSync(join(work, 'out'), { recursive: true });
    const out = join(work, 'out', 'hits.tsv');
    await queueSave(s, out);
    await s.page.getByTestId('blast-save').click();
    await expect(s.page.getByTestId('blast-saved')).toContainText('hits.tsv');
    const text = readFileSync(out, 'utf8');
    expect(text.split('\n')[0]).toMatch(/^#/);
    expect(text).toContain('chrA');
    expect(text).toContain('query-row');
  });

  it('Go to this hit selects those columns of the query row and closes the dialog; the case is unchanged', async () => {
    const id = await activeCaseId(s.page);
    const revisionOf = async () => (await invoke<{ revision: string; revisionNumber: number }>(s, 'cases.open', { caseId: id })).revision;
    const before = await revisionOf();
    expect(before).toMatch(/\S/);
    await s.page.getByTestId('blast-goto').click();
    await expect(s.page.getByTestId('analysis-dialog')).toHaveCount(0);
    await expect(s.page.getByTestId('status-bar')).toContainText('Columns 6–208');
    expect(await revisionOf()).toBe(before);
  });
});

describe.skipIf(!haveBlast())('stopping a BLAST+ search', () => {
  const work = makeWork();
  let s: Session;
  const QUERIES = Array.from({ length: 120 }, (_, i) => `>q${i + 1}\n${rnd(2000, 500 + i)}\n`).join('');
  const SUBJ = Array.from({ length: 20 }, (_, i) => `>s${i + 1}\n${rnd(100_000, 900 + i)}\n`).join('');
  beforeAll(async () => {
    s = await launch({ profile: join(work, 'profile'), work });
    await openAligned(s, writeText(join(work, 'in', 'queries.fasta'), QUERIES));
  });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('shows progress, Stop ends it with nothing written, and the same search can be started again', async () => {
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-blast').click();
    await queueOpen(s, [writeText(join(work, 'in', 'subj.fasta'), SUBJ)]);
    await s.page.getByTestId('blast-choose').click();
    await s.page.getByTestId('blast-scope').selectOption('all');
    await s.page.getByTestId('blast-task').selectOption('blastn');
    await s.page.getByTestId('blast-word').fill('7');
    await s.page.getByTestId('blast-evalue').fill('1000');
    await s.page.getByTestId('blast-run').click();
    const strip = s.page.getByTestId('analysis-dialog').getByTestId('job-strip');
    await expect(strip).toBeVisible();
    await expect(strip.getByTestId('job-label')).toHaveText('Searching with BLAST+');
    await strip.getByTestId('job-stop').click();
    await expect(s.page.getByTestId('blast-error')).toContainText('Stopped');
    await expect(s.page.getByTestId('job-strip')).toHaveCount(0);
    await expect(s.page.getByTestId('blast-run')).toBeEnabled();
    await expect(s.page.getByTestId('blast-result')).toHaveCount(0);
  });
});
