/**
 * D3: the drawing of a tree written to a file through the same atomic writer as every other export: SVG text and a PNG, checked before
 * they are written and read back afterwards, never over an existing file, never when the picture is not what it says it is.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import type { TreeSaveResult } from '@seqstudio/contracts';
import { sha256 } from '@seqstudio/adapters';
import { startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const SVG = '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40" width="100" height="40"><rect x="0" y="0" width="100" height="40" fill="#ffffff"/><g stroke="#111111" fill="none"><line x1="5" x2="50" y1="10" y2="10"/></g><text x="55" y="14" fill="#111111">seq 1</text></svg>\n';
function png(width: number, height: number): Buffer {
  const chunk = (type: string, body: Buffer): Buffer => {
    const head = Buffer.alloc(8); head.writeUInt32BE(body.length, 0); head.write(type, 4, 'ascii');
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
    return Buffer.concat([head, body, crc]);
  };
  const raw = Buffer.alloc(height * (1 + width * 4), 255);
  for (let y = 0; y < height; y++) raw[y * (1 + width * 4)] = 0;
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

describe('saving the drawing of a tree', () => {
  it('writes the SVG exactly as given, reads it back, and says how many bytes and which digest', async () => {
    h = await startHarness();
    const out = join(h.work, 'tree.svg');
    const r = await h.ok<TreeSaveResult>('analysis.treeImage', { saveGrantId: h.saveGrant(out), image: { format: 'svg', svg: SVG } });
    expect(readFileSync(out, 'utf8')).toBe(SVG);
    expect(r).toEqual({ fileName: 'tree.svg', bytes: Buffer.byteLength(SVG), sha256: sha256(Buffer.from(SVG)) });
    expect(readdirSync(h.work).filter((f) => f.includes('.tmp') || f.startsWith('.'))).toEqual([]);
  });

  it('writes the PNG byte for byte when its size is what is said', async () => {
    h = await startHarness();
    const out = join(h.work, 'tree.png');
    const bytes = png(60, 24);
    const r = await h.ok<TreeSaveResult>('analysis.treeImage', { saveGrantId: h.saveGrant(out), image: { format: 'png', pngBase64: bytes.toString('base64'), width: 60, height: 24 } });
    expect(readFileSync(out).equals(bytes)).toBe(true);
    expect(r).toEqual({ fileName: 'tree.png', bytes: bytes.length, sha256: sha256(bytes) });
  });

  it('refuses a picture that is not what it says, and writes nothing', async () => {
    h = await startHarness();
    const dest = (name: string) => join(h!.work, name);
    const call = (image: Record<string, unknown>, name: string) => h!.call('analysis.treeImage', { saveGrantId: h!.saveGrant(dest(name)), image });
    const good = png(60, 24);
    const bad = Buffer.from(good); bad[good.length - 20] = (bad[good.length - 20] as number) ^ 0xff;
    const cases: [string, Record<string, unknown>, RegExp][] = [
      ['size said wrongly', { format: 'png', pngBase64: good.toString('base64'), width: 61, height: 24 }, /The PNG is 60 by 24 where 61 by 24 was said\. Nothing was written\./],
      ['damaged data', { format: 'png', pngBase64: bad.toString('base64'), width: 60, height: 24 }, /wrong checksum|does not decompress/],
      ['not a PNG', { format: 'png', pngBase64: Buffer.from('just some text, not a picture at all, really').toString('base64'), width: 60, height: 24 }, /does not start with the PNG signature/],
      ['a script in the SVG', { format: 'svg', svg: SVG.replace('<g ', '<script>alert(1)</script><g ') }, /<script> is not part of a tree drawing/],
      ['an SVG without leaf names', { format: 'svg', svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><line x1="0" x2="5" y1="1" y2="1"/></svg>' }, /no leaf names/],
      ['an SVG that is not XML', { format: 'svg', svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><g>' }, /root element is not closed/],
    ];
    for (const [what, image, re] of cases) {
      const name = `${what.replace(/\W+/g, '-')}.out`;
      const r = await call(image, name);
      expect(r, what).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
      expect((r as { error: { message: string } }).error.message, what).toMatch(re);
      expect(existsSync(dest(name)), what).toBe(false);
    }
    // not base64 and sizes outside the limits are refused by the schema before anything is read
    expect(await call({ format: 'png', pngBase64: 'not base64!', width: 60, height: 24 }, 'x.png')).toMatchObject({ ok: false });
    expect(await call({ format: 'png', pngBase64: good.toString('base64'), width: 20000, height: 24 }, 'y.png')).toMatchObject({ ok: false });
    expect(await call({ format: 'gif', pngBase64: 'AAAA' }, 'z.gif')).toMatchObject({ ok: false });
  });

  it('never replaces a file that is already there', async () => {
    h = await startHarness();
    const out = join(h.work, 'keep.svg');
    writeFileSync(out, 'the person\'s own file');
    const r = await h.call('analysis.treeImage', { saveGrantId: h.saveGrant(out), image: { format: 'svg', svg: SVG } });
    expect(r).toMatchObject({ ok: false });
    expect(readFileSync(out, 'utf8')).toBe('the person\'s own file');
  });
});
