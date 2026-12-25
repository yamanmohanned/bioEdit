/**
 * What is drawn follows the display. Two things are measured in the real window:
 *  1. The canvas resolution follows a change of the device pixel ratio while the window is open (Windows display scaling of
 *     100/125/150/200 %, a move to another screen, page zoom). Nothing here claims to reproduce the owner's Windows report; it
 *     closes a gap that would show as blurred or cut symbols until something else redrew the grid.
 *  2. After a window resize or a panel opening, the state that is *painted* has no control on top of another one. The probe is a
 *     ResizeObserver registered after the application's own, so it sees the page after the application has laid itself out for the
 *     new size, in the same frame and before it is painted.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, launch, makeWork, queueOpen, root, writeText } from './launch.js';
import type { Session } from './launch.js';

const CASE = readFileSync(join(root, 'fixtures', 'synthetic-24x600.fasta'), 'utf8');

describe('display changes', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => {
    s = await launch({ profile: join(work, 'p'), work, width: 1366, height: 768 });
    await queueOpen(s, [writeText(join(work, 'in', 'synthetic.fasta'), CASE)]);
    await s.page.getByTestId('empty-open').click();
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
  });
  afterAll(async () => { await s?.close(); cleanup(work); });

  const textCanvas = () => s.page.evaluate(() => {
    const cvs = [...document.querySelectorAll<HTMLCanvasElement>('[data-testid="sequence-grid"] canvas')].sort((a, b) => b.width * b.height - a.width * a.height);
    const c = cvs[0];
    return c ? { w: c.width, css: parseFloat(c.style.width), dpr: window.devicePixelRatio } : null;
  });

  it('the grid canvas is re-sized for a new device pixel ratio without any other action', async () => {
    const cdp = await s.page.context().newCDPSession(s.page);
    for (const ratio of [1.25, 1.5, 2, 1.25, 1]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: ratio, mobile: false });
      await expect.poll(async () => {
        const c = await textCanvas();
        return c ? Math.abs(c.w - Math.round(c.css * ratio)) <= 1 && c.dpr === ratio : false;
      }, { timeout: 5000, message: `canvas follows ratio ${ratio}` }).toBe(true);
    }
    await cdp.send('Emulation.clearDeviceMetricsOverride');
  });

  it('no painted frame has a control covered by another one while the window is resized and the Find panel is opened and closed', async () => {
    await s.page.evaluate(() => {
      const w = window as unknown as { __covered: string[]; __frames: number };
      w.__covered = []; w.__frames = 0;
      const check = () => {
        w.__frames++;
        const sel = '.tabstrip > button, .toolbar button, .toolbar select, .panebar button, .statusbar button';
        for (const el of document.querySelectorAll<HTMLElement>(sel)) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
          if (!hit || !(el === hit || el.contains(hit))) w.__covered.push(`${el.getAttribute('data-testid') ?? el.textContent?.slice(0, 20)} @${window.innerWidth}`);
        }
      };
      const ro = new ResizeObserver(check); // registered after the application's observers, so it runs after them in the same frame
      ro.observe(document.documentElement);
      for (const sel of ['.work', '.toolbar', '[data-testid=top-strip]']) { const el = document.querySelector(sel); if (el) ro.observe(el); }
    });
    for (const [w, h] of [[1100, 700], [900, 600], [700, 500], [1366, 768], [1000, 650], [1920, 1080], [1366, 768]] as const) {
      await s.app.evaluate(({ BrowserWindow }, [ww, hh]) => { BrowserWindow.getAllWindows()[0]?.setContentSize(ww as number, hh as number); }, [w, h]);
      await expect.poll(() => s.page.evaluate(() => window.innerWidth)).toBe(w);
      await s.page.keyboard.press('Control+f');
      await expect(s.page.getByTestId('search-input')).toBeVisible();
      await s.page.keyboard.press('Escape');
    }
    const r = await s.page.evaluate(() => { const w = window as unknown as { __covered: string[]; __frames: number }; return { __covered: w.__covered, __frames: w.__frames }; });
    expect(r.__frames).toBeGreaterThan(5);
    expect([...new Set(r.__covered)]).toEqual([]);
  });
});
