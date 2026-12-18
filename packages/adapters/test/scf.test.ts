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
