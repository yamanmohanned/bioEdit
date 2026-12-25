/**
 * The second view of the grid, in the real window: two panes over the same alignment. Columns are linked (a scroll in
 * one is the same scroll in the other, both directions) and can be unlinked; rows are independent, so two distant rows can
 * be read one above the other; a click or key in either pane selects in the one case; the keyboard goes to the pane that has it.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, launch, makeWork, openAligned, queueOpen } from './launch.js';
import { layoutProblems } from './layout-helpers.js';
import type { Session } from './launch.js';

const ROWS = 80;
const COLS = 600;

function alignment(): string {
  const out: string[] = [];
  for (let r = 0; r < ROWS; r++) {
    let line = '';
    for (let c = 0; c < COLS; c++) line += 'ACGT'[(r * 7 + c * 3 + (r >> 2)) % 4];
    out.push(`>row-${String(r + 1).padStart(3, '0')}`, line);
  }
  return `${out.join('\n')}\n`;
}

const scrollOf = (page: Page, id: string) => page.getByTestId(id).evaluate((el) => ({ left: el.scrollLeft, top: el.scrollTop, cw: el.clientWidth, ch: el.clientHeight, sw: el.scrollWidth, sh: el.scrollHeight }));
const setScroll = (page: Page, id: string, left: number | null, top: number | null) =>
  page.getByTestId(id).evaluate((el, p) => { if (p.left !== null) el.scrollLeft = p.left; if (p.top !== null) el.scrollTop = p.top; }, { left, top });

describe('second view of the grid', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => {
    mkdirSync(work, { recursive: true });
    s = await launch({ profile: join(work, 'profile'), work });
    const file = join(work, 'split.fasta');
    writeFileSync(file, alignment());
    await openAligned(s, file);
  });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('opens below the first view with its own rows, columns and divider, and the keyboard opens and closes it', async () => {
    await expect(s.page.getByTestId('split-pane')).toHaveCount(0);
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+Alt+y');
    await expect(s.page.getByTestId('split-pane')).toBeVisible();
    const a = await s.page.getByTestId('sequence-grid').boundingBox();
    const b = await s.page.getByTestId('split-grid').boundingBox();
    expect(a && b).toBeTruthy();
    // both panes have room, the second is under the first, and they do not overlap
    const cellH = Number(await s.page.getByTestId('sequence-grid').getAttribute('data-cell-h'));
    // at the default window size each pane shows at least four rows
    expect(a!.height).toBeGreaterThanOrEqual(4 * cellH);
    expect(b!.height).toBeGreaterThanOrEqual(4 * cellH);
    expect(b!.y).toBeGreaterThanOrEqual(a!.y + a!.height - 1);
    expect(Math.abs(a!.width - b!.width)).toBeLessThan(2);
    expect(Math.abs(a!.x - b!.x)).toBeLessThan(2);
    // the window still lays out: nothing scrolls, nothing overlaps, the status bar is in view
    expect(await layoutProblems(s.page)).toEqual([]);
    // names for assistive technology
    await expect(s.page.getByTestId('split-grid')).toHaveAttribute('role', 'grid');
    await expect(s.page.getByTestId('split-grid')).toHaveAttribute('aria-label', /Second view of the sequence grid, 80 records, 600 alignment columns\. Columns scroll together/);
    // the first view kept its place and its name: one grid with the first test id
    await expect(s.page.getByTestId('sequence-grid')).toHaveCount(1);
    await s.page.keyboard.press('Control+Alt+y');
    await expect(s.page.getByTestId('split-pane')).toHaveCount(0);
    await expect(s.page.getByTestId('sequence-grid')).toBeFocused();
    // the View menu does the same
    await s.page.getByTestId('view-menu').click();
    await s.page.getByTestId('view-split').click();
    await s.page.keyboard.press('Escape');
    await expect(s.page.getByTestId('split-pane')).toBeVisible();
  });

  it('keeps the columns of the two views together in both directions, and rows apart', async () => {
    const before = await scrollOf(s.page, 'sequence-grid');
    expect(before.sw).toBeGreaterThan(before.cw); // the alignment is wider than the window, so columns can scroll
    await setScroll(s.page, 'sequence-grid', 1234, null);
    await expect.poll(async () => (await scrollOf(s.page, 'split-grid')).left).toBe(1234);
    await setScroll(s.page, 'split-grid', 777, null);
    await expect.poll(async () => (await scrollOf(s.page, 'sequence-grid')).left).toBe(777);
    // rows: the second view moves down, the first stays
    const a0 = await scrollOf(s.page, 'sequence-grid');
    await setScroll(s.page, 'split-grid', null, 900);
    await expect.poll(async () => (await scrollOf(s.page, 'split-grid')).top).toBeGreaterThan(0);
    await s.page.waitForTimeout(200);
    expect((await scrollOf(s.page, 'sequence-grid')).top).toBe(a0.top);
    expect((await scrollOf(s.page, 'sequence-grid')).left).toBe(777);
    // and the other way round
    await setScroll(s.page, 'sequence-grid', null, 150);
    await s.page.waitForTimeout(200);
    expect((await scrollOf(s.page, 'split-grid')).top).toBeGreaterThan(100);
    // the same alignment columns are shown in both panes
    const first = (id: string) => s.page.getByTestId(id).getAttribute('data-first-col');
    await expect.poll(async () => (await first('split-grid')) === (await first('sequence-grid'))).toBe(true);
  });

  it('shows the same text in both panes: the same rows drawn at the same columns are the same pixels', async () => {
    await setScroll(s.page, 'sequence-grid', 0, 0);
    await setScroll(s.page, 'split-grid', 0, 0);
    await s.page.waitForTimeout(300);
    // the top three rows of each pane, from the text layer (the layers are identical when nothing is selected)
    const strip = (id: string) => s.page.getByTestId(id).locator('canvas[data-layer="text"]').evaluate((c) => {
      const cv = c as HTMLCanvasElement;
      const g = cv.getContext('2d') as CanvasRenderingContext2D;
      const hh = Math.round((Number((cv.closest('[role="grid"]') as HTMLElement).dataset['cellH']) * 3) * (cv.width / cv.clientWidth));
      const d = g.getImageData(0, 0, cv.width, hh);
      let h = 0;
      for (let i = 0; i < d.data.length; i += 4) h = (h * 31 + d.data[i]! + d.data[i + 1]! * 3 + d.data[i + 2]! * 7) | 0;
      return h;
    });
    expect(await strip('split-grid')).toBe(await strip('sequence-grid'));
    // and moving the second pane to other rows really draws other text
    await setScroll(s.page, 'split-grid', null, 1500);
    await s.page.waitForTimeout(300);
    expect(await strip('split-grid')).not.toBe(await strip('sequence-grid'));
  });

  it('selects from either pane: a click in the second view uses its own rows, and its keys move the one selection', async () => {
    await setScroll(s.page, 'split-grid', 0, 1500);
    await s.page.waitForTimeout(250);
    const b = await s.page.getByTestId('split-grid').boundingBox();
    const m = await s.page.getByTestId('split-grid').evaluate((el) => ({ w: Number((el as HTMLElement).dataset['cellW']), h: Number((el as HTMLElement).dataset['cellH']), top: el.scrollTop, left: el.scrollLeft }));
    const row = Math.floor((m.top + m.h * 2.5) / m.h); // zero-based row under the second pane's third line
    await s.page.mouse.click(b!.x + m.w * 4.5, b!.y + m.h * 2.5);
    await expect(s.page.getByTestId('split-grid')).toBeFocused();
    await expect(s.page.getByTestId('active-cell')).toContainText(`row-${String(row + 1).padStart(3, '0')}`);
    await expect(s.page.getByTestId('active-cell')).toContainText(`Record ${row + 1} of ${ROWS}`);
    // a key in the second view moves the selection; the first view does not jump
    const a0 = await scrollOf(s.page, 'sequence-grid');
    await s.page.keyboard.press('ArrowDown');
    await expect(s.page.getByTestId('active-cell')).toContainText(`Record ${row + 2} of ${ROWS}`);
    expect((await scrollOf(s.page, 'sequence-grid')).top).toBe(a0.top);
    // reaching the last row with Ctrl+End scrolls the second view (the one the keyboard is in), not the first
    await s.page.keyboard.press('Control+ArrowDown');
    await expect(s.page.getByTestId('active-cell')).toContainText(`Record ${ROWS} of ${ROWS}`);
    await expect.poll(async () => { const x = await scrollOf(s.page, 'split-grid'); return x.top + x.ch >= x.sh - 2; }).toBe(true);
    expect((await scrollOf(s.page, 'sequence-grid')).top).toBe(a0.top);
    // the first view takes over when it is clicked: a key there scrolls it
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+ArrowUp');
    await expect(s.page.getByTestId('active-cell')).toContainText(`Record 1 of ${ROWS}`);
    await expect.poll(async () => (await scrollOf(s.page, 'sequence-grid')).top).toBe(0);
    // Ctrl+Alt+W moves the cursor between the two views
    await s.page.keyboard.press('Control+Alt+w');
    await expect(s.page.getByTestId('split-grid')).toBeFocused();
    await s.page.keyboard.press('Control+Alt+w');
    await expect(s.page.getByTestId('sequence-grid')).toBeFocused();
  });

  it('unlinks the columns on request and links them again', async () => {
    await s.page.getByTestId('split-sync').uncheck();
    await expect(s.page.getByTestId('split-pane')).toHaveAttribute('data-linked', 'false');
    await setScroll(s.page, 'sequence-grid', 400, null);
    await setScroll(s.page, 'split-grid', 1000, null);
    await s.page.waitForTimeout(250);
    expect((await scrollOf(s.page, 'sequence-grid')).left).toBe(400);
    expect((await scrollOf(s.page, 'split-grid')).left).toBe(1000);
    await s.page.getByTestId('split-sync').check();
    await expect.poll(async () => (await scrollOf(s.page, 'split-grid')).left).toBe(400);
  });

  it('keeps both panes the same after an edit, Undo, Redo, hiding rows, zoom and a change of tab', async () => {
    const strip = (id: string) => s.page.getByTestId(id).locator('canvas[data-layer="text"]').evaluate((c) => {
      const cv = c as HTMLCanvasElement;
      const g = cv.getContext('2d') as CanvasRenderingContext2D;
      const hh = Math.round(Number((cv.closest('[role="grid"]') as HTMLElement).dataset['cellH']) * 3 * (cv.width / cv.clientWidth));
      const d = g.getImageData(0, 0, cv.width, Math.min(hh, cv.height)).data;
      let h = 0;
      for (let i = 0; i < d.length; i += 4) h = (h * 31 + d[i]! + d[i + 1]! * 3 + d[i + 2]! * 7) | 0;
      return h;
    });
    const bothSame = async () => {
      await setScroll(s.page, 'sequence-grid', 0, 0);
      await setScroll(s.page, 'split-grid', 0, 0);
      await s.page.waitForTimeout(250);
      expect(await strip('split-grid')).toBe(await strip('sequence-grid'));
    };
    await bothSame();
    // an edit made in the first view appears in the second: row 2 gets a "c" where it had another symbol
    const a = await s.page.getByTestId('sequence-grid').boundingBox();
    const m = await s.page.getByTestId('sequence-grid').evaluate((el) => ({ w: Number((el as HTMLElement).dataset['cellW']), h: Number((el as HTMLElement).dataset['cellH']) }));
    // the cell chosen has a symbol other than "C": the pattern is ACGT[(r*7 + c*3 + (r>>2)) % 4], row 2 = r 1, column 20 -> index (7+60) % 4 = 3 = T
    await s.page.mouse.click(a!.x + m.w * 20.5, a!.y + m.h * 1.5);
    await s.page.waitForTimeout(250);
    // taken with the cell selected: the selected row is drawn with a band in both panes
    const original = await strip('sequence-grid');
    expect(await strip('split-grid')).toBe(original);
    // the draft must exist before Enter is pressed: a run on the Windows runner showed no preview after 'c' and Enter. The key is
    // sent again (after selecting the cell again) when no draft appears, up to three times; the test fails if it never does.
    for (let attempt = 0; attempt < 3; attempt++) {
      await s.page.keyboard.press('c');
      if (await s.page.getByTestId('draft-text').waitFor({ state: 'visible', timeout: 2000 }).then(() => true, () => false)) break;
      await s.page.mouse.click(a!.x + m.w * 20.5, a!.y + m.h * 1.5);
      await s.page.waitForTimeout(250);
    }
    await expect(s.page.getByTestId('draft-text')).toHaveValue('C');
    // Enter goes to the box only when it has the focus; a run on the Windows runner (run 51106049232, first attempt) pressed it with
    // the value in place and got no preview, so the focus is a precondition of the key, not something to hope for.
    await expect(s.page.getByTestId('draft-text')).toBeFocused();
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('preview-card')).toBeVisible();
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('preview-card')).toHaveCount(0);
    await s.page.waitForTimeout(300);
    const edited = await strip('sequence-grid');
    expect(edited).not.toBe(original);
    expect(await strip('split-grid')).toBe(edited);
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await strip('sequence-grid')) === original && (await strip('split-grid')) === original).toBe(true);
    await s.page.keyboard.press('Control+y');
    await expect.poll(async () => (await strip('sequence-grid')) === edited && (await strip('split-grid')) === edited).toBe(true);
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await strip('split-grid')) === original).toBe(true);
    // hiding a row: both lists lose the same record, and the panes show the same rows again
    await s.page.mouse.click(a!.x + m.w * 5.5, a!.y + m.h * 0.5);
    await s.page.keyboard.press('Control+Alt+k');
    await expect(s.page.getByTestId('row-filter-bar')).toBeVisible();
    const names = (id: string) => s.page.getByTestId(id).locator('.glabel .name').evaluateAll((els) => els.slice(0, 3).map((e) => e.textContent));
    await expect.poll(async () => JSON.stringify(await names('split-gutter')) === JSON.stringify(await names('gutter'))).toBe(true);
    expect((await names('gutter'))[0]).toContain('row-002');
    await expect(s.page.getByTestId('split-grid')).toHaveAttribute('aria-label', /79 of 80 records shown/);
    await bothSame();
    await s.page.getByTestId('show-all-rows').click();
    await expect(s.page.getByTestId('row-filter-bar')).toHaveCount(0);
    // display scale: both panes follow it and keep the same cell size
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+=');
    await s.page.keyboard.press('Control+=');
    await expect.poll(async () => Number(await s.page.getByTestId('sequence-grid').getAttribute('data-cell-w'))).toBeGreaterThan(m.w);
    expect(await s.page.getByTestId('split-grid').getAttribute('data-cell-w')).toBe(await s.page.getByTestId('sequence-grid').getAttribute('data-cell-w'));
    await s.page.keyboard.press('Control+0');
    await expect.poll(async () => Number(await s.page.getByTestId('sequence-grid').getAttribute('data-cell-w'))).toBe(m.w);
    await bothSame();
    // another tab and back: the second view belongs to the case that is shown
    await s.page.getByTestId('view-menu').click();
    await s.page.keyboard.press('Escape');
    await queueOpen(s, [join(work, 'split.fasta')]);
    await s.page.getByTestId('open-file').click();
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await expect(s.page.getByTestId('split-pane')).toBeVisible();
    await expect(s.page.getByTestId('split-grid')).toHaveAttribute('aria-label', /80 records, 600 alignment columns/);
    await s.page.keyboard.press('Control+w');
    await expect(s.page.getByTestId('split-pane')).toBeVisible();
    await bothSame();
  });

  it('resizes with the keyboard, and closing it returns the whole height to the first view', async () => {
    const d = s.page.getByTestId('split-divider');
    const v0 = Number(await d.getAttribute('aria-valuenow'));
    const h0 = (await s.page.getByTestId('split-grid').boundingBox())!.height;
    await d.focus();
    await s.page.keyboard.press('ArrowUp');
    await expect(d).toHaveAttribute('aria-valuenow', String(v0 + 5));
    await expect.poll(async () => (await s.page.getByTestId('split-grid').boundingBox())!.height).toBeGreaterThan(h0);
    const aHeight = (await s.page.getByTestId('sequence-grid').boundingBox())!.height;
    await s.page.getByTestId('split-close').click();
    await expect(s.page.getByTestId('split-pane')).toHaveCount(0);
    await expect(s.page.getByTestId('sequence-grid')).toBeFocused();
    await expect.poll(async () => (await s.page.getByTestId('sequence-grid').boundingBox())!.height).toBeGreaterThan(aHeight);
  });

  it('shows deletion marks in the second view for the rows it shows, and the first view only its own', async () => {
    // First view at the top, second view at rows far away; a symbol deleted in the second view's rows gets its mark there.
    // Deleting a symbol of an alignment leaves a gap; deletion marks belong to unaligned records, so the same rows are opened as records.
    await queueOpen(s, [join(work, 'split.fasta')]);
    await s.page.getByTestId('open-file').click();
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('as-records').check();
    await s.page.getByTestId('import-confirm').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await s.page.waitForTimeout(250);
    await s.page.getByTestId('sequence-grid').focus();
    if ((await s.page.getByTestId('split-pane').count()) === 0) await s.page.keyboard.press('Control+Alt+y');
    await expect(s.page.getByTestId('split-pane')).toBeVisible();
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+ArrowUp');
    await setScroll(s.page, 'sequence-grid', 0, 0);
    await setScroll(s.page, 'split-grid', 0, 60 * 26);
    await s.page.waitForTimeout(300);
    const b = await s.page.getByTestId('split-grid').boundingBox();
    const m = await s.page.getByTestId('split-grid').evaluate((el) => ({ w: Number((el as HTMLElement).dataset['cellW']), h: Number((el as HTMLElement).dataset['cellH']) }));
    await s.page.mouse.click(b!.x + m.w * 10.5, b!.y + m.h * 1.5);
    await s.page.keyboard.press('Delete');
    await expect(s.page.getByTestId('preview')).toBeFocused();
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('preview-card')).toBeVisible();
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('preview-card')).toHaveCount(0);
    const inked = (id: string) => s.page.getByTestId(id).locator('canvas[data-layer="evidence"]').evaluate((c) => {
      const cv = c as HTMLCanvasElement;
      const d = (cv.getContext('2d') as CanvasRenderingContext2D).getImageData(0, 0, cv.width, cv.height).data;
      for (let i = 3; i < d.length; i += 4) if (d[i]! > 0) return true;
      return false;
    });
    // Moving the first view asks for the marks of its own window again; the second view's marks must be asked for too.
    await setScroll(s.page, 'sequence-grid', null, 3 * m.h);
    await s.page.waitForTimeout(700);
    await expect.poll(() => inked('split-grid'), { timeout: 8000 }).toBe(true);
    expect(await inked('sequence-grid')).toBe(false);
    await expect(s.page.getByTestId('st-marks')).toHaveText('1 deletion mark');
  });
});
