/** Writing Clustal and PHYLIP: exact bytes for a small case, name rules, round trip through this program's reader, and Biopython as the independent reader. */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AlignmentExportError, exportNames, parseFasta, serializeClustal, serializePhylip, serializeStockholm } from '../src/index';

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
  it('read back by this program exactly (names, rows, order)', () => {
    for (const c of cases) for (const f of [serializeClustal, serializePhylip]) {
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
        for (const [f, ext, fmt] of [[serializeClustal, 'aln', 'clustal'], [serializePhylip, 'phy', 'phylip-relaxed']] as const) {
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

describe('Stockholm writer', () => {
  const rnd = (seed: number) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 12; };
  const cases = [0, 1, 2, 3, 4].map((k) => {
    const r = rnd(300 + k);
    const n = 1 + (r() % 8), w = [1, 7, 60, 133, 501][k] as number;
    const rows = Array.from({ length: n }, () => Array.from({ length: w }, () => ('ACGTUacgtN*-'[r() % 12]) as string).join(''));
    return { names: Array.from({ length: n }, (_, i) => `seq_${i + 1}_${'z'.repeat(r() % 30)}`), rows };
  });
  it('writes the documented layout: header, one line per sequence, //, nothing else', () => {
    expect(serializeStockholm(['a', 'bb'], ['ACGT-A', 'ACGTTA']).toString()).toBe('# STOCKHOLM 1.0\n\na   ACGT-A\nbb  ACGTTA\n//\n');
    expect(() => serializeStockholm(['a', 'b'], ['AC', 'ACG'])).toThrow(/different lengths/);
    expect(() => serializeStockholm([], [])).toThrow(/nothing to write/);
  });
  it('refuses names that Stockholm would read as markup or as the end of the alignment', () => {
    expect(() => exportNames(['#=GF x'], 'first-word', 'stockholm')).toThrow(AlignmentExportError);
    expect(() => exportNames(['#seq'], 'whole', 'stockholm')).toThrow(/comment or as the end/);
    expect(() => exportNames(['//'], 'whole', 'stockholm')).toThrow(/comment or as the end/);
    expect(() => exportNames(['has space'], 'whole', 'stockholm')).toThrow(/contains a space/);
    expect(exportNames(['x y', 'z w'], 'first-word', 'stockholm')).toEqual({ names: ['x', 'z'], shortened: 2, longest: 1 });
    expect(exportNames(['a#b', 'c//d', 'w*01:01'], 'whole', 'stockholm').names).toEqual(['a#b', 'c//d', 'w*01:01']);
  });
  it('is read back by this program exactly, with no ignored-line note', () => {
    for (const c of cases) {
      const p = parseFasta(serializeStockholm(c.names, c.rows));
      expect(p.format).toBe('stockholm');
      expect(p.issues.filter((i) => i.severity !== 'info'), JSON.stringify(c)).toEqual([]);
      expect(p.records.map((r) => r.header)).toEqual(c.names);
      expect(p.records.map((r) => r.seq)).toEqual(c.rows);
    }
  });
  const hasBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;
  it.skipIf(!hasBio)('is read by Biopython StockholmIO to the same names and rows', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ss-sto-'));
    try {
      const code = 'import sys,json\nfrom Bio import AlignIO\na=AlignIO.read(sys.argv[1],"stockholm")\nprint(json.dumps([[r.id for r in a],[str(r.seq) for r in a]]))';
      cases.forEach((c, k) => {
        const path = join(dir, `c${k}.sto`);
        writeFileSync(path, serializeStockholm(c.names, c.rows));
        const r = spawnSync('python3', ['-I', '-c', code, path], { encoding: 'utf8' });
        expect(r.status, r.stderr).toBe(0);
        const [ids, seqs] = JSON.parse(r.stdout) as [string[], string[]];
        expect(hex(ids.join('\n')), `case ${k} names`).toBe(hex(c.names.join('\n')));
        expect(hex(seqs.join('\n')), `case ${k} rows`).toBe(hex(c.rows.join('\n')));
      });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
