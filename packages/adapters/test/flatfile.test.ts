/**
 * GenBank and EMBL writers: exact layout of the fixed parts (LOCUS columns, ORIGIN, SQ), location text for every shape this program
 * reads, and wrapping/quoting of qualifier values checked by reading the text back with this program's readers. Biopython, as the
 * independent reader, is used in the application tests (flat-export.test.ts) on whole exported files.
 */
import { describe, expect, it } from 'vitest';
import {
  emblMolecule, emblVersion, flatDate, flatName, formatLocation, genbankMolecule, parseEmbl, parseGenbank, parseLocation, qualifierLines, wrapAtSpaces, wrapLocation,
  writeEmbl, writeGenbank, type FlatPart, type FlatRecord,
} from '../src/index';

const P = (start: number, end: number, strand: 1 | -1 = 1, extra: Partial<FlatPart> = {}): FlatPart => ({ start, end, strand, startPartial: false, endPartial: false, between: false, remote: null, ...extra });

describe('formatLocation', () => {
  const cases: [string, FlatPart[], 'join' | 'order' | 'bond' | null, string][] = [
    ['one range', [P(10, 20)], null, '10..20'],
    ['one base', [P(7, 7)], null, '7'],
    ['minus strand', [P(10, 20, -1)], null, 'complement(10..20)'],
    ['join', [P(1, 5), P(10, 20)], 'join', 'join(1..5,10..20)'],
    ['join with one part is kept', [P(1, 5)], 'join', 'join(1..5)'],
    ['order and bond', [P(1, 5), P(10, 20)], 'order', 'order(1..5,10..20)'],
    ['minus join: parts stored 5′ to 3′ are written ascending inside complement()', [P(35, 40, -1), P(25, 30, -1)], 'join', 'complement(join(25..30,35..40))'],
    ['mixed strands', [P(30, 40, -1), P(1, 5)], 'join', 'join(complement(30..40),1..5)'],
    ['partial ends', [P(5, 20, 1, { startPartial: true, endPartial: true })], null, '<5..>20'],
    ['partial start only, minus', [P(5, 20, -1, { startPartial: true })], null, 'complement(<5..20)'],
    ['one partial base is written as a range', [P(5, 5, 1, { startPartial: true, endPartial: true })], null, '<5..>5'],
    ['between bases', [P(100, 101, 1, { between: true })], null, '100^101'],
    ['across the origin of a circular record (two parts, no operator given)', [P(90, 100), P(1, 10)], null, 'join(90..100,1..10)'],
    ['remote part', [P(1, 10), P(100, 202, 1, { remote: 'J00194.1' })], 'join', 'join(1..10,J00194.1:100..202)'],
  ];
  for (const [label, parts, op, text] of cases) {
    it(label, () => {
      expect(formatLocation(parts, op)).toBe(text);
      // and this program's reader takes the text back to the same parts (in the same order, with the same strands and end flags)
      const back = parseLocation(text, 500, 'circular');
      expect(back.ok).toBe(true);
      if (back.ok) {
        expect(back.parts.map((p) => [p.start, p.end, p.strand, p.startPartial, p.endPartial, p.betweenBases, p.remote])).toEqual(parts.map((p) => [p.start, p.end, p.strand, p.startPartial, p.endPartial, p.between, p.remote]));
      }
    });
  }
});

describe('wrapLocation', () => {
  it('breaks after commas only, within the width, and joins back to the same text', () => {
    const text = `complement(join(${Array.from({ length: 40 }, (_, i) => `${i * 100 + 1}..${i * 100 + 50}`).join(',')}))`;
    const lines = wrapLocation(text, 58, 58);
    expect(lines.length).toBeGreaterThan(5);
    expect(lines.every((l) => l.length <= 58)).toBe(true);
    expect(lines.slice(0, -1).every((l) => l.endsWith(','))).toBe(true);
    expect(lines.join('')).toBe(text);
  });
  it('keeps a piece that is longer than the width whole', () => {
    expect(wrapLocation('join(ABCDEFGHIJKLMNOPQRSTUVWXYZ.1:1..2,3..4)', 10, 10)).toEqual(['join(ABCDEFGHIJKLMNOPQRSTUVWXYZ.1:1..2,', '3..4)']);
  });
});

