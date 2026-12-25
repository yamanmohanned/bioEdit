import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DomainError, GROUP_SCHEMES, countGroups, findScheme, groupOfSymbol, makeState, possibleResidues, schemesFor, stepGroupRun, symbolsByGroup, type AlphabetKind,
} from '@seqstudio/domain';

interface Oracle {
  tool: string;
  kd: Record<string, number>;
  positive_pKs: Record<string, number>;
  negative_pKs: Record<string, number>;
  ambiguous_dna: Record<string, string>;
  ambiguous_rna: Record<string, string>;
  extended_protein: Record<string, string>;
  groups: Record<string, Record<string, Record<string, string>>>;
  expected: Record<string, Record<string, Record<string, string | null>>>;
  rows: { alphabet: AlphabetKind; row: string; expect: Record<string, { counts: Record<string, number>; unclassified: number; gaps: number }> }[];
}
const oracle = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'oracle/residue_groups_oracle.json'), 'utf8')) as Oracle;

const scheme = (alphabet: AlphabetKind, id: string) => findScheme(alphabet, id) ?? (() => { throw new Error(`no scheme ${id}`); })();
const sorted = (s: string) => [...s].sort().join('');
// The product writes T for thymine and for uracil; Biopython writes U for RNA.
const forRna = (members: string) => members.replace('T', 'U');

