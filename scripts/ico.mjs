// Minimal reader for Windows .ico files and PNG headers. Used by the packaging checks and the branding tests; it reads
// the files, it never rewrites them.
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Header facts of a PNG: size, bit depth, colour type (6 = RGBA). Throws on anything that is not a PNG. */
export function pngInfo(buf) {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIGNATURE) || buf.toString('ascii', 12, 16) !== 'IHDR') throw new Error('not a PNG');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bitDepth: buf[24], colorType: buf[25] };
}

/** The images inside an .ico: size, bit count and the exact image bytes of each entry. */
export function readIco(buf) {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) throw new Error('not an ICO file');
  const count = buf.readUInt16LE(4);
  const images = [];
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 16;
    if (at + 16 > buf.length) throw new Error('ICO directory is truncated');
    const size = buf.readUInt32LE(at + 8);
    const offset = buf.readUInt32LE(at + 12);
    if (offset + size > buf.length) throw new Error('ICO image lies outside the file');
    const data = buf.subarray(offset, offset + size);
    images.push({ width: buf[at] || 256, height: buf[at + 1] || 256, bitCount: buf.readUInt16LE(at + 6), png: data.subarray(0, 8).equals(PNG_SIGNATURE), data });
  }
  return images;
}
