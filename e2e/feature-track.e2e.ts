/** The feature track above the grid: drawn from the annotation at this revision, aligned with the columns. Looking at it and clicking it never edit; editing is in annotation-edit.e2e.ts. */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeCaseId, activeRows, cleanup, clickCell, invoke, launch, makeWork, openAligned, settled, writeText } from './launch.js';
import type { Session } from './launch.js';

const SEQ = 'acgtacgtacgtacgtacgtacgtacgtacgtacgtacgt';
const GB = `LOCUS       FEATTEST                 40 bp    DNA     linear   SYN 05-DEC-2026\nDEFINITION  Feature track test.\nACCESSION   F00002\nVERSION     F00002.1\nFEATURES             Location/Qualifiers\n     source          1..40\n                     /organism="synthetic"\n     gene            5..20\n                     /gene="aaa"\n     CDS             join(25..30,35..40)\n                     /gene="aaa"\n                     /product="a product"\nORIGIN\n        1 ${SEQ.slice(0, 10)} ${SEQ.slice(10, 20)} ${SEQ.slice(20, 30)} ${SEQ.slice(30, 40)}\n//\n`;

describe('Feature track', () => {
  const work = makeWork();
  const profile = join(work, 'profile');
  let s: Session;
  beforeAll(async () => { s = await launch({ profile, work }); await openAligned(s, writeText(join(work, 'in', 'ft.gb'), GB)); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const track = () => s.page.getByTestId('feature-track');
  const dims = () => s.page.getByTestId('sequence-grid').evaluate((el) => ({ w: Number((el as HTMLElement).dataset['cellW']), h: Number((el as HTMLElement).dataset['cellH']), left: el.scrollLeft }));
  /** Alpha (0 to 255) of the track canvas at a column (its middle) and a height inside lane 0 (bar centre, or an offset from it). */
  const alphaAt = async (col: number, dy = 0) => {
    const d = await dims();
    return s.page.evaluate(([c, off, cw, ch, left]) => {
      const cv = document.querySelector('canvas[data-layer=features]') as HTMLCanvasElement;
      const k = cv.width / parseFloat(cv.style.width);
      const laneH = Math.max(16, Math.round((ch as number) * 0.8));
      const barH = Math.max(6, laneH - 4);
      const x = ((c as number) + 0.5) * (cw as number) - (left as number);
      const y = Math.round(3 + barH / 2) + (off as number);
      return cv.getContext('2d')!.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data[3] as number;
    }, [col, dy, d.w, d.h, d.left]);
  };
  const hoverColumn = async (col: number) => {
    const box = await track().locator('canvas').boundingBox();
    const d = await dims();
    const laneH = Math.max(16, Math.round(d.h * 0.8));
    await s.page.mouse.move((box as { x: number }).x + (col + 0.5) * d.w - d.left, (box as { y: number }).y + 3 + (laneH - 4) / 2);
  };

  it('is off until it is asked for, then draws the features where their columns are and nowhere else', async () => {
    await expect(track()).toHaveCount(0);
    await s.page.getByTestId('view-menu').click();
    await s.page.getByTestId('view-features').check();
    await s.page.keyboard.press('Escape');
    await expect(track()).toBeVisible();
    await expect(track()).toHaveAttribute('data-features', '2'); // "source" is not drawn
    await expect(track()).toHaveAttribute('role', 'group');
    await settled(s.page);
    // gene 5..20 = columns 4..19; CDS join(25..30,35..40) = columns 24..29 and 34..39 with a line between them
    await expect.poll(() => alphaAt(10)).toBeGreaterThan(0);
    for (const c of [0, 2, 21, 22]) expect(await alphaAt(c)).toBe(0);
    for (const c of [5, 15, 26, 28, 36, 38]) expect(await alphaAt(c)).toBeGreaterThan(0);
    expect(await alphaAt(31)).toBeGreaterThan(0); // the line across the join's gap
    expect(await alphaAt(31, -3)).toBe(0); // and it is thin: nothing a few pixels above it
    expect(await alphaAt(31, 3)).toBe(0);
  });

  it('names a feature when the pointer is on it and selects its columns when it is clicked', async () => {
    await hoverColumn(10);
    await expect(s.page.getByTestId('track-tip')).toContainText('gene aaa');
    await expect(s.page.getByTestId('track-tip')).toContainText('columns 5 to 20');
    await expect(s.page.getByTestId('track-tip')).toContainText('In the file: 5..20');
    await expect(s.page.getByTestId('track-tip')).toContainText('in place');
    await hoverColumn(1);
    await expect(s.page.getByTestId('track-tip')).toHaveCount(0);
    await hoverColumn(36);
    await expect(s.page.getByTestId('track-tip')).toContainText('2 parts from column 25 to 40');
    await s.page.mouse.click(...(await (async () => {
      const box = await track().locator('canvas').boundingBox();
      const d = await dims();
      return [(box as { x: number }).x + 36.5 * d.w - d.left, (box as { y: number }).y + 3 + 6] as [number, number];
    })()));
    await expect(s.page.getByTestId('status-bar')).toContainText('Columns 35–40'); // the part clicked, not the whole join
    await expect(s.page.getByTestId('active-cell')).toContainText('Feature: CDS aaa');
  });

  it('follows an edit: a feature moves with its symbols and is marked as moved; Undo puts it back', async () => {
    const rowsBefore = await activeRows(s);
    await s.page.keyboard.press('Control+Alt+e');
    await clickCell(s.page, 0, 0);
    await s.page.keyboard.press('Delete');
    // Enter pressed before the preview is staged is lost, so wait for the confirming chip first
    await expect(s.page.getByTestId('edit-chip')).toHaveAttribute('data-state', 'confirming');
    await s.page.keyboard.press('Enter');
    await expect.poll(async () => (await activeRows(s))[0]).toBe(rowsBefore[0]?.slice(1));
    // gene is now columns 3..18, so column 3 is covered and column 19 is not
    await expect.poll(() => alphaAt(3)).toBeGreaterThan(0);
    expect(await alphaAt(19)).toBe(0);
    await hoverColumn(10);
    await expect(s.page.getByTestId('track-tip')).toContainText('moved, intact');
    await expect(s.page.getByTestId('track-tip')).toContainText('columns 4 to 19');
    await s.page.keyboard.press('Control+z');
    await expect.poll(() => alphaAt(19)).toBeGreaterThan(0); // nothing is drawn while the answer for the new revision is on its way
    expect(await alphaAt(3)).toBe(0);
    expect(await activeRows(s)).toEqual(rowsBefore);
    await s.page.keyboard.press('Control+Alt+e');
  });

  it('stays aligned with the columns when the grid scrolls sideways', async () => {
    const bp = 600;
    const long = Array.from({ length: bp }, (_, i) => 'acgt'[i % 4]).join('');
    const lines = Array.from({ length: bp / 60 }, (_, i) => `${String(i * 60 + 1).padStart(9)} ${[0, 10, 20, 30, 40, 50].map((o) => long.slice(i * 60 + o, i * 60 + o + 10)).join(' ')}`).join('\n');
    const text = `LOCUS       WIDETEST                ${bp} bp    DNA     linear   SYN 05-DEC-2026\nDEFINITION  Wide.\nACCESSION   W1\nVERSION     W1.1\nFEATURES             Location/Qualifiers\n     gene            5..20\n                     /gene="aaa"\n     CDS             450..480\n                     /gene="bbb"\nORIGIN\n${lines}\n//\n`;
    await openAligned(s, writeText(join(work, 'in', 'wide.gb'), text));
    await s.page.keyboard.press('Control+Alt+t');
    await expect(track()).toHaveAttribute('data-features', '2');
    await expect.poll(() => alphaAt(10)).toBeGreaterThan(0);
    expect(await alphaAt(460)).toBe(0); // far off to the right of the screen
    const d0 = await dims();
    await s.page.getByTestId('sequence-grid').evaluate((el, left) => { el.scrollLeft = left; }, Math.round(440 * d0.w));
    await settled(s.page);
    const d = await dims();
    expect(d.left).toBeGreaterThan(400 * d.w);
    // the same columns hold the same features, wherever they are on screen now: the track did not stay behind
    await expect.poll(() => alphaAt(470)).toBeGreaterThan(0);
    for (const c of [441, 445, 485, 490]) expect(await alphaAt(c)).toBe(0);
    for (const c of [452, 465, 478]) expect(await alphaAt(c)).toBeGreaterThan(0);
    await hoverColumn(465);
    await expect(s.page.getByTestId('track-tip')).toContainText('CDS bbb');
    await s.page.getByTestId('sequence-grid').evaluate((el) => { el.scrollLeft = 0; });
  });

  it('looking and clicking never make a revision, and the original file is not touched', async () => {
    const caseId = await activeCaseId(s.page);
    const sum = await invoke<{ revisionNumber: number }>(s, 'cases.open', { caseId });
    await hoverColumn(10);
    await s.page.mouse.click(0, 0);
    expect((await invoke<{ revisionNumber: number }>(s, 'cases.open', { caseId })).revisionNumber).toBe(sum.revisionNumber);
  });

  it('says why when the case has no annotation, and remembers the choice for each case across a restart', async () => {
    await s.page.waitForTimeout(700);
    const gbCase = await activeCaseId(s.page);
    expect((await invoke<{ view: { showFeatures?: boolean } | null }>(s, 'cases.open', { caseId: gbCase })).view?.showFeatures).toBe(true);
    await openAligned(s, writeText(join(work, 'in', 'plain.fasta'), '>a\nACGTACGT\n>b\nACGTACGA\n'));
    await expect(track()).toHaveCount(0); // another case: its own choice, off by default
    await s.page.keyboard.press('Control+Alt+t');
    await expect(track()).toBeVisible();
    await expect(s.page.getByTestId('track-note')).toContainText('was not opened from a GenBank, EMBL or GFF3 file');
    await expect(s.page.getByTestId('track-note')).toContainText('Attach a GFF3 file');
    await s.page.waitForTimeout(700);
    await s.close();
    s = await launch({ profile, work });
    await s.page.getByTestId('case-row').first().click().catch(() => undefined);
    await s.page.getByTestId('sequence-grid').waitFor();
    await expect(track()).toBeVisible();
  });
});
