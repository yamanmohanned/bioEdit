/**
 * P2 design review. The same populated synthetic case is opened with the two candidate arrangements of the inspector
 * (320 px at the side, or a strip below the grid) at 1366 x 768, at normal and at 200% text. The numbers are written to
 * docs/design-review/measurements.json; docs/design-review.md records the decision that follows from them.
 */
import { expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'vitest';
import { cleanup, launch, makeWork, queueOpen, root, writeText } from './launch.js';

const CASE = readFileSync(join(root, 'fixtures', 'synthetic-24x600.fasta'), 'utf8');
const out = join(root, 'docs', 'design-review');
mkdirSync(out, { recursive: true });

interface Result {
  viewport: { w: number; h: number; dpr: number };
  layout: string; textScale: number; columnsInspectorOpen: number; columnsInspectorClosed: number; rowsVisible: number;
  selectedCellShiftPx: number; selectedCellCoveredByInspector: boolean;
  travelToConfirmPx: number; travelToAcceptPx: number | null; acceptVisibleWithoutScrolling: boolean; tabsToConfirm: number | null;
  originalVisibleWithoutScrolling: boolean; previewVisibleWithoutScrolling: boolean; inspectorHeightPx: number; inspectorWidthPx: number;
}

const results: Result[] = [];

async function measure(layout: 'side' | 'bottom', textScale: number): Promise<Result> {
  const work = makeWork();
  const s = await launch({ profile: join(work, 'p'), work, width: 1366, height: 768 });
  try {
    await s.page.evaluate(([l, t]) => localStorage.setItem('sstudio.settings', JSON.stringify({ layout: l, textScale: t })), [layout, textScale] as const);
    await s.page.reload();
    await s.page.waitForSelector('[data-testid=app]');
    await queueOpen(s, [writeText(join(work, 'in', 'synthetic.fasta'), CASE)]);
    await s.page.getByTestId('empty-open').click();
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await s.page.waitForTimeout(300);
    const grid = s.page.getByTestId('sequence-grid');
    const cols = async () => Number(await s.page.getByTestId('app').getAttribute('data-columns'));
    const columnsInspectorOpen = await cols();
    const geom = () => grid.evaluate((el) => ({ w: Number((el as HTMLElement).dataset['cellW']), h: Number((el as HTMLElement).dataset['cellH']), ch: el.clientHeight, cw: el.clientWidth }));
    const g = await geom();
    const rowsVisible = Math.floor(g.ch / g.h);
    const cellPoint = async (row: number, col: number) => {
      const b = await grid.boundingBox();
      const m = await grid.evaluate((el) => ({ sl: el.scrollLeft, st: el.scrollTop }));
      const gg = await geom();
      return { x: (b as { x: number }).x + (col + 0.5) * gg.w - m.sl, y: (b as { y: number }).y + (row + 0.5) * gg.h - m.st };
    };
    const centre = async (testid: string) => {
      const b = await s.page.getByTestId(testid).boundingBox();
      if (!b) return null;
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.round(Math.hypot(a.x - b.x, a.y - b.y));
    // pick a cell near the middle of the visible window
    const targetRow = Math.min(8, rowsVisible - 2);
    const targetCol = Math.floor(columnsInspectorOpen / 2);
    let col = targetCol;
    let before = await cellPoint(targetRow, col);
    // choose a position that holds a symbol, not a gap, so the change preview is a replacement
    for (let tries = 0; tries < 12; tries++) {
      before = await cellPoint(targetRow, col);
      await s.page.mouse.click(before.x, before.y);
      await expect(s.page.getByTestId('readout')).toContainText('Alignment');
      if (!/Gap/.test(await s.page.getByTestId('readout').innerText())) break;
      col += 1;
    }
    await s.page.keyboard.press('Enter');
    const here = (await s.page.getByTestId('readout').innerText()).trim().split(/\s+/).pop() ?? 'A';
    await s.page.keyboard.type(here === 'T' ? 'G' : 'T');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('preview-card')).toBeVisible();
    await s.page.screenshot({ path: join(out, `${layout}-${textScale * 100}-preview.png`) });
    const after = await cellPoint(targetRow, col);
    const insp = (await s.page.getByTestId('inspector').boundingBox()) as { x: number; y: number; width: number; height: number };
    const confirm = await centre('confirm');
    const preview = await s.page.getByTestId('preview-card').boundingBox();
    const inspClient = await s.page.getByTestId('inspector').evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.top + el.clientHeight, left: r.left, right: r.left + el.clientWidth }; });
    const within = (b: { x: number; y: number; width: number; height: number } | null) => !!b && b.y >= inspClient.top - 1 && b.y + b.height <= inspClient.bottom + 1 && b.x >= inspClient.left - 1 && b.x + b.width <= inspClient.right + 1;
    const covered = !(after.x < insp.x || after.x > insp.x + insp.width || after.y < insp.y || after.y > insp.y + insp.height) ? true : false;
    const travelToConfirm = confirm ? dist(after, confirm) : -1;
    // keyboard reach: from the grid, how many Tab presses reach Confirm
    await s.page.getByTestId('sequence-grid').focus();
    let tabs: number | null = null;
    for (let i = 1; i <= 20; i++) {
      await s.page.keyboard.press('Tab');
      if (await s.page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'confirm')) { tabs = i; break; }
    }
    // commit, then check that the original is visible when the changed symbol is selected
    await s.page.getByTestId('confirm').click();
    await expect(s.page.getByTestId('change-here')).toBeVisible();
    const original = await s.page.getByTestId('change-here').boundingBox();
    const originalVisible = within(original);
    // run a checker with the fixture and measure the pointer travel to Accept
    await s.page.getByTestId('view-menu').click();
    await s.page.getByTestId('open-checks').click();
    await s.page.getByTestId('provider-test-fixture').check();
    await s.page.getByTestId('run-checks').click();
    await expect(s.page.getByTestId('checks-dialog')).toBeHidden();
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('F8');
    let travelToAccept: number | null = null;
    let acceptVisible = false;
    if (await s.page.getByTestId('accept').count()) {
      const sel = await s.page.getByTestId('readout').innerText();
      void sel;
      const col = Number((await s.page.getByTestId('readout').innerText()).match(/Alignment (\d+)/)?.[1] ?? '1') - 1;
      const gridScroll = await grid.evaluate((el) => el.scrollTop);
      void gridScroll;
      const rowIdx = await s.page.evaluate(() => Number(document.querySelector('[role=row].sr')?.getAttribute('aria-rowindex') ?? '1')) - 1;
      const cp = await cellPoint(rowIdx, col);
      const acc = await centre('accept');
      travelToAccept = acc ? dist(cp, acc) : null;
      acceptVisible = within(await s.page.getByTestId('accept').boundingBox());
    }
    await s.page.screenshot({ path: join(out, `${layout}-${textScale * 100}.png`) });
    // close the inspector to count columns without it
    await s.page.getByTestId('view-menu').click();
    await s.page.getByTestId('toggle-inspector').uncheck();
    await s.page.keyboard.press('Escape');
    await s.page.waitForTimeout(250);
    const columnsInspectorClosed = await cols();
    const viewport = await s.page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio }));
    return {
      viewport, layout, textScale, columnsInspectorOpen, columnsInspectorClosed, rowsVisible,
      selectedCellShiftPx: Math.round(Math.hypot(after.x - before.x, after.y - before.y)), selectedCellCoveredByInspector: covered,
      travelToConfirmPx: travelToConfirm, travelToAcceptPx: travelToAccept, acceptVisibleWithoutScrolling: acceptVisible, tabsToConfirm: tabs,
      originalVisibleWithoutScrolling: originalVisible, previewVisibleWithoutScrolling: within(preview), inspectorHeightPx: Math.round(insp.height), inspectorWidthPx: Math.round(insp.width),
    };
  } finally {
    await s.close();
    cleanup(work);
  }
}

describe('P2 design review: 320 px side inspector against a bottom review strip', () => {
  for (const layout of ['side', 'bottom'] as const) {
    for (const scale of [1, 2]) {
      it(`${layout} at ${scale * 100}% text`, async () => {
        results.push(await measure(layout, scale));
        writeFileSync(join(out, 'measurements.json'), `${JSON.stringify(results, null, 2)}\n`);
      });
    }
  }
});
