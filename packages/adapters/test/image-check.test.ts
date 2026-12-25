/**
 * The checks made on a tree drawing before it is written (D3). PNG: built here by a writer that does not share code with the checker
 * (its checksums come from Node's own zlib.crc32), read by Pillow when it is installed, and damaged in every way the checker names.
 * SVG: accepted drawings are parsed again by Python's ElementTree (when python3 is available) and refused ones are shown not to be
 * a drawing of a tree.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, crc32 as nodeCrc32 } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { checkPng, checkSvg, crc32 } from '../src/image-check';

const hasPython = spawnSync('python3', ['-I', '-c', 'import xml.etree.ElementTree']).status === 0;
const hasPillow = spawnSync('python3', ['-I', '-c', 'import PIL']).status === 0;
const scripts = mkdtempSync(join(tmpdir(), 'imgpy-'));
afterAll(() => rmSync(scripts, { recursive: true, force: true }));
/**
 * Runs a small Python script kept in a file (so no quoting of the command line is involved, which differs between systems), with
 * the text on standard input as bytes (so no locale decides how it is read) and an answer that is plain ASCII.
 */
function python(name: string, code: string, args: string[] = [], input?: string | Buffer): { status: number | null; out: string } {
  const file = join(scripts, `${name}.py`);
  writeFileSync(file, code);
  const r = spawnSync('python3', ['-I', file, ...args], { ...(input === undefined ? {} : { input }), encoding: 'utf8' });
  return { status: r.status, out: String(r.stdout).trim() };
}

// ------------------------------------------------------------------------------------------------------------------------ PNG
function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0); head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(nodeCrc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, crc]);
}
function png(width: number, height: number, opts: { colorType?: number; interlace?: number; depth?: number; fill?: (x: number, y: number) => [number, number, number, number] } = {}): Buffer {
  const ct = opts.colorType ?? 6, bpp = ct === 6 ? 4 : 3;
  const raw = Buffer.alloc(height * (1 + width * bpp));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [r, g, b, a] = opts.fill ? opts.fill(x, y) : [255, 255, 255, 255];
    const o = y * (1 + width * bpp) + 1 + x * bpp;
    raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; if (bpp === 4) raw[o + 3] = a;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = opts.depth ?? 8; ihdr[9] = ct; ihdr[12] = opts.interlace ?? 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const refused = (f: () => unknown): string => { try { f(); } catch (e) { return (e as Error).message; } return ''; };

describe('PNG check', () => {
  it('uses the same checksum as Node on random data', () => {
    let x = 7;
    for (let n = 0; n < 50; n++) {
      const b = Buffer.alloc(1 + (n * 37) % 400);
      for (let i = 0; i < b.length; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; b[i] = x >> 12; }
      expect(crc32(b)).toBe(nodeCrc32(b));
    }
  });

  it('accepts RGB and RGBA pictures and reports their size; Pillow reads the same size and pixels', () => {
    const fill = (x: number, y: number): [number, number, number, number] => (x === y ? [0, 0, 0, 255] : [255, 255, 255, 255]);
    for (const [w, h, ct] of [[1, 1, 6], [7, 5, 6], [40, 30, 2], [300, 20, 6]] as const) {
      const b = png(w, h, { colorType: ct, fill });
      expect(checkPng(b)).toEqual({ width: w, height: h, colorType: ct, bytes: b.length });
      if (hasPillow) {
        const dir = mkdtempSync(join(tmpdir(), 'png-'));
        try {
          writeFileSync(join(dir, 'a.png'), b);
          const out = python('png', "import sys\nfrom PIL import Image\ni = Image.open(sys.argv[1]).convert('RGB')\nprint(i.size[0], i.size[1], sum(1 for p in i.getdata() if p == (0, 0, 0)))\n", [join(dir, 'a.png')]);
          expect(out.out).toBe(`${w} ${h} ${Math.min(w, h)}`);
        } finally { rmSync(dir, { recursive: true, force: true }); }
      }
    }
  });

  it('refuses every kind of damage, saying which', () => {
    const good = png(20, 10);
    const flip = (at: number): Buffer => { const b = Buffer.from(good); b[at] = (b[at] as number) ^ 0xff; return b; };
    expect(refused(() => checkPng(Buffer.from('not a png at all, certainly not one, really not one')))).toMatch(/does not start with the PNG signature/);
    expect(refused(() => checkPng(good.subarray(0, good.length - 5)))).toMatch(/cut off|no IEND/);
    expect(refused(() => checkPng(flip(20)))).toMatch(/IHDR chunk has a wrong checksum/); // inside the IHDR body
    expect(refused(() => checkPng(flip(good.length - 20)))).toMatch(/wrong checksum|does not decompress/);
    expect(refused(() => checkPng(Buffer.concat([good, Buffer.from([0])])))).toMatch(/data after the last chunk|cut off/);
    expect(refused(() => checkPng(png(20, 10, { interlace: 1 })))).toMatch(/interlacing/);
    expect(refused(() => checkPng(png(20, 10, { depth: 16 })))).toMatch(/not 8-bit RGB or RGBA/);
    expect(refused(() => checkPng(png(20, 10, { colorType: 0 })))).toMatch(/not 8-bit RGB or RGBA/);
    // the stated size does not match the data: a header that says 20 by 11 over data for 20 by 10
    const ihdrAt = 8 + 8;
    const wrong = Buffer.from(good);
    wrong.writeUInt32BE(11, ihdrAt + 4);
    wrong.writeUInt32BE(nodeCrc32(wrong.subarray(ihdrAt - 4, ihdrAt + 13)), ihdrAt + 13);
    expect(refused(() => checkPng(wrong))).toMatch(/the image data is 810 bytes where 891 are needed for 20 by 11/);
    const huge = Buffer.from(good);
    huge.writeUInt32BE(20_000, ihdrAt);
    huge.writeUInt32BE(nodeCrc32(huge.subarray(ihdrAt - 4, ihdrAt + 13)), ihdrAt + 13);
    expect(refused(() => checkPng(huge))).toMatch(/outside 1 to 16384/);
  });
});

// ------------------------------------------------------------------------------------------------------------------------ SVG
const DRAWING = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 100" width="720" height="100" font-size="12" font-family="sans-serif">',
  '<rect x="0" y="0" width="720" height="100" fill="#fff"/>',
  '<g stroke="#111" stroke-width="1.2" fill="none"><line x1="12" x2="300" y1="14" y2="14"/><line x1="12" x2="12" y1="14" y2="34"/></g>',
  '<text x="306" y="18" fill="#111">seq &amp; “one” &lt;1&gt;</text><text x="306" y="38" fill="#111">seq 2</text>',
  '<!-- a comment -->',
  '</svg>',
].join('\n');

