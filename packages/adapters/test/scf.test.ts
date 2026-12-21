/**
 * SCF reader. There is no independent SCF reader in the test environment (Biopython has none) and no real instrument file is
 * stored in this repository, so the checks are: files built by a small writer that follows the format description independently of
 * the reader, hand-computed decodings of the v3 second-difference encoding, files built by hand byte by byte, and refusals for
 * every kind of damage. See docs/format-matrix.md for what that does and does not establish.
 */
import { describe, expect, it } from 'vitest';
import { ScfError, looksLikeScf, parseScf } from '../src/index';
import { scfSpec, writeScf } from './support/scf-writer';

describe('SCF reader', () => {
  it('reads bases, peaks, comments and the four traces of a v3.00 file with 2-byte samples', () => {
    const spec = scfSpec();
    const c = parseScf(writeScf(spec));
    expect(c).toMatchObject({ format: 'scf', version: '3.00', bases: 'ACGTNA', peakPositions: spec.peaks, sampleCount: 60, sampleSize: 2 });
    expect(c.channels.map((x) => x.base)).toEqual(['A', 'C', 'G', 'T']);
    expect(c.channels.map((x) => x.samples)).toEqual(spec.traces);
    expect(c.comments).toEqual([{ key: 'NAME', value: 'sample-S' }, { key: 'MACH', value: 'test' }]);
  });
  it('takes the quality of each base from the probability of the called base, never from another', () => {
    const c = parseScf(writeScf(scfSpec()));
    // A at 0 -> 40, C at 1 -> 41, G at 2 -> 42, T at 3 -> 43; N has no probability (0); last A -> 45.
    expect(c.quality).toEqual([40, 41, 42, 43, 0, 45]);
    expect(c.warnings.join(' ')).toMatch(/1 base\(s\) other than A, C, G or T/);
  });
  it('decodes the v3 second difference by hand: [0,3,9,18] is stored as [0,3,3,3]', () => {
    // Build the file by hand (not with the writer) for one channel; the other three are all zero.
    const n = 4, nb = 1;
    const head = Buffer.alloc(128);
    head.write('.scf', 0, 'latin1'); head.writeUInt32BE(n, 4); head.writeUInt32BE(128, 8); head.writeUInt32BE(nb, 12);
    head.writeUInt32BE(128 + n * 8, 24); head.write('3.00', 36, 'latin1'); head.writeUInt32BE(2, 40);
    const samples = Buffer.alloc(n * 4 * 2);
    [0, 3, 3, 3].forEach((v, i) => samples.writeUInt16BE(v, i * 2)); // channel A, stored deltas
    const bases = Buffer.alloc(12);
    bases.writeUInt32BE(3, 0); bases.writeUInt8(77, 4); bases.writeUInt8(1, 5); bases.writeUInt8(1, 6); bases.writeUInt8(1, 7); bases.writeUInt8(0x41, 8);
    const c = parseScf(Buffer.concat([head, samples, bases]));
    expect(c.channels[0]?.samples).toEqual([0, 3, 9, 18]);
    expect(c.quality).toEqual([77]);
    expect(c.bases).toBe('A');
  });
  it('wraps 2-byte and 1-byte differences modulo the sample size, as the encoder does', () => {
    const traces = [[250, 5, 130, 0], [0, 0, 0, 0], [1, 2, 3, 4], [255, 255, 255, 255]];
    const spec = scfSpec({ sampleSize: 1, traces, bases: 'A', peaks: [1], probs: [[9, 9, 9, 9]], comments: '' });
    expect(parseScf(writeScf(spec)).channels.map((x) => x.samples)).toEqual(traces);
  });
  it('reads v2 files (interleaved samples, 12-byte base records), with 1- and 2-byte samples, and v3.10', () => {
    for (const version of ['2.00', '2.02', '3.10'] as const) for (const sampleSize of [1, 2] as const) {
      const spec = scfSpec({ version, sampleSize, traces: [0, 1, 2, 3].map((k) => Array.from({ length: 60 }, (_, i) => (k * 31 + i * 7) % (sampleSize === 1 ? 250 : 3000))) });
      const c = parseScf(writeScf(spec));
      expect(c.channels.map((x) => x.samples), `${version}/${sampleSize}`).toEqual(spec.traces);
      expect(c.bases).toBe('ACGTNA');
      expect(c.peakPositions).toEqual(spec.peaks);
    }
  });
  it('reports clip points but removes nothing, and ignores clip points beyond the bases with a warning', () => {
    const ok = parseScf(writeScf(scfSpec({ clip: [1, 2] })));
    expect(ok.clip).toEqual({ left: 1, right: 2 });
    expect(ok.bases).toBe('ACGTNA');
    const bad = parseScf(writeScf(scfSpec({ clip: [1, 99] })));
    expect(bad.clip).toEqual({ left: 0, right: 0 });
    expect(bad.warnings.join(' ')).toMatch(/clip points/);
  });
  it('recognises the signature and refuses everything else with a reason', () => {
    expect(looksLikeScf(writeScf(scfSpec()))).toBe(true);
    expect(looksLikeScf(Buffer.from('>seq\nACGT\n'))).toBe(false);
    expect(() => parseScf(Buffer.from('ABIF'.padEnd(200)))).toThrow(/not an SCF/);
    const v = writeScf(scfSpec()); v.write('1.00', 36, 'latin1');
    expect(() => parseScf(v)).toThrow(/not supported/);
    const sz = writeScf(scfSpec()); sz.writeUInt32BE(4, 40);
    expect(() => parseScf(sz)).toThrow(/sample size/);
    const z = writeScf(scfSpec()); z.writeUInt32BE(0, 4);
    expect(() => parseScf(z)).toThrow(/samples/);
  });
  it('refuses truncated files and offsets that lie outside the file', () => {
    const f = writeScf(scfSpec());
    for (const cut of [f.length - 5, f.length - 30, 200, 128, 100, 10]) expect(() => parseScf(f.subarray(0, cut)), `cut ${cut}`).toThrow(ScfError);
    const off = Buffer.from(f); off.writeUInt32BE(0xfffffff0, 8);
    expect(() => parseScf(off)).toThrow(/outside the file/);
    const peak = writeScf(scfSpec({ peaks: [4, 14, 24, 34, 44, 6000] }));
    expect(() => parseScf(peak)).toThrow(/past the end of the trace/);
    const junk = writeScf(scfSpec({ bases: 'AC\u0001TNA' }));
    expect(() => parseScf(junk)).toThrow(/not printable/);
  });
  it('only ever raises ScfError on 400 random corruptions of a valid file', () => {
    const base = writeScf(scfSpec());
    let s = 12345;
    const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s; };
    for (let k = 0; k < 400; k++) {
      const b = Buffer.from(base);
      for (let j = 0; j < 1 + (rnd() % 4); j++) b[rnd() % b.length] = rnd() & 255;
      const cut = rnd() % 5 === 0 ? b.subarray(0, rnd() % b.length) : b;
      try { parseScf(cut); } catch (e) { expect(e).toBeInstanceOf(ScfError); }
    }
  });
  it('handles a file with no bases and no comments', () => {
    const c = parseScf(writeScf(scfSpec({ bases: '', peaks: [], probs: [], comments: '' })));
    expect(c.bases).toBe('');
    expect(c.quality).toBeNull();
    expect(c.comments).toEqual([]);
  });
});

