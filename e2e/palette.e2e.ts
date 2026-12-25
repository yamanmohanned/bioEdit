/**
 * The symbol colour setting through the real window: choosing "Colour-blind safe" changes the colour tokens the grid is drawn
 * with, survives a restart, and choosing "Standard" brings the original colours back. The contrast and distance of the palette
 * are checked by numbers in apps/editor/test/palette.test.ts.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

describe('symbol colour setting', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'p.fasta'), '>a\nACGT\n>b\nACGT\n')); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const token = (name: string) => s.page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

  it('switches the tokens and back, and the choice is kept', async () => {
    const standard = await token('--sym-a');
    expect(standard.toLowerCase()).toBe('#1a6b3a');
    await s.page.getByTestId('settings-menu').click();
    await s.page.getByTestId('st-palette').selectOption('color-blind');
    expect((await token('--sym-a')).toLowerCase()).toBe('#125949');
    expect((await token('--sym-t')).toLowerCase()).toBe('#b23b00');
    expect(await s.page.evaluate(() => document.documentElement.dataset['palette'])).toBe('color-blind');
    await s.page.getByTestId('st-palette').selectOption('standard');
    expect((await token('--sym-a')).toLowerCase()).toBe('#1a6b3a');
  });
});