describe('wrapAtSpaces', () => {
  it('breaks only at a single space between two symbols and never leaves a "/" word at the start of a line', () => {
    expect(wrapAtSpaces('aaa bbb ccc ddd', 7, 7)).toEqual(['aaa bbb', 'ccc ddd']);
    expect(wrapAtSpaces('aaa  bbb ccc', 4, 4)).toEqual(['aaa  bbb', 'ccc']); // a double space is never a break point
    expect(wrapAtSpaces('aaaa /bbb cc', 4, 4)).toEqual(['aaaa /bbb', 'cc']);
    expect(wrapAtSpaces('x', 3, 3)).toEqual(['x']);
  });
});

describe('qualifierLines', () => {
  it('writes flags, unquoted and quoted values, doubled quotation marks', () => {
    expect(qualifierLines('pseudo', null)).toEqual(['/pseudo']);
    expect(qualifierLines('codon_start', '1')).toEqual(['/codon_start=1']);
    expect(qualifierLines('transl_except', '(pos:12..14,aa:Trp)')).toEqual(['/transl_except=(pos:12..14,aa:Trp)']);
    expect(qualifierLines('gene', 'aaa')).toEqual(['/gene="aaa"']);
    expect(qualifierLines('note', 'she said "hi"')).toEqual(['/note="she said ""hi"""']);
    expect(qualifierLines('note', '')).toEqual(['/note=""']);
    // an unquoted-by-rule qualifier whose value has a space is quoted: it could not be read back otherwise
    expect(qualifierLines('number', '1 a')).toEqual(['/number="1 a"']);
  });
  it('wraps a translation anywhere and a note only at spaces', () => {
    const t = 'M'.repeat(150);
    const lines = qualifierLines('translation', t, 58);
    expect(lines.length).toBe(3);
    expect(lines.every((l) => l.length <= 58)).toBe(true);
    expect(lines.join('')).toBe(`/translation="${t}"`);
    const note = qualifierLines('note', `${'word '.repeat(30)}end`, 58);
    expect(note.every((l) => l.length <= 58)).toBe(true);
    expect(note.join(' ')).toBe(`/note="${'word '.repeat(30)}end"`);
  });
});

/** A small deterministic generator, so a failure can be reproduced. */
function rng(seed: number) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; }; }

describe('values survive writing and reading back by this program\'s readers', () => {
  const rec = (qualifiers: { name: string; value: string | null }[]): FlatRecord => ({
    name: 'T', seq: 'acgtacgtac', protein: false, topology: 'linear', moleculeType: 'DNA', division: null, date: '01-JAN-2020', definition: 'd', accessions: [], version: null, organism: null,
    rawSections: null, notes: [], features: [{ key: 'misc_feature', location: '1..10', qualifiers }],
  });
  it('random values with spaces, doubled spaces, quotation marks, slashes, long words and empty strings', () => {
    const r = rng(7);
    const pieces = ['alpha', 'be', 'g', '"', '""', '/note=', '/x', ' ', '  ', 'x'.repeat(70), 'é', '1..2', '(a.b)', '<', '>', 'AAAA', "it's"];
    for (let k = 0; k < 400; k++) {
      let value = '';
      const n = Math.floor(r() * 25);
      for (let i = 0; i < n; i++) value += pieces[Math.floor(r() * pieces.length)] + (r() < 0.6 ? ' ' : '');
      if (/[\r\n\t]/.test(value)) continue;
      // the value as the reader must give it back: readers join wrapped lines with one space, so text with leading or trailing blanks
      // is compared as written (it is never wrapped at those places)
      const quals = [{ name: 'note', value }, { name: 'gene', value: 'g' }, { name: 'pseudo', value: null }];
      for (const [fmt, text] of [['genbank', writeGenbank([rec(quals)])], ['embl', writeEmbl([rec(quals)])]] as const) {
        const got = (fmt === 'genbank' ? parseGenbank(text) : parseEmbl(text));
        expect(got.issues.filter((i) => i.severity !== 'info'), `${fmt}: ${JSON.stringify(value)}`).toEqual([]);
        expect(got.records[0]?.features[0]?.qualifiers, `${fmt}: ${JSON.stringify(value)}`).toEqual(quals);
      }
    }
  });
  it('keeps a line within 79 columns except where one word is longer than the line', () => {
    const text = writeGenbank([rec([{ name: 'note', value: `${'lorem ipsum '.repeat(40)}${'x'.repeat(100)} tail` }, { name: 'translation', value: 'ACDEFGHIKL'.repeat(30) }])]);
    const long = text.split('\n').filter((l) => l.length > 79);
    expect(long).toEqual([`                     ${'x'.repeat(100)}`]);
  });
});

