/**
 * What is drawn is what is committed. Every symbol cell on screen is compared, as pixels, with the other cells that the core says
 * hold the same letter: they must be identical, and cells of different letters must differ. Columns 255 to 258 are checked
 * first because the first stale-tile defect showed a C where a G was committed there. The same check runs again after an edit
 * that changes a row's length, and after undo and redo.
 */
import { expect } from '@playwright/test';
import type { Page } from 'playwright-core';
import { inflateSync } from 'node:zlib';
import { join } from 'node:path';
import { afterEach, describe, it } from 'vitest';
import { activeRows, cellPoint, cleanup, launch, makeWork, queueOpen, settled, writeText } from './launch.js';
import type { Session } from './launch.js';

let dirs: string[] = [];
const sessions: Session[] = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  for (const d of dirs.splice(0)) cleanup(d);
});

/** Three rows of different lengths with four different letters at columns 255-258 (1-based) of the first row. */
function records(): string {
  let seed = 12345;
  const next = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return 'ACGT'[(seed >> 16) % 4] as string; };
  const row = (n: number) => Array.from({ length: n }, next).join('');
  const first = row(300).split('');
  'ACGT'.split('').forEach((ch, i) => { first[254 + i] = ch; });
  return `>first\n${first.join('')}\n>second\n${row(320)}\n>third\n${row(340)}\n`;
}

/** Decode an 8-bit, non-interlaced PNG (what Chromium writes) to RGBA. Used only to read pixels back in this test. */
function decodePng(buf: Buffer): { width: number; height: number; data: Uint8Array } {
  let pos = 8;
  let width = 0, height = 0, colorType = 0;
  const idat: Buffer[] = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); colorType = body[9] as number; if (body[8] !== 8 || body[12] !== 0) throw new Error('unsupported PNG'); }
    else if (type === 'IDAT') idat.push(body);
    pos += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!bpp) throw new Error('unsupported PNG colour type');
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] as number;
    const line = new Uint8Array(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? (line[i - bpp] as number) : 0;
      const b = prev[i] as number;
      const c = i >= bpp ? (prev[i - bpp] as number) : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c; const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      line[i] = ((line[i] as number) + add) & 255;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      out[o] = line[x * bpp] as number; out[o + 1] = line[x * bpp + 1] as number; out[o + 2] = line[x * bpp + 2] as number; out[o + 3] = bpp === 4 ? (line[x * bpp + 3] as number) : 255;
    }
    prev = line;
  }
  return { width, height, data: out };
}

type RGB = [number, number, number];
const hex = (h: string): RGB => { const v = h.trim().replace('#', ''); return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)]; };

/** The letter whose colour the ink of a cell has, judged by the nearest palette colour among the strongly coloured pixels. */
async function drawnLetter(page: Page, row: number, col: number, palette: Record<string, RGB>): Promise<{ letter: string; mean: RGB }> {
  const p = await cellPoint(page, row, col);
  const m = await page.getByTestId('sequence-grid').evaluate((el) => ({ w: Number((el as HTMLElement).dataset['cellW']), h: Number((el as HTMLElement).dataset['cellH']) }));
  const img = decodePng(await page.screenshot({ clip: { x: p.x - m.w / 2 + 3, y: p.y - 8, width: m.w - 6, height: 16 } })); // the middle of the cell: the focus ring runs along the edge of the grid
  const bg: RGB = [img.data[0] as number, img.data[1] as number, img.data[2] as number];
  // The strongest ink pixels are the least blended with the background, so they carry the letter's own colour.
  const ink: { d: number; px: RGB }[] = [];
  for (let i = 0; i < img.data.length; i += 4) {
    const px: RGB = [img.data[i] as number, img.data[i + 1] as number, img.data[i + 2] as number];
    const d = Math.hypot(px[0] - bg[0], px[1] - bg[1], px[2] - bg[2]);
    if (d > 60) ink.push({ d, px });
  }
  if (ink.length < 6) return { letter: '?', mean: [0, 0, 0] };
  ink.sort((x, y) => y.d - x.d);
  const core = ink.slice(0, Math.max(6, Math.round(ink.length * 0.3)));
  const mean: RGB = [0, 1, 2].map((k) => core.reduce((t, c) => t + c.px[k]!, 0) / core.length) as RGB;
  const dir = (c: RGB): RGB => { const v: RGB = [c[0] - bg[0], c[1] - bg[1], c[2] - bg[2]]; const n = Math.hypot(...v) || 1; return [v[0] / n, v[1] / n, v[2] / n]; };
  const seen = dir(mean);
  let best = '?', bestCos = -2;
  for (const [letter, c] of Object.entries(palette)) {
    const w = dir(c);
    const cos = seen[0] * w[0] + seen[1] * w[1] + seen[2] * w[2];
    if (cos > bestCos) { bestCos = cos; best = letter; }
  }
  return { letter: best, mean };
}

