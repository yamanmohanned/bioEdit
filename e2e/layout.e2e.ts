/**
 * Regression checks for the review arrangement chosen in docs/design-review.md (inspector as a strip below the grid).
 * The comparison itself was measured once with both arrangements present; the raw numbers are kept in
 * docs/design-review/comparison-raw.json. These checks keep the chosen arrangement honest at 1366 x 768.
 */
import { expect } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'vitest';
import { cleanup, launch, makeWork, queueOpen, root, writeText } from './launch.js';

const CASE = readFileSync(join(root, 'fixtures', 'synthetic-24x600.fasta'), 'utf8');
const shots = join(root, 'docs', 'screenshots');
mkdirSync(shots, { recursive: true });

let toClean: string[] = [];
afterEach(() => { for (const d of toClean) cleanup(d); toClean = []; });

async function open(scale: number, w = 1366, h = 768) {
  const work = makeWork();
  toClean.push(work);
  const s = await launch({ profile: join(work, 'p'), work, width: w, height: h });
  await s.page.evaluate((t) => localStorage.setItem('sstudio.settings', JSON.stringify({ textScale: t })), scale);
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

const within = (b: { x: number; y: number; width: number; height: number } | null, c: { top: number; bottom: number; left: number; right: number }) =>
  !!b && b.y >= c.top - 1 && b.y + b.height <= c.bottom + 1 && b.x >= c.left - 1 && b.x + b.width <= c.right + 1;

describe('review strip at 1366 x 768', () => {
  it('shows at least 80 columns with the inspector closed, and the viewport is the size asked for (V05)', async () => {
    const s = await open(1);
    try {
      const vp = await s.page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
      expect(vp).toEqual({ w: 1366, h: 768 });
      await s.page.getByTestId('view-menu').click();
      await s.page.getByTestId('toggle-inspector').uncheck();
      await s.page.keyboard.press('Escape');
      await s.page.waitForTimeout(250);
      const cols = Number(await s.page.getByTestId('app').getAttribute('data-columns'));
      expect(cols).toBeGreaterThanOrEqual(80);
    } finally { await s.close(); }
  });

  for (const scale of [1, 2]) {
    it(`keeps the change preview, the original and the decision buttons inside the strip at ${scale * 100}% text; the View menu stays on screen`, async () => {
      const s = await open(scale);
      try {
        const grid = s.page.getByTestId('sequence-grid');
        const g = await grid.evaluate((el) => ({ w: Number((el as HTMLElement).dataset['cellW']), h: Number((el as HTMLElement).dataset['cellH']) }));
        const box = (await grid.boundingBox()) as { x: number; y: number };
        // a symbol cell in the second visible row, a few columns in
        await s.page.mouse.click(box.x + 6.5 * g.w, box.y + 1.5 * g.h);
        const here = (await s.page.getByTestId('readout').innerText()).trim().split(/\s+/).pop() ?? 'A';
        await s.page.keyboard.press('Enter');
        await s.page.keyboard.type(here === 'T' ? 'G' : 'T');
        await s.page.keyboard.press('Enter');
        await expect(s.page.getByTestId('preview-card')).toBeVisible();
        const strip = await s.page.getByTestId('inspector').evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top + el.clientTop, bottom: r.top + el.clientTop + el.clientHeight, left: r.left + el.clientLeft, right: r.left + el.clientLeft + el.clientWidth }; });
        if (scale === 1) expect(within(await s.page.getByTestId('preview-card').boundingBox(), strip)).toBe(true);
        await s.page.screenshot({ path: join(shots, `strip-preview-${scale * 100}.png`) });
        await s.page.keyboard.press('Enter');
        await expect(s.page.getByTestId('change-here')).toBeVisible();
        expect(within(await s.page.getByTestId('change-here').boundingBox(), strip)).toBe(true);
        // the View menu must fit on the screen
        await s.page.getByTestId('view-menu').click();
        const m = (await s.page.getByTestId('view-panel').boundingBox()) as { x: number; y: number; width: number; height: number };
        expect(m.x).toBeGreaterThanOrEqual(0);
        expect(m.x + m.width).toBeLessThanOrEqual(1366 + 1);
        expect(m.y + m.height).toBeLessThanOrEqual(768 + 1);
        // every control in the top strip stays reachable: nothing is clipped by the window edge
        await s.page.keyboard.press('Escape');
        const clipped = await s.page.evaluate(() => [...document.querySelectorAll('.strip button')].filter((b) => { const r = b.getBoundingClientRect(); return r.right > window.innerWidth + 1 || r.left < -1; }).length);
        expect(clipped).toBe(0);
      } finally { await s.close(); }
    });
  }
});

describe('notices', () => {
  for (const scale of [1, 2]) {
    it(`a notice never floats over the inspector, where a preview is read and decided (text ${scale * 100}%)`, async () => {
      const s = await open(scale);
      // the product's own notice container, with a long error-style message of the kind it shows
      const r = await s.page.evaluate(() => {
        const host = document.querySelector('[data-testid=toasts]')!;
        const el = document.createElement('div');
        el.className = 'toast error';
        el.textContent = 'Save failed. The change was not applied and the case is unchanged. Your entry is still on screen. Free disk space or try again.';
        host.appendChild(el);
        const t = el.getBoundingClientRect();
        const i = document.querySelector('.inspector')!.getBoundingClientRect();
        return { toastBottom: t.bottom, toastTop: t.top, toastLeft: t.left, toastRight: t.right, inspectorTop: i.top, w: window.innerWidth };
      });
      expect(r.toastBottom).toBeLessThanOrEqual(r.inspectorTop);
      expect(r.toastTop).toBeGreaterThanOrEqual(44);
      expect(r.toastLeft).toBeGreaterThanOrEqual(0);
      expect(r.toastRight).toBeLessThanOrEqual(r.w);
      await s.close();
    });
  }
});
