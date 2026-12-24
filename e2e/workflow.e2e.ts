/**
 * Gate E, in the real window (Milestone 3, G6): import → review → analysis → report and export → close and open the program → the same
 * place, taken through the guided workflow of one case without leaving the window. Every action a person makes is counted, and the
 * number is written to docs/update-2.1/gate-e-workflow.json; the test fails if a second window opens, if a file dialog is asked for that
 * the test did not answer, or if the program tried to reach anything outside it. The report and the exported file are read back by
 * readers that share no code with the program (the Python reader of the reports, and a FASTA reader of the test).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import { afterAll, describe, it } from 'vitest';
import { blockedRequests, cleanup, clickCell, launch, makeWork, parseFastaForTest, queueOpen, queueSave, root, settled, writeText } from './launch.js';
import type { Session } from './launch.js';

const NAMES = ['S1', 'S1', 'S2', 'S3'];
const ROWS = ['ATGAAACCCGGGTTTAAACCCGGG', 'ATGAAACCCGGGTTNAAACCCGGG', 'ATGAAACCCGGGTTTAAACCCGGA', 'ATGAARCCCGGGTTTAAACCCGGG'];
const FASTA = NAMES.map((n, i) => `>${n}\n${ROWS[i]}\n`).join('');
// counted from the text above, not by the program: one N and one R
const AMBIGUOUS = ROWS.join('').replace(/[ACGT-]/g, '').length;
const here = dirname(fileURLToPath(import.meta.url));
const READER = join(root, 'packages/application/test/oracle/report_readback.py');
const py = spawnSync('python3', ['-I', '-c', 'import csv, html.parser, json']);
const bio = spawnSync('python3', ['-I', '-c', 'import Bio.SeqIO']);
const BIO_READ = 'import json, sys\nfrom Bio import SeqIO\nprint(json.dumps([[r.id, str(r.seq)] for r in SeqIO.parse(sys.argv[1], "fasta")]))';

interface Act { step: string; what: string }

describe('Gate E: one workflow, one window', () => {
  const work = makeWork();
  const profile = join(work, 'profile');
  let s: Session;
  const acts: Act[] = [];
  const act = async (step: string, what: string, fn: () => Promise<unknown>): Promise<void> => { acts.push({ step, what }); await fn(); };
  afterAll(async () => { await s?.close(); cleanup(work); });
  const stepEl = (id: string) => s.page.locator(`[data-testid=workflow-step][data-step=${id}]`);
  const state = (id: string) => stepEl(id).getAttribute('data-state');
  const openWorkflow = async (step: string) => {
    await act(step, 'open the View menu', () => s.page.getByTestId('view-menu').click());
    await act(step, 'choose Guided workflow', () => s.page.getByTestId('open-workflow').click());
    await expect(s.page.getByTestId('workflow-panel')).toBeVisible();
    await expect(s.page.getByTestId('workflow-steps')).toBeVisible();
  };
  const closeResult = async (step: string) => {
    await act(step, 'close the result of the export', () => s.page.getByTestId('export-close').click());
    await expect(s.page.getByTestId('export-dialog')).toHaveCount(0);
    await expect(s.page.getByTestId('workflow-panel')).toBeVisible(); // the workflow comes back by itself
  };
  const writeReportVia = async (step: string, format: string, name: string): Promise<string> => {
    const path = join(work, 'out', name);
    await act(step, 'press Write a report', () => stepEl('report').getByTestId('workflow-run-report').click());
    await expect(s.page.getByTestId('report-dialog')).toBeVisible();
    if (format !== 'html') await act(step, `choose ${format}`, () => s.page.getByTestId('report-format').selectOption(format));
    await queueSave(s, path);
    await act(step, 'press Choose where to save', () => s.page.getByTestId('report-go').click());
    await expect(s.page.getByTestId('export-dialog')).toBeVisible();
    expect(await s.page.getByTestId('export-checks').locator('li.error').count()).toBe(0);
    await closeResult(step);
    return path;
  };

  it('imports, reviews, analyses, writes the report and the export, closes and opens, and finds the same place', async () => {
    mkdirSync(join(work, 'out'), { recursive: true });
    s = await launch({ profile, work, resume: true });
    const input = writeText(join(work, 'in', 'gate-e.fasta'), FASTA);

    // 1. import: three actions
    await queueOpen(s, [input]);
    await act('import', 'press Open a file', () => s.page.getByTestId('empty-open').click());
    await act('import', 'choose DNA', () => s.page.getByTestId('alpha-dna').check());
    await act('import', 'confirm the import', () => s.page.getByTestId('import-confirm').click());
    await s.page.getByTestId('sequence-grid').waitFor();
    await openWorkflow('import');
    expect(await state('import')).toBe('done');
    await expect(stepEl('import').getByTestId('workflow-facts')).toContainText('Read as fasta from gate-e.fasta: 4 records, DNA.');
    await expect(stepEl('import').getByTestId('workflow-facts')).toContainText('matches its fingerprint');

    // 2. inspect: this case has no measured quality, the panel says so, and the person marks the step with a note
    await expect(stepEl('inspect').getByTestId('workflow-warnings')).toContainText('holds no measured quality and no trace');
    await expect(stepEl('inspect').getByTestId('workflow-run-inspect')).toHaveCount(0); // no trimming is offered
    await act('inspect', 'type a note', () => stepEl('inspect').getByTestId('workflow-note').fill('looked at the rows'));
    await act('inspect', 'press Mark done', () => stepEl('inspect').getByTestId('workflow-done').click());
    await expect(stepEl('inspect').getByTestId('workflow-decision')).toContainText('Marked done at revision 0: looked at the rows.');
    expect(await state('inspect')).toBe('done');

    // 3. review: the facts first, then the program's own check, then each place is decided by the person
    await expect(stepEl('review').getByTestId('workflow-facts')).toContainText('1 record name appears more than once (2 records).');
    await expect(stepEl('review').getByTestId('workflow-facts')).toContainText(`${AMBIGUOUS} symbols stand for more than one base or residue`);
    await expect(stepEl('review').getByTestId('workflow-facts')).toContainText('No check has been run on this case.');
    expect(await state('review')).toBe('open');
    await act('review', 'press Run checks', () => stepEl('review').getByTestId('workflow-run-review').click());
    await act('review', 'press Run in the checks dialog', () => s.page.getByTestId('run-checks').click());
    await expect(s.page.getByTestId('checks-dialog')).toBeHidden();
    await expect(s.page.getByTestId('workflow-panel')).toBeVisible();
    await expect.poll(() => state('review')).toBe('attention');
    await expect(stepEl('review').getByTestId('workflow-facts')).toContainText('1 check run; 2 places pending and 0 decided later.');
    for (let i = 0; i < AMBIGUOUS; i++) {
      await act('review', 'click the grid', () => s.page.getByTestId('sequence-grid').focus());
      await act('review', 'press F8', () => s.page.keyboard.press('F8'));
      await expect(s.page.getByTestId('review-card')).toBeVisible();
      await act('review', 'press Keep as recorded', () => s.page.getByTestId('resolve').click());
    }
    await expect.poll(() => state('review'), { message: await stepEl('review').innerText() }).toBe('done');
    await expect(s.page.getByTestId('review-card')).toHaveCount(0);

    // 4. align: the file was already one alignment, so nothing is asked of the person
    expect(await state('align')).toBe('done');
    await expect(stepEl('align').getByTestId('workflow-facts')).toContainText('The case is one alignment of 4 records and 24 columns.');
    expect(await state('analyse')).toBe('open');

    // 5. analyse: composition, kept with the case
    await act('analyse', 'press Open the analysis tools', () => stepEl('analyse').getByTestId('workflow-run-analyse').click());
    await act('analyse', 'choose composition', () => s.page.getByTestId('an-tab-composition').click());
    await act('analyse', 'press Run', () => s.page.getByTestId('an-run').click());
    await expect(s.page.getByTestId('an-table')).toBeVisible();
    await act('analyse', 'close the analysis', () => s.page.getByTestId('analysis-close').click());
    await expect(s.page.getByTestId('workflow-panel')).toBeVisible();
    await expect.poll(() => state('analyse')).toBe('done');
    await expect(stepEl('analyse').getByTestId('workflow-facts')).toContainText('1 run kept: composition ×1.');

    // 6. report and export: the report as HTML and as two tables, and the aligned FASTA
    expect(await state('report')).toBe('open');
    const html = await writeReportVia('report', 'html', 'gate-e.html');
    await expect.poll(() => state('report')).toBe('done');
    const records = await writeReportVia('report', 'records-csv', 'gate-e-records.csv');
    const identity = await writeReportVia('report', 'identity-csv', 'gate-e-identity.csv');
    const fasta = join(work, 'out', 'gate-e-export.fasta');
    await queueSave(s, fasta);
    await act('report', 'press Export aligned FASTA', () => stepEl('report').getByTestId('workflow-run-export').click());
    await expect(s.page.getByTestId('export-dialog')).toBeVisible();
    expect(await s.page.getByTestId('export-checks').locator('li.error').count()).toBe(0);
    await closeResult('report');
    await expect(stepEl('report').getByTestId('workflow-facts')).toContainText('4 files written for the revision that is open');

    // 7. a place to come back to
    await act('resume', 'click a cell', () => clickCell(s.page, 2, 9));
    await settled(s.page);
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 10 · Sequence 10 · G');
    await expect.poll(() => state('resume')).toBe('done');
    await expect(stepEl('resume').getByTestId('workflow-facts')).toContainText('Your place is kept: record 3, column 10.');

    // the files, read by readers that share nothing with the program
    expect(parseFastaForTest(readFileSync(fasta, 'utf8'))).toEqual({ names: NAMES, rows: ROWS });
    // Biopython reads the exported file as an independent reader; where it is not installed the check is skipped and the log says so
    if (bio.status === 0) {
      const r = spawnSync('python3', ['-I', '-c', BIO_READ, fasta], { encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(0);
      expect(JSON.parse(r.stdout)).toEqual(NAMES.map((n, i) => [n, ROWS[i]]));
    } else console.log('Biopython is not installed here: the exported file was read by the parser of the test only.');
    if (py.status === 0) {
      const truth = writeText(join(work, 'out', 'truth.fasta'), FASTA);
      const r = spawnSync('python3', ['-I', READER, truth, records, '--identity-csv', identity, '--html', html], { encoding: 'utf8' });
      expect(r.stdout + r.stderr).toContain('"ok": true');
      expect(r.status).toBe(0);
    }

    // 8. close and open the program: the same case, the same place, the same results
    await act('resume', 'close the program', () => s.close());
    s = await launch({ profile, work, resume: true });
    acts.push({ step: 'resume', what: 'open the program' });
    await expect(s.page.getByTestId('tab')).toHaveCount(1);
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 10 · Sequence 10 · G');
    await openWorkflow('resume');
    for (const id of ['import', 'inspect', 'review', 'align', 'analyse', 'report', 'resume']) expect(await state(id), id).toBe('done');
    await expect(stepEl('inspect').getByTestId('workflow-decision')).toContainText('Marked done at revision 0: looked at the rows.');
    await expect(stepEl('review').getByTestId('workflow-facts')).toContainText('1 check run; 0 places pending and 0 decided later.');
    await expect(stepEl('analyse').getByTestId('workflow-facts')).toContainText('1 run kept: composition ×1.');
    await expect(stepEl('report').getByTestId('workflow-facts')).toContainText('4 files written for the revision that is open');

    // no tool switch: one window, every file dialog the test queued was used and none other was asked for, nothing outside was reached
    expect(s.app.windows()).toHaveLength(1);
    const left = await s.app.evaluate(() => { const e = (globalThis as unknown as { __e2e: { openQueue: unknown[]; saveQueue: unknown[] } }).__e2e; return e.openQueue.length + e.saveQueue.length; });
    expect(left).toBe(0);
    expect(await blockedRequests(s)).toEqual([]);

    // the count, kept in the repository so that a change of it is seen
    const byStep: Record<string, number> = {};
    for (const a of acts) byStep[a.step] = (byStep[a.step] ?? 0) + 1;
    const record = { gate: 'E', workflow: 'import, review, analysis, report and export, close and open, same place', actions: acts.length, byStep, toolSwitches: 0, windows: 1, acts: acts.map((a) => `${a.step}: ${a.what}`) };
    writeFileSync(join(root, 'docs/update-2.1/gate-e-workflow.json'), `${JSON.stringify(record, null, 2)}\n`);
    expect(existsSync(join(here, '..', 'docs/update-2.1/gate-e-workflow.json'))).toBe(true);
  });
});