/** Every visible cell of a row is drawn in the colour of the letter the core says is there. Returns the problems found. */
async function drawnVersusCommitted(s: Session, row: number, mustShow: number[]): Promise<string[]> {
  const rows = await activeRows(s);
  const text = rows[row] as string;
  const palette = await s.page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return { A: cs.getPropertyValue('--sym-a'), C: cs.getPropertyValue('--sym-c'), G: cs.getPropertyValue('--sym-g'), T: cs.getPropertyValue('--sym-t') };
  });
  const pal: Record<string, RGB> = { A: hex(palette.A), C: hex(palette.C), G: hex(palette.G), T: hex(palette.T) };
  const view = await s.page.getByTestId('sequence-grid').evaluate((el) => ({ w: Number((el as HTMLElement).dataset['cellW']), left: el.scrollLeft, width: el.clientWidth }));
  const first = Math.ceil(view.left / view.w);
  const last = Math.floor((view.left + view.width) / view.w) - 1;
  const problems: string[] = [];
  for (const col of mustShow) if (col < first || col > last) problems.push(`column ${col + 1} is not on screen`);
  const seen = new Set<string>();
  for (let col = first; col <= last && col < text.length; col++) {
    const want = text[col] as string;
    seen.add(want);
    const got = await drawnLetter(s.page, row, col, pal);
    if (got.letter !== want) problems.push(`column ${col + 1}: committed ${want}, drawn as ${got.letter} (mean ${got.mean.map(Math.round).join(',')})`);
  }
  if (seen.size < 4) problems.push(`only ${seen.size} different letters on screen; the check needs all four`);
  return problems;
}

describe('drawing matches the committed rows', () => {
  it('shows the committed letter at columns 255-258, after a length change, and after undo and redo', async () => {
    const work = makeWork();
    dirs.push(work);
    const s = await launch({ profile: join(work, 'p'), work });
    sessions.push(s);
    await queueOpen(s, [writeText(join(work, 'in', 'rows.fasta'), records())]);
    await s.page.getByTestId('empty-open').click();
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('as-records').check();
    await s.page.getByTestId('import-confirm').click();
    const grid = s.page.getByTestId('sequence-grid');
    await expect(grid).toBeVisible();
    const cellW = await grid.evaluate((el) => Number((el as HTMLElement).dataset['cellW']));
    const scrollTo = async (col: number) => { await grid.evaluate((el, x) => { el.scrollLeft = x; }, Math.max(0, (col - 20) * cellW)); await settled(s.page); await s.page.waitForTimeout(150); };
    const committed = (await activeRows(s))[0] as string;
    expect(committed.slice(254, 258)).toBe('ACGT');
    // before any edit
    await scrollTo(256);
    expect(await drawnVersusCommitted(s, 0, [254, 255, 256, 257])).toEqual([]);
    // pointing at column 256 reports the committed letter of that column
    const p = await cellPoint(s.page, 0, 255);
    await s.page.mouse.click(p.x, p.y);
    await expect(s.page.getByTestId('readout')).toContainText('256');
    expect((await s.page.getByTestId('readout').innerText()).trim().endsWith(committed[255] as string)).toBe(true);
    // delete the first symbol of the first row: the row is one shorter and everything shifts left
    await scrollTo(0);
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+Home');
    await s.page.keyboard.press('Delete');
    await s.page.keyboard.press('Enter');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('undo')).toBeEnabled();
    const after = (await activeRows(s))[0] as string;
    expect(after).toHaveLength(299);
    expect(after).toBe(committed.slice(1));
    await scrollTo(256);
    expect(await drawnVersusCommitted(s, 0, [254, 255, 256, 257])).toEqual([]);
    // undo restores the 300-symbol row and the drawing follows
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await activeRows(s))[0]).toBe(committed);
    await scrollTo(256);
    expect(await drawnVersusCommitted(s, 0, [254, 255, 256, 257])).toEqual([]);
    await s.page.keyboard.press('Control+y');
    await expect.poll(async () => (await activeRows(s))[0]).toBe(after);
    await scrollTo(256);
    expect(await drawnVersusCommitted(s, 0, [254, 255, 256, 257])).toEqual([]);
  });
});
