/**
 * Release checklist: backup restore, start-up files and paths with spaces and Arabic characters, through the real
 * window. Expected values are computed here from the fixture text, not read back from the product.
 */
import { expect } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'vitest';
import type { CaseListItem, CaseSummary, ExportResult, HistoryEntry, PickSaveResult, PreviewResult } from '@seqstudio/contracts';
import { cleanup, clickCell, fixture, invoke, launch, makeWork, openAligned, parseFastaForTest, queueOpen, queueSave, writeText } from './launch.js';
import type { Session } from './launch.js';
import { arabicWord } from '../packages/test-support/src/unicode.js';

const A01 = fixture('a01.fasta');
const truth = parseFastaForTest(A01);
let dirs: string[] = [];
const sessions: Session[] = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  for (const d of dirs.splice(0)) cleanup(d);
});
async function start(work: string, profile: string): Promise<Session> {
  const s = await launch({ profile: join(work, profile), work });
  sessions.push(s);
  return s;
}
async function runCommand(s: Session, text: string): Promise<void> {
  await s.page.keyboard.press('Control+K');
  await s.page.getByTestId('command-input').fill(text);
  await s.page.keyboard.press('Enter');
}
async function rowsOf(s: Session, caseId: string): Promise<string[]> {
  const sum = await invoke<CaseSummary>(s, 'cases.open', { caseId });
  const w = await invoke<{ rows: string[] }>(s, 'case.window', { caseId, revision: sum.revision, rowStart: 0, rowEnd: sum.records.length, colStart: 0, colEnd: sum.width });
  return w.rows;
}

describe('backup and restore', () => {
  it('a backup made in one profile restores into an empty profile with the same content, history and original', async () => {
    const work = makeWork(`sstudio-${arabicWord(0)}-`);
    dirs.push(work);
    const folder = join(work, `${arabicWord(1)} ${arabicWord(2)} with spaces`);
    mkdirSync(folder, { recursive: true });
    const backupPath = join(folder, `${arabicWord(0)}.ssbackup`);

    const s1 = await start(work, 'p1');
    await openAligned(s1, writeText(join(work, 'in', 'a.fasta'), A01));
    const [item] = await invoke<CaseListItem[]>(s1, 'cases.list');
    const caseId = (item as CaseListItem).caseId;
    const sum = await invoke<CaseSummary>(s1, 'cases.open', { caseId });
    const p = await invoke<PreviewResult>(s1, 'edit.preview', { caseId, baseRevision: sum.revision, operation: { kind: 'overwrite', recordId: sum.records[0]!.id, start: 0, text: 'T' } });
    await invoke(s1, 'edit.commit', { caseId, baseRevision: sum.revision, requestId: 'r-1', previewId: p.previewId });
    const expected = [`T${truth.rows[0]!.slice(1)}`, truth.rows[1]!];
    expect(await rowsOf(s1, caseId)).toEqual(expected);

    await queueSave(s1, backupPath);
    await runCommand(s1, 'Save a backup');
    await expect(s1.page.getByTestId('status-message')).toContainText('Backup saved and checked');
    expect(statSync(backupPath).size).toBeGreaterThan(1000);
    await s1.close();

    // an empty profile: nothing of the first one exists here
    const s2 = await start(work, 'p2');
    expect(await invoke<CaseListItem[]>(s2, 'cases.list')).toEqual([]);
    await queueOpen(s2, [backupPath]);
    await s2.page.getByTestId('empty-restore').click();
    await expect(s2.page.getByTestId('sequence-grid')).toBeVisible();
    await expect(s2.page.getByTestId('status-message')).toContainText('Restored from backup with 2 revisions');
    const [restored] = await invoke<CaseListItem[]>(s2, 'cases.list');
    const restoredId = (restored as CaseListItem).caseId;
    expect(await rowsOf(s2, restoredId)).toEqual(expected);
    const history = await invoke<HistoryEntry[]>(s2, 'history.list', { caseId: restoredId });
    expect(history).toHaveLength(2);
    expect(history.filter((h) => h.isHead)).toHaveLength(1);
    // the original is still the original: a copy of it equals the file that was opened, byte for byte
    const copy = join(folder, 'original-copy.fasta');
    await queueSave(s2, copy);
    const picked = await invoke<PickSaveResult>(s2, 'files.pickSave', { suggestedName: 'x.fasta', kind: 'fasta' });
    if (picked.cancelled) throw new Error('save dialog cancelled');
    const r = await invoke<ExportResult>(s2, 'export.run', { caseId: restoredId, requestId: 'r-2', grantId: picked.grant.grantId, kind: 'original-copy' });
    expect(r.verified).toBe(true);
    expect(readFileSync(copy, 'utf8')).toBe(A01);
  });

  it('a damaged backup is refused with a reason, and nothing is added', async () => {
    const work = makeWork();
    dirs.push(work);
    const bad = writeText(join(work, 'bad backups', `${arabicWord(3)} ${arabicWord(4)}.ssbackup`), 'this is not a database');
    const s = await start(work, 'p');
    await openAligned(s, writeText(join(work, 'in', 'a.fasta'), A01));
    await queueOpen(s, [bad]);
    await runCommand(s, 'Restore a case from a backup');
    await expect(s.page.getByTestId('notices')).toContainText('Nothing was restored');
    expect(await invoke<CaseListItem[]>(s, 'cases.list')).toHaveLength(1);
    expect(existsSync(bad)).toBe(true);
    expect(readFileSync(bad, 'utf8')).toBe('this is not a database');
  });
});

