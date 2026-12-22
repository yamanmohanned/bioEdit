/** GCG MSF: the reader on hand-made files (every refusal), the checksum on files written by other programs, and the writer read back by Biopython. */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gcgChecksum, parseFasta, parseMsf, serializeMsf } from '../src/index';

const parse = (t: string) => parseFasta(Buffer.from(t));
const errors = (p: ReturnType<typeof parse>) => p.issues.filter((i) => i.severity === 'error');
const hex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

// A file in the layout of EMBOSS and GCG, with checksums computed by hand from the definition (see below).
const text = (rows: [string, string][], opts: { type?: string; header?: string; cols?: number } = {}) => {
  const w = opts.cols ?? (rows[0] as [string, string])[1].length;
  const lines = [opts.header ?? '!!NA_MULTIPLE_ALIGNMENT 1.0', '', `   MSF: ${w}  Type: ${opts.type ?? 'N'}  Check: 0  ..`, ''];
  for (const [n, s] of rows) lines.push(` Name: ${n}  Len: ${String(s.length).padStart(5)}  Check: ${String(gcgChecksum(s)).padStart(4)}  Weight:  1.00`);
  lines.push('', '//', '');
  for (let at = 0; at < w; at += 50) {
    lines.push(`   ${at + 1}`);
    for (const [n, s] of rows) lines.push(`${n}  ${(s.slice(at, at + 50).match(/.{1,10}/g) ?? []).join(' ')}`);
    lines.push('');
  }
  return lines.join('\n');
};

describe('GCG checksum', () => {
  it('follows the definition: character code (upper case) times its place in a cycle of 57, modulo 10 000', () => {
    expect(gcgChecksum('')).toBe(0);
    expect(gcgChecksum('A')).toBe(65);
    expect(gcgChecksum('AC')).toBe(65 + 2 * 67);
    expect(gcgChecksum('ac')).toBe(gcgChecksum('AC'));
    expect(gcgChecksum('A.')).toBe(65 + 2 * 46); // gap symbols are counted as written
    // the 58th character starts a new cycle of places
    expect(gcgChecksum('A'.repeat(58))).toBe(([...Array(57).keys()].reduce((a, k) => a + (k + 1) * 65, 0) + 65) % 10000);
  });
});

