import { expect } from '@playwright/test';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { blockedRequests, cleanup, fixture, invoke, launch, makeWork, queueOpen, writeText } from './launch.js';
import type { Session } from './launch.js';

const A01 = fixture('a01.fasta');

async function openFile(s: Session, path: string): Promise<void> {
  await queueOpen(s, [path]);
  if (await s.page.getByTestId('empty-open').count()) await s.page.getByTestId('empty-open').click();
  else await s.page.getByTestId('open-file').click();
  await s.page.getByTestId('alpha-dna').check();
  await s.page.getByTestId('import-confirm').click();
  await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
}

async function activeRows(s: Session): Promise<string[]> {
  const list = await invoke<{ caseId: string }[]>(s, 'cases.list');
  // the most recently opened case is the active tab
  const active = await s.page.evaluate(() => document.querySelector('[role=tab][aria-selected=true] span')?.getAttribute('title') ?? '');
  const caseId = (await Promise.all(list.map(async (c) => ({ c, sum: await invoke<{ alias: string; revision: string; width: number; records: unknown[] }>(s, 'cases.open', { caseId: c.caseId }) }))))
    .find((x) => x.sum.alias === active);
  if (!caseId) throw new Error('active case not found');
  return (await invoke<{ rows: string[] }>(s, 'case.window', { caseId: caseId.c.caseId, revision: caseId.sum.revision, rowStart: 0, rowEnd: caseId.sum.records.length, colStart: 0, colEnd: caseId.sum.width })).rows;
}

async function openChecks(s: Session): Promise<void> {
  await s.page.getByTestId('view-menu').click();
  await s.page.getByTestId('open-checks').click();
  await expect(s.page.getByTestId('checks-dialog')).toBeVisible();
}

describe('P5 demonstrations on A01 through the real interface', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => {
    s = await launch({ profile: join(work, 'profile'), work });
  });
  afterAll(async () => {
    await s?.close();
    cleanup(work);
  });

  it('production check: a user-requested review of ambiguous positions flags column 6 and Keep as recorded changes nothing', async () => {
    await openFile(s, writeText(join(work, 'in', 'a01-check.fasta'), A01));
    await openChecks(s);
    await expect(s.page.getByTestId('assistance-off')).toContainText('Assistance is off');
    // only the local checks are offered by default; the fixture is a test-build option
    await s.page.getByTestId('run-checks').click();
    await expect(s.page.getByTestId('checks-dialog')).toBeHidden();
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('F8');
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 6 · Sequence 5 · N');
    const card = s.page.getByTestId('review-card');
    await expect(card).toBeVisible();
    await expect(s.page.getByTestId('review-observation')).toHaveText('N is recorded here. The source file has no quality scores. Keep it or inspect the original.');
    await expect(s.page.getByTestId('accept')).toHaveCount(0); // a flag has no Accept
    await expect(card).not.toContainText('C from');
    await s.page.getByTestId('resolve').click();
    await expect(s.page.getByTestId('review-card')).toHaveCount(0);
    expect(await activeRows(s)).toEqual(['AC-GTNA', 'ACTGTCA']);
    await expect(s.page.getByTestId('undo')).toBeDisabled(); // no revision was created
  });

  it('contract test with the test fixture: Accept, Modify, Reject and Later on separate clean copies', async () => {
    const copy = (name: string) => writeText(join(work, 'in', `${name}.fasta`), A01.replace('row-a', `row-a-${name}`));
    const run = async () => {
      await openChecks(s);
      await s.page.getByTestId('provider-test-fixture').check();
      await s.page.getByTestId('run-checks').click();
      await expect(s.page.getByTestId('checks-dialog')).toBeHidden();
      await s.page.getByTestId('sequence-grid').focus();
      await s.page.keyboard.press('F8');
      await expect(s.page.getByTestId('review-card')).toContainText('Test fixture');
    };
    // Accept
    await openFile(s, copy('accept'));
    await run();
    await expect(s.page.getByTestId('proposal')).toContainText('replace with C');
    await s.page.getByTestId('accept').click();
    expect(await activeRows(s)).toEqual(['AC-GTCA', 'ACTGTCA']);
    await expect(s.page.getByTestId('undo')).toBeEnabled();
    // Modify (needs a preview of my version first)
    await openFile(s, copy('modify'));
    await run();
    await s.page.getByTestId('modify-text').fill('G');
    await s.page.getByTestId('modify').click();
    await expect(s.page.getByTestId('review-preview')).toContainText('G');
    await s.page.getByTestId('confirm-modify').click();
    expect(await activeRows(s)).toEqual(['AC-GTGA', 'ACTGTCA']);
    // Reject
    await openFile(s, copy('reject'));
    await run();
    await s.page.getByTestId('reject').click();
    expect(await activeRows(s)).toEqual(['AC-GTNA', 'ACTGTCA']);
    await expect(s.page.getByTestId('undo')).toBeDisabled();
    // Later
    await openFile(s, copy('later'));
    await run();
    await s.page.getByTestId('defer').click();
    expect(await activeRows(s)).toEqual(['AC-GTNA', 'ACTGTCA']);
    await expect(s.page.getByTestId('review-card')).toContainText('decide later');
    await expect(s.page.getByTestId('undo')).toBeDisabled();
  });

  it('undo marks the accepted item as reversed and the Changes list can find it', async () => {
    await s.page.getByText('a01-check', { exact: false }).first().click().catch(() => undefined);
    // switch to the "accept" tab
    await s.page.locator('[role=tab]').filter({ hasText: 'accept' }).locator('span').first().click();
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+z');
    expect(await activeRows(s)).toEqual(['AC-GTNA', 'ACTGTCA']);
    await s.page.getByTestId('open-compare').click();
    const items = s.page.getByTestId('review-items');
    await expect(items).toContainText('Reversed');
    await s.page.getByTestId('filter-reversed').uncheck();
    await s.page.getByTestId('filter-reversed').check();
  });

  it('made no network request', async () => {
    expect(await blockedRequests(s)).toEqual([]);
  });
});
