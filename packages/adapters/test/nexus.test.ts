/** NEXUS: hand-checked reads and refusals, the writer's exact bytes, and Biopython as the independent reader of what is written. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nexusToken, parseFasta, parseNexus, serializeNexus } from '../src/index';

const ok = (t: string) => { const p = parseNexus(t); expect(p.issues.filter((i) => i.severity === 'error'), JSON.stringify(p.issues)).toEqual([]); return p; };
const bad = (t: string) => { const p = parseNexus(t); const e = p.issues.filter((i) => i.severity === 'error'); expect(e.length, 'expected a refusal').toBeGreaterThan(0); expect(p.records).toEqual([]); return e[0]!; };

describe('NEXUS reader', () => {
  it('reads an interleaved matrix with comments, quoted names, a doubled quote and chunked sequence', () => {
    const p = ok(`#NEXUS
[a comment [nested] and a ; semicolon]
begin data;
  dimensions ntax=3 nchar=12;
  format datatype=dna missing=? gap=- interleave=yes;
  matrix
    'one two'   ACGT ACGT   [first block]
    'it''s [x]' AC-T ACGT
    plain_name  ACGT AC-T

    'one two'   ACGT
    'it''s [x]' ACGT
    plain_name  ACGT
  ;
end;
`);
    expect(p.records.map((r) => [r.header, r.seq])).toEqual([['one two', 'ACGTACGTACGT'], ["it's [x]", 'AC-TACGTACGT'], ['plain_name', 'ACGTAC-TACGT']]);
    expect(p.datatype).toBe('dna');
  });

  it('matches a name written with underscores to the same name written with spaces, and keeps the underscores in the record name', () => {
    const p = ok('#NEXUS\nbegin data;\ndimensions ntax=2 nchar=4;\nformat datatype=dna interleave=yes;\nmatrix\nA_b AC\n\'x y\' GT\n\'A b\' GT\nx_y AC\n;\nend;\n'.replace("'x y' GT\n'A b' GT\nx_y AC", "'x y' GT\nA_b GT\n'x y' AC"));
    expect(p.records.map((r) => [r.header, r.seq])).toEqual([['A_b', 'ACGT'], ['x y', 'GTAC']]);
  });

  it('reads a sequential matrix whose rows continue on following lines, and follows the taxon list order', () => {
    const p = ok(`#NEXUS
begin taxa; dimensions ntax=2; taxlabels b a; end;
begin characters;
  dimensions nchar=8;
  format datatype=protein gap=- missing=?;
  matrix
    a ACDE
      FGHI
    b KLMN PQRS
  ;
end;`);
    expect(p.records.map((r) => [r.header, r.seq])).toEqual([['b', 'KLMNPQRS'], ['a', 'ACDEFGHI']]);
  });

  it('names what it did not read', () => {
    const p = ok('#NEXUS\nbegin data;\ndimensions ntax=1 nchar=2;\nformat datatype=rna;\ncharstatelabels 1 a, 2 b;\nmatrix\nx AU\n;\nend;\nbegin trees;\ntree t = (x);\nend;\n');
    expect(p.issues.map((i) => i.message).join(' ')).toMatch(/TREES/);
    expect(p.issues.map((i) => i.message).join(' ')).toMatch(/CHARSTATELABELS/);
  });

  const head = '#NEXUS\nbegin data;\n';
  it('refuses what it would have to guess, with the reason and a line', () => {
    expect(bad(head + 'dimensions ntax=2 nchar=4;\nformat datatype=dna matchchar=.;\nmatrix\na ACGT\nb ....\n;\nend;').code).toBe('NEXUS_MATCHCHAR');
    expect(bad(head + 'dimensions ntax=1 nchar=3;\nformat datatype=standard;\nmatrix\na 012\n;\nend;').code).toBe('NEXUS_DATATYPE');
    expect(bad(head + 'dimensions ntax=1 nchar=3;\nformat datatype=continuous;\nmatrix\na 1.0\n;\nend;').code).toBe('NEXUS_DATATYPE');
    expect(bad(head + 'dimensions ntax=1 nchar=5;\nformat datatype=dna;\nmatrix\na ACGT\n;\nend;').message).toMatch(/NCHAR=5.*4 symbols/);
    expect(bad(head + 'dimensions ntax=3 nchar=4;\nformat datatype=dna;\nmatrix\na ACGT\nb ACGT\n;\nend;').message).toMatch(/NTAX=3.*2 rows/);
    const e = bad(head + 'dimensions ntax=2 nchar=4;\nformat datatype=dna;\nmatrix\na ACGT\nb ACG\n;\nend;');
    expect(e.line).toBe(7); // the row that is too short, counted from #NEXUS on line 1
    expect(bad(head + 'dimensions ntax=2 nchar=4;\nformat datatype=dna;\ntaxlabels a c;\nmatrix\na ACGT\nb ACGT\n;\nend;').message).toMatch(/not in the taxon list/);
    expect(bad(head + 'dimensions ntax=2 nchar=4;\nformat datatype=dna;\nmatrix\na ACGT\na ACGT\n;\nend;').message).toMatch(/appears twice/);
    expect(bad(head + 'dimensions ntax=1 nchar=4;\nformat datatype=dna transpose;\nmatrix\na ACGT\n;\nend;').message).toMatch(/transposed/);
    expect(bad('#NEXUS\nbegin trees;\ntree t=(a,b);\nend;\n').code).toBe('NEXUS_NO_MATRIX');
  });

  it('refuses broken structure: an open comment, a missing END, a missing semicolon, an unclosed quote', () => {
    expect(bad(head + 'dimensions ntax=1 nchar=2; [never closed\nmatrix a AC;\nend;').message).toMatch(/comment that starts at line 3/);
    expect(bad(head + 'dimensions ntax=1 nchar=2;\nformat datatype=dna;\nmatrix\na AC\n;\n').message).toMatch(/no END/);
    expect(bad(head + 'dimensions ntax=1 nchar=2;\nformat datatype=dna;\nmatrix\na AC\n;\nend').message).toMatch(/does not end with a semicolon/);
    expect(bad(head + "dimensions ntax=1 nchar=2;\nformat datatype=dna;\nmatrix\n'a AC\n;\nend;").message).toMatch(/quoted/);
  });

  it('is chosen by its first line and opens as a file in the import path', () => {
    const p = parseFasta(Buffer.from('#NEXUS\nbegin data;\ndimensions ntax=2 nchar=3;\nformat datatype=dna gap=-;\nmatrix\na AC-\nb ACG\n;\nend;\n'));
    expect(p.format).toBe('nexus');
    expect(p.records.map((r) => [r.header, r.seq])).toEqual([['a', 'AC-'], ['b', 'ACG']]);
    expect(p.issues.some((i) => i.code === 'ALIGNMENT_FILE' && /NEXUS matrix/.test(i.message))).toBe(true);
  });
});

describe('NEXUS writer', () => {
  it('writes exactly the documented layout', () => {
    expect(serializeNexus(['a', 'b c', "it's", 'x_y'], ['AC-T', 'ACGT', 'A--T', 'ACGT'], 'dna').toString()).toBe(
      "#NEXUS\n\n[Written by Sequence Studio. One matrix; symbols and names exactly as in the case.]\n\nBEGIN DATA;\n  DIMENSIONS NTAX=4 NCHAR=4;\n  FORMAT DATATYPE=DNA MISSING=? GAP=-;\n  MATRIX\n    a        AC-T\n    'b c'    ACGT\n    'it''s'  A--T\n    'x_y'    ACGT\n  ;\nEND;\n");
  });
  it('quotes every name a reader could split, misread or change', () => {
    expect(['plain1', 'a.b'].map(nexusToken)).toEqual(['plain1', 'a.b']);
    expect(['a b', 'a_b', 'a-b', 'a,b', 'a(b)', "a'b", ''].map(nexusToken)).toEqual(["'a b'", "'a_b'", "'a-b'", "'a,b'", "'a(b)'", "'a''b'", "''"]);
  });
  const rnd = (seed: number) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 12; };
  const names = ['seq 1', "it's a [name]", 'ASV_01;x', 'p(q),r', 'plain', 'a=b*c', 'ünï', '1'];
  const cases = [0, 1, 2, 3].map((k) => {
    const r = rnd(7 + k);
    const w = [1, 9, 80, 301][k] as number;
    const rows = names.map(() => { const x = Array.from({ length: w }, () => ('ACGT-'[r() % 5]) as string).join(''); return x.replace(/-/g, '').length === 0 ? 'A' + x.slice(1) : x; });
    return { names, rows };
  });
  it('is read back by this program to exactly the same names and rows', () => {
    for (const c of cases) {
      const p = parseFasta(serializeNexus(c.names, c.rows, 'dna'));
      expect(p.issues.filter((i) => i.severity === 'error'), JSON.stringify(p.issues)).toEqual([]);
      expect(p.records.map((r) => r.header)).toEqual(c.names);
      expect(p.records.map((r) => r.seq)).toEqual(c.rows);
    }
  });
  const hasBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;
  it.skipIf(!hasBio)('is read by Biopython (AlignIO nexus) to the same rows and names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ss-nex-'));
    try {
      const code = 'import sys,json\nfrom Bio import AlignIO\na=AlignIO.read(sys.argv[1],"nexus")\nprint(json.dumps([[r.id for r in a],[str(r.seq) for r in a]]))';
      cases.forEach((c, k) => {
        const path = join(dir, `c${k}.nex`);
        writeFileSync(path, serializeNexus(c.names, c.rows, 'dna'));
        const r = spawnSync('python3', ['-I', '-c', code, path], { encoding: 'utf8' });
        expect(r.status, r.stderr).toBe(0);
        const [ids, seqs] = JSON.parse(r.stdout) as [string[], string[]];
        expect(seqs, `case ${k} rows`).toEqual(c.rows);
        expect(ids, `case ${k} names`).toEqual(c.names);
      });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