describe('MSF reader', () => {
  const rows: [string, string][] = [['seq1', 'ACGT.ACGTA' + 'C'.repeat(45)], ['seq_2', '~~GTTACG.A' + 'G'.repeat(45)]];
  it('reads blocks of 50 with a coordinate line, joins them, and reads . and ~ as gaps', () => {
    const p = parse(text(rows));
    expect(p.format).toBe('msf');
    expect(errors(p)).toEqual([]);
    expect(p.records.map((r) => [r.header, r.seq])).toEqual([['seq1', 'ACGT-ACGTA' + 'C'.repeat(45)], ['seq_2', '--GTTACG-A' + 'G'.repeat(45)]]);
    const codes = p.issues.map((i) => i.code);
    expect(codes).toContain('MSF_CHECKSUM_OK');
    expect(p.issues.find((i) => i.code === 'MSF_GAPS')?.message).toMatch(/^4 gap symbols/);
  });
  it('reads a file without coordinate lines, a PileUp first line, free text, CompCheck and the T-COFFEE “oo” after names', () => {
    const t = text(rows).replace('!!NA_MULTIPLE_ALIGNMENT 1.0', 'PileUp\n\nFree text about this file.').replace(/^ +\d+$/gm, '').replace('Check: 0  ..', 'CompCheck: 0  ..').replace(/Name: seq1/, 'Name: seq1 oo');
    const p = parse(t.replace(/\n\n\n+/g, '\n\n'));
    expect(errors(p), JSON.stringify(errors(p))).toEqual([]);
    expect(p.records.map((r) => r.header)).toEqual(['seq1', 'seq_2']);
  });
  it('keeps case and reads a protein alignment, a column count of a single block and a coordinate line with two numbers', () => {
    const p = parse(['!!AA_MULTIPLE_ALIGNMENT 1.0', '', '   MSF: 12  Type: P  Check: 0  ..', '',
      ` Name: p1  Len:    12  Check: ${gcgChecksum('MkvLA.*WYQrS')}  Weight:  1.00`, ` Name: p2  Len:    12  Check: 0  Weight:  2.50`, '', '//', '',
      '          1        12', 'p1  MkvLA.*WYQ rS', 'p2  MKVLAAAWYQ RS', ''].join('\n'));
    expect(errors(p), JSON.stringify(errors(p))).toEqual([]);
    expect(p.records.map((r) => r.seq)).toEqual(['MkvLA-*WYQrS', 'MKVLAAAWYQRS']);
    expect(p.issues.map((i) => i.code)).toEqual(expect.arrayContaining(['MSF_CHECKSUM_OK', 'MSF_WEIGHTS']));
  });
  it('warns, without refusing, when a checksum does not match; a checksum of 0 is not checked', () => {
    const p = parse(text(rows).replace(/Check: *\d+ {2}Weight/, 'Check: 1234  Weight'));
    expect(errors(p)).toEqual([]);
    expect(p.issues.find((i) => i.code === 'MSF_CHECKSUM')?.message).toMatch(/^1 of 2 sequence checksums/);
    const none = parse(text(rows).replace(/Check: *\d+ {2}Weight/g, 'Check:    0  Weight'));
    expect(none.issues.some((i) => i.code === 'MSF_CHECKSUM_NONE')).toBe(true);
  });
  it('accepts the “~ written as .” spelling of the checksum (the text is compared both ways)', () => {
    const r: [string, string][] = [['a', '~~ACGT'], ['b', 'AAACGT']];
    const t = text(r).replace(/Check: *\d+ {2}Weight/, `Check: ${String(gcgChecksum('..ACGT')).padStart(4)}  Weight`);
    expect(parse(t).issues.some((i) => i.code === 'MSF_CHECKSUM')).toBe(false);
  });
  it('refuses with a line number: wrong first line, no MSF line, a header that disagrees, a bad Name line, no //', () => {
    expect(parseMsf(['ACGT', '']).issues[0]?.message).toMatch(/first line should be/);
    expect(parseMsf(['']).issues[0]?.message).toMatch(/empty/);
    const bad = (t: string) => errors(parse(t))[0];
    expect(bad(text(rows).replace(/ *MSF:.*\.\.\n/, '\n'))?.message).toMatch(/no “MSF:/);
    expect(bad(text(rows).replace('Type: N', 'Type: X'))?.message).toMatch(/header line should read/);
    expect(bad(text(rows).replace('MSF: 55', 'MSF: 60'))?.message).toMatch(/header says 60 columns/);
    expect(bad(text(rows).replace(' Name: seq1', ' Nome: seq1'))?.line).toBe(5);
    expect(bad(text(rows).replace('\n//\n', '\n'))?.message).toMatch(/does not end with “\/\/”/);
  });
  it('refuses with a line number: a Len that disagrees, a block of the wrong size, the wrong name or order, a name without a sequence', () => {
    const bad = (t: string) => errors(parse(t))[0];
    expect(bad(text(rows).replace(/Len: +55/, 'Len:    54'))?.message).toMatch(/header says 55 columns but the longest sequence is listed with 54|Len: 54/);
    expect(bad(text(rows).replace(/^seq_2 .*\n/m, ''))?.message).toMatch(/has column numbers and 1 sequence line; 2 \(one per sequence\) are expected/);
    expect(bad(text(rows).replace(/^seq_2 .*$/m, 'seq_2  ACGT\nseq_2  ACGT'))?.message).toMatch(/has 4 lines; 2 \(one per sequence\) or 3 \(with column numbers\) are expected/);
    expect(bad(text(rows).replace(/^ +1\n.*\n.*\n/m, 'seq1  ACGT\n'))?.message).toMatch(/has 1 line; 2 \(one per sequence\)/);
    expect(bad(text(rows).replace(/^seq1 /m, 'seqX '))?.message).toMatch(/should hold the sequence “seq1”/);
    expect(bad(text(rows).replace(/^seq1 {2}.*$/m, 'seq1'))?.message).toMatch(/has a name but no sequence/);
    expect(bad(text(rows).replace(/^ +1$/m, '  one'))?.message).toMatch(/column numbers/);
    const swapped = text(rows).split('\n');
    const a = swapped.findIndex((l) => l.startsWith('seq1 ')), b = swapped.findIndex((l) => l.startsWith('seq_2 '));
    [swapped[a], swapped[b]] = [swapped[b] as string, swapped[a] as string];
    expect(bad(swapped.join('\n'))?.message).toMatch(/should hold the sequence “seq1”/);
  });
  it('does not pad: rows shorter than the header are returned as written (the import check names the difference)', () => {
    const r: [string, string][] = [['long', 'ACGTACGT'], ['short', 'ACGT']];
    const p = parse(text(r, { cols: 8 }));
    expect(errors(p)).toEqual([]);
    expect(p.records.map((x) => x.seq.length)).toEqual([8, 4]);
  });
  it('keeps two sequences with one name as two records and says so', () => {
    const p = parse(text([['dup', 'ACGT'], ['dup', 'ACGA']]));
    expect(p.records.map((r) => r.header)).toEqual(['dup', 'dup']);
    expect(p.issues.some((i) => i.code === 'DUPLICATE_HEADERS')).toBe(true);
  });
});

