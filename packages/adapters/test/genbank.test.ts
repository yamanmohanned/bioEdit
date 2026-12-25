/**
 * GenBank reader. Hand-checked cases for the format rules, and a comparison with Biopython 1.89 SeqIO on its GenBank test
 * files (set SEQSTUDIO_GENBANK_DIR to the Tests folder of the Biopython source distribution; oracle/genbank_oracle.json holds
 * what Biopython produced).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseGenbank, parseLocation } from '../src/index';

const dir = process.env['SEQSTUDIO_GENBANK_DIR'];
const oracleFile = join(dirname(fileURLToPath(import.meta.url)), 'oracle', 'genbank_oracle.json');
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

interface OFeature { type: string; parts: [number, number, number | null][] | null; op: string | null }
interface ORecord { id: string; name: string; description: string; length: number; seqUpper: string | null; molecule: string | null; topology: string | null; features: OFeature[] }
interface OEntry { sha256: string; ok: boolean; why?: string; records?: ORecord[] }

describe.skipIf(!dir || !existsSync(oracleFile))('GenBank reader on Biopython test files against the Biopython oracle', () => {
  const oracle = JSON.parse(readFileSync(oracleFile, 'utf8')) as { files: Record<string, OEntry> };
  for (const [name, exp] of Object.entries(oracle.files)) {
    it(`${name}`, () => {
      const raw = readFileSync(join(dir as string, 'GenBank', name));
      expect(createHash('sha256').update(raw).digest('hex'), 'the file is the one the oracle read').toBe(exp.sha256);
      const got = parseGenbank(raw.toString('utf8'));
      const errors = got.issues.filter((i) => i.severity === 'error');
      if (!exp.ok || exp.records!.some((r) => r.seqUpper === null)) {
        // Biopython has no sequence (or cannot read the file): this reader must not invent one.
        if (!exp.ok) return;
        expect(errors.length, `${name} has no sequence in Biopython`).toBeGreaterThan(0);
        return;
      }
      expect(errors, JSON.stringify(errors)).toEqual([]);
      expect(got.records.length).toBe(exp.records!.length);
      got.records.forEach((r, i) => {
        const o = exp.records![i] as ORecord;
        expect(r.id, 'id').toBe(o.id);
        expect(r.locus, 'locus').toBe(o.name);
        expect(r.description, 'description').toBe(o.description);
        expect(r.seq.length, 'length').toBe(o.length);
        expect(sha(r.seq.toUpperCase()), 'sequence').toBe(o.seqUpper);
        expect(r.features.length, 'feature count').toBe(o.features.length);
        r.features.forEach((f, k) => {
          const of = o.features[k] as OFeature;
          expect(f.key, `feature ${k} type`).toBe(of.type);
          if (f.parsed.ok && of.parts) {
            expect(f.parsed.parts.length, `feature ${k} (${f.key} ${f.location}) parts`).toBe(of.parts.length);
            const exact = f.parsed.parts.every((p) => !p.fuzzy && !p.betweenBases);
            if (exact) f.parsed.parts.forEach((p, j) => {
              const op = of.parts![j] as [number, number, number | null];
              expect([p.start - 1, p.end, p.strand], `feature ${k} (${f.key} ${f.location}) part ${j}`).toEqual([op[0], op[1], op[2] ?? p.strand]);
            });
          }
        });
      });
    });
  }

  it('reads all but the known unreadable locations, and says which it cannot read', () => {
    const allowed = new Map([
      ['addgene-plasmid-11664-sequence-180430.gbk', 1], // a range that starts after its end in a linear record (Biopython also has no parts for it)
      ['negative_location.gb', 1], // a negative position
      ['one_of.gb', 2], // one-of(a,b) positions: not supported here, read by Biopython
      ['qualifier_escaping_read.gb', 1], // a location past the end of a 182-symbol record (Biopython does not check)
    ]);
    let compared = 0;
    for (const [name, exp] of Object.entries(oracle.files)) {
      if (!exp.ok || exp.records!.some((r) => r.seqUpper === null)) continue;
      const got = parseGenbank(readFileSync(join(dir as string, 'GenBank', name), 'utf8'));
      const bad = got.records.flatMap((r) => r.features).filter((f) => !f.parsed.ok).length;
      expect(bad, name).toBe(allowed.get(name) ?? 0);
      expect(got.issues.filter((i) => i.code === 'GBK_LOCATION').length, name).toBe(bad);
      compared += got.records.reduce((n, r) => n + r.features.filter((f) => f.parsed.ok && f.parsed.parts.every((p) => !p.fuzzy && !p.betweenBases)).length, 0);
    }
    expect(compared).toBeGreaterThan(550); // exact locations compared part by part with Biopython above
  });
});

describe('GenBank reader on hand-written records', () => {
  const rec = (over: { locus?: string; origin?: string; features?: string; tail?: string } = {}) =>
    `${over.locus ?? 'LOCUS       TEST1                    20 bp    DNA     linear   SYN 01-JAN-2000'}\nDEFINITION  A test record, long enough to\n            wrap onto a second line.\nACCESSION   X00001\nVERSION     X00001.2\n${over.features ?? ''}${over.origin ?? 'ORIGIN\n        1 acgtacgtac gtacgtacgt\n'}//\n${over.tail ?? ''}`;

  it('reads the sequence as written (case kept), the identifier from VERSION and the wrapped definition', () => {
    const g = parseGenbank(rec());
    expect(g.issues).toEqual([]);
    expect(g.records[0]).toMatchObject({ id: 'X00001.2', locus: 'TEST1', accession: 'X00001', version: 'X00001.2', description: 'A test record, long enough to wrap onto a second line', seq: 'acgtacgtacgtacgtacgt', declaredLength: 20, unit: 'bp', moleculeType: 'DNA', topology: 'linear', division: 'SYN', date: '01-JAN-2000' });
  });
  it('refuses a sequence whose length differs from LOCUS, and records with no sequence or a CONTIG', () => {
    expect(parseGenbank(rec({ origin: 'ORIGIN\n        1 acgtacgtac gtacgtacg\n' })).issues.find((i) => i.code === 'GBK_LENGTH')?.message).toMatch(/declares 20 bp.*has 19/);
    expect(parseGenbank(rec({ origin: 'ORIGIN\n' })).issues.find((i) => i.code === 'GBK_NO_SEQUENCE')).toBeDefined();
    expect(parseGenbank(rec({ origin: 'CONTIG      join(AB000001.1:1..20)\n' })).issues.find((i) => i.code === 'GBK_NO_SEQUENCE')?.message).toMatch(/CONTIG/);
    expect(parseGenbank(rec({ origin: 'ORIGIN\n        1 acgtacgtac gtacgt-cgt\n' })).issues.find((i) => i.code === 'GBK_SEQUENCE')).toBeDefined();
    expect(parseGenbank(rec({ origin: 'ORIGIN\n        1 acgtacgtac gtac1cgtac\n' })).issues.find((i) => i.code === 'GBK_SEQUENCE')).toBeDefined();
  });
  it('warns about wrong running numbers and a missing terminator, but keeps the sequence', () => {
    const g = parseGenbank(rec({ origin: 'ORIGIN\n        5 acgtacgtac gtacgtacgt\n' }));
    expect(g.records[0]?.seq).toBe('acgtacgtacgtacgtacgt');
    expect(g.issues.map((i) => i.code)).toEqual(['GBK_NUMBERING']);
    const g2 = parseGenbank(rec().replace('//\n', ''));
    expect(g2.issues.map((i) => i.code)).toEqual(['GBK_NO_TERMINATOR']);
  });
  it('reads several records from one file and stops with a reason when a record is damaged', () => {
    const g = parseGenbank(rec() + rec({ locus: 'LOCUS       TEST2                    20 bp    DNA     circular SYN 01-JAN-2000' }).replaceAll('X00001', 'X00002'));
    expect(g.records.map((r) => [r.id, r.topology])).toEqual([['X00001.2', 'linear'], ['X00002.2', 'circular']]);
    const bad = parseGenbank(rec() + 'this is not a record\n');
    expect(bad.issues.some((i) => i.severity === 'error' && i.code === 'GBK_FORMAT')).toBe(true);
  });
  it('reads features, qualifiers (quoted, multi-line, escaped quotes, flags) and reports what is unreadable', () => {
    const ft = 'FEATURES             Location/Qualifiers\n' +
      '     source          1..20\n                     /organism="Homo sapiens"\n                     /mol_type="genomic DNA"\n' +
      '     CDS             join(1..5,\n                     8..12)\n                     /note="a ""quoted"" word\n                     continues here"\n                     /pseudo\n                     /codon_start=1\n' +
      '     gene            complement(3..40)\n';
    const g = parseGenbank(rec({ features: ft }));
    const f = g.records[0]!.features;
    expect(f.map((x) => x.key)).toEqual(['source', 'CDS', 'gene']);
    expect(f[1]?.qualifiers).toEqual([{ name: 'note', value: 'a "quoted" word continues here' }, { name: 'pseudo', value: null }, { name: 'codon_start', value: '1' }]);
    expect(f[1]?.parsed).toMatchObject({ ok: true, operator: 'join' });
    expect(g.issues.filter((i) => i.code === 'GBK_LOCATION').map((i) => i.line)).toHaveLength(1); // 3..40 is outside a 20-symbol record
    expect(g.records[0]?.seq).toHaveLength(20);
  });
});

describe('GenBank locations', () => {
  const ok = (t: string, len: number | null = 100, topo: 'linear' | 'circular' | null = 'linear') => { const l = parseLocation(t, len, topo); if (!l.ok) throw new Error(`${t}: ${l.reason}`); return l; };
  const flat = (t: string, len?: number | null, topo?: 'linear' | 'circular' | null) => ok(t, len, topo).parts.map((p) => [p.start, p.end, p.strand]);
  it('reads ranges, single bases and strands', () => {
    expect(flat('10..20')).toEqual([[10, 20, 1]]);
    expect(flat('7')).toEqual([[7, 7, 1]]);
    expect(flat('complement(10..20)')).toEqual([[10, 20, -1]]);
  });
  it('reads joins in the order written, and reverses a complemented join', () => {
    expect(flat('join(1..5,10..20)')).toEqual([[1, 5, 1], [10, 20, 1]]);
    expect(flat('complement(join(1..5,10..20))')).toEqual([[10, 20, -1], [1, 5, -1]]);
    expect(flat('join(complement(30..40),1..5)')).toEqual([[30, 40, -1], [1, 5, 1]]);
    expect(ok('join(1..5,10..20)').operator).toBe('join');
    expect(ok('order(1..5,10..20)').operator).toBe('order');
    expect(ok('complement(join(1..5,10..20))').strand).toBe(-1);
    expect(ok('join(1..5,complement(10..20))').strand).toBe(0);
  });
  it('marks partial and fuzzy ends, between-bases sites and remote references', () => {
    const a = ok('<1..>20');
    expect(a.parts[0]).toMatchObject({ start: 1, end: 20, startPartial: true, endPartial: true });
    expect(ok('(3.8)..20').parts[0]).toMatchObject({ start: 3, fuzzy: true });
    expect(ok('5^6').parts[0]).toMatchObject({ betweenBases: true });
    expect(ok('J00194.1:100..202').parts[0]).toMatchObject({ remote: 'J00194.1', start: 100 });
    expect(parseLocation('5^9', 100).ok).toBe(false); // not neighbouring bases
  });
  it('treats a range that starts after its end as two parts across the origin, only in a circular record', () => {
    expect(flat('90..10', 100, 'circular')).toEqual([[90, 100, 1], [1, 10, 1]]);
    expect(flat('complement(90..10)', 100, 'circular')).toEqual([[1, 10, -1], [90, 100, -1]]);
    expect(parseLocation('90..10', 100, 'linear').ok).toBe(false);
  });
  it('refuses what it cannot read, with a reason, and checks positions against the length', () => {
    for (const t of ['', '1..', '..5', 'join(1..5', 'complement(1..5', '1..5)', 'foo', '1..5,7..9', 'gap(10)', 'one-of(1,2)..5', '0..5', '1.5.7']) expect(parseLocation(t, 100).ok, t).toBe(false);
    const out = parseLocation('90..120', 100);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toMatch(/outside the sequence/);
    expect(parseLocation('90..120', null).ok).toBe(true);
  });
});
