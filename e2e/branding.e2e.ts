/** The official mark in the application header, the empty state and the About dialog, in the real window. */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, fixture, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

describe('Sequence Studio branding', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); });
  afterAll(async () => { await s?.close(); cleanup(work); });

  const marks = () => s.page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('[data-testid=brand-mark]')].map((i) => ({ w: i.naturalWidth, h: i.naturalHeight, ok: i.complete, box: i.getBoundingClientRect().width })));

  it('draws the original 512 px mark in the header and on the empty screen, loaded from the bundle (no network)', async () => {
    await expect(s.page.getByTestId('empty-state')).toBeVisible();
    await expect.poll(async () => (await marks()).length).toBe(2);
    for (const m of await marks()) expect(m).toMatchObject({ w: 512, h: 512, ok: true });
    const sizes = (await marks()).map((m) => m.box).sort((a, b) => a - b);
    expect(sizes).toEqual([22, 56]);
    const src = await s.page.evaluate(() => (document.querySelector('[data-testid=brand-mark]') as HTMLImageElement).src);
    expect(src.startsWith('file:') || src.startsWith('data:')).toBe(true);
  });

  it('the mark keeps its transparency: the header colour shows through the corner pixel', async () => {
    const px = await s.page.evaluate(async () => {
      const img = document.querySelector('[data-testid=brand-mark]') as HTMLImageElement;
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext('2d') as CanvasRenderingContext2D; g.drawImage(img, 0, 0);
      return { corner: g.getImageData(0, 0, 1, 1).data[3], centre: g.getImageData(256, 256, 1, 1).data[3] };
    });
    expect(px.corner).toBe(0);
    expect(px.centre).toBeGreaterThan(200);
  });

  it('About opens from the header and from the command palette and states the real version and build', async () => {
    await s.page.getByTestId('brand').click();
    const dlg = s.page.getByTestId('about-dialog');
    await expect(dlg).toBeVisible();
    await expect(dlg.getByTestId('brand-mark')).toBeVisible();
    await expect(s.page.getByTestId('about-facts')).toContainText(/Version\d+\.\d+\.\d+/);
    await expect(s.page.getByTestId('about-facts')).toContainText('Test build'); // the packaged test shows Production
    await expect(s.page.getByTestId('about-facts')).toContainText('None. All work stays on this computer.');
    await s.page.keyboard.press('Escape');
    await expect(dlg).toHaveCount(0);
    await s.page.keyboard.press('Control+k');
    await s.page.keyboard.type('about');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('about-dialog')).toBeVisible();
    await s.page.getByTestId('about-close').click();
    await expect(s.page.getByTestId('about-dialog')).toHaveCount(0);
  });

  it('the header keeps its mark with a case open', async () => {
    await openAligned(s, writeText(join(work, 'in', 'a01.fasta'), fixture('a01.fasta')));
    await expect(s.page.getByTestId('tab-strip').getByTestId('brand-mark')).toBeVisible();
  });
});