describe('MSF writer', () => {
  it('writes the documented layout for a small alignment', () => {
    const got = serializeMsf(['a', 'bb'], ['ACGT-A', 'ACGTTA'], 'N').toString();
    expect(got).toBe([
      '!!NA_MULTIPLE_ALIGNMENT 1.0', '', '   MSF: 6  Type: N  Check: 0  ..', '',
      ` Name: a   Len:     6  Check: ${String(gcgChecksum('ACGT.A')).padStart(4)}  Weight:  1.00`,
      ` Name: bb  Len:     6  Check: ${String(gcgChecksum('ACGTTA')).padStart(4)}  Weight:  1.00`,
      '', '//', '',
      '    1    6', 'a   ACGT.A', 'bb  ACGTTA', ''].join('\n'));
  });
  it('writes . for every gap, 50 columns per block in groups of ten, and the numbers of the first and last column of each block', () => {
    const row = ('ACGT-ACGTA' + '-'.repeat(5) + 'T'.repeat(40)).repeat(3).slice(0, 120);
    const got = serializeMsf(['x', 'y'], [row, row.replace(/-/g, 'A')], 'P').toString();
    expect(got.split('\n')[0]).toBe('!!AA_MULTIPLE_ALIGNMENT 1.0');
    expect(got).toContain('MSF: 120  Type: P');
    const lines = got.split('\n');
    const rulers = lines.filter((l) => /^ +\d+( +\d+)?$/.test(l));
    expect(rulers.map((l) => l.trim().split(/ +/).join(' '))).toEqual(['1 50', '51 100', '101 120']);
    expect(lines.find((l) => l.startsWith('x  '))).toBe('x  ACGT.ACGTA .....TTTTT TTTTTTTTTT TTTTTTTTTT TTTTTTTTTT');
    expect(got).not.toMatch(/-/);
    // a block of ten columns
    expect(serializeMsf(['x'], ['A'.repeat(10)], 'N').toString()).toContain('\n   1       10\n');
  });
  it('refuses nothing to write', () => {
    expect(() => serializeMsf([], [], 'N')).toThrow(/nothing to write/);
  });
  const rnd = (seed: number) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 12; };
  const cases = [0, 1, 2, 3, 4, 5, 6].map((k) => {
    const r = rnd(900 + k);
    const n = 1 + (r() % 8), w = [1, 9, 10, 50, 51, 137, 400][k] as number;
    const protein = k % 2 === 1;
    const alphabet = protein ? 'ACDEFGHIKLMNPQRSTVWY*Xacde' : 'ACGTRYNacgt';
    const rows = Array.from({ length: n }, () => Array.from({ length: w }, () => (r() % 4 === 0 ? '-' : alphabet[r() % alphabet.length]) as string).join(''));
    const names = Array.from({ length: n }, (_, i) => `s${i + 1}_${'q'.repeat(r() % 25)}`);
    return { names, rows, type: protein ? 'P' as const : 'N' as const };
  });
  it('is read back by this program exactly (names, rows with - for gaps, order, every checksum)', () => {
    for (const c of cases) {
      const p = parseFasta(serializeMsf(c.names, c.rows, c.type));
      expect(errors(p), JSON.stringify(c)).toEqual([]);
      expect(p.format).toBe('msf');
      expect(p.records.map((r) => r.header)).toEqual(c.names);
      expect(p.records.map((r) => r.seq)).toEqual(c.rows);
      expect(p.issues.some((i) => i.code === 'MSF_CHECKSUM_OK'), JSON.stringify(p.issues)).toBe(true);
    }
  });
  const hasBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;
  it.skipIf(!hasBio)('is read by Biopython MsfIO to the same names and rows, and its checksums equal Biopython’s gcg() over the text as written', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ss-msf-'));
    try {
      const code = [
        'import sys,json,re',
        'from Bio import AlignIO',
        'from Bio.SeqUtils.CheckSum import gcg',
        'a=AlignIO.read(sys.argv[1],"msf")',
        'raw=open(sys.argv[1]).read()',
        'checks=[int(m.group(2)) for m in re.finditer(r"^ Name: (\\S+)\\s+Len:\\s+\\d+\\s+Check:\\s+(\\d+)", raw, re.M)]',
        'mine=[gcg(str(r.seq).replace("-",".")) for r in a]',
        'print(json.dumps([[r.id for r in a],[str(r.seq) for r in a],checks==mine,len(checks)]))',
      ].join('\n');
      cases.forEach((c, k) => {
        const path = join(dir, `c${k}.msf`);
        writeFileSync(path, serializeMsf(c.names, c.rows, c.type));
        const r = spawnSync('python3', ['-I', '-c', code, path], { encoding: 'utf8' });
        expect(r.status, r.stderr).toBe(0);
        const [ids, seqs, sums, count] = JSON.parse(r.stdout) as [string[], string[], boolean, number];
        expect(hex(ids.join('\n')), `case ${k} names`).toBe(hex(c.names.join('\n')));
        expect(hex(seqs.join('\n')), `case ${k} rows`).toBe(hex(c.rows.join('\n')));
        expect(count).toBe(c.names.length);
        expect(sums, `case ${k} checksums`).toBe(true);
      });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  const real = process.env['SEQSTUDIO_ALIGNMENT_DIR'];
  it.skipIf(!real || !existsSync(join(real, 'msf', 'W_prot.msf')))('reads the checksums of a file written by another program (IMGT/HLA W_prot.msf) as correct, and refuses the file whose header disagrees (DOA_prot.msf)', () => {
    const w = parseFasta(readFileSync(join(real as string, 'msf', 'W_prot.msf')));
    expect(errors(w)).toEqual([]);
    expect(w.issues.find((i) => i.code === 'MSF_CHECKSUM_OK')?.message).toBe('The checksums of all 11 sequences match.');
    const d = parseFasta(readFileSync(join(real as string, 'msf', 'DOA_prot.msf')));
    expect(errors(d)[0]?.message).toMatch(/header says 62 columns but the longest sequence is listed with 250/);
  });
});
