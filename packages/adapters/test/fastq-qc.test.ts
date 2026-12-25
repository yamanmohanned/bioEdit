/**
 * FASTQ trimming and quality control. Trimming is compared with cutadapt 5.2 (quality trimming of both ends, minimum length, most N)
 * and with fastp 0.23.4 (sliding window from the front, cut right; fastp does not test the last window of a read, so its reads are padded with good bases) on 300 random reads (`oracle/fastq_trim_oracle.json`, made by
 * `oracle/fastq_trim_oracle.py`). Quality statistics are compared with a plain Python/Biopython computation on real files when
 * `SEQSTUDIO_FASTQ_DIR` is set (see the second block).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyTrim, checkTrimParams, cutIndex3, cutIndex5, fastqQc, parseFastq, serializeFastq, trimReads, TrimSettingsError, type FastqRead, type TrimParams } from '../src/index';

const here = dirname(fileURLToPath(import.meta.url));
interface Oracle { reads: [string, string, string][]; cases: { tool: string; cut5: number; cut3: number; minLength: number; maxN: number | null; window: { size: number; minMean: number } | null; pad?: number; kept: [string, string, string][] }[] }
const oracle = JSON.parse(readFileSync(join(here, 'oracle', 'fastq_trim_oracle.json'), 'utf8')) as Oracle;
const toRead = ([id, sequence, q]: [string, string, string]): FastqRead => ({ id, description: '', sequence, quality: [...q].map((c) => c.charCodeAt(0) - 33) });
const reads = oracle.reads.map(toRead);
const qstr = (r: FastqRead) => r.quality.map((v) => String.fromCharCode(v + 33)).join('');
const params = (c: Oracle['cases'][number]): TrimParams => ({ cut5: c.cut5, cut3: c.cut3, window: c.window, minLength: c.minLength, maxN: c.maxN });

describe('trimming against cutadapt and fastp', () => {
  oracle.cases.forEach((c, k) => {
    it(`${c.tool}: cut5 ${c.cut5}, cut3 ${c.cut3}, window ${c.window ? `${c.window.size}/${c.window.minMean}` : 'off'}, min length ${c.minLength}, max N ${c.maxN ?? 'off'} (case ${k + 1})`, () => {
      // fastp is given reads that end in `pad` good bases (see the oracle script); the same pad is added here
      const input = c.pad ? reads.map((r) => ({ ...r, sequence: r.sequence + 'A'.repeat(c.pad!), quality: [...r.quality, ...new Array<number>(c.pad!).fill(40)] })) : reads;
      const out = applyTrim(input, trimReads(input, params(c)));
      expect(out.map((r) => [r.id, r.sequence, qstr(r)])).toEqual(c.kept);
    });
  });
});

describe('trimming rules, by hand', () => {
  const r = (seq: string, q: number[]): FastqRead => ({ id: 'x', description: '', sequence: seq, quality: q });
  const p: TrimParams = { cut5: 0, cut3: 20, window: null, minLength: 1, maxN: null };
  it('keeps a single bad base inside a good read and removes a bad end with a good base inside it', () => {
    expect(cutIndex3([40, 40, 5, 40, 40, 40], 20)).toBe(6);
    expect(cutIndex3([40, 40, 40, 5, 30, 5, 5], 20)).toBe(3);
    expect(cutIndex5([5, 5, 30, 5, 40, 40, 40], 20)).toBe(4);
  });
  it('leaves nothing when every base is below the cut-off, and the read is dropped with a reason', () => {
    const res = trimReads([r('ACGT', [2, 2, 2, 2])], p);
    expect(res.reads[0]).toMatchObject({ kept: false, reason: 'short' });
    expect(res.summary.dropped.short).toBe(1);
    expect(res.summary.readsKept).toBe(0);
  });
  it('counts what was cut and never changes its input', () => {
    const input = [r('ACGTACGT', [40, 40, 40, 40, 40, 40, 3, 3]), r('AC', [40, 40])];
    const copy = JSON.parse(JSON.stringify(input));
    const res = trimReads(input, p);
    expect(input).toEqual(copy);
    expect(res.summary).toMatchObject({ readsIn: 2, readsKept: 2, readsTrimmed: 1, basesIn: 10, basesKept: 8, basesCut3: 2, basesCut5: 0 });
    expect(applyTrim(input, res).map((x) => x.sequence)).toEqual(['ACGTAC', 'AC']);
  });
  it('refuses settings that make no sense', () => {
    for (const bad of [{ ...p, cut3: -1 }, { ...p, cut5: 94 }, { ...p, minLength: 0 }, { ...p, maxN: -1 }, { ...p, window: { size: 0, minMean: 20 } }, { ...p, cut3: 1.5 }]) {
      expect(() => checkTrimParams(bad)).toThrow(TrimSettingsError);
    }
  });
  it('a window longer than the read judges the whole read', () => {
    const res = trimReads([r('ACG', [10, 10, 10])], { ...p, cut3: 0, window: { size: 10, minMean: 20 } });
    expect(res.reads[0]?.kept).toBe(false);
    const ok = trimReads([r('ACG', [30, 30, 30])], { ...p, cut3: 0, window: { size: 10, minMean: 20 } });
    expect(ok.reads[0]).toMatchObject({ kept: true, start: 0, end: 3 });
  });
  it('drops reads with too many N and says so', () => {
    const res = trimReads([r('ANNA', [40, 40, 40, 40])], { ...p, maxN: 1 });
    expect(res.reads[0]?.reason).toBe('too-many-n');
    expect(res.summary.dropped['too-many-n']).toBe(1);
  });
});

describe('FASTQ writer', () => {
  it('is read back exactly by the reader, in both encodings', () => {
    for (const enc of ['phred33', 'phred64'] as const) {
      const buf = serializeFastq(reads.slice(0, 50), enc);
      const back = parseFastq(buf, { encoding: enc }).reads;
      expect(back.map((x) => [x.id, x.sequence, x.quality])).toEqual(reads.slice(0, 50).map((x) => [x.id, x.sequence, x.quality]));
    }
  });
  it('refuses a quality value that cannot be written', () => {
    expect(() => serializeFastq([{ id: 'a', description: '', sequence: 'A', quality: [94] }])).toThrow(RangeError);
  });
});

describe('quality control summary', () => {
  it('hand-checked values', () => {
    const qc = fastqQc([
      { id: 'a', description: '', sequence: 'ACGT', quality: [40, 30, 20, 10] },
      { id: 'b', description: '', sequence: 'acgn', quality: [40, 40, 40, 40] },
      { id: 'c', description: '', sequence: 'ACGT', quality: [0, 0, 0, 0] },
    ]);
    expect(qc).toMatchObject({ reads: 3, bases: 12, minLength: 4, maxLength: 4, nCount: 1, readsWithN: 1, duplicateReads: 1, distinctSequences: 2 });
    expect(qc.positionMeanQuality).toEqual([80 / 3, 70 / 3, 20, 50 / 3]);
    expect(qc.gcPercent).toBeCloseTo((100 * 6) / 11, 10); // G or C: 2 in a, 2 in b, 2 in c; A, C, G, T, U symbols: 4 + 3 + 4 (the N is not counted)
    expect(qc.readMeanQualityHistogram[25]).toBe(1);
    expect(qc.readMeanQualityHistogram[40]).toBe(1);
    expect(qc.readMeanQualityHistogram[0]).toBe(1);
    expect(qc.q20).toBeCloseTo(7 / 12, 12);
    expect(qc.q30).toBeCloseTo(6 / 12, 12);
  });
  it('groups many different lengths and caps the positions shown', () => {
    const rs: FastqRead[] = Array.from({ length: 1000 }, (_, i) => ({ id: `r${i}`, description: '', sequence: 'A'.repeat(i + 1), quality: new Array(i + 1).fill(30) }));
    const qc = fastqQc(rs);
    expect(qc.lengthStep).toBeGreaterThan(1);
    expect(qc.lengthHistogram.reduce((n, [, c]) => n + c, 0)).toBe(1000);
    expect(qc.positionsShown).toBe(1000);
    expect(qc.positionReads[0]).toBe(1000);
    expect(qc.positionReads[999]).toBe(1);
  });
});

const qcDir = process.env['SEQSTUDIO_FASTQ_DIR'];
const qcOracleFile = join(here, 'oracle', 'fastq_qc_oracle.json');
describe.skipIf(!qcDir || !existsSync(qcOracleFile))('quality control on Biopython test files against statistics computed from Biopython 1.89', () => {
  const o = JSON.parse(readFileSync(qcOracleFile, 'utf8')) as { files: Record<string, { sha256: string; reads: number; bases: number; minLength: number; maxLength: number; positionMeanQuality: number[]; positionReads: number[]; gcBases: number; gcPercent: number; nCount: number; readsWithN: number; distinctSequences: number; q20: number; q30: number; readMeanQualityHistogram: number[] }> };
  for (const [name, exp] of Object.entries(o.files)) {
    it(name, () => {
      const bytes = readFileSync(join(qcDir as string, name));
      expect(createHash('sha256').update(bytes).digest('hex'), 'the file is not the one the oracle was made from').toBe(exp.sha256);
      const qc = fastqQc(parseFastq(bytes).reads);
      expect(qc).toMatchObject({ reads: exp.reads, bases: exp.bases, minLength: exp.minLength, maxLength: exp.maxLength, gcBases: exp.gcBases, nCount: exp.nCount, readsWithN: exp.readsWithN, distinctSequences: exp.distinctSequences });
      expect(qc.positionReads).toEqual(exp.positionReads);
      qc.positionMeanQuality.forEach((v, i) => expect(v).toBeCloseTo(exp.positionMeanQuality[i] as number, 9));
      expect(qc.gcPercent).toBeCloseTo(exp.gcPercent, 9);
      expect(qc.q20).toBeCloseTo(exp.q20, 12);
      expect(qc.q30).toBeCloseTo(exp.q30, 12);
      expect(qc.readMeanQualityHistogram).toEqual(exp.readMeanQualityHistogram);
    });
  }
});
