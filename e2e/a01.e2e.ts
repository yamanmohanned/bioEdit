import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { blockedRequests, cellPoint, cleanup, fixture, invoke, launch, makeWork, queueOpen, queueSave, writeText } from './launch.js';
import type { Session } from './launch.js';

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const A01 = fixture('a01.fasta');

describe('A01 acceptance case through the real application', () => {
  const work = makeWork();
  const profile = join(work, 'profile');
  const source = writeText(join(work, 'inputs', 'a01.fasta'), A01);
  const sourceDigest = sha(readFileSync(source));
  let s: Session;

  beforeAll(async () => {
    s = await launch({ profile, work });
  });
  afterAll(async () => {
    await s?.close();
    cleanup(work);
  });

  it('opens A01 as an alignment of 2 records and 7 columns with the digest captured', async () => {
    await expect(s.page.getByTestId('empty-state')).toBeVisible();
    await queueOpen(s, [source]);
    await s.page.getByTestId('empty-open').click();
    const dlg = s.page.getByTestId('import-dialog');
    await expect(dlg).toBeVisible();
    // ACGTN fits DNA and protein: the person has to say which.
    await expect(s.page.getByTestId('import-confirm')).toBeDisabled();
    await s.page.getByTestId('alpha-dna').check();
    await expect(s.page.getByTestId('as-alignment')).toBeChecked();
    await expect(s.page.getByTestId('import-confirm')).toBeEnabled();
    await s.page.getByTestId('import-confirm').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await expect(s.page.getByTestId('gutter')).toContainText('row-a');
    await expect(s.page.getByTestId('gutter')).toContainText('row-b');
    const list = await invoke<{ caseId: string }[]>(s, 'cases.list');
    expect(list).toHaveLength(1);
    const sum = await invoke<{ width: number; records: unknown[]; source: { digest: string; verified: boolean } }>(s, 'cases.open', { caseId: list[0]?.caseId });
    expect(sum.width).toBe(7);
    expect(sum.records).toHaveLength(2);
    expect(sum.source.digest).toBe(sourceDigest);
    expect(sum.source.verified).toBe(true);
  });

  it('reads out column 3 as a gap and column 6 as sequence 5 N', async () => {
    const p3 = await cellPoint(s.page, 0, 2);
    await s.page.mouse.click(p3.x, p3.y);
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 3 · Gap · between sequence 2 and 3');
    const p6 = await cellPoint(s.page, 0, 5);
    await s.page.mouse.click(p6.x, p6.y);
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 6 · Sequence 5 · N');
    await s.page.keyboard.press('ArrowDown');
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 6 · Sequence 6 · C');
    await s.page.keyboard.press('ArrowUp');
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 6 · Sequence 5 · N');
  });

  it('previews and confirms N to C by keyboard only, leaving row B alone', async () => {
    await s.page.keyboard.press('c');
    await expect(s.page.getByTestId('draft-text')).toHaveValue('C');
    await s.page.keyboard.press('Enter');
    const card = s.page.getByTestId('preview-card');
    await expect(card).toBeVisible();
    await expect(card).toContainText('1 substitution');
    await expect(card).toContainText('N');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 6 · Sequence 5 · C');
    const list = await invoke<{ caseId: string }[]>(s, 'cases.list');
    const caseId = list[0]?.caseId as string;
    const sum = await invoke<{ revision: string }>(s, 'cases.open', { caseId });
    const w = await invoke<{ rows: string[] }>(s, 'case.window', { caseId, revision: sum.revision, rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 7 });
    expect(w.rows).toEqual(['AC-GTCA', 'ACTGTCA']);
    // the grid has focus again so the person can keep working
    await expect(s.page.getByTestId('sequence-grid')).toBeFocused();
  });

  it('undo and redo move between AC-GTNA and AC-GTCA', async () => {
    const caseId = ((await invoke<{ caseId: string }[]>(s, 'cases.list'))[0] as { caseId: string }).caseId;
    const rowA = async () => {
      const sum = await invoke<{ revision: string }>(s, 'cases.open', { caseId });
      return (await invoke<{ rows: string[] }>(s, 'case.window', { caseId, revision: sum.revision, rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 7 })).rows[0];
    };
    await s.page.keyboard.press('Control+z');
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 6 · Sequence 5 · N');
    expect(await rowA()).toBe('AC-GTNA');
    await s.page.keyboard.press('Control+y');
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 6 · Sequence 5 · C');
    expect(await rowA()).toBe('AC-GTCA');
  });

  it('survives closing and reopening the application', async () => {
    const lst = await invoke<{ caseId: string }[]>(s, 'cases.list');
    console.log('VIEW-BEFORE-CLOSE', JSON.stringify((await invoke<{ view: unknown }>(s, 'cases.open', { caseId: lst[0]?.caseId })).view));
    await s.close();
    s = await launch({ profile, work });
    await expect(s.page.getByTestId('recent-list')).toContainText('a01');
    await s.page.getByTestId('recent-list').getByRole('button').first().click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 6 · Sequence 5 · C');
    await expect(s.page.getByTestId('undo')).toBeEnabled();
  });

  it('exports aligned FASTA, verifies it, and the original file is byte-identical', async () => {
    const out = join(work, 'out', 'a01-reviewed.fasta');
    mkdirSync(join(work, 'out'), { recursive: true });
    await queueSave(s, out);
    await s.page.keyboard.press('Control+e');
    const dlg = s.page.getByTestId('export-dialog');
    await expect(dlg).toBeVisible();
    await expect(s.page.getByTestId('export-checks')).toContainText('Passed');
    await expect(s.page.getByTestId('export-checks')).not.toContainText('Failed');
    await s.page.getByTestId('export-close').click();
    const bytes = readFileSync(out, 'utf8');
    expect(bytes).toBe('>row-a\nAC-GTCA\n>row-b\nACTGTCA\n');
    expect(sha(readFileSync(source))).toBe(sourceDigest);
    expect(readFileSync(source, 'utf8')).toBe(A01);
  });

  it('restores the original revision as a new reversible revision', async () => {
    const caseId = ((await invoke<{ caseId: string }[]>(s, 'cases.list'))[0] as { caseId: string }).caseId;
    await s.page.keyboard.press('Control+h');
    const panel = s.page.getByTestId('history-panel');
    await expect(panel).toBeVisible();
    const before = await panel.getByTestId('history-item').count();
    await panel.getByTestId('history-item').last().getByTestId('restore').click();
    await expect.poll(async () => panel.getByTestId('history-item').count()).toBe(before + 1);
    const sum = await invoke<{ revision: string }>(s, 'cases.open', { caseId });
    const w = await invoke<{ rows: string[] }>(s, 'case.window', { caseId, revision: sum.revision, rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 7 });
    expect(w.rows).toEqual(['AC-GTNA', 'ACTGTCA']);
    await s.page.keyboard.press('Escape');
    await s.page.keyboard.press('Control+z');
    const sum2 = await invoke<{ revision: string }>(s, 'cases.open', { caseId });
    const w2 = await invoke<{ rows: string[] }>(s, 'case.window', { caseId, revision: sum2.revision, rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 7 });
    expect(w2.rows).toEqual(['AC-GTCA', 'ACTGTCA']);
  });

  it('made no network request while running', async () => {
    expect(await blockedRequests(s)).toEqual([]);
  });
});