describe('SVG check', () => {
  it('accepts the drawing, and its text is what the leaves say (references decoded)', () => {
    const info = checkSvg(DRAWING);
    expect(info).toMatchObject({ width: 720, height: 100, elements: 7 });
    expect(info.texts).toEqual(['seq & “one” <1>', 'seq 2']);
    if (hasPython) {
      // the bytes go in as they are (UTF-8, with the declaration saying so) and the answer is written as ASCII escapes
      const out = python('xml', "import sys, json\nimport xml.etree.ElementTree as E\nr = E.fromstring(sys.stdin.buffer.read())\nprint(json.dumps([r.tag, [t.text for t in r.iter('{http://www.w3.org/2000/svg}text')]]))\n", [], Buffer.from(DRAWING, 'utf8'));
      expect(JSON.parse(out.out)).toEqual(['{http://www.w3.org/2000/svg}svg', ['seq & “one” <1>', 'seq 2']]);
    }
  });

  it('refuses what is not a drawing, saying why', () => {
    const wrap = (inner: string, attrs = ' xmlns="http://www.w3.org/2000/svg" width="10" height="10"'): string => `<svg${attrs}>${inner}</svg>`;
    const cases: [string, string, RegExp][] = [
      ['a script', wrap('<script>alert(1)</script>'), /<script> is not part of a tree drawing/],
      ['a foreignObject', wrap('<foreignObject/>'), /<foreignObject> is not part of a tree drawing/],
      ['an image element', wrap('<image/>'), /<image> is not part of a tree drawing/],
      ['a DOCTYPE', `<!DOCTYPE svg [<!ENTITY x "y">]>${wrap('')}`, /DOCTYPE, entity, CDATA section or processing instruction/],
      ['CDATA', wrap('<text><![CDATA[x]]></text>'), /CDATA/],
      ['a processing instruction', `<?xml-stylesheet href="a.css"?>${wrap('')}`, /processing instruction/],
      ['an event handler', wrap('<g onclick="x()"/>'), /attribute onclick is not allowed/],
      ['a link', wrap('<g href="http://x"/>'), /attribute href is not allowed/],
      ['an xlink', wrap('<g xlink:href="#a"/>'), /not allowed/],
      ['a url() value', wrap('<g fill="url(#a)"/>'), /refers to something outside the drawing/],
      ['a data: value', wrap('<g style="background:data:x"/>'), /refers to something outside the drawing/],
      ['mismatched tags', wrap('<g><line></g></line>'), /does not match/],
      ['an unclosed element', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><g>', /root element is not closed/],
      ['a bad character reference', wrap('<text>a &nbsp; b</text>'), /not a known character reference/],
      ['a bare ampersand', wrap('<text>a & b</text>'), /not a known character reference/],
      ['a duplicate attribute', wrap('<g a="1" a="2"/>'), /given twice/],
      ['an unquoted attribute', wrap('<g a=1/>'), /not closed correctly/],
      ['no namespace', '<svg width="10" height="10"></svg>', /xmlns/],
      ['a zero size', '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="10"></svg>', /numbers above 0/],
      ['a size that is not a number', '<svg xmlns="http://www.w3.org/2000/svg" width="10px" height="10"></svg>', /numbers above 0/],
      ['text outside the root', `${wrap('')}trailing`, /text outside the root element/],
      ['two roots', `${wrap('')}${wrap('')}`, /more than one root element/],
      ['a different root', '<html xmlns="http://www.w3.org/2000/svg"></html>', /not part of a tree drawing/],
      ['nothing', '', /root element is not closed/],
      ['an unclosed comment', wrap('<!-- x'), /comment is not closed/],
      ['a double hyphen in a comment', wrap('<!-- a -- b -->'), /“--” inside a comment/],
      ['a nested svg', wrap('<svg/>'), /inside the drawing/],
    ];
    for (const [what, text, re] of cases) expect(refused(() => checkSvg(text)), what).toMatch(re);
    if (hasPython) {
      // the ones refused for not being well-formed XML are refused by ElementTree too
      for (const text of [wrap('<g><line></g></line>'), wrap('<text>a & b</text>'), wrap('<g a="1" a="2"/>'), wrap('<g a=1/>'), '<svg xmlns="http://www.w3.org/2000/svg"><g>']) {
        expect(python('parse', 'import sys\nimport xml.etree.ElementTree as E\nE.fromstring(sys.stdin.buffer.read())\n', [], Buffer.from(text, 'utf8')).status, text).not.toBe(0);
      }
    }
  });
});
