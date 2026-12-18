/** A small ABIF writer for tests. It follows the format description independently of the reader. */
export interface Tag { name: string; num: number; type: number; size: number; count: number; data: Buffer }
const be16 = (v: number) => { const b = Buffer.alloc(2); b.writeInt16BE(v); return b; };
export const int16Tag = (name: string, num: number, vals: number[]): Tag => ({ name, num, type: 4, size: 2, count: vals.length, data: Buffer.concat(vals.map(be16)) });
export const charTag = (name: string, num: number, s: string): Tag => ({ name, num, type: 2, size: 1, count: s.length, data: Buffer.from(s, 'latin1') });
export const byteTag = (name: string, num: number, v: number[]): Tag => ({ name, num, type: 1, size: 1, count: v.length, data: Buffer.from(v) });
export const pTag = (name: string, num: number, s: string): Tag => ({ name, num, type: 18, size: 1, count: s.length + 1, data: Buffer.concat([Buffer.from([s.length]), Buffer.from(s, 'latin1')]) });

export function writeAbif(tags: Tag[]): Buffer {
  const header = Buffer.alloc(6 + 28);
  header.write('ABIF', 0, 'latin1'); header.writeUInt16BE(101, 4);
  let offset = 128; // data first, directory at the end
  const bodies: Buffer[] = []; const dirs: Buffer[] = [];
  for (const t of tags) {
    const e = Buffer.alloc(28);
    e.write(t.name, 0, 'latin1'); e.writeUInt32BE(t.num, 4); e.writeUInt16BE(t.type, 8); e.writeUInt16BE(t.size, 10); e.writeUInt32BE(t.count, 12); e.writeUInt32BE(t.data.length, 16);
    if (t.data.length <= 4) t.data.copy(e, 20);
    else { e.writeUInt32BE(offset, 20); bodies.push(t.data); offset += t.data.length; }
    dirs.push(e);
  }
  header.write('tdir', 6, 'latin1'); header.writeUInt32BE(1, 10); header.writeUInt16BE(1023, 14); header.writeUInt16BE(28, 16); header.writeUInt32BE(tags.length, 18); header.writeUInt32BE(tags.length * 28, 22); header.writeUInt32BE(offset, 26);
  return Buffer.concat([header, Buffer.alloc(128 - header.length), ...bodies, ...dirs]);
}


/** A tiny valid file: 8 bases, 80 samples per channel, FWO_1 = GATC. */
export function syntheticAbif(): Buffer {
  const traces = [0, 1, 2, 3].map((c) => Array.from({ length: 80 }, (_, i) => (c * 100 + i) % 3000));
  return writeAbif([
    charTag('FWO_', 1, 'GATC'), ...[9, 10, 11, 12].map((n, i) => int16Tag('DATA', n, traces[i] as number[])),
    charTag('PBAS', 2, 'ACGTTGCA'), charTag('PBAS', 1, 'ACGTTGCA'), byteTag('PCON', 2, [10, 20, 30, 40, 50, 60, 12, 7]),
    int16Tag('PLOC', 2, [5, 15, 25, 35, 45, 55, 65, 75]), pTag('SMPL', 1, 'sample-A'),
  ]);
}