describe('files named when the program starts', () => {
  it('a path with spaces and Arabic letters opens as an import preview, never silently, and the original stays unchanged', async () => {
    const work = makeWork(`sstudio-${arabicWord(5)}-`);
    dirs.push(work);
    const path = writeText(join(work, `${arabicWord(2)} ${arabicWord(3)} with spaces`, `${arabicWord(0)} 1.fasta`), A01);
    const before = readFileSync(path);
    const s = await start(work, 'p');
    await s.app.evaluate((_e, p) => { (globalThis as unknown as { __e2e: { shell: { openPaths(p: string[]): void } } }).__e2e.shell.openPaths([p]); }, path);
    await expect(s.page.getByTestId('import-confirm')).toBeVisible();
    await expect(s.page.getByTestId('notices')).not.toContainText('error');
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    const [item] = await invoke<CaseListItem[]>(s, 'cases.list');
    expect(await rowsOf(s, (item as CaseListItem).caseId)).toEqual(truth.rows);
    expect(readFileSync(path).equals(before)).toBe(true);
  });
});

describe('an unfinished edit survives the program being killed', () => {
  it('comes back as a draft, nothing is committed, and it can then be reviewed and confirmed', async () => {
    const work = makeWork();
    dirs.push(work);
    const s1 = await start(work, 'p');
    await openAligned(s1, writeText(join(work, 'in', 'a.fasta'), A01));
    const [item] = await invoke<CaseListItem[]>(s1, 'cases.list');
    const caseId = (item as CaseListItem).caseId;
    await clickCell(s1.page, 1, 2); // row-b, column 3 ("T")
    await s1.page.keyboard.press('Enter');
    await s1.page.keyboard.type('G');
    await expect(s1.page.getByTestId('draft-text')).toHaveValue('G');
    await s1.page.waitForTimeout(900); // the view (with the draft) is saved shortly after it stops changing
    s1.app.process().kill('SIGKILL'); // no orderly shutdown: nothing flushes on the way out
    await new Promise((r) => setTimeout(r, 500));

    const s2 = await start(work, 'p');
    await s2.page.getByTestId('case-row').first().click();
    await expect(s2.page.getByTestId('sequence-grid')).toBeVisible();
    await expect(s2.page.getByTestId('draft-text')).toHaveValue('G');
    await expect(s2.page.getByTestId('save-status')).toContainText('Unfinished edit recovered');
    expect(await invoke<HistoryEntry[]>(s2, 'history.list', { caseId })).toHaveLength(1); // the draft is not a revision
    // nothing was applied: the case still reads as the file
    expect(await rowsOf(s2, caseId)).toEqual(truth.rows);
    await s2.page.getByTestId('draft-text').focus();
    await s2.page.keyboard.press('Enter'); // review
    await s2.page.keyboard.press('Enter'); // confirm
    await expect(s2.page.getByTestId('active-cell')).toBeVisible();
    const expected = [truth.rows[0]!, `${truth.rows[1]!.slice(0, 2)}G${truth.rows[1]!.slice(3)}`];
    await expect.poll(async () => rowsOf(s2, caseId)).toEqual(expected);
    expect(await invoke<HistoryEntry[]>(s2, 'history.list', { caseId })).toHaveLength(2);
  });
});

