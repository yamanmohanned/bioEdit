/**
 * Reader for ABIF (Applied Biosystems `.ab1` / `.abi`) chromatogram files, written from the public file-format description
 * ("ABIF File Format Specification", Applied Biosystems) and checked against an independent reader (Biopython) on real
 * instrument files. It only reads: the bytes of the file are never changed and nothing here can write a trace file.
 *
 * Every offset and length is checked against the file before it is used. Anything missing is reported as missing; no value is
 * ever guessed or filled in (no invented quality, no invented peaks, no assumed channel order).
 */
export class AbifError extends Error {
  constructor(message: string) { super(message); this.name = 'AbifError'; }
}

export interface AbifEntry { tag: string; number: number; elementType: number; elementSize: number; count: number; dataSize: number; dataOffset: number; inline: boolean }

export interface Chromatogram {
  format: 'abif';
  version: number;
  sampleName: string | null;
  /** Bases of the base caller (PBAS2), or the edited bases (PBAS1) when only that exists. */
  bases: string;
  basesSource: 'PBAS2' | 'PBAS1';
  /** The other base record when it exists and differs from `bases` (edited calls), else null. */
  otherBases: { tag: 'PBAS1' | 'PBAS2'; text: string; differingPositions: number } | null;
  /** One measured quality value per base (PCON2 or PCON1), or null when the file has none or the count does not match the bases. */
  quality: number[] | null;
  qualitySource: 'PCON2' | 'PCON1' | null;
  /** Sample index of each base call (PLOC2 or PLOC1), or null when missing or inconsistent. */
  peakPositions: number[] | null;
  /** Channels in the file's own order of filters, with the base each one detects. */
  channels: { base: string; tag: string; samples: number[] }[];
  /** `analysed` = DATA9-12 (processed), `raw` = DATA1-4 (unprocessed). */
  channelKind: 'analysed' | 'raw';
  sampleCount: number;
  warnings: string[];
  /** Tags present in the file, for transparency. */
  tags: string[];
}

const MAX_SAMPLES = 4_000_000;
const MAX_ENTRIES = 20_000;
const dec = (b: Uint8Array) => Buffer.from(b).toString('latin1');

export function readDirectory(buf: Buffer): { version: number; entries: AbifEntry[] } {
  if (buf.length < 34 || buf.toString('latin1', 0, 4) !== 'ABIF') throw new AbifError('This is not an ABIF trace file (it does not start with "ABIF").');
  const version = buf.readUInt16BE(4);
  const dirTag = buf.toString('latin1', 6, 10);
  if (dirTag !== 'tdir') throw new AbifError('The directory entry of this file is missing or damaged.');
  const count = buf.readUInt32BE(6 + 12);
  const dataOffset = buf.readUInt32BE(6 + 20);
  if (count > MAX_ENTRIES) throw new AbifError('This file lists an implausible number of entries.');
  if (dataOffset + count * 28 > buf.length) throw new AbifError('The directory lies outside the file: the file is truncated or damaged.');
  const entries: AbifEntry[] = [];
  for (let i = 0; i < count; i++) {
    const at = dataOffset + i * 28;
    const dataSize = buf.readUInt32BE(at + 16);
    const inline = dataSize <= 4;
    const off = inline ? at + 20 : buf.readUInt32BE(at + 20);
    if (!inline && off + dataSize > buf.length) {
      entries.push({ tag: buf.toString('latin1', at, at + 4), number: buf.readUInt32BE(at + 4), elementType: buf.readUInt16BE(at + 8), elementSize: buf.readUInt16BE(at + 10), count: buf.readUInt32BE(at + 12), dataSize, dataOffset: -1, inline });
      continue;
    }
    entries.push({ tag: buf.toString('latin1', at, at + 4), number: buf.readUInt32BE(at + 4), elementType: buf.readUInt16BE(at + 8), elementSize: buf.readUInt16BE(at + 10), count: buf.readUInt32BE(at + 12), dataSize, dataOffset: off, inline });
  }
  return { version, entries };
}

function find(entries: AbifEntry[], tag: string, n: number): AbifEntry | undefined {
  return entries.find((e) => e.tag === tag && e.number === n);
}

function bytesOf(buf: Buffer, e: AbifEntry): Uint8Array | null {
  if (e.dataOffset < 0) return null;
  return buf.subarray(e.dataOffset, e.dataOffset + e.dataSize);
}

function int16s(buf: Buffer, e: AbifEntry): number[] | null {
  if (e.dataOffset < 0 || e.elementSize !== 2 || e.dataSize !== e.count * 2 || e.count > MAX_SAMPLES) return null;
  const out = new Array<number>(e.count);
  for (let i = 0; i < e.count; i++) out[i] = buf.readInt16BE(e.dataOffset + i * 2);
  return out;
}

