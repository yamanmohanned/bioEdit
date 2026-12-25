/** Writing Clustal, PHYLIP, Stockholm and MSF: exact bytes for a small case, name rules, round trip through this program's reader, and Biopython as the independent reader. */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AlignmentExportError, exportNames, gcgChecksum, parseFasta, serializeClustal, serializeMsf, serializePhylip, serializeStockholm } from '../src/index';

const hex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

describe('Clustal and PHYLIP writers', () => {
  it('write exactly the documented layout for a small alignment', () => {
    expect(serializeClustal(['a', 'bb'], ['ACGT-A', 'ACGTTA']).toString()).toBe(
      'CLUSTAL W multiple sequence alignment (written by Sequence Studio)\n\n\n' +
      'a       ACGT-A\nbb      ACGTTA\n' + ' '.repeat(14) + '\n\n');
    expect(serializePhylip(['a', 'bb'], ['ACGT-AACGTAC', 'ACGTTAACGTAC']).toString()).toBe(' 2 12\na           ACGT-AACGT AC\nbb          ACGTTAACGT AC\n');
  });
  it('refuse names the formats cannot hold, and never shorten silently', () => {
    expect(() => exportNames(['has space'], 'whole', 'clustal')).toThrow(AlignmentExportError);
    expect(exportNames(['ASV01; Kath', 'ASV02; Other'], 'first-word', 'clustal')).toEqual({ names: ['ASV01;', 'ASV02;'], shortened: 2, longest: 6 });
    expect(() => exportNames(['x one', 'x two'], 'first-word', 'phylip')).toThrow(/both be named/);
    expect(() => exportNames(['a(b)'], 'whole', 'phylip')).toThrow(/cannot read/);
    expect(exportNames(['a(b)'], 'whole', 'clustal').names).toEqual(['a(b)']);
    expect(() => serializeClustal(['a', 'b'], ['AC', 'ACG'])).toThrow(/different lengths/);
  });
  const rnd = (seed: number) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 12; };
  const cases = [0, 1, 2, 3, 4, 5].map((k) => {
    const r = rnd(100 + k);
    const n = 2 + (r() % 9), w = [1, 7, 50, 51, 60, 61, 137][k] as number;
    const rows = Array.from({ length: n }, () => Array.from({ length: w }, () => ('ACGT-'[r() % 5]) as string).join('')).map((x) => (x.replace(/-/g, '').length === 0 ? 'A' + x.slice(1) : x));
    const names = Array.from({ length: n }, (_, i) => `seq_${i + 1}_${'x'.repeat(r() % 20)}`);
    return { names, rows };
  });
  const msfN = (names: readonly string[], rows: readonly string[]) => serializeMsf(names, rows, 'N');
  it('read back by this program exactly (names, rows, order)', () => {
    for (const c of cases) for (const f of [serializeClustal, serializePhylip, serializeStockholm, msfN]) {
      const p = parseFasta(f(c.names, c.rows));
      expect(p.issues.filter((i) => i.severity === 'error'), JSON.stringify(c)).toEqual([]);
      expect(p.records.map((r) => r.header)).toEqual(c.names);
      expect(p.records.map((r) => r.seq)).toEqual(c.rows);
    }
  });
  const hasBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;
  it.skipIf(!hasBio)('are read by Biopython (AlignIO) to the same names and rows', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ss-aln-'));
    try {
      const code = 'import sys,json\nfrom Bio import AlignIO\na=AlignIO.read(sys.argv[1],sys.argv[2])\nprint(json.dumps([[r.id for r in a],[str(r.seq) for r in a]]))';
      cases.forEach((c, k) => {
        for (const [f, ext, fmt] of [[serializeClustal, 'aln', 'clustal'], [serializePhylip, 'phy', 'phylip-relaxed'], [serializeStockholm, 'sto', 'stockholm'], [msfN, 'msf', 'msf']] as const) {
          const path = join(dir, `c${k}.${ext}`);
          writeFileSync(path, f(c.names, c.rows));
          const r = spawnSync('python3', ['-I', '-c', code, path, fmt], { encoding: 'utf8' });
          expect(r.status, r.stderr).toBe(0);
          const [ids, seqs] = JSON.parse(r.stdout) as [string[], string[]];
          expect(hex(ids.join('\n')), `${fmt} case ${k} names`).toBe(hex(c.names.join('\n')));
          expect(hex(seqs.join('\n')), `${fmt} case ${k} rows`).toBe(hex(c.rows.join('\n')));
        }
      });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('Stockholm and MSF writers', () => {
  it('write exactly the documented layout for a small alignment', () => {
    expect(serializeStockholm(['a', 'bb'], ['ACGT-A', 'ACGTTA']).toString()).toBe('# STOCKHOLM 1.0\n\na   ACGT-A\nbb  ACGTTA\n\n//\n');
    const msf = serializeMsf(['a', 'bb'], ['ACGT-A', 'ACGTTA'], 'N').toString();
    expect(msf.split('\n').slice(0, 9)).toEqual([
      '!!NA_MULTIPLE_ALIGNMENT 1.0', '',
      `   MSF: 6  Type: N  Check: ${(gcgChecksum('ACGT.A') + gcgChecksum('ACGTTA')) % 10000}  ..`, '',
      ` Name: a  Len:     6  Check: ${String(gcgChecksum('ACGT.A')).padStart(5)}  Weight: 1.00`,
      ` Name: bb Len:     6  Check: ${String(gcgChecksum('ACGTTA')).padStart(5)}  Weight: 1.00`,
      '', '//', '',
    ]);
    expect(msf).toContain('a   ACGT.A\n');
    expect(msf).not.toContain('-');
  });
  it('the GCG checksum equals the published example value of Biopython (ACGTACGTACGT -> 5688, case ignored)', () => {
    expect(gcgChecksum('ACGTACGTACGT')).toBe(5688);
    expect(gcgChecksum('acgtACGTacgt')).toBe(5688);
  });
  it('refuse names that would be read as markup', () => {
    expect(() => exportNames(['#x'], 'whole', 'stockholm')).toThrow(/markup/);
    expect(() => exportNames(['//'], 'whole', 'stockholm')).toThrow(/markup/);
    expect(() => exportNames(['!!x'], 'whole', 'msf')).toThrow(/markup/);
    expect(exportNames(['a(b)#'], 'whole', 'stockholm').names).toEqual(['a(b)#']);
    expect(() => exportNames(['has space'], 'whole', 'msf')).toThrow(AlignmentExportError);
  });
  it('the MSF reader refuses a damaged file instead of repairing it', () => {
    const good = serializeMsf(['a', 'b'], ['ACGTAC', 'ACGTTA'], 'N').toString();
    const read = (t: string) => parseFasta(Buffer.from(t));
    expect(read(good).issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(read(good.replace('Len:     6', 'Len:     7')).issues.some((i) => i.severity === 'error' && /Len: 7/.test(i.message))).toBe(true);
    expect(read(good.replace('//\n', '')).issues.some((i) => i.severity === 'error')).toBe(true);
    expect(read(good.replace('b  ACGTTA', 'zz ACGTTA')).issues.some((i) => i.severity === 'error' && /not in the list/.test(i.message))).toBe(true);
    expect(read(good.replace('b  ACGTTA', 'b  ACG')).issues.some((i) => i.severity === 'error')).toBe(true);
    const gapped = read(serializeMsf(['a', 'b'], ['AC-TAC', 'ACGTTA'], 'N').toString());
    expect(gapped.records.map((r) => r.seq)).toEqual(['AC-TAC', 'ACGTTA']);
    expect(gapped.issues.find((i) => i.severity === 'warning')?.message).toMatch(/read as “-”/);
    // a written file passes its own checksums; one edited after writing says so, and is still read as written
    expect(gapped.issues.some((i) => i.code === 'MSF_CHECKSUM')).toBe(false);
    const edited = read(serializeMsf(['a', 'b'], ['AC-TAC', 'ACGTTA'], 'N').toString().replace('a  AC.TAC', 'a  AC.TAG'));
    expect(edited.issues.find((i) => i.code === 'MSF_CHECKSUM')?.message).toMatch(/^1 of 2 sequence\(s\) do not match their “Check:” value \(“a”\)/);
    expect(edited.records.map((r) => r.seq)).toEqual(['AC-TAG', 'ACGTTA']);
    // a zero checksum means the program that wrote the file did not work one out: nothing is said
    const zero = serializeMsf(['a', 'b'], ['AC-TAC', 'ACGTTA'], 'N').toString().replace(/Check:\s+\d+\s+Weight/g, 'Check:     0  Weight');
    expect(read(zero).issues.some((i) => i.code === 'MSF_CHECKSUM')).toBe(false);
  });
  it('a header number that is not the alignment length is refused with the reason, and a header with no "!!" or "PileUp" line is still read as MSF', () => {
    const base = serializeMsf(['a', 'b'], ['ACGTAC', 'ACGTTA'], 'N').toString();
    const bare = base.replace('!!NA_MULTIPLE_ALIGNMENT 1.0\n', '\n').replace('MSF: 6  Type: N  Check', 'MSF: 6  Type: N  Fri May 25 11:28:34 2001  Check');
    expect(parseFasta(Buffer.from(bare)).format).toBe('msf');
    const wrong = parseFasta(Buffer.from(bare.replace('MSF: 6', 'MSF: 2')));
    const e = wrong.issues.find((i) => i.severity === 'error');
    expect(e?.message).toBe('“a” has 6 columns but the header says 2.');
    expect(e?.action).toMatch(/only the number after “MSF:” differs/);
  });
});
