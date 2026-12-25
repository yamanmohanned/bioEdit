/**
 * Local BLAST+ in the real window: availability, a search of a FASTA file, hits whose columns match a hand-derived mapping across
 * gaps, "Go to this hit", the saved hit table, and Stop. Skipped (and said so) where BLAST+ is not installed.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeCaseId, activeRows, cleanup, clickCell, invoke, launch, makeWork, openAligned, queueOpen, queueSave, writeText } from './launch.js';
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

  it('follows the edits of the case: the result survives closing the dialog, a moved hit and an edited hit are marked, and Go to this hit still finds the columns', async () => {
    const id = await activeCaseId(s.page);
    const confirm = async () => {
      await s.page.keyboard.press('Enter');
      await expect(s.page.getByTestId('preview-card')).toBeVisible();
      await s.page.keyboard.press('Enter');
      await expect(s.page.getByTestId('preview-card')).toHaveCount(0);
    };
    const edit = async (col: number, key: string) => {
      await clickCell(s.page, 0, col);
      await s.page.keyboard.press(key);
      await confirm();
    };
    // a residue inserted into the first gap column of the query row (it takes the place of a gap): the hit keeps its residues, numbered from 2 now, in the same columns
    await clickCell(s.page, 0, 0);
    await s.page.getByTestId('mode-insert').click();
    await s.page.getByTestId('draft-text').fill('G');
    await confirm();
    expect((await activeRows(s))[0]?.[0]).toBe('G');
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-blast').click();
    await expect(s.page.getByTestId('blast-result')).toBeVisible();
    await expect(s.page.getByTestId('blast-stale')).toContainText('carried through the edits');
    await expect(s.page.getByTestId('blast-places')).toContainText('1 moved');
    await expect(s.page.getByTestId('blast-place-0')).toHaveText('moved');
    expect(await s.page.getByTestId('blast-row-0').locator('td').nth(10).textContent()).toBe('6–208');
    await s.page.getByTestId('analysis-close').click();
    // one residue inside the hit replaced: the ends are there, the text between them is not what was aligned
    const cur = (await activeRows(s))[0]?.[30] as string;
    await edit(30, cur === 'A' ? 'c' : 'a');
    expect((await activeRows(s))[0]?.[30]).toBe(cur === 'A' ? 'C' : 'A');
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-blast').click();
    await expect(s.page.getByTestId('blast-places')).toContainText('1 edited inside');
    await expect(s.page.getByTestId('blast-place-0')).toHaveText('edited');
    await expect(s.page.getByTestId('blast-place-note')).toContainText('describes the text that was searched');
    await expect(s.page.getByTestId('blast-align')).toContainText(QSEG.slice(0, 20));
    await s.page.getByTestId('blast-goto').click();
    await expect(s.page.getByTestId('status-bar')).toContainText('Columns 6–208');
    // undo both edits: the case is at the searched revision again and nothing is stale
    await s.page.keyboard.press('Control+z');
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await invoke<{ revisionNumber: number }>(s, 'cases.open', { caseId: id })).revisionNumber).toBe(0);
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-blast').click();
    await expect(s.page.getByTestId('blast-result')).toBeVisible();
    await expect(s.page.getByTestId('blast-stale')).toHaveCount(0);
  });

  it('opens the hit as a new case of two aligned rows (query segment, subject segment) and leaves the searched case as it was', async () => {
    const id = await activeCaseId(s.page);
    const before = await invoke<{ revision: string }>(s, 'cases.open', { caseId: id });
    await s.page.getByTestId('blast-open-hit').click();
    await expect(s.page.getByTestId('analysis-dialog')).toHaveCount(0);
    await expect(s.page.locator('[role=tab]')).toHaveCount(2);
    const childId = await activeCaseId(s.page);
    expect(childId).not.toBe(id);
    const rows = await activeRows(s);
    expect(rows).toHaveLength(2);
    // by the test's own arithmetic: the query segment is the 200 residues taken from the reference, and the subject segment is the same 200
    expect(rows[0]).toBe(QSEG);
    expect(rows[1]).toBe(REF.slice(300, 500));
    const child = await invoke<{ alias: string; derivedFrom: { parentCaseId: string; parentRevision: string; kind: string } | null }>(s, 'cases.open', { caseId: childId });
    expect(child.derivedFrom).toMatchObject({ parentCaseId: id, parentRevision: before.revision, kind: 'blast-hit' });
    expect(child.alias).toContain('BLAST hit: chrA reference 301-500');
    expect((await invoke<{ revision: string }>(s, 'cases.open', { caseId: id })).revision).toBe(before.revision);
  });
});

describe.skipIf(!haveBlast())('BLAST databases built in the program', () => {
  const work = makeWork();
  // a profile folder whose name has spaces, as the folder of a person with a name of two words has: BLAST+ reads a bare space in -db as the end of a name
  const profile = join(work, 'Jane  Smith', 'profile');
  let s: Session;
  const R1 = rnd(300, 21), R2 = rnd(300, 22), R3 = rnd(300, 23);
  beforeAll(async () => {
    s = await launch({ profile: profile, work });
    await openAligned(s, writeText(join(work, 'in', 'dbrecs.fasta'), `>one\n${R1}\n>two\n${R2}\n>three\n${R3}\n`));
  });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const open = async () => {
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-blast').click();
    await expect(s.page.getByTestId('blast-status')).toContainText('is available');
    if ((await s.page.getByTestId('blast-dbs').getAttribute('open')) === null) await s.page.getByTestId('blast-dbs').locator('summary').click();
  };
  const dbRows = () => s.page.locator('[data-testid^="blast-db-db-"]');

  it('builds a database from the records of the case, lists it with its files checked, and says what was built', async () => {
    await open();
    await expect(s.page.getByTestId('blast-dbs-empty')).toBeVisible();
    await expect(s.page.getByTestId('blast-db-build')).toBeDisabled(); // no name yet
    await s.page.getByTestId('blast-db-name').fill('e2e records');
    await s.page.getByTestId('blast-db-scope').selectOption('all');
    await s.page.getByTestId('blast-db-build').click();
    await expect(s.page.getByTestId('blast-db-made')).toContainText('Built “e2e records”: 3 sequences, 900 letters', { timeout: 60_000 });
    await expect(dbRows()).toHaveCount(1);
    const cells = await dbRows().first().locator('td').allTextContents();
    expect(cells.slice(0, 4)).toEqual(['e2e records', 'nucleotide', '3', '900']);
    expect(cells[5]).toContain('3 records of');
    expect(cells[6]).toMatch(/^BLAST\+ \d/);
    expect(cells[7]).toBe('checked');
    // a second database of the same name is refused, with the reason
    await s.page.getByTestId('blast-db-name').fill('E2E Records');
    await s.page.getByTestId('blast-db-build').click();
    await expect(s.page.getByTestId('blast-db-error')).toContainText('already exists');
    await expect(dbRows()).toHaveCount(1);
  });

  it('searches the database it built: each record finds itself, and the result names the database', async () => {
    await s.page.getByTestId('blast-kind').selectOption('built');
    await expect(s.page.getByTestId('blast-built')).toContainText('e2e records (nucleotide, 3 sequences)');
    await s.page.getByTestId('blast-run').click();
    await expect(s.page.getByTestId('blast-result')).toBeVisible({ timeout: 60_000 });
    await expect(s.page.getByTestId('blast-table').locator('tbody tr')).toHaveCount(3);
    const first = await s.page.getByTestId('blast-row-0').locator('td').allTextContents();
    expect(first[0]).toBe('one');
    expect(first[1]).toBe('one');
    expect(first[2]).toBe('100.00');
    expect(first[3]).toBe('300');
    await expect(s.page.getByTestId('blast-provenance')).toContainText('e2e records');
    await expect(s.page.getByTestId('blast-provenance')).toContainText('3 sequences, 900 letters');
  });

  it('builds a database from a FASTA file, finds a damaged one by its file sizes, and removes only the ones the person chooses', async () => {
    await s.page.getByTestId('blast-db-name').fill('from a file');
    await s.page.getByTestId('blast-db-scope').selectOption('fasta');
    await queueOpen(s, [writeText(join(work, 'in', 'refs.fasta'), `>x1\n${rnd(200, 31)}\n>x2\n${rnd(250, 32)}\n`)]);
    await s.page.getByTestId('blast-db-choose').click();
    await expect(s.page.getByTestId('blast-db-file')).toHaveText('refs.fasta');
    await s.page.getByTestId('blast-db-build').click();
    await expect(s.page.getByTestId('blast-db-made')).toContainText('Built “from a file”: 2 sequences, 450 letters', { timeout: 60_000 });
    await expect(dbRows()).toHaveCount(2);
    // damage the second one on disk, as a cut-off copy or a full disk would
    const root = join(profile, 'blast-databases');
    const ids = readdirSync(root).filter((n) => /^db-[0-9a-f]{12}$/.test(n));
    expect(ids).toHaveLength(2);
    const target = ids.find((id) => JSON.parse(readFileSync(join(root, id, 'manifest.json'), 'utf8')).name === 'from a file') as string;
    const nsq = join(root, target, 'db.nsq');
    writeFileSync(nsq, readFileSync(nsq).subarray(0, 20));
    await s.page.getByTestId('analysis-close').click();
    await open();
    await expect(s.page.getByTestId(`blast-db-state-${target}`)).toContainText('damaged: db.nsq has 20 bytes');
    await s.page.getByTestId('blast-kind').selectOption('built');
    await expect(s.page.getByTestId('blast-built').locator('option')).toHaveCount(1); // only the intact one can be searched
    // Remove asks first; Keep it leaves the database; Remove it takes the folder away and nothing else
    await s.page.getByTestId(`blast-db-remove-${target}`).click();
    await s.page.getByRole('button', { name: 'Keep it' }).click();
    await expect(dbRows()).toHaveCount(2);
    await s.page.getByTestId(`blast-db-remove-${target}`).click();
    await s.page.getByTestId(`blast-db-remove-yes-${target}`).click();
    await expect(dbRows()).toHaveCount(1);
    expect(existsSync(join(root, target))).toBe(false);
    expect(readdirSync(root).filter((n) => /^db-/.test(n))).toHaveLength(1);
    const keep = ids.find((id) => id !== target) as string;
    await s.page.getByTestId(`blast-db-remove-${keep}`).click();
    await s.page.getByTestId(`blast-db-remove-yes-${keep}`).click();
    await expect(s.page.getByTestId('blast-dbs-empty')).toBeVisible();
    expect(readdirSync(root)).toEqual([]);
  });
});

describe.skipIf(!haveBlast())('a BLAST+ result read from a file', () => {
  const work = makeWork();
  let s: Session;
  const Q1 = rnd(300, 41), Q2 = rnd(300, 42);
  let xmlPath = '';
  beforeAll(async () => {
    // the search is run by hand, outside the program, the way a result from another computer or another tool would be
    const dir = join(work, 'by-hand');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'q.fa'), `>imp one\n${Q1}\n>imp two\n${Q2}\n`);
    writeFileSync(join(dir, 's.fa'), `>t1 first target\n${Q1.slice(40, 240)}\n>t2 second target\n${Q2.slice(10, 260)}\n`);
    execFileSync('makeblastdb', ['-in', 's.fa', '-dbtype', 'nucl', '-out', 'db', '-parse_seqids'], { cwd: dir, stdio: 'ignore' });
    execFileSync('blastn', ['-query', 'q.fa', '-db', 'db', '-outfmt', '5', '-evalue', '1e-10', '-task', 'blastn', '-dust', 'no', '-out', 'result.xml'], { cwd: dir, stdio: 'ignore' });
    xmlPath = join(dir, 'result.xml');
    s = await launch({ profile: join(work, 'profile'), work });
    await openAligned(s, writeText(join(work, 'in', 'imp.fasta'), `>imp one\n${Q1}\n>imp two\n${Q2}\n`));
  });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('reads the XML of a search run elsewhere, shows its hits like a search made here, and says the program did not run it', async () => {
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-blast').click();
    await expect(s.page.getByTestId('blast-status')).toContainText('is available');
    // a file that is not BLAST+ XML is refused with what to choose instead, and nothing is shown
    await queueOpen(s, [writeText(join(work, 'in', 'not-xml.fasta'), `>x\n${rnd(50, 3)}\n`)]);
    await s.page.getByTestId('blast-import').click();
    await expect(s.page.getByTestId('blast-error')).toContainText('not BLAST+ XML');
    await expect(s.page.getByTestId('blast-error')).toContainText('-outfmt 5');
    await expect(s.page.getByTestId('blast-result')).toHaveCount(0);
    // the XML itself
    await queueOpen(s, [xmlPath]);
    await s.page.getByTestId('blast-import').click();
    await expect(s.page.getByTestId('blast-result')).toBeVisible({ timeout: 60_000 });
    await expect(s.page.getByTestId('blast-error')).toHaveCount(0);
    await expect(s.page.getByTestId('blast-table').locator('tbody tr')).toHaveCount(2);
    const a = await s.page.getByTestId('blast-row-0').locator('td').allTextContents();
    expect([a[0], a[1], a[2], a[3], a[6], a[7]]).toEqual(['imp one', 'first target', '100.00', '200', '41–240', '1–200']);
    const b = await s.page.getByTestId('blast-row-1').locator('td').allTextContents();
    expect([b[0], b[1], b[2], b[3], b[6], b[7]]).toEqual(['imp two', 'second target', '100.00', '250', '11–260', '1–250']);
    await expect(s.page.getByTestId('blast-imported')).toContainText('Read from the file result.xml');
    await expect(s.page.getByTestId('blast-imported')).toContainText('2 of 2 queries tied to records of this case');
    await expect(s.page.getByTestId('blast-imported')).toContainText('the command is not known');
    await expect(s.page.getByTestId('blast-provenance')).not.toContainText('Command:');
    await expect(s.page.getByTestId('blast-warnings')).toContainText('did not run the search');
  });

  it('goes to a hit of the imported result and opens it as a case that names the file', async () => {
    await s.page.getByTestId('blast-row-1').click();
    await s.page.getByTestId('blast-goto').click();
    await expect(s.page.getByTestId('status-bar')).toContainText('Columns 11–260');
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-blast').click();
    await s.page.getByTestId('blast-row-0').click();
    await s.page.getByTestId('blast-open-hit').click();
    await expect.poll(async () => (await activeRows(s)).length).toBe(2);
    const rows = await activeRows(s);
    expect(rows.map((r) => r.replace(/-/g, ''))).toEqual([Q1.slice(40, 240), Q1.slice(40, 240)]);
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
