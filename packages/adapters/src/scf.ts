/**
 * Reader for SCF (Standard Chromatogram Format, Staden package) trace files, versions 2.x and 3.x, written from the public
 * format description. It only reads. Every offset and length is checked against the file before it is used, and nothing is
 * invented: a base whose probability is not defined (anything other than A, C, G, T) is reported, not given a made-up value.
 *
 * Layout (all numbers big-endian). Header, 128 bytes: ".scf", samples, samples_offset, bases, bases_left_clip,
 * bases_right_clip, bases_offset, comments_size, comments_offset, version (4 characters), sample_size (1 or 2),
 * code_set, private_size, private_offset, 18 spare words.
 *   v3 samples: four arrays (A, C, G, T) of `samples` values each, stored as the second difference of the trace
 *               (two passes of "value minus the previous value"); decoded by two running sums.
 *   v2 samples: `samples` records of four values (A, C, G, T), stored as they are.
 *   v3 bases:   peak_index[bases] (4 bytes each), then prob_A, prob_C, prob_G, prob_T (1 byte each, `bases` of each),
 *               then the base characters, then 3 spare bytes per base.
 *   v2 bases:   `bases` records of 12 bytes: peak_index (4), prob_A, prob_C, prob_G, prob_T (1 each), base, 3 spare.
 *   comments:   text lines "KEY=value", ended by a NUL, `comments_size` bytes at `comments_offset`.
 */
export class ScfError extends Error {
  constructor(message: string) { super(message); this.name = 'ScfError'; }
}

export interface ScfTrace {
  format: 'scf';
  /** The version string of the file, for example "3.00". */
  version: string;
  bases: string;
  /** Probability value of the called base, taken from the probability array of that base; null if no base has one. */
  quality: number[] | null;
  /** Sample index of each base call. */
  peakPositions: number[];
  /** The four traces, in the fixed SCF order A, C, G, T. */
  channels: { base: string; tag: string; samples: number[] }[];
  sampleCount: number;
  sampleSize: 1 | 2;
  /** Comment lines as `KEY=value` pairs (a line with no `=` is kept with an empty key). */
  comments: { key: string; value: string }[];
  /** Number of bases cut off at each end by the file's own clip points (0 = none). Informational; nothing is removed. */
  clip: { left: number; right: number };
  warnings: string[];
}

const MAX_SAMPLES = 4_000_000;
const MAX_BASES = 4_000_000;
const MAX_COMMENT = 1 << 20;
const ORDER = ['A', 'C', 'G', 'T'] as const;

export function looksLikeScf(buf: Buffer): boolean {
  return buf.length >= 4 && buf.toString('latin1', 0, 4) === '.scf';
}