describe('header and sequence layout', () => {
  const base: FlatRecord = {
    name: 'SCU49845', seq: 'gatcctccatatacaacggtatcttgagtaagtaaaataaatgtgcacaatttatttccagatc', protein: false, topology: 'linear', moleculeType: 'DNA', division: 'PLN', date: '21-JUN-1999',
    definition: 'Saccharomyces cerevisiae TCP1-beta gene', accessions: ['U49845', 'U49846'], version: 'U49845.1', organism: 'Saccharomyces cerevisiae', rawSections: null, notes: [], features: [],
  };
  it('GenBank: LOCUS columns, wrapped DEFINITION, ORIGIN with 60 symbols a line in groups of ten', () => {
    const lines = writeGenbank([base]).split('\n');
    const l = lines[0] as string;
    expect([l.slice(0, 5), l.slice(12, 28).trim(), l.slice(29, 40).trim(), l.slice(41, 43), l.slice(44, 53).trim(), l.slice(55, 63).trim(), l.slice(64, 67), l.slice(68)]).toEqual(['LOCUS', 'SCU49845', '64', 'bp', 'DNA', 'linear', 'PLN', '21-JUN-1999']);
    expect(l.length).toBe(79);
    expect(lines.slice(1, 5)).toEqual(['DEFINITION  Saccharomyces cerevisiae TCP1-beta gene.', 'ACCESSION   U49845 U49846', 'VERSION     U49845.1', 'SOURCE      Saccharomyces cerevisiae']);
    expect(lines.slice(-5)).toEqual(['ORIGIN', '        1 gatcctccat atacaacggt atcttgagta agtaaaataa atgtgcacaa tttatttcca', '       61 gatc', '//', '']);
  });
  it('GenBank: protein, circular, strandedness, unstated topology', () => {
    const prot = writeGenbank([{ ...base, protein: true, seq: 'MKVLA', moleculeType: null, accessions: [], version: null, organism: null }]).split('\n')[0] as string;
    expect([prot.slice(29, 40).trim(), prot.slice(41, 43), prot.slice(44, 53).trim(), prot.slice(55, 63).trim()]).toEqual(['5', 'aa', '', 'linear']);
    const circ = writeGenbank([{ ...base, topology: 'circular', moleculeType: 'ds-DNA' }]).split('\n')[0] as string;
    expect([circ.slice(44, 53).trim(), circ.slice(55, 63).trim()]).toEqual(['ds-DNA', 'circular']);
    const none = writeGenbank([{ ...base, topology: null }]).split('\n')[0] as string;
    expect(none.slice(55, 63).trim()).toBe('');
    expect(parseGenbank(writeGenbank([{ ...base, topology: null }])).records[0]).toMatchObject({ topology: null, division: 'PLN', moleculeType: 'DNA', date: '21-JUN-1999' });
  });
  it('GenBank: a comment is added to an existing COMMENT section or starts one', () => {
    const withRaw = writeGenbank([{ ...base, rawSections: [{ code: 'COMMENT', lines: ['COMMENT     first'] }], notes: ['second'] }]);
    expect(withRaw).toContain('COMMENT     first\n            \n            second\n');
    const fresh = writeGenbank([{ ...base, notes: ['alpha beta', 'gamma'] }]);
    expect(fresh).toContain('COMMENT     alpha beta\n            \n            gamma\nFEATURES');
  });
  it('EMBL: ID line, AC, DE, OS, FT block and an SQ block of 80-column lines with counts', () => {
    const text = writeEmbl([{ ...base, features: [{ key: 'gene', location: '5..20', qualifiers: [{ name: 'gene', value: 'x' }] }] }]);
    const lines = text.split('\n');
    expect(lines.slice(0, 8)).toEqual(['ID   SCU49845; SV 1; linear; genomic DNA; STD; PLN; 64 BP.', 'XX', 'AC   U49845; U49846;', 'XX', 'DE   Saccharomyces cerevisiae TCP1-beta gene', 'XX', 'OS   Saccharomyces cerevisiae', 'XX']);
    expect(lines).toContain('FT   gene            5..20');
    expect(lines).toContain('FT                   /gene="x"');
    const sq = lines.indexOf(lines.find((l) => l.startsWith('SQ')) as string);
    // base counts checked independently with Python
    expect(lines[sq]).toBe('SQ   Sequence 64 BP; 23 A; 12 C; 9 G; 20 T; 0 other;');
    // the position is right-aligned to column 80, as in ENA's own files
    expect(lines[sq + 1]).toBe('     gatcctccat atacaacggt atcttgagta agtaaaataa atgtgcacaa tttatttcca'.padEnd(70) + '60'.padStart(10));
    expect(lines[sq + 2]).toBe('     gatc'.padEnd(70) + '64'.padStart(10));
    expect(lines.slice(sq + 1, sq + 3).every((l) => l.length === 80)).toBe(true);
    expect(lines.slice(-2)).toEqual(['//', '']);
    expect(parseEmbl(text).records[0]).toMatchObject({ locus: 'SCU49845', accession: 'U49845', version: 'U49845.1', description: 'Saccharomyces cerevisiae TCP1-beta gene', seq: base.seq });
  });
  it('EMBL refuses a protein, and writes the version from the VERSION field', () => {
    expect(() => writeEmbl([{ ...base, protein: true }])).toThrow(/nucleotide/);
    expect(emblVersion('U49845.3')).toBe(3);
    expect(emblVersion(null)).toBe(1);
    expect(emblVersion('X.0')).toBe(1);
  });
  it('molecule types are written in each format\'s own words', () => {
    expect([genbankMolecule(null), genbankMolecule('genomic DNA'), genbankMolecule('ds-DNA'), genbankMolecule('mRNA'), genbankMolecule('genomic RNA'), genbankMolecule('transcribed RNA')]).toEqual(['DNA', 'DNA', 'ds-DNA', 'mRNA', 'RNA', 'RNA']);
    expect([emblMolecule(null), emblMolecule('DNA'), emblMolecule('ds-DNA'), emblMolecule('mRNA'), emblMolecule('snRNA'), emblMolecule('genomic DNA')]).toEqual(['unassigned DNA', 'genomic DNA', 'genomic DNA', 'mRNA', 'unassigned RNA', 'genomic DNA']);
  });
  it('names and dates', () => {
    expect([flatName('plasmid_7 my construct'), flatName('  a;b  c'), flatName('é'), flatName('')]).toEqual(['plasmid_7', 'a_b', '_', 'record']);
    expect(flatDate(new Date(Date.UTC(2026, 11, 3)))).toBe('03-DEC-2026');
  });
});
