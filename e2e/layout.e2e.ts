/**
 * Layout checks for the populated editor. They measure rectangles and hit-test points instead of looking at screenshots:
 * the five bands of the window never overlap, every visible control can be reached by pointing at its centre, the active tab is
 * always fully in view, the status bar keeps every count whole, and an error notice pushes the content down instead of covering
 * it (B10: there is no fixed offset any more).
 */
import { expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'vitest';
import { cleanup, launch, makeWork, queueOpen, queueSave, root, writeText } from './launch.js';
import { layoutProblems } from './layout-helpers.js';

const CASE = readFileSync(join(root, 'fixtures', 'synthetic-24x600.fasta'), 'utf8');

let toClean: string[] = [];
afterEach(() => { for (const d of toClean) cleanup(d); toClean = []; });

async function open(scale: number, w = 1366, h = 768, theme: 'light' | 'dark' = 'light') {
  const work = makeWork();
  toClean.push(work);
  const s = await launch({ profile: join(work, 'p'), work, width: w, height: h });
  await s.page.evaluate(([t, th]) => localStorage.setItem('sstudio.settings', JSON.stringify({ textScale: t, theme: th })), [scale, theme] as const);
  await s.page.reload();
  await s.page.waitForSelector('[data-testid=app]');
  await queueOpen(s, [writeText(join(work, 'in', 'synthetic.fasta'), CASE)]);
  await s.page.getByTestId('empty-open').click();
  await s.page.getByTestId('alpha-dna').check();
  await s.page.getByTestId('import-confirm').click();
  await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
  await s.page.waitForTimeout(250);
  return s;
}

const sizes: [number, number][] = [[1280, 720], [1366, 768], [1440, 900], [1920, 1080]];

describe('window layout', () => {
  for (const [w, h] of sizes) {
    for (const scale of [1, 1.25, 1.5, 2]) {
      it(`${w}x${h} at ${scale * 100}% text: bands do not overlap, controls are reachable, nothing is clipped`, async () => {
        const s = await open(scale, w, h);
        try {
          expect(await layoutProblems(s.page)).toEqual([]);
          // with a selection, a draft and a preview in the review pane
          await s.page.getByTestId('sequence-grid').focus();
          await s.page.keyboard.press('ArrowRight');
          await s.page.keyboard.press('Enter');
          await s.page.keyboard.type('T');
          await s.page.keyboard.press('Enter');
          await expect(s.page.getByTestId('preview-card')).toBeVisible();
          expect(await layoutProblems(s.page)).toEqual([]);
          // the decision button is reachable: whole, inside the window and the one found at its centre
          const reach = await s.page.getByTestId('confirm').evaluate((el) => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
            return { inside: r.top >= 0 && r.bottom <= window.innerHeight + 1 && r.left >= 0 && r.right <= window.innerWidth + 1, found: el === hit || el.contains(hit) };
          });
          expect(reach).toEqual({ inside: true, found: true });
          // the other panels dock beside the sequence
          await s.page.getByTestId('open-search').click();
          await expect(s.page.getByTestId('search-input')).toBeFocused();
          // Docking a panel makes the toolbar measure its width again; the check is of the settled layout, so it waits up to 3 s
          // for it and still fails if the overlap never goes away.
          await expect.poll(() => layoutProblems(s.page), { timeout: 3000, intervals: [50, 100, 200] }).toEqual([]);
        } finally { await s.close(); }
      });
    }
  }

  it('shows at least 80 complete columns at 1366x768 and default zoom with the review pane collapsed (V05)', async () => {
    const s = await open(1);
    try {
      const vp = await s.page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
      expect(vp).toEqual({ w: 1366, h: 768 });
      await s.page.getByTestId('pane-toggle').click();
      await expect(s.page.getByTestId('inspector')).toHaveCount(0);
      await s.page.waitForTimeout(250);
      const cols = Number(await s.page.getByTestId('app').getAttribute('data-columns'));
      expect(cols).toBeGreaterThanOrEqual(80);
      // the last column counted is whole: the grid's visible width holds that many cells
      const fit = await s.page.getByTestId('sequence-grid').evaluate((el) => (el.clientWidth / Number((el as HTMLElement).dataset['cellW'])));
      expect(Math.floor(fit)).toBeGreaterThanOrEqual(80);
      expect(await layoutProblems(s.page)).toEqual([]);
      await s.page.getByTestId('pane-toggle').click();
      await expect(s.page.getByTestId('inspector')).toBeVisible();
    } finally { await s.close(); }
  });

  it('keeps the menus inside the window at 200% text', async () => {
    const s = await open(2);
    try {
      for (const id of ['view-menu', 'more-menu', 'gaps-menu', 'settings-menu', 'export-menu']) {
        const btn = s.page.getByTestId(id);
        if (!(await btn.isVisible())) continue;
        await btn.click();
        const m = await s.page.locator('.menu').boundingBox();
        expect(m, id).not.toBeNull();
        const b = m as { x: number; y: number; width: number; height: number };
        expect(b.x, id).toBeGreaterThanOrEqual(0);
        expect(b.y, id).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width, id).toBeLessThanOrEqual(1366 + 1);
        expect(b.y + b.height, id).toBeLessThanOrEqual(768 + 1);
        await s.page.keyboard.press('Escape');
        await expect(s.page.locator('.menu')).toHaveCount(0);
      }
    } finally { await s.close(); }
  });

  it('moves the less important toolbar groups into More as the window narrows, and More reaches them by keyboard', async () => {
    const s = await open(1, 1280, 720);
    try {
      await s.page.setViewportSize({ width: 760, height: 720 });
      await s.page.waitForTimeout(300);
      expect(await layoutProblems(s.page)).toEqual([]);
      expect(await s.page.getByTestId('toggle-marks').isVisible()).toBe(false);
      await s.page.getByTestId('more-menu').focus();
      await s.page.keyboard.press('Enter');
      const items = await s.page.locator('.menu .mi:visible').allInnerTexts();
      expect(items.join('|')).toContain('Show deletion marks');
      expect(items.join('|')).toContain('Remove all-gap columns');
      expect(items.join('|')).toContain('Next place to review');
      await s.page.keyboard.press('Escape');
      await s.page.setViewportSize({ width: 1366, height: 720 });
      await s.page.waitForTimeout(300);
      expect(await s.page.getByTestId('toggle-marks').isVisible()).toBe(true);
    } finally { await s.close(); }
  });
});

