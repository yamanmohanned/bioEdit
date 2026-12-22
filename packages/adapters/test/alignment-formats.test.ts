/**
 * Clustal, PHYLIP and Stockholm readers. Hand-checked small files first; then Biopython's test files (not stored here) against
 * what Biopython 1.89 AlignIO read from them. Set SEQSTUDIO_ALIGNMENT_DIR to the folder that holds Clustalw/, Phylip/, Stockholm/, Nexus/ and msf/.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseFasta } from '../src/index';

const parse = (t: string) => parseFasta(Buffer.from(t));
const errors = (p: ReturnType<typeof parse>) => p.issues.filter((i) => i.severity === 'error');

describe('Clustal reader', () => {
  const aln = 'CLUSTAL W (1.81) multiple sequence alignment\n\n\nseqA   ACGT-A 5\nseqB   ACGTTA 6\n       **** *\n\nseqA   GG 7\nseqB   GG 8\n       **\n';
  it('joins blocks per name, ignores conservation lines, keeps names and gaps as written', () => {
    const p = parse(aln);
    expect(p.format).toBe('clustal');
    expect(errors(p)).toEqual([]);
    expect(p.records.map((r) => [r.header, r.seq])).toEqual([['seqA', 'ACGT-AGG'], ['seqB', 'ACGTTAGG']]);
    expect(p.issues.some((i) => /conservation line/.test(i.message))).toBe(true);
  });
  it('refuses a different order, a missing sequence, a ragged row and a block of a different size', () => {
    expect(errors(parse(aln.replace('seqA   GG 7\nseqB   GG 8', 'seqB   GG 8\nseqA   GG 7'))).length).toBe(1);
    expect(errors(parse(aln.replace('seqB   GG 8\n', ''))).length).toBe(1);
    expect(errors(parse(aln.replace('seqB   GG 8', 'seqB   GGG 9'))).length).toBe(1);
    expect(errors(parse('CLUSTAL W\n\nseqA ACGT\nseqB AC\n'))[0]?.message).toMatch(/columns/);
  });
  it('a wrong residue count is a warning, the sequence text is used', () => {
    const p = parse(aln.replace('seqB   GG 8', 'seqB   GG 9'));
    expect(errors(p)).toEqual([]);
    expect(p.issues.some((i) => /residue count/.test(i.message))).toBe(true);
  });
});

describe('PHYLIP reader', () => {
  it('reads interleaved relaxed names', () => {
    const p = parse(' 3 8\nhuman  ACGT\nmouse  ACGA\nrat    ACGG\n\nTTAC\nTTAA\nTTAG\n');
    expect(p.format).toBe('phylip');
    expect(p.records.map((r) => [r.header, r.seq])).toEqual([['human', 'ACGTTTAC'], ['mouse', 'ACGATTAA'], ['rat', 'ACGGTTAG']]);
  });
  it('reads sequential layout and groups of ten separated by spaces', () => {
    const p = parse('2 12\nalpha     ACGTACGTAC GT\nbeta      TTTTCCCCGG AA\n');
    expect(p.records.map((r) => [r.header, r.seq])).toEqual([['alpha', 'ACGTACGTACGT'], ['beta', 'TTTTCCCCGGAA']]);
  });
  it('reads strict ten-character names that run into the sequence', () => {
    const p = parse('2 4\nABCDEFGHIJACGT\nKLMNOPQRSTTTTT\n');
    expect(p.records.map((r) => [r.header, r.seq])).toEqual([['ABCDEFGHIJ', 'ACGT'], ['KLMNOPQRST', 'TTTT']]);
  });
  it('refuses wrong counts and option letters; duplicate names are read as written (FASTA allows them too)', () => {
    expect(errors(parse('2 5\na ACGT\nb ACGT\n')).length).toBe(1);
    expect(errors(parse('2 4 I\na ACGT\nb ACGT\n'))[0]?.message).toMatch(/option letters/);
  });
});

describe('Stockholm reader', () => {
  const sth = '# STOCKHOLM 1.0\n#=GF ID test\nseq1  ACGU-\nseq2  ACGUA\n#=GC SS_cons ....<\n\nseq1  GG\nseq2  GG\n//\n';
  it('joins interleaved blocks and reports the ignored annotation', () => {
    const p = parse(sth);
    expect(p.format).toBe('stockholm');
    expect(p.records.map((r) => [r.header, r.seq])).toEqual([['seq1', 'ACGU-GG'], ['seq2', 'ACGUAGG']]);
    expect(p.issues.some((i) => /annotation or comment line/.test(i.message))).toBe(true);
  });
  it('refuses a file with two alignments or without the closing //', () => {
    expect(errors(parse(sth + '# STOCKHOLM 1.0\nx AC\n//\n'))[0]?.code).toBe('MULTIPLE_ALIGNMENTS');
    expect(errors(parse(sth.replace('//\n', '')))[0]?.message).toMatch(/does not end/);
  });
});

const dir = process.env['SEQSTUDIO_ALIGNMENT_DIR'];
const oracleFile = join(__dirname, 'oracle', 'alignment_oracle.json');
type Entry = { sha256: string; results: Record<string, { ok: boolean; records?: number; columns?: number; ids?: string; seqs?: string }> };
describe.skipIf(!dir || !existsSync(oracleFile))('alignment readers on Biopython test files against the Biopython oracle', () => {
  const oracle = JSON.parse(readFileSync(oracleFile, 'utf8')) as { files: Record<string, Entry> };
  const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
  for (const [name, exp] of Object.entries(oracle.files)) {
    it(name, () => {
      const buf = readFileSync(join(dir as string, name));
      expect(createHash('sha256').update(buf).digest('hex')).toBe(exp.sha256);
      const p = parseFasta(buf);
      const accepted = Object.values(exp.results).filter((r) => r.ok);
      if (accepted.length === 0) { expect(errors(p).length).toBeGreaterThan(0); return; }
      expect(errors(p), JSON.stringify(errors(p))).toEqual([]);
      // Biopython writes Stockholm gap dots as '-'; this reader keeps '.' as written (the import check then refuses it by name and place).
      // Biopython pads an MSF row that is shorter than the alignment with gaps (and warns); this reader returns the row as written
      // and the import check says that the rows differ in length. The comparison pads the same way, so only that step is excused.
      const cols = Math.max(...p.records.map((r) => r.seq.length));
      const norm = (x: string) => (p.format === 'stockholm' ? x.replace(/\./g, '-') : p.format === 'msf' ? x.padEnd(cols, '-') : x);
      const ids = sha(p.records.map((r) => r.header).join('\n')), seqs = sha(p.records.map((r) => norm(r.seq)).join('\n'));
      // Equal to what Biopython read in at least one of the formats it accepted for this file.
      expect(accepted.some((r) => r.ids === ids && r.seqs === seqs && r.records === p.records.length && r.columns === cols), `${p.format}: ${p.records.length} x ${cols}`).toBe(true);
    });
  }
});