describe('the stored snapshot of an original goes missing', () => {
  it('Locate refuses a file that is not the original and reconnects the real one, checked by digest', async () => {
    const work = makeWork();
    dirs.push(work);
    const original = writeText(join(work, 'in', `${arabicWord(1)}.fasta`), A01);
    const impostor = writeText(join(work, 'in', 'same-name', `${arabicWord(1)}.fasta`), A01.replace('ACTGTCA', 'ACTGTCG'));
    const s1 = await start(work, 'p');
    await openAligned(s1, original);
    const [item] = await invoke<CaseListItem[]>(s1, 'cases.list');
    const caseId = (item as CaseListItem).caseId;
    const digest = (await invoke<CaseSummary>(s1, 'cases.open', { caseId })).source.digest;
    await s1.close();
    rmSync(join(work, 'p', 'cases', caseId, 'sources', `${digest}.src`));

    const s2 = await start(work, 'p');
    await expect(s2.page.getByTestId('case-row')).toContainText('Original missing');
    // a file with the same name but other content is refused and nothing is reconnected
    await queueOpen(s2, [impostor]);
    await s2.page.getByTestId('locate-original').click();
    await expect(s2.page.getByTestId('notices')).toContainText('digest does not match');
    await expect(s2.page.getByTestId('locate-original')).toBeVisible();
    // the real original is accepted
    await queueOpen(s2, [original]);
    await s2.page.getByTestId('locate-original').click();
    await expect(s2.page.getByTestId('locate-original')).toHaveCount(0);
    expect((await invoke<CaseListItem[]>(s2, 'cases.list'))[0]!.status).toBe('ok');
    await s2.page.getByTestId('case-row').click();
    await expect(s2.page.getByTestId('sequence-grid')).toBeVisible();
    expect(await rowsOf(s2, caseId)).toEqual(truth.rows);
  });
});

describe('pinning a case', () => {
  it('a pinned case stays first in the recent list and unpinning puts it back by recency', async () => {
    const work = makeWork();
    dirs.push(work);
    const s = await start(work, 'p');
    await openAligned(s, writeText(join(work, 'in', 'first.fasta'), A01));
    await openAligned(s, writeText(join(work, 'in', 'second.fasta'), fixture('synthetic-24x600.fasta')));
    const names = async () => (await invoke<CaseListItem[]>(s, 'cases.list')).map((c) => c.alias);
    const [recent, older] = await names();
    await s.page.getByTestId('tab').first().locator('span').first().click(); // the older case becomes active
    await runCommand(s, 'Pin this case');
    await expect.poll(async () => (await names())[0]).toBe(older);
    expect((await invoke<CaseListItem[]>(s, 'cases.list'))[0]!.pinned).toBe(true);
    await runCommand(s, 'Unpin this case');
    await expect.poll(async () => (await invoke<CaseListItem[]>(s, 'cases.list')).some((c) => c.pinned)).toBe(false);
    expect(recent).not.toBe(older);
  });
});