describe('notices (B10)', () => {
  for (const scale of [1, 2]) {
    it(`an error stays in the page, pushes the content down, and never covers the ruler, the grid or the review pane (text ${scale * 100}%)`, async () => {
      const s = await open(scale);
      try {
        const before = await s.page.evaluate(() => ({ work: document.querySelector('.work')!.getBoundingClientRect().top, ruler: document.querySelector('.ruler')!.getBoundingClientRect().top }));
        // a real error: restoring a file that is not a backup
        await queueOpen(s, [writeText(join(makeWork(), 'not-a-backup.bin'), 'this is not a backup')]);
        await s.page.keyboard.press('Control+k');
        await s.page.getByTestId('command-input').fill('Restore a case');
        await s.page.keyboard.press('Enter');
        const notice = s.page.getByTestId('notices');
        await expect(notice).toContainText('Nothing was restored');
        const after = await s.page.evaluate(() => {
          const n = document.querySelector('[data-testid=notices]')!.getBoundingClientRect();
          const w = document.querySelector('.work')!.getBoundingClientRect();
          return { noticeBottom: n.bottom, noticeHeight: n.height, work: w.top, ruler: document.querySelector('.ruler')!.getBoundingClientRect().top };
        });
        expect(after.noticeHeight).toBeGreaterThan(0);
        expect(after.work).toBeGreaterThanOrEqual(after.noticeBottom - 1);
        expect(after.ruler).toBeGreaterThan(before.ruler); // the content moved down; the notice did not float over it
        expect(await layoutProblems(s.page)).toEqual([]);
        // an error does not time out
        await s.page.waitForTimeout(7000);
        await expect(notice).toContainText('Nothing was restored');
        await s.page.getByTestId('notice-dismiss').click();
        await expect(s.page.getByTestId('notice-dismiss')).toHaveCount(0);
        const restored = await s.page.evaluate(() => document.querySelector('.ruler')!.getBoundingClientRect().top);
        expect(restored).toBeCloseTo(before.ruler, 0);
      } finally { await s.close(); }
    });
  }

  it('a routine notice goes to the status bar, clears by itself, and does not move anything', async () => {
    const s = await open(1);
    try {
      const before = await s.page.evaluate(() => document.querySelector('.ruler')!.getBoundingClientRect().top);
      const work = makeWork();
      toClean.push(work);
      await queueSave(s, join(work, 'backup.sstudio-backup'));
      await s.page.keyboard.press('Control+k');
      await s.page.getByTestId('command-input').fill('Save a backup');
      await s.page.keyboard.press('Enter');
      await expect(s.page.getByTestId('status-message')).toContainText('Backup saved and checked');
      expect(await s.page.evaluate(() => document.querySelector('.ruler')!.getBoundingClientRect().top)).toBe(before);
      expect(await s.page.getByTestId('notice-dismiss').count()).toBe(0);
      expect(await layoutProblems(s.page)).toEqual([]);
      await expect(s.page.getByTestId('status-message')).toHaveText('', { timeout: 9000 });
    } finally { await s.close(); }
  });
});