export function parseScf(buf: Buffer): ScfTrace {
  if (buf.length < 128 || !looksLikeScf(buf)) throw new ScfError('This is not an SCF trace file (it does not start with ".scf").');
  const samples = buf.readUInt32BE(4), samplesOffset = buf.readUInt32BE(8);
  const bases = buf.readUInt32BE(12), leftClip = buf.readUInt32BE(16), rightClip = buf.readUInt32BE(20), basesOffset = buf.readUInt32BE(24);
  const commentsSize = buf.readUInt32BE(28), commentsOffset = buf.readUInt32BE(32);
  const version = buf.toString('latin1', 36, 40);
  const sampleSize = buf.readUInt32BE(40);
  const major = /^\d\.\d\d$/.test(version) ? Number(version[0]) : NaN;
  if (major !== 2 && major !== 3) throw new ScfError(`SCF version "${version.replace(/[^\x20-\x7e]/g, '?')}" is not supported (versions 2.x and 3.x are read).`);
  if (sampleSize !== 1 && sampleSize !== 2) throw new ScfError(`The sample size ${sampleSize} is not 1 or 2 bytes.`);
  if (samples === 0 || samples > MAX_SAMPLES) throw new ScfError('The number of trace samples is zero or implausibly large.');
  if (bases > MAX_BASES) throw new ScfError('The number of bases is implausibly large.');
  const warnings: string[] = [];

  const within = (off: number, len: number, what: string) => {
    if (off < 128 || off + len > buf.length) throw new ScfError(`The ${what} lie outside the file: the file is truncated or damaged.`);
  };

  // --- traces
  const traces: number[][] = [[], [], [], []];
  const sampleBytes = sampleSize as 1 | 2;
  within(samplesOffset, samples * 4 * sampleBytes, 'trace samples');
  const at = (p: number) => (sampleBytes === 2 ? buf.readUInt16BE(p) : buf.readUInt8(p));
  if (major === 3) {
    const mod = sampleBytes === 2 ? 65536 : 256;
    for (let c = 0; c < 4; c++) {
      const a = new Array<number>(samples);
      for (let i = 0; i < samples; i++) a[i] = at(samplesOffset + (c * samples + i) * sampleBytes);
      for (let pass = 0; pass < 2; pass++) { let run = 0; for (let i = 0; i < samples; i++) { run = (run + (a[i] as number)) % mod; a[i] = run; } }
      traces[c] = a;
    }
  } else {
    for (let c = 0; c < 4; c++) traces[c] = new Array<number>(samples);
    for (let i = 0; i < samples; i++) for (let c = 0; c < 4; c++) (traces[c] as number[])[i] = at(samplesOffset + (i * 4 + c) * sampleBytes);
  }

  // --- bases
  const peaks = new Array<number>(bases);
  const probs: number[][] = [new Array<number>(bases), new Array<number>(bases), new Array<number>(bases), new Array<number>(bases)];
  const chars = new Array<string>(bases);
  if (bases > 0) within(basesOffset, bases * 12, 'base calls');
  if (major === 3) {
    for (let i = 0; i < bases; i++) {
      peaks[i] = buf.readUInt32BE(basesOffset + i * 4);
      for (let c = 0; c < 4; c++) (probs[c] as number[])[i] = buf.readUInt8(basesOffset + bases * (4 + c) + i);
      chars[i] = String.fromCharCode(buf.readUInt8(basesOffset + bases * 8 + i));
    }
  } else {
    for (let i = 0; i < bases; i++) {
      const p = basesOffset + i * 12;
      peaks[i] = buf.readUInt32BE(p);
      for (let c = 0; c < 4; c++) (probs[c] as number[])[i] = buf.readUInt8(p + 4 + c);
      chars[i] = String.fromCharCode(buf.readUInt8(p + 8));
    }
  }
  const text = chars.join('');
  if (/[^\x21-\x7e]/.test(text)) throw new ScfError('The base calls contain characters that are not printable letters; the file is damaged.');
  if (peaks.some((v) => v >= samples)) throw new ScfError('Some base calls point past the end of the trace; the file is damaged.');

  // --- probabilities of the called bases
  let quality: number[] | null = null;
  if (bases > 0) {
    const q = new Array<number>(bases);
    let undefinedCount = 0;
    for (let i = 0; i < bases; i++) {
      const k = ORDER.indexOf((chars[i] as string).toUpperCase() as (typeof ORDER)[number]);
      if (k < 0) { q[i] = 0; undefinedCount++; } else q[i] = (probs[k] as number[])[i] as number;
    }
    if (undefinedCount === bases) { quality = null; warnings.push('No base in this file is A, C, G or T, so no per-base probability is shown.'); }
    else {
      quality = q;
      if (undefinedCount > 0) warnings.push(`${undefinedCount} base(s) other than A, C, G or T have no probability value in this format; they are counted as 0 in the quality summary.`);
    }
  } else warnings.push('This file has no base calls.');

  // --- comments
  const comments: ScfTrace['comments'] = [];
  if (commentsSize > 0) {
    if (commentsSize > MAX_COMMENT) throw new ScfError('The comment block is implausibly large.');
    within(commentsOffset, commentsSize, 'comments');
    const raw = buf.toString('latin1', commentsOffset, commentsOffset + commentsSize);
    const z = raw.indexOf('\0');
    for (const line of (z < 0 ? raw : raw.slice(0, z)).split(/\r?\n/)) {
      if (line === '') continue;
      const eq = line.indexOf('=');
      comments.push(eq < 0 ? { key: '', value: line } : { key: line.slice(0, eq), value: line.slice(eq + 1) });
    }
  }

  // --- clip points: informational only
  let clip = { left: 0, right: 0 };
  if (bases > 0 && leftClip <= bases && rightClip <= bases) clip = { left: leftClip, right: rightClip };
  else if (bases > 0 && (leftClip > bases || rightClip > bases)) warnings.push('The clip points in the header lie beyond the bases and are ignored.');

  return {
    format: 'scf', version, bases: text, quality, peakPositions: peaks,
    channels: ORDER.map((b, i) => ({ base: b, tag: `${b}-trace`, samples: traces[i] as number[] })),
    sampleCount: samples, sampleSize: sampleBytes, comments, clip, warnings,
  };
}