function text(buf: Buffer, e: AbifEntry | undefined): string | null {
  if (!e) return null;
  const b = bytesOf(buf, e);
  if (!b) return null;
  if (e.elementType === 18) return b.length > 0 ? dec(b.subarray(1, 1 + Math.min(b[0] as number, b.length - 1))) : '';
  if (e.elementType === 19) { const z = b.indexOf(0); return dec(z < 0 ? b : b.subarray(0, z)); }
  return dec(b);
}

export function parseAbif(buf: Buffer): Chromatogram {
  const { version, entries } = readDirectory(buf);
  const warnings: string[] = [];
  const tags = [...new Set(entries.map((e) => e.tag))];

  // base order: which filter each DATA tag belongs to. Never assumed.
  const fwoEntry = find(entries, 'FWO_', 1);
  const fwoRaw = fwoEntry ? bytesOf(buf, fwoEntry) : null;
  const fwo = fwoRaw ? dec(fwoRaw).toUpperCase() : null;
  if (!fwo || !/^[ACGT]{4}$/.test(fwo) || new Set(fwo).size !== 4) throw new AbifError('The order of the four channels (FWO_) is missing or unreadable, so the traces cannot be assigned to bases.');

  let kind: 'analysed' | 'raw' = 'analysed';
  let dataNumbers = [9, 10, 11, 12];
  if (!dataNumbers.every((n) => find(entries, 'DATA', n))) {
    if ([1, 2, 3, 4].every((n) => find(entries, 'DATA', n))) { kind = 'raw'; dataNumbers = [1, 2, 3, 4]; warnings.push('This file has no analysed traces (DATA9-12); the raw traces (DATA1-4) are shown.'); }
    else throw new AbifError('This file has no trace data (DATA tags are missing).');
  }
  const channels = dataNumbers.map((n, i) => {
    const e = find(entries, 'DATA', n) as AbifEntry;
    const samples = int16s(buf, e);
    if (!samples) throw new AbifError(`Trace DATA${n} is damaged, too large or outside the file.`);
    return { base: fwo[i] as string, tag: `DATA${n}`, samples };
  });
  const sampleCount = channels[0]?.samples.length ?? 0;
  if (channels.some((c) => c.samples.length !== sampleCount)) warnings.push('The four traces have different lengths; the shortest is used for display.');

  const pb2 = find(entries, 'PBAS', 2), pb1 = find(entries, 'PBAS', 1);
  const t2 = pb2 ? text(buf, pb2) : null, t1 = pb1 ? text(buf, pb1) : null;
  if (t2 === null && t1 === null) throw new AbifError('This file has no base calls (PBAS).');
  const bases = (t2 ?? t1) as string;
  const basesSource: 'PBAS2' | 'PBAS1' = t2 !== null ? 'PBAS2' : 'PBAS1';
  let otherBases: Chromatogram['otherBases'] = null;
  const other = t2 !== null ? t1 : null;
  if (other !== null && other !== bases) {
    let d = 0;
    for (let i = 0; i < Math.max(other.length, bases.length); i++) if (other[i] !== bases[i]) d++;
    otherBases = { tag: 'PBAS1', text: other, differingPositions: d };
    warnings.push('The file holds two base records that differ (PBAS1 edited, PBAS2 as called); the as-called record is shown.');
  }

  let quality: number[] | null = null, qualitySource: Chromatogram['qualitySource'] = null;
  for (const [n, src] of [[2, 'PCON2'], [1, 'PCON1']] as const) {
    const e = find(entries, 'PCON', n);
    const b = e ? bytesOf(buf, e) : null;
    if (b && ((n === 2 && t2 !== null) || (n === 1 && t2 === null))) {
      if (b.length === bases.length) { quality = [...b]; qualitySource = src; break; }
      warnings.push(`${src} has ${b.length} values for ${bases.length} bases; the quality values are not shown because they cannot be matched to the bases.`);
    }
  }
  if (!quality && !warnings.some((w) => w.includes('quality values are not shown'))) warnings.push('This file has no per-base quality values.');

  let peakPositions: number[] | null = null;
  const pl = find(entries, 'PLOC', t2 !== null ? 2 : 1);
  if (pl) {
    const p = int16s(buf, pl);
    if (p && p.length === bases.length) peakPositions = p;
    else warnings.push('Peak positions (PLOC) are missing, damaged or do not match the number of bases; bases are not placed on the trace.');
  } else warnings.push('This file has no peak positions (PLOC); bases cannot be placed on the trace.');
  if (peakPositions && peakPositions.some((v) => v < 0 || v >= sampleCount)) { warnings.push('Some peak positions lie outside the trace; bases are not placed on the trace.'); peakPositions = null; }

  return {
    format: 'abif', version, sampleName: text(buf, find(entries, 'SMPL', 1)), bases, basesSource, otherBases, quality, qualitySource,
    peakPositions, channels, channelKind: kind, sampleCount: Math.min(...channels.map((c) => c.samples.length)), warnings, tags,
  };
}
