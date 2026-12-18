/**
 * Layout checks for the populated editor. They measure rectangles and hit-test points instead of looking at screenshots:
 * the five bands of the window never overlap, every visible control can be reached by pointing at its centre, the active tab is
 * always fully in view, the status bar keeps every count whole, and an error notice pushes the content down instead of covering
 * it (B10: there is no fixed offset any more).
 */
import { expect } from '@playwright/test';
import type { Page } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'vitest';
import { cleanup, launch, makeWork, queueOpen, queueSave, root, writeText } from './launch.js';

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

interface Box { top: number; bottom: number; left: number; right: number }

/** Everything that must hold in a populated window, as a list of plain-language problems (empty when all is well). */
export async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const bad: string[] = [];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = (el: Element): Box => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
    const label = (el: Element): string => `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''}${el.getAttribute('aria-label') ? `"${el.getAttribute('aria-label')}"` : ''}`;
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) bad.push('the page scrolls horizontally');
    if (document.documentElement.scrollHeight > document.documentElement.clientHeight + 1) bad.push('the page scrolls vertically');
    // the five bands, top to bottom, each starting where the last ended
    const bands = ['tab-strip', 'top-strip', 'notices', 'work', 'status-bar']
      .map((id) => ({ id, el: document.querySelector(id === 'work' ? '.work' : `[data-testid=${id}]`) }))
      .filter((b): b is { id: string; el: Element } => !!b.el);
    for (let i = 1; i < bands.length; i++) {
      const a = rect((bands[i - 1] as { el: Element }).el);
      const b = rect((bands[i] as { el: Element }).el);
      if (b.top < a.bottom - 1) bad.push(`${(bands[i] as { id: string }).id} overlaps ${(bands[i - 1] as { id: string }).id} by ${Math.round(a.bottom - b.top)}px`);
    }
    const last = bands[bands.length - 1];
    if (last && rect(last.el).bottom > vh + 1) bad.push('the status bar is below the window');
    // every visible control is inside the window and is the thing found at its own centre
    const controls = [...document.querySelectorAll<HTMLElement>('.tabstrip > button, .toolbar button, .toolbar select, .panebar button, .statusbar button')];
    for (const el of controls) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.left < -1 || r.right > vw + 1 || r.top < -1 || r.bottom > vh + 1) bad.push(`${label(el)} is outside the window`);
      const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      if (!hit || !(el === hit || el.contains(hit))) bad.push(`${label(el)} is covered by ${hit ? label(hit) : 'nothing'}`);
    }
    // the active tab is whole and inside the strip
    const strip = document.querySelector('.tabs');
    const active = document.querySelector('[role=tab][aria-selected=true]');
    if (strip && active) {
      const s = rect(strip);
      const a = rect(active);
      if (a.left < s.left - 1 || a.right > s.right + 1) bad.push('the active tab is not fully inside the tab strip');
    }
    // tabs stay on one row
    const tops = new Set([...document.querySelectorAll('[role=tab]')].map((t) => Math.round(t.getBoundingClientRect().top)));
    if (tops.size > 1) bad.push(`tabs are on ${tops.size} rows`);
    // status bar: nothing is clipped, every item is whole
    const sb = document.querySelector<HTMLElement>('[data-testid=status-bar]');
    if (sb) {
      if (sb.scrollWidth > sb.clientWidth + 1) bad.push('the status bar clips its content');
      for (const it of sb.querySelectorAll<HTMLElement>('.st-item')) if (it.scrollWidth > it.clientWidth + 1) bad.push(`${label(it)} is clipped`);
    }
    // the ruler, the overview and the grid can be pointed at
    for (const sel of ['.ruler', '.overview', '[data-testid=sequence-grid]', '[data-testid=gutter]']) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint((r.left + r.right) / 2, r.top + Math.min(8, r.height / 2));
      if (!hit || !(el === hit || el.contains(hit))) bad.push(`${sel} is covered by ${hit ? label(hit) : 'nothing'}`);
    }
    return bad;
  });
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
          expect(await layoutProblems(s.page)).toEqual([]);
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
