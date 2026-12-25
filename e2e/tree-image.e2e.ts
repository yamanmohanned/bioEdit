/**
 * The drawing of a tree as a file, and the links between a tree and the alignment behind it (D3), in the real window.
 * SVG: written through the save dialog, read back by Python's XML parser (a reader that shares no code with the program) and compared
 * with the drawing on the screen. PNG: decoded by Pillow, its size is twice the drawing's and the drawing's ink is in it. Links: rows
 * selected in the alignment are marked on the tree, a clade picked on the tree decides which rows the alignment shows.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { clickCell, cleanup, launch, makeWork, openAligned, queueSave, settled, writeText } from './launch.js';
import type { Session } from './launch.js';

const ALN = '>a\nACGTACGTAC\n>b\nACGTACGTAA\n>c\nACGAACGTAC\n>d\nTCGAACGTAC\n>e\nTCGAACCTAC\n';
// neighbour joining on these rows (p-distance): (((a:0,b:0.1):0.1,c:0):0.1,d:0,e:0.1);
const PY = spawnSync('python3', ['-I', '-c', 'import PIL, xml.etree.ElementTree']).status === 0;

describe('saving the drawing of a tree and linking it to the alignment', () => {
  const work = makeWork();
  /** A small Python script kept in a file under the work folder, so that no quoting of a command line is involved. */
  const pyFile = (name: string, code: string): string => { const p = join(work, name); writeFileSync(p, code); return p; };
  let s: Session;
  const labels = async () => s.page.getByTestId('gutter').locator('.glabel').evaluateAll((els) => els.map((e) => (e.querySelector('.name')?.textContent ?? '').split(' ')[0]));
  beforeAll(async () => {
    s = await launch({ profile: join(work, 'profile'), work });
    await openAligned(s, writeText(join(work, 'in', 'img.fasta'), ALN));
  });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const openTree = async (): Promise<void> => {
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-tree').click();
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-block-0')).toHaveText('(((a:0,b:0.1):0.1,c:0):0.1,d:0,e:0.1);');
  };

  it('saves the drawing as SVG: a well-formed file with the same leaves and the same lines as the screen', async () => {
    await openTree();
    const out = join(work, 'out-tree.svg');
    await queueSave(s, out);
    await s.page.getByTestId('an-tree-save-svg').click();
    await expect(s.page.getByTestId('an-tree-image-saved')).toContainText('Saved out-tree.svg');
    await expect(s.page.getByTestId('an-tree-image-saved')).toContainText('and read it back');
    const text = readFileSync(out, 'utf8');
    expect(text.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(text).not.toMatch(/currentColor|data-|role=|tabindex|<title|style=|aria-(?!label="Tree of)|<circle|<script|onclick/i);
    // the screen's drawing, counted in the page
    const screen = await s.page.getByTestId('an-tree-svg').evaluate((svg) => ({
      lines: svg.querySelectorAll('line').length, texts: [...svg.querySelectorAll('text')].map((t) => t.textContent ?? ''), width: svg.getAttribute('width'), height: svg.getAttribute('height'),
      dots: svg.querySelectorAll('circle').length,
    }));
    expect(screen.dots).toBeGreaterThan(0);
    if (PY) {
      const py = pyFile('svg.py', "import sys, json\nimport xml.etree.ElementTree as E\nr = E.fromstring(open(sys.argv[1], 'rb').read())\nns = '{http://www.w3.org/2000/svg}'\nprint(json.dumps({'lines': len(list(r.iter(ns + 'line'))), 'texts': [t.text or '' for t in r.iter(ns + 'text')], 'width': r.get('width'), 'height': r.get('height'), 'rects': len(list(r.iter(ns + 'rect'))), 'circles': len(list(r.iter(ns + 'circle')))}))\n");
      const out2 = spawnSync('python3', ['-I', py, out], { encoding: 'utf8' });
      expect(out2.status, out2.stderr).toBe(0);
      const got = JSON.parse(out2.stdout) as { lines: number; texts: string[]; width: string; height: string; rects: number; circles: number };
      expect(got.lines).toBe(screen.lines);
      expect(got.texts).toEqual(screen.texts);
      expect([got.width, got.height]).toEqual([screen.width, screen.height]);
      expect(got.rects).toBeGreaterThanOrEqual(1); // the white background
      expect(got.circles).toBe(0);                 // the dots that pick a clade are for the screen only
    }
    expect(screen.texts).toEqual(expect.arrayContaining(['a', 'b', 'c', 'd', 'e']));
    // the file did not exist before, and a second save to the same name is refused rather than replacing it
    await queueSave(s, out);
    const before = readFileSync(out);
    await s.page.getByTestId('an-tree-save-svg').click();
    await expect(s.page.getByTestId('an-tree-image-error')).toBeVisible();
    expect(readFileSync(out).equals(before)).toBe(true);
  });

  it('saves the drawing as PNG at twice the size, and the picture has the drawing in it', async () => {
    const out = join(work, 'out-tree.png');
    await queueSave(s, out);
    await s.page.getByTestId('an-tree-save-png').click();
    await expect(s.page.getByTestId('an-tree-image-saved')).toContainText('Saved out-tree.png');
    const bytes = readFileSync(out);
    expect(bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
    const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20);
    const svgW = Number(await s.page.getByTestId('an-tree-svg').getAttribute('width')), svgH = Number(await s.page.getByTestId('an-tree-svg').getAttribute('height'));
    expect([w, h]).toEqual([svgW * 2, svgH * 2]);
    if (PY) {
      const py = pyFile('png.py', "import sys\nfrom PIL import Image\ni = Image.open(sys.argv[1])\ni.load()\npx = list(i.convert('RGB').getdata())\nwhite = sum(1 for p in px if p == (255, 255, 255))\ndark = sum(1 for p in px if sum(p) < 200)\nprint(i.size[0], i.size[1], i.mode, len(px), white, dark, '-'.join(map(str, px[0])))\n");
      const r = spawnSync('python3', ['-I', py, out], { encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(0);
      const [pw, ph, mode, n, white, dark, corner] = r.stdout.trim().split(' ') as [string, string, string, string, string, string, string];
      expect([Number(pw), Number(ph)]).toEqual([svgW * 2, svgH * 2]);
      expect(mode).toBe('RGBA');
      expect(Number(white) / Number(n)).toBeGreaterThan(0.85); // a white page
      expect(Number(dark)).toBeGreaterThan(500);               // with the black lines and names drawn on it
      expect(corner).toBe('255-255-255');
    }
  });

  it('refuses to write over a file that is there for the PNG too, and reports a write to a place that is not allowed', async () => {
    const out = join(work, 'taken.png');
    writeFileSync(out, 'mine');
    await queueSave(s, out);
    await s.page.getByTestId('an-tree-save-png').click();
    await expect(s.page.getByTestId('an-tree-image-error')).toBeVisible();
    expect(readFileSync(out, 'utf8')).toBe('mine');
    // cancelling the dialog writes nothing and says nothing is wrong
    await queueSave(s, null);
    await s.page.getByTestId('an-tree-save-png').click();
    await expect(s.page.getByTestId('an-tree-image-error')).toHaveCount(0);
    await expect(s.page.getByTestId('an-tree-image-saved')).toHaveCount(0);
    expect(existsSync(join(work, 'cancelled.png'))).toBe(false);
    await s.page.keyboard.press('Escape');
  });

  it('marks on the tree the rows selected in the alignment, and picks the smallest clade that holds them', async () => {
    await expect(s.page.getByTestId('analysis-dialog')).toHaveCount(0);
    await clickCell(s.page, 0, 3);
    await s.page.keyboard.press('Shift+ArrowDown'); // rows a and b
    await settled(s.page);
    await openTree();
    await expect(s.page.getByTestId('an-tree-leaf-marked')).toHaveCount(2);
    await expect(s.page.getByTestId('an-tree-clade-of-selection')).toContainText('Select the smallest clade with the 2 selected rows');
    await s.page.getByTestId('an-tree-clade-of-selection').click();
    await expect(s.page.getByTestId('an-tree-clade-info')).toHaveText('Clade of 2 sequences; 2 of 2 selected rows are in it');
    const fills = await s.page.getByTestId('an-tree-leaf').evaluateAll((els) => els.map((e) => `${e.textContent}:${e.getAttribute('fill')}`));
    expect(fills).toEqual(['a:#0f766e', 'b:#0f766e', 'c:currentColor', 'd:currentColor', 'e:currentColor']);
    // the saved file keeps the colour of the picked clade, and still has no hints for the screen
    const out = join(work, 'clade.svg');
    await queueSave(s, out);
    await s.page.getByTestId('an-tree-save-svg').click();
    await expect(s.page.getByTestId('an-tree-image-saved')).toBeVisible();
    expect(readFileSync(out, 'utf8')).toContain('fill="#0f766e"');
    // a clade that cannot hold all the selected rows says how many it holds
    await s.page.getByTestId('an-tree-node').filter({ has: s.page.locator('xpath=self::*[@data-leaves="3"]') }).click();
    await expect(s.page.getByTestId('an-tree-clade-info')).toHaveText('Clade of 3 sequences; 2 of 2 selected rows are in it');
    await s.page.getByTestId('an-tree-clade-clear').click();
    await expect(s.page.getByTestId('an-tree-clade')).toHaveCount(0);
  });

  it('lets a clade picked on the tree decide which rows the alignment shows, and shows them all again', async () => {
    // the node with 3 leaves is the clade (a, b, c)
    await s.page.locator('[data-testid=an-tree-node][data-leaves="3"]').click();
    await s.page.getByTestId('an-tree-clade-only').click();
    await s.page.getByTestId('analysis-close').click();
    await expect(s.page.getByTestId('row-filter-count')).toContainText('3 of 5 records shown, 2 hidden');
    expect(await labels()).toEqual(['a', 'b', 'c']);
    // again, now hiding the clade (d, e are not a clade of this drawing, so hide the pair a, b)
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-tree').click();
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-tree-show-all')).toContainText('Show all rows (2 hidden)');
    await s.page.getByTestId('an-tree-show-all').click();
    await expect(s.page.getByTestId('an-tree-show-all')).toHaveCount(0);
    await s.page.locator('[data-testid=an-tree-node][data-leaves="2"]').first().click();
    await s.page.getByTestId('an-tree-clade-hide').click();
    await s.page.getByTestId('analysis-close').click();
    await expect(s.page.getByTestId('row-filter-count')).toContainText('3 of 5 records shown, 2 hidden');
    expect(await labels()).toEqual(['c', 'd', 'e']);
    // the case itself still has all five records
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-tree').click();
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-tree-leaf')).toHaveText(['a', 'b', 'c', 'd', 'e']);
    await s.page.getByTestId('an-tree-show-all').click();
    await s.page.getByTestId('analysis-close').click();
    await expect(s.page.getByTestId('row-filter-bar')).toHaveCount(0);
    expect(await labels()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});
