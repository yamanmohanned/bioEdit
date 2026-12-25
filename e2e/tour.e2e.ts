/**
 * The guided tour in the real window, driven with real keys on the sample alignment: it advances when the person does what a step
 * asks, never writes anything by itself, can be left at any step, and is reachable from the keyboard.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, clickCell, launch, makeWork } from './launch.js';
import type { Session } from './launch.js';

describe('guided tour', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('walks through choose, type, confirm, undo and find, and the person stays in control', async () => {
    const step = () => s.page.getByTestId('tour-card').getAttribute('data-step');
    await s.page.getByTestId('empty-tour').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await expect(s.page.getByTestId('tour-card')).toBeVisible();
    expect(await step()).toBe('look');
    const before = await activeRows(s);
    await s.page.getByTestId('tour-next').click();
    // choose a place
    await expect.poll(step).toBe('select');
    await clickCell(s.page, 1, 20);
    await expect.poll(step).toBe('type');
    // a draft, nothing written
    await s.page.keyboard.press('c');
    await expect.poll(step).toBe('confirm');
    expect(await activeRows(s)).toEqual(before);
    await s.page.keyboard.press('Enter');
    await s.page.keyboard.press('Enter');
    await expect.poll(step).toBe('undo');
    expect((await activeRows(s))[1]).not.toBe(before[1]);
    await s.page.keyboard.press('Control+z');
    await expect.poll(step).toBe('find');
    expect(await activeRows(s)).toEqual(before);
    await s.page.keyboard.press('Control+f');
    await expect.poll(step).toBe('finish');
    await expect(s.page.getByTestId('tour-done')).toBeVisible();
    await s.page.getByTestId('tour-done').click();
    await expect(s.page.getByTestId('tour-card')).toHaveCount(0);
    expect(await activeRows(s)).toEqual(before);
  });

  it('can be left at any step with the case unchanged, and started again from the command palette', async () => {
    await s.page.keyboard.press('Control+w');
    await expect(s.page.getByTestId('empty-state')).toBeVisible();
    await s.page.getByTestId('empty-tour').click();
    await expect(s.page.getByTestId('tour-card')).toBeVisible();
    await s.page.getByTestId('tour-end').click();
    await expect(s.page.getByTestId('tour-card')).toHaveCount(0);
    await s.page.keyboard.press('Control+k');
    await s.page.keyboard.type('guided tour');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('tour-card')).toBeVisible();
    await expect(s.page.getByTestId('tour-card')).toHaveAttribute('data-step', 'look');
    // closing the case ends the tour
    await s.page.keyboard.press('Control+w');
    await expect(s.page.getByTestId('tour-card')).toHaveCount(0);
  });
});
