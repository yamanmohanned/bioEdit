/**
 * Projects and the narrowed Cases list in the real window (Milestone 3, G5): a person makes a project, adds three cases with roles, says
 * which two go together, finds cases by name, project, pin and state, keeps a query as a saved filter, closes the program, removes a
 * case folder by hand, opens the program again, and finds the project, the filter and the damaged member as they were left. No case
 * is changed by any of it.
 */
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, describe, it } from 'vitest';
import { cleanup, invoke, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

const FASTA = (tag: string) => `>${tag}1\nACGTACGTACGT\n>${tag}2\nACGTACGAACGT\n`;

describe('projects and the Cases list', () => {
  const work = makeWork();
  const profile = join(work, 'profile');
  let s: Session;
  let ids: Record<string, string> = {};
  afterAll(async () => { await s?.close(); cleanup(work); });
  const page = () => s.page;
  const rows = () => page().getByTestId('member-row');
  const rowOf = (caseId: string) => page().locator(`[data-testid=member-row][data-case="${caseId}"]`);
  const members = () => rows().evaluateAll((els) => els.map((e) => `${e.querySelector('[data-testid=member-open]')?.textContent?.trim()}:${(e.querySelector('[data-testid=member-role]') as HTMLSelectElement).value}`));
  const results = () => page().locator('[data-testid=case-results] li button[data-testid=case-row] > span > span:first-child').allInnerTexts();
  const openProjects = async () => {
    await page().getByTestId('more-menu').click();
    await page().getByTestId('projects-open').click();
    await expect(page().getByTestId('projects-dialog')).toBeVisible();
  };
  const closeDialog = async () => { await page().keyboard.press('Escape'); await expect(page().getByTestId('projects-dialog')).toHaveCount(0); };
  const palette = async (text: string) => { await page().keyboard.press('Control+k'); await page().keyboard.type(text); await page().keyboard.press('Enter'); };
  const openSwitcher = async () => { await palette('Switch case'); await expect(page().getByTestId('switcher')).toBeVisible(); };
  const closeSwitcher = async () => { await page().keyboard.press('Escape'); await expect(page().getByTestId('switcher')).toHaveCount(0); };
  const add = async (alias: string, role: string) => {
    const before = await rows().count();
    await page().getByTestId('add-case').selectOption({ label: alias });
    await page().getByTestId('add-role').selectOption(role);
    await page().getByTestId('add-go').click();
    await expect(rows()).toHaveCount(before + 1);
  };

  it('makes a project of three cases with roles and says which two go together; it is the same when the dialog is closed and opened', async () => {
    s = await launch({ profile, work });
    for (const t of ['alpha', 'beta', 'gamma']) await openAligned(s, writeText(join(work, 'in', `${t}.fasta`), FASTA(t)));
    const list = await invoke<{ caseId: string; alias: string }[]>(s, 'cases.list', {});
    ids = Object.fromEntries(list.map((c) => [c.alias, c.caseId]));
    expect(Object.keys(ids).sort()).toEqual(['alpha', 'beta', 'gamma']);

    await openProjects();
    await expect(page().getByTestId('projects-empty')).toBeVisible();
    await page().getByTestId('project-new-name').fill('Trio');
    await page().getByTestId('project-create').click();
    await expect(page().getByTestId('project-item')).toHaveCount(1);
    await expect(page().getByTestId('members-empty')).toBeVisible();
    await add('alpha', 'input');
    await add('beta', 'reference');
    await add('gamma', 'trace');
    expect(await members()).toEqual(['alpha:input', 'beta:reference', 'gamma:trace']);
    // nothing is joined by itself
    expect(await page().getByTestId('member-assoc').evaluateAll((els) => els.map((e) => (e as HTMLSelectElement).value))).toEqual(['', '', '']);
    await rowOf(ids['alpha'] as string).getByTestId('member-assoc').selectOption(ids['beta'] as string);
    await expect(rowOf(ids['alpha'] as string).getByTestId('member-assoc')).toHaveValue(ids['beta'] as string);
    await expect(rowOf(ids['beta'] as string).getByTestId('member-assoc')).toHaveValue('');
    // a second project of two cases, and a third that is made and deleted
    await page().getByTestId('project-new-name').fill('Pair');
    await page().getByTestId('project-create').click();
    await expect(page().getByTestId('members-empty')).toBeVisible();
    await add('alpha', 'other');
    await add('beta', 'other');
    await page().getByTestId('project-new-name').fill('Scratch');
    await page().getByTestId('project-create').click();
    await expect(page().getByTestId('members-empty')).toBeVisible();
    await add('gamma', 'other');
    await page().getByTestId('project-delete').click();
    await page().getByTestId('project-delete-confirm').click();
    await expect(page().getByTestId('project-item')).toHaveCount(2);
    await expect(page().getByTestId('tab')).toHaveCount(3); // the cases are still open

    await closeDialog();
    await openProjects();
    await page().locator('[data-testid=project-item]', { hasText: 'Trio' }).click();
    await expect(rows()).toHaveCount(3);
    expect(await members()).toEqual(['alpha:input', 'beta:reference', 'gamma:trace']);
    await expect(rowOf(ids['alpha'] as string).getByTestId('member-assoc')).toHaveValue(ids['beta'] as string);
    await expect(page().getByTestId('projects-error')).toHaveCount(0);
    // a name that is taken is said, and nothing changes
    await page().getByTestId('project-new-name').fill('trio');
    await page().getByTestId('project-create').click();
    await expect(page().getByTestId('projects-error')).toContainText('A project with that name exists.');
    await closeDialog();
  });

  it('narrows the Cases list by name, by project, by pin and by state, and a saved filter brings the same list back', async () => {
    await invoke(s, 'cases.pin', { caseId: ids['gamma'], pinned: true });
    await openSwitcher();
    await expect(page().getByTestId('case-count')).toHaveText('3 of 3 cases');
    await page().getByTestId('case-text').fill('BET');
    await expect(page().getByTestId('case-count')).toHaveText('1 of 3 cases');
    expect(await results()).toEqual(['beta']);
    await expect(page().getByTestId('case-projects')).toHaveText('In Pair, Trio');
    await page().getByTestId('case-clear').click();
    await expect(page().getByTestId('case-count')).toHaveText('3 of 3 cases');
    await page().getByTestId('case-project').selectOption({ label: 'Pair' });
    await expect(page().getByTestId('case-count')).toHaveText('2 of 3 cases');
    expect((await results()).map((t) => t.replace(' 📌', '')).sort()).toEqual(['alpha', 'beta']);
    await page().getByTestId('case-pinned').selectOption('yes');
    await expect(page().getByText('No case matches.')).toBeVisible();
    await page().getByTestId('case-clear').click();
    await page().getByTestId('case-pinned').selectOption('yes');
    await expect(page().getByTestId('case-count')).toHaveText('1 of 3 cases');
    expect((await results()).map((t) => t.replace(' 📌', ''))).toEqual(['gamma']);
    await page().getByTestId('case-clear').click();
    await page().getByTestId('case-state').selectOption('needs-recovery');
    await expect(page().getByText('No case matches.')).toBeVisible();
    await page().getByTestId('case-clear').click();
    // a query that is kept under a name and used again
    await page().getByTestId('case-project').selectOption({ label: 'Pair' });
    await page().getByTestId('case-pinned').selectOption('no');
    await expect(page().getByTestId('case-count')).toHaveText('2 of 3 cases');
    await expect.poll(async () => (await results()).length).toBe(2);
    await expect(page().getByTestId('filter-save')).toBeDisabled();
    await page().getByTestId('filter-name').fill('Pair, not pinned');
    await page().getByTestId('filter-save').click();
    await expect(page().getByTestId('filter-apply')).toHaveValue(/flt-/);
    await page().getByTestId('case-clear').click();
    await expect(page().getByTestId('case-count')).toHaveText('3 of 3 cases');
    await page().getByTestId('filter-apply').selectOption({ label: 'Pair, not pinned' });
    await expect(page().getByTestId('case-count')).toHaveText('2 of 3 cases');
    expect((await results()).sort()).toEqual(['alpha', 'beta']);
    await closeSwitcher();
  });

  it('after the program is closed and a case folder is removed by hand, the project, its roles and the filter are as they were, the member that needs recovery says so, and the rest can be opened together', async () => {
    await s.close();
    rmSync(join(profile, 'cases', ids['gamma'] as string), { recursive: true, force: true });
    s = await launch({ profile, work });
    await expect(page().getByTestId('tab')).toHaveCount(0);
    await expect(page().getByTestId('case-row')).toHaveCount(3);
    await page().getByTestId('empty-projects').click();
    await expect(page().getByTestId('project-item')).toHaveCount(2);
    await page().locator('[data-testid=project-item]', { hasText: 'Trio' }).click();
    await expect(rows()).toHaveCount(3);
    expect(await members()).toEqual(['alpha:input', 'beta:reference', 'gamma:trace']);
    await expect(rowOf(ids['alpha'] as string).getByTestId('member-assoc')).toHaveValue(ids['beta'] as string);
    const gamma = rowOf(ids['gamma'] as string);
    await expect(gamma).toHaveAttribute('data-status', 'damaged');
    await expect(gamma.getByTestId('member-status')).toContainText('Needs recovery');
    await expect(gamma.getByTestId('member-open')).toBeDisabled();
    await expect(page().getByTestId('project-open-all')).toHaveText('Open every case that can be opened (2)');
    // taking the damaged one out leaves the others, and puts nothing back
    await gamma.getByTestId('member-remove').click();
    await expect(rows()).toHaveCount(2);
    expect(await members()).toEqual(['alpha:input', 'beta:reference']);
    await page().getByTestId('project-open-all').click();
    await expect(page().getByTestId('projects-dialog')).toHaveCount(0);
    await expect(page().getByTestId('tab')).toHaveCount(2);
    // the list of cases finds the one that needs recovery, and the saved filter is still there
    await openSwitcher();
    await page().getByTestId('case-state').selectOption('needs-recovery');
    await expect(page().getByTestId('case-count')).toHaveText('1 of 3 cases');
    expect((await results()).map((t) => t.replace(' 📌', ''))).toEqual(['gamma']);
    await page().getByTestId('case-clear').click();
    await page().getByTestId('filter-apply').selectOption({ label: 'Pair, not pinned' });
    await expect(page().getByTestId('case-count')).toHaveText('2 of 3 cases');
    await closeSwitcher();
    // nothing was said to be wrong, and no second window opened
    await expect(page().getByTestId('notices')).toHaveAttribute('data-empty', 'true');
    expect(s.app.windows()).toHaveLength(1);
  });
});
