/**
 * The window is as large as the test asked for. A host whose display is smaller than the requested window (a hosted Windows
 * runner starts with a small one) cannot run the layout tests meaningfully; this test says so with the numbers instead of
 * leaving many unrelated tests to fail on hidden toolbar buttons.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, launch, makeWork } from './launch.js';
import type { Session } from './launch.js';

describe('window size', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work, width: 1366, height: 768 }); });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('the page is as large as the window that was asked for', async () => {
    const info = await s.page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight, sw: screen.width, sh: screen.height, aw: screen.availWidth, ah: screen.availHeight, dpr: window.devicePixelRatio }));
    expect(info.w, `page ${info.w}x${info.h}, screen ${info.sw}x${info.sh} (available ${info.aw}x${info.ah}), pixel ratio ${info.dpr}`).toBeGreaterThanOrEqual(1300);
    expect(info.h, JSON.stringify(info)).toBeGreaterThanOrEqual(700);
  });
});
