/**
 * Clustal, PHYLIP and Stockholm readers. Hand-checked small files first; then Biopython's test files (not stored here) against
 * what Biopython 1.89 AlignIO read from them. Set SEQSTUDIO_ALIGNMENT_DIR to the folder that holds Clustalw/, Phylip/, Stockholm/.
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
  it('joins interleaved blocks and counts the markup it does not read, by kind', () => {
    const p = parse(sth);
    expect(p.format).toBe('stockholm');
    expect(p.records.map((r) => [r.header, r.seq])).toEqual([['seq1', 'ACGU-GG'], ['seq2', 'ACGUAGG']]);
    expect(p.issues.find((i) => i.code === 'STOCKHOLM_MARKUP')?.message).toBe(
      'Markup is not read into the case: 1 #=GF (about the alignment), 1 #=GC (about the columns). The case keeps the file as it was written, markup included, and “Export original copy” gives it back unchanged.');
    expect(p.alignments).toBeUndefined();
  });
  it('names each kind of markup line, and a plain comment, in the note', () => {
    const t = '# STOCKHOLM 1.0\n#=GF ID x\n#=GF AC PF1\n#=GS a DE one\n#=GS b DE two\n#=GR a SS ..\n#=GC RF xx\n# a comment\na AC\nb AC\n//\n';
    const m = parse(t).issues.find((i) => i.code === 'STOCKHOLM_MARKUP')?.message ?? '';
    expect(m).toContain('2 #=GF (about the alignment), 2 #=GS (about a sequence), 1 #=GR (about the residues of a sequence), 1 #=GC (about the columns), 1 other # line.');
  });
  it('reads “.” and “-” as gaps, both as “-”, and says how many dots it read', () => {
    const p = parse('# STOCKHOLM 1.0\na  AC.GT-A\nb  AC-GT.A\n//\n');
    expect(p.records.map((r) => r.seq)).toEqual(['AC-GT-A', 'AC-GT-A']);
    expect(p.issues.find((i) => i.code === 'STOCKHOLM_GAP')?.message).toMatch(/^2 gap symbol\(s\) written “\.” in this format were read as “-”\./);
    expect(parse('# STOCKHOLM 1.0\na  AC-GT\nb  ACGGT\n//\n').issues.some((i) => i.code === 'STOCKHOLM_GAP')).toBe(false);
  });
  const two = '# STOCKHOLM 1.0\n#=GF ID first\n#=GF AC PF00001\n#=GF DE the first one\na  ACGT\nb  AC-T\n//\n# STOCKHOLM 1.0\n#=GF ID second\nc  GGGGGG\nd  GG.GGG\n//\n';
  it('a file with several alignments lists them all and opens the one asked for, the first when none is', () => {
    const first = parse(two);
    expect(first.records.map((r) => [r.header, r.seq])).toEqual([['a', 'ACGT'], ['b', 'AC-T']]);
    expect(first.alignment).toBe(1);
    expect(first.alignments).toEqual([
      { index: 1, id: 'first', accession: 'PF00001', description: 'the first one', sequences: 2, columns: 4, line: 1, problem: null },
      { index: 2, id: 'second', accession: null, description: null, sequences: 2, columns: 6, line: 8, problem: null },
    ]);
    const note = first.issues.find((i) => i.code === 'STOCKHOLM_SEVERAL');
    expect(note?.message).toBe('This file holds 2 alignments (“first”, “second”). Alignment 1 is shown; each alignment of a file opens as its own case.');
    const second = parseFasta(Buffer.from(two), undefined, { alignment: 2 });
    expect(second.records.map((r) => [r.header, r.seq])).toEqual([['c', 'GGGGGG'], ['d', 'GG-GGG']]);
    expect(second.alignment).toBe(2);
    // a number outside the list is the nearest alignment, never an error that hides the file
    expect(parseFasta(Buffer.from(two), undefined, { alignment: 9 }).alignment).toBe(2);
  });
  it('an alignment that cannot be read is listed with its problem and refused when chosen; the others still open', () => {
    const bad = two.replace('d  GG.GGG', 'd  GG.G');
    const p = parse(bad);
    expect(errors(p)).toEqual([]);
    expect(p.alignments?.[1]).toMatchObject({ index: 2, sequences: 2, columns: 6, problem: '“d” has 4 columns but “c” has 6.' });
    const chosen = parseFasta(Buffer.from(bad), undefined, { alignment: 2 });
    expect(errors(chosen).map((i) => i.message)).toEqual(['“d” has 4 columns but “c” has 6.']);
    expect(chosen.records).toEqual([]);
  });
  it('refuses text after the end of an alignment that does not start another, and a file without the closing //', () => {
    expect(errors(parse(sth + 'stray text\n'))[0]?.code).toBe('STOCKHOLM_TRAILING');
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
      // Biopython reads a Stockholm gap dot as '-', as this reader does: the rows are compared as they come.
      const ids = sha(p.records.map((r) => r.header).join('\n')), seqs = sha(p.records.map((r) => r.seq).join('\n'));
      // Equal to what Biopython read in at least one of the formats it accepted for this file.
      expect(accepted.some((r) => r.ids === ids && r.seqs === seqs && r.records === p.records.length && r.columns === p.records[0]!.seq.length), `${p.format}: ${p.records.length} x ${p.records[0]?.seq.length}`).toBe(true);
    });
  }
});
