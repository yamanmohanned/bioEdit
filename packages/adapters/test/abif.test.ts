/**
 * ABIF reader. Synthetic files are built here by a small writer that follows the format description independently of the
 * reader. Real instrument files (Biopython's test files, BSD-style licence, not stored in this repository) are compared with the
 * digests an independent reader (Biopython 1.89) produced; set SEQSTUDIO_ABIF_DIR to the folder holding them.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AbifError, parseAbif } from '../src/index';

interface Tag { name: string; num: number; type: number; size: number; count: number; data: Buffer }
const be16 = (v: number) => { const b = Buffer.alloc(2); b.writeInt16BE(v); return b; };
const int16Tag = (name: string, num: number, vals: number[]): Tag => ({ name, num, type: 4, size: 2, count: vals.length, data: Buffer.concat(vals.map(be16)) });
const charTag = (name: string, num: number, s: string): Tag => ({ name, num, type: 2, size: 1, count: s.length, data: Buffer.from(s, 'latin1') });
const byteTag = (name: string, num: number, v: number[]): Tag => ({ name, num, type: 1, size: 1, count: v.length, data: Buffer.from(v) });
const pTag = (name: string, num: number, s: string): Tag => ({ name, num, type: 18, size: 1, count: s.length + 1, data: Buffer.concat([Buffer.from([s.length]), Buffer.from(s, 'latin1')]) });

function writeAbif(tags: Tag[]): Buffer {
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

function fixture(over: { drop?: string[]; swapQuality?: number[] } = {}): { buf: Buffer; bases: string; quality: number[]; ploc: number[]; traces: number[][] } {
  const bases = 'ACGTTGCA';
  const quality = [10, 20, 30, 40, 50, 60, 12, 7];
  const ploc = [5, 15, 25, 35, 45, 55, 65, 75];
  // DATA9..12 follow FWO_1 = "GATC": G channel peaks at G calls, etc.
  const traces = [0, 1, 2, 3].map((c) => Array.from({ length: 80 }, (_, i) => (c * 100 + i) % 3000));
  const tags: Tag[] = [
    charTag('FWO_', 1, 'GATC'), int16Tag('DATA', 9, traces[0] as number[]), int16Tag('DATA', 10, traces[1] as number[]), int16Tag('DATA', 11, traces[2] as number[]), int16Tag('DATA', 12, traces[3] as number[]),
    charTag('PBAS', 2, bases), charTag('PBAS', 1, bases), byteTag('PCON', 2, over.swapQuality ?? quality), int16Tag('PLOC', 2, ploc), pTag('SMPL', 1, 'sample-A'),
  ].filter((t) => !over.drop?.includes(`${t.name}${t.num}`));
  return { buf: writeAbif(tags), bases, quality, ploc, traces };
}

describe('ABIF reader on synthetic files', () => {
  it('reads bases, quality, peak positions, channels in file order and the sample name', () => {
    const f = fixture();
    const c = parseAbif(f.buf);
    expect(c).toMatchObject({ bases: f.bases, basesSource: 'PBAS2', quality: f.quality, qualitySource: 'PCON2', peakPositions: f.ploc, channelKind: 'analysed', sampleCount: 80, sampleName: 'sample-A', otherBases: null });
    expect(c.channels.map((x) => x.base)).toEqual(['G', 'A', 'T', 'C']);
    expect(c.channels.map((x) => x.samples)).toEqual(f.traces);
    expect(c.warnings).toEqual([]);
  });
  it('does not invent what is missing: no quality, no peaks, no order', () => {
    const noQ = parseAbif(fixture({ drop: ['PCON2'] }).buf);
    expect(noQ.quality).toBeNull();
    expect(noQ.warnings.join(' ')).toMatch(/no per-base quality/);
    const noP = parseAbif(fixture({ drop: ['PLOC2'] }).buf);
    expect(noP.peakPositions).toBeNull();
    expect(() => parseAbif(fixture({ drop: ['FWO_1'] }).buf)).toThrow(/order of the four channels/);
    expect(() => parseAbif(fixture({ drop: ['DATA9', 'DATA10'] }).buf)).toThrow(AbifError);
  });
  it('withholds quality that does not match the bases', () => {
    const c = parseAbif(fixture({ swapQuality: [1, 2, 3] }).buf);
    expect(c.quality).toBeNull();
    expect(c.warnings.join(' ')).toMatch(/cannot be matched/);
  });
  it('reports edited base calls (PBAS1 differs from PBAS2) without choosing silently', () => {
    const f = fixture();
    const tags: Tag[] = [
      charTag('FWO_', 1, 'GATC'), ...[9, 10, 11, 12].map((n, i) => int16Tag('DATA', n, f.traces[i] as number[])),
      charTag('PBAS', 2, f.bases), charTag('PBAS', 1, 'ACGTTGCN'), byteTag('PCON', 2, f.quality), int16Tag('PLOC', 2, f.ploc),
    ];
    const c = parseAbif(writeAbif(tags));
    expect(c.bases).toBe(f.bases);
    expect(c.otherBases).toMatchObject({ tag: 'PBAS1', text: 'ACGTTGCN', differingPositions: 1 });
  });
  it('rejects non-ABIF, truncated, and out-of-range files with plain messages and no crash', () => {
    expect(() => parseAbif(Buffer.from('This is not a trace'))).toThrow(/not an ABIF/);
    const good = fixture().buf;
    expect(() => parseAbif(good.subarray(0, good.length - 60))).toThrow(AbifError); // directory cut off
    expect(() => parseAbif(good.subarray(0, 300))).toThrow(AbifError);
    // a data offset pointing beyond the file: that tag is unusable and the file is refused, never read out of range
    const bad = Buffer.from(good);
    const dir = bad.readUInt32BE(6 + 20);
    bad.writeUInt32BE(bad.length + 1000, dir + 28 + 20); // DATA9 offset
    expect(() => parseAbif(bad)).toThrow(/DATA9/);
    // random damage never throws anything but AbifError and never hangs
    let seed = 5;
    for (let t = 0; t < 300; t++) {
      const b = Buffer.from(good);
      for (let k = 0; k < 6; k++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; b[seed % b.length] = (seed >> 8) & 255; }
      try { parseAbif(b); } catch (e) { expect(e).toBeInstanceOf(AbifError); }
    }
  });
});

const dir = process.env['SEQSTUDIO_ABIF_DIR'];
const oracleFile = join(__dirname, 'oracle', 'abif_oracle.json');
describe.skipIf(!dir || !existsSync(oracleFile))('ABIF reader on real instrument files against the Biopython oracle', () => {
  const oracle = JSON.parse(readFileSync(oracleFile, 'utf8')) as { biopython: string; files: Record<string, { sha256: string; ok: boolean; bases?: string; baseCount?: number; quality?: string; ploc2?: string; data?: Record<string, string>; samples?: number; fwo?: string }> };
  const sha = (b: Uint8Array | Buffer) => createHash('sha256').update(b).digest('hex');
  for (const [name, exp] of Object.entries(oracle.files)) {
    it(`${name}`, () => {
      const buf = readFileSync(join(dir as string, name));
      expect(sha(buf), 'the file is the one the oracle read').toBe(exp.sha256);
      if (!exp.ok) { expect(() => parseAbif(buf)).toThrow(AbifError); return; }
      const c = parseAbif(buf);
      expect(sha(Buffer.from(c.bases))).toBe(exp.bases);
      expect(c.bases.length).toBe(exp.baseCount);
      expect(sha(Buffer.from(c.quality as number[]))).toBe(exp.quality);
      expect(sha(Buffer.concat((c.peakPositions as number[]).map((v) => { const b = Buffer.alloc(2); b.writeInt16BE(v); return b; })))).toBe(exp.ploc2);
      expect(c.sampleCount).toBe(exp.samples);
      expect(c.channels.map((x) => x.base).join('')).toBe(exp.fwo);
      c.channels.forEach((ch, i) => expect(sha(Buffer.concat(ch.samples.map((v) => { const b = Buffer.alloc(2); b.writeInt16BE(v); return b; })))).toBe((exp.data as Record<string, string>)[`DATA${9 + i}`]));
    });
  }
});
