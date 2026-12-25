/**
 * Branding assets: the two official files are used as delivered. These tests read the files themselves (they do not
 * redraw or convert anything) and check the properties the product depends on: transparency at every size, the sizes
 * Windows asks for, and the path logic that picks the right file for the window.
 */
import { existsSync, readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM helper without declarations
import { pngInfo, readIco } from '../../../scripts/ico.mjs';
import { brandingDir, windowIconPath } from '../src/branding';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');
const brand = join(root, 'assets', 'branding');
const pngPath = join(brand, 'sequence-studio-icon.png');
const icoPath = join(brand, 'sequence-studio-icon.ico');

/** 8-bit RGBA, non-interlaced PNG to pixels (enough for these files). Used only to read alpha back. */
function rgba(buf: Buffer): { width: number; height: number; data: Uint8Array } {
  let pos = 8; let width = 0; let height = 0;
  const idat: Buffer[] = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos); const type = buf.toString('ascii', pos + 4, pos + 8); const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); if (body[8] !== 8 || body[9] !== 6 || body[12] !== 0) throw new Error('expected 8-bit RGBA, non-interlaced'); }
    else if (type === 'IDAT') idat.push(body);
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)); const stride = width * 4; const out = new Uint8Array(width * height * 4); let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)] as number; const line = new Uint8Array(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? (line[i - 4] as number) : 0; const b = prev[i] as number; const c = i >= 4 ? (prev[i - 4] as number) : 0;
      let add = 0;
      if (f === 1) add = a; else if (f === 2) add = b; else if (f === 3) add = (a + b) >> 1;
      else if (f === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      line[i] = ((line[i] as number) + add) & 255;
    }
    out.set(line, y * stride); prev = line;
  }
  return { width, height, data: out };
}
const alphaAt = (img: { width: number; data: Uint8Array }, x: number, y: number) => img.data[(y * img.width + x) * 4 + 3] as number;
const scratch: string[] = [];
afterAll(() => { for (const d of scratch) rmSync(d, { recursive: true, force: true }); });

describe('official icon files', () => {
  it('exist where the application, packaging and installer expect them', () => {
    expect(existsSync(pngPath)).toBe(true);
    expect(existsSync(icoPath)).toBe(true);
  });

  it('the PNG is a 512 x 512 RGBA image with real transparency (transparent corners, opaque centre)', () => {
    const buf = readFileSync(pngPath);
    expect(pngInfo(buf)).toMatchObject({ width: 512, height: 512, bitDepth: 8, colorType: 6 });
    const img = rgba(buf);
    for (const [x, y] of [[0, 0], [511, 0], [0, 511], [511, 511]] as const) expect(alphaAt(img, x, y)).toBe(0);
    expect(alphaAt(img, 256, 256)).toBeGreaterThan(200);
  });

  it('the ICO holds every size Windows asks for, each a 32-bit PNG image with transparent corners', () => {
    const images = readIco(readFileSync(icoPath)) as { width: number; height: number; bitCount: number; png: boolean; data: Buffer }[];
    expect(images.map((i) => i.width).sort((a, b) => a - b)).toEqual([16, 24, 32, 48, 64, 128, 256]);
    for (const i of images) {
      expect(i.width).toBe(i.height);
      expect(i.bitCount).toBe(32);
      expect(i.png).toBe(true);
      const info = pngInfo(i.data);
      expect(info).toMatchObject({ width: i.width, height: i.height, colorType: 6 });
      const px = rgba(i.data);
      expect(alphaAt(px, 0, 0), `${i.width}px top-left corner`).toBe(0);
      expect(alphaAt(px, i.width - 1, i.height - 1), `${i.width}px bottom-right corner`).toBe(0);
      expect(alphaAt(px, i.width >> 1, i.height >> 1), `${i.width}px centre`).toBeGreaterThan(200);
    }
  });
});

describe('icon selection for the window', () => {
  it('uses the multi-size ICO on Windows and the PNG elsewhere', () => {
    expect(windowIconPath('win32', brand)).toBe(icoPath);
    expect(windowIconPath('linux', brand)).toBe(pngPath);
    expect(windowIconPath('darwin', brand)).toBe(pngPath);
  });
  it('returns nothing rather than a wrong path when the folder or file is missing', () => {
    expect(windowIconPath('win32', null)).toBeUndefined();
    const d = mkdtempSync(join(tmpdir(), 'brand-')); scratch.push(d);
    expect(windowIconPath('win32', d)).toBeUndefined();
  });
  it('finds the repository assets from a development build and the branding folder of a packaged one', () => {
    expect(brandingDir(join(root, 'apps', 'desktop', 'dist', 'src'))).toBe(join(root, 'apps', 'desktop', 'dist', 'src', '..', '..', '..', '..', 'assets', 'branding'));
    const pkg = mkdtempSync(join(tmpdir(), 'pkg-')); scratch.push(pkg);
    mkdirSync(join(pkg, 'resources', 'app', 'branding'), { recursive: true });
    writeFileSync(join(pkg, 'resources', 'app', 'branding', 'sequence-studio-icon.png'), '');
    expect(brandingDir(join(pkg, 'resources', 'app', 'dist', 'src'))).toBe(join(pkg, 'resources', 'app', 'dist', 'src', '..', '..', 'branding'));
  });
});