/**
 * Real files. Four SCF files (versions 2.00 and 3.00) from the BioPerl test data are read here and compared with the output of
 * the Staden io_lib reader (`scf_dump`, io_lib 1.15), a reader written independently of this one. The files are not stored in
 * this repository: set SEQSTUDIO_SCF_DIR to the folder holding them. Their licence is the BioPerl licence; whether the
 * chromatograms were produced by a sequencing instrument is not stated by that project, so they establish that the reader
 * agrees with an independent implementation on real files, not that it covers every instrument. See docs/real-data-validation.md.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SCF_DIR = process.env['SEQSTUDIO_SCF_DIR'];
const haveDump = spawnSync('scf_dump', ['-h'], { encoding: 'utf8' }).error === undefined;
const files: { name: string; version: string; samples: number; bases: number }[] = [
  { name: 'version2.scf', version: '2.00', samples: 14107, bases: 1106 },
  { name: 'version3.scf', version: '3.00', samples: 14107, bases: 1106 },
  { name: '13-pilE-F.scf', version: '3.00', samples: 8665, bases: 427 },
  { name: 'chad100.scf', version: '2.00', samples: 8893, bases: 761 },
];

interface Dump { header: Record<string, string>; bases: { base: string; pos: number; prob: number[] }[]; traces: number[][]; comments: string }

function readDump(path: string): Dump {
  const out = execFileSync('scf_dump', [path], { encoding: 'latin1', maxBuffer: 1 << 28 });
  const header: Record<string, string> = {};
  const bases: Dump['bases'] = [];
  const traces: number[][] = [];
  let comments = '';
  let section = '';
  for (const line of out.split('\n')) {
    const m = /^\[(\w+)\]$/.exec(line);
    if (m) { section = m[1] as string; if (section.endsWith('_Trace')) traces.push([]); continue; }
    if (section === 'Header') { const h = /^(\S+)\s+# (\S+)$/.exec(line); if (h) header[h[2] as string] = h[1] as string; }
    else if (section === 'Bases') { const b = /^(\S) (\d+) (\d+) (\d+) (\d+) (\d+)/.exec(line); if (b) bases.push({ base: b[1] as string, pos: Number(b[2]), prob: [3, 4, 5, 6].map((k) => Number(b[k])) }); }
    else if (section.endsWith('_Trace')) { const t = /^(\d+)\t#/.exec(line); if (t) (traces[traces.length - 1] as number[]).push(Number(t[1])); }
    else if (section === 'Comments') comments += line + '\n';
  }
  return { header, bases, traces, comments };
}

describe.skipIf(!SCF_DIR || !haveDump)('SCF reader on real files compared with Staden io_lib', () => {
  for (const f of files) {
    it(`${f.name}: header, base calls, peak positions, the four probabilities, the four traces and the comments agree`, () => {
      const path = join(SCF_DIR as string, f.name);
      expect(existsSync(path)).toBe(true);
      const mine = parseScf(readFileSync(path));
      const ref = readDump(path);
      expect(mine.version).toBe(f.version);
      expect(ref.header['version']).toBe(f.version);
      expect(mine.sampleCount).toBe(f.samples);
      expect(Number(ref.header['samples'])).toBe(f.samples);
      expect(mine.bases.length).toBe(f.bases);
      expect(ref.bases.length).toBe(f.bases);
      expect(mine.sampleSize).toBe(Number(ref.header['sample_size']));
      expect(mine.bases).toBe(ref.bases.map((b) => b.base).join(''));
      expect(mine.peakPositions).toEqual(ref.bases.map((b) => b.pos));
      // quality = probability of the called base, taken from the matching column of the reference
      const order = ['A', 'C', 'G', 'T'];
      expect(mine.quality).toEqual(ref.bases.map((b) => { const k = order.indexOf(b.base.toUpperCase()); return k < 0 ? 0 : (b.prob[k] as number); }));
      expect(ref.traces.length).toBe(4);
      expect(mine.channels.map((c) => c.samples)).toEqual(ref.traces);
      const lines = (s: string) => s.split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l !== '');
      expect(mine.comments.map((c) => (c.key === '' ? c.value : `${c.key}=${c.value}`).replace(/\s+$/, '')).filter((l) => l !== '')).toEqual(lines(ref.comments));
      expect([mine.clip.left, mine.clip.right]).toEqual([Number(ref.header['bases_left_clip']), Number(ref.header['bases_right_clip'])]);
    });
  }
});
