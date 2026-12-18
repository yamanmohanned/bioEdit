/**
 * EMBL reader. Hand-checked cases for the format rules, and a comparison with Biopython 1.89 SeqIO on its EMBL test files
 * (set SEQSTUDIO_EMBL_DIR to the Tests folder of the Biopython source distribution; oracle/embl_oracle.json holds what Biopython produced).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseEmbl } from '../src/index';

const dir = process.env['SEQSTUDIO_EMBL_DIR'];
const oracleFile = join(dirname(fileURLToPath(import.meta.url)), 'oracle', 'embl_oracle.json');
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

interface OFeature { type: string; parts: [number, number, number | null][] | null }
interface ORecord { id: string; name: string; description: string; length: number; seqUpper: string | null; features: OFeature[] }
interface OEntry { sha256: string; ok: boolean; why?: string; records?: ORecord[] }

describe.skipIf(!dir || !existsSync(oracleFile))('EMBL reader on Biopython test files against the Biopython oracle', () => {
  const oracle = JSON.parse(readFileSync(oracleFile, 'utf8')) as { files: Record<string, OEntry> };
  // Deliberate differences, each explained: RepBase gives the accession "." (Biopython keeps the dot as the identifier; here it is
  // "no accession" and the ID-line name is used).
  const differentId = new Map([['RepBase23.02.embl', ['MuDR-N273_OS']]]);
  for (const [name, exp] of Object.entries(oracle.files)) {
    it(name, () => {
      const raw = readFileSync(join(dir as string, 'EMBL', name));
      expect(createHash('sha256').update(raw).digest('hex'), 'the file is the one the oracle read').toBe(exp.sha256);
      const got = parseEmbl(raw.toString('utf8'));
      const errors = got.issues.filter((i) => i.severity === 'error');
      if (!exp.ok) return; // refused by Biopython; not compared
      if (exp.records!.some((r) => r.seqUpper === null)) {
        expect(errors.length, `${name} has no sequence in Biopython`).toBeGreaterThan(0);
        return;
      }
      expect(errors, JSON.stringify(errors)).toEqual([]);
      expect(got.records.length).toBe(exp.records!.length);
      got.records.forEach((r, i) => {
        const o = exp.records![i] as ORecord;
        expect(r.id, 'id').toBe(differentId.get(name)?.[i] ?? o.id);
        expect(r.description, 'description').toBe(o.description);
        expect(r.seq.length, 'length').toBe(o.length);
        expect(sha(r.seq.toUpperCase()), 'sequence').toBe(o.seqUpper);
        expect(r.features.length, 'feature count').toBe(o.features.length);
        r.features.forEach((f, k) => {
          const of = o.features[k] as OFeature;
          expect(f.key, `feature ${k} type`).toBe(of.type);
          if (f.parsed.ok && of.parts) {
            expect(f.parsed.parts.length, `feature ${k} (${f.key} ${f.location}) parts`).toBe(of.parts.length);
            if (f.parsed.parts.every((p) => !p.fuzzy && !p.betweenBases)) f.parsed.parts.forEach((p, j) => {
              const op = of.parts![j] as [number, number, number | null];
              expect([p.start - 1, p.end, p.strand], `feature ${k} (${f.key} ${f.location}) part ${j}`).toEqual([op[0], op[1], op[2] ?? p.strand]);
            });
          }
        });
      });
    });
  }
});

describe('EMBL reader on hand-written records', () => {
  const rec = (over: { id?: string; sq?: string; ft?: string; extra?: string } = {}) =>
    `${over.id ?? 'ID   X00001; SV 2; linear; genomic DNA; STD; SYN; 20 BP.'}\nXX\nAC   X00001; Y00002;\nXX\nDE   A test record, long enough to\nDE   wrap onto a second line.\nXX\nKW   test.\nXX\nOS   Homo sapiens\nXX\n${over.ft ?? ''}${over.extra ?? ''}${over.sq ?? 'SQ   Sequence 20 BP; 5 A; 5 C; 5 G; 5 T; 0 other;\n     acgtacgtac gtacgtacgt                                              20\n'}//\n`;

  it('reads the sequence as written (case kept), the identifier from the ID version, and the wrapped description', () => {
    const g = parseEmbl(rec());
    expect(g.issues).toEqual([]);
    expect(g.records[0]).toMatchObject({ id: 'X00001.2', locus: 'X00001', accession: 'X00001', version: 'X00001.2', description: 'A test record, long enough to wrap onto a second line.', seq: 'acgtacgtacgtacgtacgt', declaredLength: 20, unit: 'bp', moleculeType: 'genomic DNA', topology: 'linear', division: 'SYN', organism: 'Homo sapiens' });
    expect(g.records[0]?.otherSections).toEqual(['KW', 'OS']);
  });
  it('reads the old layout (separate SV line, no version in the ID) and uses the accession when there is no version', () => {
    expect(parseEmbl(rec({ id: 'ID   X00001   standard; DNA; SYN; 20 BP.' })).records[0]).toMatchObject({ id: 'X00001', version: null });
    expect(parseEmbl(rec({ id: 'ID   X00001   standard; DNA; SYN; 20 BP.', extra: 'SV   X00001.7\nXX\n' })).records[0]).toMatchObject({ id: 'X00001.7' });
  });
  it('refuses a sequence whose length differs from ID or SQ, and records with no sequence or a contig', () => {
    expect(parseEmbl(rec({ sq: 'SQ   Sequence 20 BP;\n     acgtacgtac gtacgtacg                                               19\n' })).issues.find((i) => i.code === 'EMBL_LENGTH')?.message).toMatch(/declares 20 bp.*has 19/);
    expect(parseEmbl(rec({ id: 'ID   X1; SV 1; linear; DNA; STD; SYN; 19 BP.', sq: 'SQ   Sequence 20 BP;\n     acgtacgtac gtacgtacgt                                              20\n' })).issues.some((i) => i.code === 'EMBL_LENGTH')).toBe(true);
    expect(parseEmbl(rec({ sq: '' })).issues.find((i) => i.code === 'EMBL_NO_SEQUENCE')).toBeDefined();
    expect(parseEmbl(rec({ sq: 'CO   join(AB000001.1:1..20)\nXX\n' })).issues.find((i) => i.code === 'EMBL_NO_SEQUENCE')?.message).toMatch(/CO line/);
    expect(parseEmbl(rec({ sq: 'SQ   Sequence 20 BP;\n     acgtacgtac gtacgt-cgt                                              20\n' })).issues.find((i) => i.code === 'EMBL_SEQUENCE')).toBeDefined();
  });
  it('warns about wrong running numbers and a missing terminator, but keeps the sequence', () => {
    const g = parseEmbl(rec({ sq: 'SQ   Sequence 20 BP;\n     acgtacgtac gtacgtacgt                                              25\n' }));
    expect(g.records[0]?.seq).toBe('acgtacgtacgtacgtacgt');
    expect(g.issues.map((i) => i.code)).toEqual(['EMBL_NUMBERING']);
    expect(parseEmbl(rec().replace('//\n', '')).issues.map((i) => i.code)).toEqual(['EMBL_NO_TERMINATOR']);
  });
  it('reads several records and stops with a reason on damage', () => {
    const g = parseEmbl(rec() + rec({ id: 'ID   X00002; SV 1; circular; DNA; STD; SYN; 20 BP.' }).replace('AC   X00001;', 'AC   X00002;'));
    expect(g.records.map((r) => [r.id, r.topology])).toEqual([['X00001.2', 'linear'], ['X00002.1', 'circular']]);
    expect(parseEmbl(rec() + 'this is not a record\n').issues.some((i) => i.severity === 'error' && i.code === 'EMBL_FORMAT')).toBe(true);
  });
  it('reads features with locations and qualifiers, and warns about unreadable ones', () => {
    const ft = 'FH   Key             Location/Qualifiers\nFH\nFT   source          1..20\nFT                   /organism="Homo sapiens"\nFT   CDS             join(1..5,\nFT                   8..12)\nFT                   /note="a ""quoted"" word\nFT                   continues here"\nFT                   /pseudo\nFT   gene            complement(3..40)\nXX\n';
    const g = parseEmbl(rec({ ft }));
    const f = g.records[0]!.features;
    expect(f.map((x) => x.key)).toEqual(['source', 'CDS', 'gene']);
    expect(f[1]?.qualifiers).toEqual([{ name: 'note', value: 'a "quoted" word continues here' }, { name: 'pseudo', value: null }]);
    expect(f[1]?.parsed).toMatchObject({ ok: true, operator: 'join' });
    expect(g.issues.filter((i) => i.code === 'EMBL_LOCATION')).toHaveLength(1);
  });
});
