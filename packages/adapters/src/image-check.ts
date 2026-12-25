/**
 * Readers that check an image before the program writes it to a file the person chose: the SVG drawing of a tree and its PNG.
 * They accept only what the program itself makes and refuse everything else with a message; they do not repair anything.
 *
 * SVG: well-formed XML in the plain form the drawing uses (elements, double- or single-quoted attributes, text, comments), with a
 * known set of elements, no script, no DOCTYPE or entity, no link to another file, and a width and height that are numbers.
 * PNG: the signature, a first IHDR chunk, IDAT chunks, a last IEND chunk, the CRC-32 of every chunk, 8 bits per channel (RGB or RGBA),
 * no interlacing, and image data that inflates to exactly the number of bytes the size says.
 */
import { inflateSync } from 'node:zlib';

export interface SvgInfo { width: number; height: number; elements: number; texts: string[] }
export interface PngInfo { width: number; height: number; colorType: 2 | 6; bytes: number }

export const MAX_IMAGE_SIDE = 16_384;

const SVG_ELEMENTS = new Set(['svg', 'g', 'line', 'text', 'rect', 'path', 'title', 'desc']);
const ATTR = /\s+([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
const ENTITY = /&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/y;

function unescapeXml(s: string, what: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    if (c === '<') throw new Error(`The SVG is not well-formed: a “<” inside ${what}.`);
    if (c !== '&') { out += c; continue; }
    ENTITY.lastIndex = i;
    const m = ENTITY.exec(s);
    if (!m) throw new Error(`The SVG is not well-formed: a “&” in ${what} that is not a known character reference.`);
    const e = m[0].slice(1, -1);
    out += e === 'amp' ? '&' : e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'quot' ? '"' : e === 'apos' ? "'" : String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    i += m[0].length - 1;
  }
  return out;
}

export function checkSvg(text: string): SvgInfo {
  let i = 0;
  const fail = (msg: string): never => { throw new Error(`The SVG is not well-formed or not the drawing of a tree: ${msg} (at character ${i}).`); };
  if (text.charCodeAt(0) === 0xfeff) i = 1;
  const decl = /^<\?xml\s+version\s*=\s*["']1\.0["'](?:\s+encoding\s*=\s*["'][Uu][Tt][Ff]-8["'])?\s*\?>\s*/.exec(text.slice(i));
  if (decl) i += decl[0].length;
  const stack: string[] = [];
  const texts: string[] = [];
  let elements = 0;
  let root: { width: number; height: number } | null = null;
  let textDepth = 0;
  let closed = false;
  while (i < text.length) {
    if (text[i] !== '<') {
      const j = text.indexOf('<', i);
      const chunk = text.slice(i, j < 0 ? text.length : j);
      if (stack.length === 0) { if (chunk.trim() !== '') fail('text outside the root element'); } else {
        const t = unescapeXml(chunk, 'text');
        if (textDepth > 0) texts.push(t);
      }
      i = j < 0 ? text.length : j;
      continue;
    }
    if (text.startsWith('<!--', i)) {
      const j = text.indexOf('-->', i + 4);
      if (j < 0) return fail('a comment is not closed');
      if (text.slice(i + 4, j).includes('--')) fail('“--” inside a comment');
      i = j + 3;
      continue;
    }
    if (text.startsWith('<!', i) || text.startsWith('<?', i)) fail('a DOCTYPE, entity, CDATA section or processing instruction is not part of the drawing');
    if (text[i + 1] === '/') {
      const m = /^<\/([A-Za-z][A-Za-z0-9]*)\s*>/.exec(text.slice(i));
      if (!m) fail('a closing tag is not valid');
      const name = (m as RegExpExecArray)[1] as string;
      if (stack.pop() !== name) fail(`the closing tag </${name}> does not match the open element`);
      if (name === 'text') textDepth--;
      i += (m as RegExpExecArray)[0].length;
      if (stack.length === 0) closed = true;
      continue;
    }
    const open = /^<([A-Za-z][A-Za-z0-9]*)/.exec(text.slice(i));
    if (!open) return fail('a “<” that does not start an element');
    const name = open[1] as string;
    if (closed) fail('more than one root element');
    if (!SVG_ELEMENTS.has(name)) fail(`the element <${name}> is not part of a tree drawing`);
    if (stack.length === 0 && name !== 'svg') fail('the root element is not <svg>');
    if (stack.length > 0 && name === 'svg') fail('an <svg> inside the drawing');
    i += open[0].length;
    const attrs = new Map<string, string>();
    for (;;) {
      ATTR.lastIndex = i;
      const a = ATTR.exec(text);
      if (!a) break;
      const key = a[1] as string;
      const value = unescapeXml((a[2] ?? a[3]) as string, `the attribute ${key}`);
      if (attrs.has(key)) fail(`the attribute ${key} is given twice`);
      if (/^on/i.test(key) || key === 'href' || key.endsWith(':href') || key === 'src') fail(`the attribute ${key} is not allowed`);
      if (/url\s*\(|javascript:|data:|@import/i.test(value)) fail(`the value of ${key} refers to something outside the drawing`);
      attrs.set(key, value);
      i = ATTR.lastIndex;
    }
    const end = /^\s*(\/?)>/.exec(text.slice(i));
    if (!end) fail(`the element <${name}> is not closed correctly`);
    i += (end as RegExpExecArray)[0].length;
    elements++;
    if (stack.length === 0) {
      if (attrs.get('xmlns') !== 'http://www.w3.org/2000/svg') fail('the root element does not declare xmlns="http://www.w3.org/2000/svg"');
      const w = Number(attrs.get('width')), h = Number(attrs.get('height'));
      if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0 || w > 100_000 || h > 1_000_000) fail('width and height must be numbers above 0');
      root = { width: w, height: h };
    }
    if ((end as RegExpExecArray)[1] === '/') { if (stack.length === 0) closed = true; } else { stack.push(name); if (name === 'text') textDepth++; }
  }
  if (!closed || stack.length > 0 || !root) fail('the root element is not closed');
  return { ...(root as { width: number; height: number }), elements, texts };
}

// ---------------------------------------------------------------------------------------------------------------------- PNG

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function checkPng(bytes: Uint8Array): PngInfo {
  const fail = (msg: string): never => { throw new Error(`The PNG is not a valid picture of a tree: ${msg}.`); };
  if (bytes.length < 8 + 25 + 12 || SIGNATURE.some((b, i) => bytes[i] !== b)) fail('it does not start with the PNG signature');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 8;
  let width = 0, height = 0, colorType = 0;
  const idat: Uint8Array[] = [];
  let first = true, sawEnd = false;
  while (pos < bytes.length) {
    if (sawEnd) fail('there is data after the last chunk');
    if (pos + 12 > bytes.length) fail('a chunk is cut off');
    const len = dv.getUint32(pos);
    const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
    if (pos + 12 + len > bytes.length) fail(`the ${type} chunk is cut off`);
    const body = bytes.subarray(pos + 8, pos + 8 + len);
    const crc = dv.getUint32(pos + 8 + len);
    if (crc32(bytes.subarray(pos + 4, pos + 8 + len)) !== crc) fail(`the ${type} chunk has a wrong checksum`);
    if (first) {
      if (type !== 'IHDR' || len !== 13) fail('the first chunk is not IHDR');
      width = dv.getUint32(pos + 8); height = dv.getUint32(pos + 12);
      const depth = body[8] as number, ct = body[9] as number, compression = body[10] as number, filter = body[11] as number, interlace = body[12] as number;
      if (width < 1 || height < 1 || width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) fail(`the size ${width} by ${height} is outside 1 to ${MAX_IMAGE_SIDE}`);
      if (depth !== 8 || (ct !== 2 && ct !== 6)) fail('it is not 8-bit RGB or RGBA');
      if (compression !== 0 || filter !== 0 || interlace !== 0) fail('it uses a method this program does not read (interlacing)');
      colorType = ct;
      first = false;
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') { if (len !== 0) fail('IEND has data'); sawEnd = true; }
    else if (type === 'IHDR') fail('a second IHDR chunk');
    pos += 12 + len;
  }
  if (!sawEnd) fail('there is no IEND chunk');
  if (idat.length === 0) fail('there is no image data');
  let raw: Buffer;
  try { raw = inflateSync(Buffer.concat(idat)); } catch { return fail('the image data does not decompress'); }
  const bpp = colorType === 6 ? 4 : 3;
  if (raw.length !== height * (1 + width * bpp)) fail(`the image data is ${raw.length} bytes where ${height * (1 + width * bpp)} are needed for ${width} by ${height}`);
  for (let y = 0; y < height; y++) if ((raw[y * (1 + width * bpp)] as number) > 4) fail(`row ${y} has an unknown filter`);
  return { width, height, colorType: colorType as 2 | 6, bytes: bytes.length };
}
