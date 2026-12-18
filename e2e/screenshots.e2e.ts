/**
 * Screenshots of the populated editor, and the layout checks that go with them. Every window shows twelve open cases, then a
 * bulk replace preview that reaches a locked match and a caution match, then deletion marks. After each scene the window is
 * measured (no overlap, nothing covered, nothing clipped), so a picture is never the only evidence.
 *
 * The pictures are written to a scratch folder. Set SS_SHOTS=1 to write them into docs/screenshots instead.
 */
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { expect } from '@playwright/test';
import { afterEach, describe, it } from 'vitest';
import { cleanup, launch, makeWork, root } from './launch.js';
import { layoutProblems } from './layout-helpers.js';
import { bulkPreviewScene, marksScene, openTwelve } from './scenes.js';

let toClean: string[] = [];
afterEach(() => { for (const d of toClean) cleanup(d); toClean = []; });

interface Setup { name: string; width: number; height: number; display?: number; text?: number; theme?: 'light' | 'dark' }

/** Window sizes are in CSS pixels; a display scale of 125% on a 1366 x 768 screen leaves a 1093 x 614 window to draw in. */
const SETUPS: Setup[] = [
  { name: '1280x720-100-light', width: 1280, height: 720 },
  { name: '1366x768-100-light', width: 1366, height: 768 },
  { name: '1440x900-100-light', width: 1440, height: 900 },
  { name: '1920x1080-100-light', width: 1920, height: 1080 },
  { name: '1366x768-display125-light', width: 1093, height: 614, display: 1.25 },
  { name: '1366x768-display150-light', width: 911, height: 512, display: 1.5 },
  { name: '1366x768-text200-light', width: 1366, height: 768, text: 2 },
  { name: '1366x768-100-dark', width: 1366, height: 768, theme: 'dark' },
  { name: '1920x1080-100-dark', width: 1920, height: 1080, theme: 'dark' },
];

const OUT = process.env['SS_SHOTS'] === '1' ? join(root, 'docs', 'screenshots') : '';

describe('populated screenshots', () => {
  for (const cfg of SETUPS) {
    it(`${cfg.name}: tabs, bulk preview with protected matches, deletion marks`, async () => {
      const work = makeWork(); toClean.push(work);
      const dir = OUT || join(work, 'shots');
      mkdirSync(dir, { recursive: true });
      const s = await launch({ profile: join(work, 'p'), work, width: cfg.width, height: cfg.height, ...(cfg.display ? { scale: cfg.display } : {}) });
      try {
        await s.page.evaluate((v) => localStorage.setItem('sstudio.settings', JSON.stringify({ textScale: v.text ?? 1, theme: v.theme ?? 'light' })), cfg);
        await s.page.reload();
        await s.page.waitForSelector('[data-testid=app]');
        await openTwelve(s, work);
        expect(await layoutProblems(s.page), 'twelve tabs').toEqual([]);
        await s.page.screenshot({ path: join(dir, `ui-${cfg.name}-tabs.png`) });
        await bulkPreviewScene(s);
        expect(await layoutProblems(s.page), 'bulk preview').toEqual([]);
        await s.page.screenshot({ path: join(dir, `ui-${cfg.name}-bulk.png`) });
        await marksScene(s);
        // routine notices clear by themselves; picture the marks without a stale message from an earlier scene
        await expect(s.page.getByTestId('status-message')).toHaveText('', { timeout: 10000 });
        expect(await layoutProblems(s.page), 'deletion marks').toEqual([]);
        await s.page.screenshot({ path: join(dir, `ui-${cfg.name}-marks.png`) });
      } finally { await s.close(); }
    }, 120000);
  }
});
