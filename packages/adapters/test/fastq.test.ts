/**
 * FASTQ reader: hand-checked cases, and Biopython's FASTQ test files (not stored here) against digests produced by Biopython 1.89.
 * Set SEQSTUDIO_FASTQ_DIR to the folder with those files to run the second part.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FastqError, parseFastq } from '../src/index';

describe('FASTQ reader', () => {
  const ok = '@r1 first read\nACGTN\n+\nIIII#\n@r2\nAC\n+r2\n5?\n';
  it('reads names, sequences and the measured quality values as written', () => {
    const { reads, summary } = parseFastq(Buffer.from(ok));
    expect(reads).toEqual([
      { id: 'r1', description: 'first read', sequence: 'ACGTN', quality: [40, 40, 40, 40, 2] },
      { id: 'r2', description: '', sequence: 'AC', quality: [20, 30] },
    ]);
    expect(summary).toMatchObject({ reads: 2, bases: 7, minLength: 2, maxLength: 5, minScore: 2, maxScore: 40, encoding: 'phred33' });
    expect(summary.meanQuality).toBeCloseTo((40 * 4 + 2 + 20 + 30) / 7, 12);
    expect(summary.q20).toBeCloseTo(6 / 7, 12);   // 40,40,40,40,20,30
    expect(summary.q30).toBeCloseTo(5 / 7, 12);   // 40,40,40,40,30
    expect(summary.histogram[40]).toBe(4);
    expect(summary.histogram[2]).toBe(1);
  });
  it('Phred+64 only when chosen, and a hint when Phred+33 data looks like Phred+64', () => {
    const t = '@r\nACG\n+\nhhh\n'; // h = 104
    expect(parseFastq(Buffer.from(t)).reads[0]!.quality).toEqual([71, 71, 71]);
    expect(parseFastq(Buffer.from(t)).summary.warnings.join(' ')).toMatch(/Phred\+64/);
    expect(parseFastq(Buffer.from(t), { encoding: 'phred64' }).reads[0]!.quality).toEqual([40, 40, 40]);
    expect(() => parseFastq(Buffer.from('@r\nA\n+\n#\n'), { encoding: 'phred64' })).toThrow(/outside the Phred\+64 range/);
  });
  it('refuses every malformed form with a line number and creates no partial result', () => {
    const bad: [string, RegExp][] = [
      ['', /empty/], ['r\nA\n+\nI\n', /start with "@"/], ['@r\nA\n', /middle of a record/], ['@r\nAC\n+\nI\n', /ends in the middle/], ['@r\nA\n+\nII\n', /1 symbols and the quality has 2/],
      ['@r\nA\nx\nI\n', /ends in the middle/], ['@r\nA\n+q\nI\n', /differs from the read name/], ['@r\nA1\n+\nII\n', /not a sequence symbol/], ['@r\nA\n+\n \n', /outside/],
    ];
    for (const [t, re] of bad) expect(() => parseFastq(Buffer.from(t)), JSON.stringify(t)).toThrow(re);
    try { parseFastq(Buffer.from('@a\nA\n+\nI\n@b\nAC\n+\nI\n')); } catch (e) { expect(e).toBeInstanceOf(FastqError); expect((e as FastqError).line).toBe(5); }
  });
  it('reads wrapped records, where a quality line may start with "@"', () => {
    const { reads } = parseFastq(Buffer.from('@w\nAC\nGT\n+\n@I\nII\n@z\n\n+\n\n'));
    expect(reads[0]).toMatchObject({ id: 'w', sequence: 'ACGT', quality: [31, 40, 40, 40] });
    expect(reads[1]).toMatchObject({ id: 'z', sequence: '' });
  });
  it('reads CRLF files and stops at the stated read limit with a warning', () => {
    expect(parseFastq(Buffer.from(ok.replace(/\n/g, '\r\n'))).reads).toHaveLength(2);
    const r = parseFastq(Buffer.from(ok), { maxReads: 1 });
    expect(r.truncated).toBe(true);
    expect(r.reads).toHaveLength(1);
    expect(r.summary.warnings.join(' ')).toMatch(/first 1 reads/);
  });
});

const dir = process.env['SEQSTUDIO_FASTQ_DIR'];
const oracleFile = join(__dirname, 'oracle', 'fastq_oracle.json');
describe.skipIf(!dir || !existsSync(oracleFile))('FASTQ reader on Biopython test files against the Biopython oracle', () => {
  const oracle = JSON.parse(readFileSync(oracleFile, 'utf8')) as { files: Record<string, { sha256: string; ok: boolean; reads?: number; ids?: string; seq?: string; qual?: string }> };
  const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
  for (const [name, exp] of Object.entries(oracle.files)) {
    it(name, () => {
      const buf = readFileSync(join(dir as string, name));
      expect(sha(buf)).toBe(exp.sha256);
      if (!exp.ok) { expect(() => parseFastq(buf)).toThrow(FastqError); return; }
      const { reads } = parseFastq(buf);
      expect(reads.length).toBe(exp.reads);
      expect(sha(reads.map((r) => r.id).join('\n'))).toBe(exp.ids);
      expect(sha(reads.map((r) => r.sequence).join('\n'))).toBe(exp.seq);
      expect(sha(Buffer.concat(reads.map((r) => Buffer.concat([Buffer.from(r.quality), Buffer.from('\n')]))))).toBe(exp.qual);
    });
  }
});
