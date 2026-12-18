/**
 * Every visible command either works, is disabled with a reason, or is not there. Two sweeps through the real window:
 *   1. with no case open, every disabled control in the toolbar and its menus says why it is disabled;
 *   2. with a case open and a selection, every command in the palette runs without an error, leaves the window drawn and
 *      measurable, and can be dismissed from the keyboard.
 */
import { expect } from '@playwright/test';
import { join } from 'node:path';
import { afterEach, describe, it } from 'vitest';
import { cleanup, clickCell, launch, makeWork, openAligned, queueOpen, queueSave, writeText } from './launch.js';
import type { Session } from './launch.js';
import { layoutProblems } from './layout-helpers.js';

let dirs: string[] = [];
const sessions: Session[] = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  for (const d of dirs.splice(0)) cleanup(d);
});

const CASE = '>one\nACGT--ACGTAC\n>two\nTTTTTTTTTTTT\n>three\nGG--GGGGGGGG\n>four\nACGTACGTACGT\n';

async function start(open: boolean): Promise<{ s: Session; work: string }> {
  const work = makeWork();
  dirs.push(work);
  const s = await launch({ profile: join(work, 'p'), work });
  sessions.push(s);
  if (open) await openAligned(s, writeText(join(work, 'in', 'cmds.fasta'), CASE));
  return { s, work };
}

describe('every visible command works, says why it cannot, or is gone', () => {
  it('with no case open, each disabled control in the toolbar and its menus gives a reason', async () => {
    const { s } = await start(false);
    const { page } = s;
    const missing: string[] = [];
    const audit = async (where: string) => {
      const found = await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('.toolbar button:disabled, .menu button:disabled, [data-testid$="-panel"] button:disabled')]
        .filter((b) => b.offsetWidth > 0)
        .map((b) => ({ name: b.getAttribute('aria-label') ?? b.textContent?.trim() ?? '', reason: `${b.title} ${b.getAttribute('aria-description') ?? ''} ${b.querySelector('.sub')?.textContent ?? ''}`.trim() })));
      for (const f of found) if (f.reason.length < 3) missing.push(`${where}: "${f.name}" is disabled without a reason`);
    };
    await audit('toolbar');
    for (const id of ['export-menu', 'gaps-menu', 'more-menu', 'view-menu']) {
      const b = page.getByTestId(id);
      if (!(await b.count()) || !(await b.isVisible()) || (await b.isDisabled())) continue;
      await b.click();
      await audit(id);
      await page.keyboard.press('Escape');
    }
    expect(missing).toEqual([]);
  });

  it('with a case open, every command in the palette runs without an error and leaves a drawn window', async () => {
    const { s } = await start(true);
    const { page } = s;
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await clickCell(page, 1, 4);
    await page.getByTestId('sequence-grid').focus();
    await page.keyboard.press('Control+k');
    await expect(page.getByTestId('command-palette')).toBeVisible();
    const labels = await page.getByRole('option').allTextContents();
    await page.keyboard.press('Escape');
    // closing the tab ends the sweep for the others, and its own behaviour is covered with the tabs
    const skip = new Set(['Close the tab']);
    const ran: string[] = [];
    for (const raw of labels) {
      const shortcut = raw.match(/(Ctrl|Alt|Shift|F\d+).*$/)?.[0] ?? '';
      const label = shortcut ? raw.slice(0, raw.length - shortcut.length) : raw;
      if (skip.has(label)) continue;
      // native dialogs are answered with "cancel" so nothing is written anywhere
      await queueOpen(s, null);
      await queueSave(s, null);
      await page.getByTestId('sequence-grid').focus();
      await page.keyboard.press('Control+k');
      await page.getByTestId('command-input').fill(label);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(250);
      await expect(page.getByTestId('app'), `after "${label}"`).toBeVisible();
      ran.push(label);
      // leave whatever it opened: dialogs and drafts close with Escape; a second press closes a panel
      for (let i = 0; i < 3; i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(40); }
      expect(await layoutProblems(page), `layout after "${label}"`).toEqual([]);
      expect(errors, `page errors after "${label}"`).toEqual([]);
    }
    expect(ran.length).toBeGreaterThan(25);
  });
});
