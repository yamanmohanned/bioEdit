import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { GzipError, decodeForName, encodeForName, gunzipChecked, gzipBytes, hasGzipName, isGzip } from '../src/index.js';

const TEXT = Buffer.from('@r1 first\nACGT\n+\nIIII\n@r2\nTTGCA\n+\n#5I5#\n', 'latin1');
const fails = (f: () => unknown): GzipError => {
  try { f(); } catch (e) { expect(e).toBeInstanceOf(GzipError); return e as GzipError; }
  throw new Error('did not fail');
};

describe('gzip containers for FASTQ text', () => {
  it('writes and reads one member, and says what is and is not gzip', () => {
    const z = gzipBytes(TEXT);
    expect(isGzip(z)).toBe(true);
    expect(isGzip(TEXT)).toBe(false);
    expect(isGzip(Buffer.from([0x1f, 0x8b]))).toBe(false);
    expect(gunzipChecked(z, 1 << 20).equals(TEXT)).toBe(true);
    expect(hasGzipName('a/b/reads.fastq.GZ')).toBe(true);
    expect(hasGzipName('reads.fastq')).toBe(false);
    expect(encodeForName(TEXT, 'x.fastq').equals(TEXT)).toBe(true);
    expect(decodeForName(encodeForName(TEXT, 'x.fastq.gz'), 'x.fastq.gz', 1 << 20).equals(TEXT)).toBe(true);
  });

  it('reads files joined from several members as one text, and ignores zero padding after the last member', () => {
    const a = TEXT.subarray(0, 20);
    const b = TEXT.subarray(20);
    const joined = Buffer.concat([gzipSync(a), gzipSync(b)]);
    expect(gunzipChecked(joined, 1 << 20).equals(TEXT)).toBe(true);
    expect(gunzipChecked(Buffer.concat([gzipBytes(TEXT), Buffer.alloc(512)]), 1 << 20).equals(TEXT)).toBe(true);
  });

  it('refuses a file that ends early, a flipped byte, data after the end, and something that is not gzip, and reads nothing from them', () => {
    const z = gzipBytes(TEXT);
    expect(fails(() => gunzipChecked(z.subarray(0, z.length - 6), 1 << 20)).message).toMatch(/ends too early/);
    expect(fails(() => gunzipChecked(z.subarray(0, 12), 1 << 20)).message).toMatch(/ends too early/);
    const flipped = Buffer.from(z);
    flipped[flipped.length - 6] = (flipped[flipped.length - 6] as number) ^ 0xff; // inside the stored checksum
    expect(fails(() => gunzipChecked(flipped, 1 << 20)).message).toMatch(/checksum/);
    const inside = Buffer.from(z);
    inside[14] = (inside[14] as number) ^ 0x55; // inside the compressed data
    expect(() => gunzipChecked(inside, 1 << 20)).toThrow(GzipError);
    expect(fails(() => gunzipChecked(Buffer.concat([z, Buffer.from('trailing text')]), 1 << 20)).message).toMatch(/after its end/);
    expect(fails(() => gunzipChecked(TEXT, 1 << 20)).message).toMatch(/does not start like a gzip file/);
  });

  it('stops at the size limit instead of expanding a small file into the memory', () => {
    const bomb = gzipSync(Buffer.alloc(5_000_000));
    expect(bomb.length).toBeLessThan(10_000);
    const e = fails(() => gunzipChecked(bomb, 1_000_000));
    expect(e.tooLarge).toBe(true);
    expect(e.message).toMatch(/expands to more than/);
    expect(gunzipChecked(bomb, 5_000_000).length).toBe(5_000_000);
  });
});