describe('residue groups against Biopython 1.89 tables', () => {
  it('the nucleotide groups are the sets behind the IUPAC codes R, Y, S, W, M and K, in DNA and in RNA', () => {
    for (const alphabet of ['dna', 'rna'] as const) {
      for (const [schemeId, groups] of Object.entries(oracle.groups[alphabet] as Record<string, Record<string, string>>)) {
        for (const [groupId, members] of Object.entries(groups)) {
          const mine = scheme(alphabet, schemeId).groups.find((g) => g.id === groupId);
          expect(mine, `${schemeId}/${groupId}`).toBeDefined();
          expect(sorted(alphabet === 'rna' ? forRna((mine as { members: string }).members) : (mine as { members: string }).members), `${alphabet} ${schemeId}/${groupId}`).toBe(sorted(members));
        }
      }
    }
  });

  it('the hydropathy classes follow Kyte-Doolittle (tryptophan is the one named exception) and the charge classes follow the side-chain pKa values', () => {
    const hydropathy = scheme('protein', 'hydropathy');
    for (const aa of 'ACDEFGHIKLMNPQRSTVWY') {
      const kd = oracle.kd[aa] as number;
      const g = groupOfSymbol('protein', hydropathy, aa);
      const expected = aa === 'W' ? 'hydrophobic' : kd <= -3.5 ? 'hydrophilic' : kd > 0 ? 'hydrophobic' : 'neutral';
      expect(g, `${aa} (${kd})`).toBe(expected);
    }
    const charge = scheme('protein', 'charge');
    for (const aa of 'ACDEFGHIKLMNPQRSTVWY') {
      const up = oracle.positive_pKs[aa], down = oracle.negative_pKs[aa];
      const expected = up !== undefined && up >= 9 ? 'positive' : down !== undefined && down <= 5 ? 'negative' : up !== undefined && up > 5 ? 'histidine' : 'uncharged';
      expect(groupOfSymbol('protein', charge, aa), aa).toBe(expected);
    }
  });

  it('every scheme splits the residues of its alphabet into groups that do not overlap, and the protein schemes cover all twenty', () => {
    expect(GROUP_SCHEMES.length).toBe(6);
    for (const s of GROUP_SCHEMES) {
      const all = s.groups.map((g) => g.members).join('');
      expect(new Set(all).size, `${s.id} overlaps`).toBe(all.length);
      if (s.alphabets.includes('protein')) expect(sorted(all), s.id).toBe('ACDEFGHIKLMNPQRSTVWY');
      else expect(sorted(all), s.id).toBe('ACGT');
      for (const g of s.groups) expect(g.members, `${s.id}/${g.id}`).toBe(g.members.toUpperCase());
    }
  });

  it('every symbol is put in the group Biopython\'s residue sets give it, upper and lower case, ambiguity codes included', () => {
    let checked = 0;
    for (const alphabet of ['dna', 'rna', 'protein'] as const) {
      const table = oracle.expected[alphabet] as Record<string, Record<string, string | null>>;
      for (const s of schemesFor(alphabet)) {
        if (!table[s.id]) continue; // the side-chain chemistry classes have no Biopython table, see the partition test
        for (const [symbol, group] of Object.entries(table[s.id] as Record<string, string | null>)) {
          // Biopython lists X for DNA and RNA as well; the product's nucleotide alphabets do not have it (it stays outside every group either way)
          expect(groupOfSymbol(alphabet, s, symbol), `${alphabet} ${s.id} ${symbol}`).toBe(group);
          expect(groupOfSymbol(alphabet, s, symbol.toLowerCase()), `${alphabet} ${s.id} ${symbol.toLowerCase()}`).toBe(group);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(140);
  });

  it('counts 300 seeded random rows (gaps, lower case, stop signs, U in DNA and T in RNA among them) the way the oracle does', () => {
    let residues = 0;
    for (const c of oracle.rows) {
      for (const s of schemesFor(c.alphabet)) {
        if (!c.expect[s.id]) continue;
        const got = countGroups(c.alphabet, s, [c.row]);
        const want = c.expect[s.id] as { counts: Record<string, number>; unclassified: number; gaps: number };
        expect(Object.fromEntries(got.groups.map((g) => [g.id, g.count])), `${c.alphabet} ${s.id} ${c.row}`).toEqual(want.counts);
        expect(got.unclassified, c.row).toBe(want.unclassified);
        expect(got.gaps, c.row).toBe(want.gaps);
        expect(got.residues, c.row).toBe(c.row.length - want.gaps);
        residues += got.residues;
      }
    }
    expect(residues).toBeGreaterThan(5000);
  });
});

describe('ambiguity and unknown symbols', () => {
  it('an ambiguity code is in a group only when everything it can stand for is', () => {
    const pp = scheme('dna', 'purine-pyrimidine');
    expect(groupOfSymbol('dna', pp, 'R')).toBe('purine');
    expect(groupOfSymbol('dna', pp, 'y')).toBe('pyrimidine');
    for (const code of 'SWKMBDHVN') expect(groupOfSymbol('dna', pp, code), code).toBeNull();
    const chem = scheme('protein', 'chemical');
    expect(groupOfSymbol('protein', chem, 'J')).toBe('aliphatic');
    for (const code of 'BZX') expect(groupOfSymbol('protein', chem, code), code).toBeNull();
    // selenocysteine, pyrrolysine, a stop sign and a gap are not among the twenty
    for (const code of ['U', 'O', '*', '-']) expect(groupOfSymbol('protein', chem, code), code).toBeNull();
    expect(possibleResidues('rna', 'U')).toBe('T');
    expect(possibleResidues('rna', 'T')).toBeNull();
    expect(possibleResidues('dna', 'U')).toBeNull();
    expect(possibleResidues('unknown', 'A')).toBeNull();
  });

  it('offers no scheme for letters of unknown kind, and the nucleotide schemes only for DNA and RNA', () => {
    expect(schemesFor('unknown')).toEqual([]);
    expect(schemesFor('dna').map((s) => s.id)).toEqual(['purine-pyrimidine', 'strong-weak', 'amino-keto']);
    expect(schemesFor('protein').map((s) => s.id)).toEqual(['chemical', 'hydropathy', 'charge']);
    expect(findScheme('protein', 'strong-weak')).toBeNull();
  });

  it('lists the symbols of each group, so a caller can draw without the rules', () => {
    expect(symbolsByGroup('dna', scheme('dna', 'purine-pyrimidine'))).toEqual({ purine: 'AGR', pyrimidine: 'CTY' });
    expect(symbolsByGroup('rna', scheme('rna', 'strong-weak'))).toEqual({ strong: 'CGS', weak: 'AUW' });
    expect(symbolsByGroup('protein', scheme('protein', 'hydropathy'))).toEqual({ hydrophobic: 'ACFILMVWJ', neutral: 'GHPSTY', hydrophilic: 'DEKNQRBZ' }); // J is I or L, B is D or N, Z is E or Q
    expect(symbolsByGroup('protein', scheme('protein', 'chemical')).aliphatic).toBe('AGILPVJ');
  });
});

const dna = (...rows: string[]) => makeState('dna', true, rows.map((row, i) => ({ id: `r${i + 1}`, header: `s${i + 1}`, row })));

describe('stepping from one stretch of a group to the next', () => {
  it('finds runs of neighbouring columns, walks both ways and comes round once', () => {
    //            0123456789
    const s = dna('AGT--GGACC');
    const purine = ['purine'];
    // purines: columns 0-1 (A,G), columns 5-7 (G,G,A); the gap is not a purine
    expect(stepGroupRun(s, 'r1', -1, 1, 'purine-pyrimidine', purine)).toEqual({ start: 0, end: 2, wrapped: false });
    expect(stepGroupRun(s, 'r1', 0, 1, 'purine-pyrimidine', purine)).toEqual({ start: 5, end: 8, wrapped: false });
    expect(stepGroupRun(s, 'r1', 5, 1, 'purine-pyrimidine', purine)).toEqual({ start: 0, end: 2, wrapped: true });
    expect(stepGroupRun(s, 'r1', 5, -1, 'purine-pyrimidine', purine)).toEqual({ start: 0, end: 2, wrapped: false });
    expect(stepGroupRun(s, 'r1', 0, -1, 'purine-pyrimidine', purine)).toEqual({ start: 5, end: 8, wrapped: true });
    // two chosen groups: neighbouring symbols of both make one stretch; the gap still breaks it
    expect(stepGroupRun(s, 'r1', -1, 1, 'purine-pyrimidine', ['purine', 'pyrimidine'])).toEqual({ start: 0, end: 3, wrapped: false });
    expect(stepGroupRun(s, 'r1', 3, 1, 'purine-pyrimidine', ['purine', 'pyrimidine'])).toEqual({ start: 5, end: 10, wrapped: false });
  });

  it('is null when the row has none, and refuses a scheme or group that does not exist', () => {
    const s = dna('CCCC', 'AAAA');
    expect(stepGroupRun(s, 'r1', 0, 1, 'purine-pyrimidine', ['purine'])).toBeNull();
    expect(stepGroupRun(s, 'r2', 0, 1, 'purine-pyrimidine', ['purine'])).toEqual({ start: 0, end: 4, wrapped: true });
    expect(() => stepGroupRun(s, 'r1', 0, 1, 'hydropathy', ['neutral'])).toThrow(DomainError);
    expect(() => stepGroupRun(s, 'r1', 0, 1, 'purine-pyrimidine', ['keto'])).toThrow(DomainError);
    expect(() => stepGroupRun(s, 'r1', 0, 1, 'purine-pyrimidine', [])).toThrow(DomainError);
    expect(() => stepGroupRun(s, 'nope', 0, 1, 'purine-pyrimidine', ['purine'])).toThrow();
  });

  it('agrees with a plain scan on 300 seeded random rows, in both directions', () => {
    let seed = 20261220;
    const next = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const pool = 'ACGTacgtRYN-';
    const pp = scheme('dna', 'purine-pyrimidine');
    let walked = 0;
    for (let n = 0; n < 300; n++) {
      const row = Array.from({ length: 1 + Math.floor(next() * 40) }, () => pool[Math.floor(next() * pool.length)]).join('');
      const choose = next() < 0.5 ? ['purine'] : ['purine', 'pyrimidine'];
      const inGroup = (ch: string) => ch !== '-' && choose.includes(groupOfSymbol('dna', pp, ch) ?? '');
      const runs: [number, number][] = [];
      for (let i = 0; i < row.length; i++) if (inGroup(row[i] as string) && (i === 0 || !inGroup(row[i - 1] as string))) { let j = i; while (j < row.length && inGroup(row[j] as string)) j++; runs.push([i, j]); }
      const from = Math.floor(next() * (row.length + 2)) - 1;
      const s = dna(row);
      for (const dir of [1, -1] as const) {
        const got = stepGroupRun(s, 'r1', from, dir, 'purine-pyrimidine', choose);
        if (runs.length === 0) { expect(got).toBeNull(); continue; }
        const pick = dir === 1 ? runs.find((r) => r[0] > from) : [...runs].reverse().find((r) => r[0] < from);
        const want = pick ?? (dir === 1 ? runs[0] : runs[runs.length - 1]) as [number, number];
        expect(got, `${row} from ${from} dir ${dir}`).toEqual({ start: want[0], end: want[1], wrapped: pick === undefined });
        walked++;
      }
    }
    expect(walked).toBeGreaterThan(300);
  });
});
