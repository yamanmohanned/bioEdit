/**
 * GFF3 writer. The escaping rules come from the GFF3 specification (1.26); every written line is read back with this program's reader,
 * and the same text is read by BCBio-GFF in application/test/gff3-export.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { FASTA_WIDTH, attributeColumn, escapeAttribute, escapeSeqid, gff3Line, groupAttributes, percentDecode, readGff3, writeGff3, type Gff3Line } from '../src/index';

const line = (over: Partial<Gff3Line> = {}): Gff3Line => ({ seqid: 's', source: '', type: 'gene', start: 1, end: 3, score: '', strand: '+', phase: '.', attrs: [], ...over });

describe('escaping', () => {
  it('writes a sequence name with only the characters the specification allows, everything else as UTF-8 %XX', () => {
    expect(escapeSeqid('chr1')).toBe('chr1');
    expect(escapeSeqid('NC_000913.3')).toBe('NC_000913.3');
    expect(escapeSeqid('a:b^c*d$e@f!g+h_i?j-k|l')).toBe('a:b^c*d$e@f!g+h_i?j-k|l');
    expect(escapeSeqid('a b')).toBe('a%20b');
    expect(escapeSeqid('a;b=c&d,e')).toBe('a%3Bb%3Dc%26d%2Ce');
    expect(escapeSeqid('50%')).toBe('50%25');
    expect(escapeSeqid('>x')).toBe('%3Ex');
    expect(escapeSeqid('#x')).toBe('%23x'); // a name that began with # would make the line a comment
    expect(escapeSeqid('é€')).toBe('%C3%A9%E2%82%AC');
    expect(escapeSeqid('😀')).toBe('%F0%9F%98%80');
  });
  it('escapes the characters an attribute reserves, control characters and a space at either end, and nothing else', () => {
    expect(escapeAttribute('plain text with spaces, “quotes” and \'apostrophes\'')).toBe('plain text with spaces%2C “quotes” and \'apostrophes\'');
    expect(escapeAttribute('a;b=c&d,e%f')).toBe('a%3Bb%3Dc%26d%2Ce%25f');
    expect(escapeAttribute('line\nbreak\ttab\r\u0001\u007f')).toBe('line%0Abreak%09tab%0D%01%7F');
    expect(escapeAttribute(' lead')).toBe('%20lead');
    expect(escapeAttribute('trail ')).toBe('trail%20');
    expect(escapeAttribute(' ')).toBe('%20');
    expect(escapeAttribute('')).toBe('');
    expect(escapeAttribute('€')).toBe('€');
  });
  it('writes what percentDecode and the reader take back, for every kind of character', () => {
    const samples = ['', ' ', '  two  ', 'a,b', 'x;y', 'p=q', '%41', '100%', '%', '%%', '%25', 'tab\there', 'new\nline', 'cr\r', '\u0001ctl', 'é€😀', 'a%2Cb', '=', ';', ','];
    for (const v of samples) {
      const text = `##gff-version 3\n${gff3Line(line({ attrs: [{ name: 'k', value: v }] }))}\n`;
      const rd = readGff3(text);
      expect(rd.issues, JSON.stringify(v)).toEqual([]);
      expect(rd.feats[0]?.attrs, JSON.stringify(v)).toEqual([{ name: 'k', value: v }]);
      expect(percentDecode(escapeAttribute(v)), JSON.stringify(v)).toBe(v);
    }
    // tags too
    for (const t of ['k', 'a b', 'x=y', 'a;b', 'p%q', ' lead', 'é']) {
      const rd = readGff3(`##gff-version 3\n${gff3Line(line({ attrs: [{ name: t, value: 'v' }] }))}\n`);
      expect(rd.feats[0]?.attrs, JSON.stringify(t)).toEqual([{ name: t, value: 'v' }]);
    }
  });
});

describe('lines and documents', () => {
  it('joins the values of one tag with commas, tags in order of first appearance, and writes “.” for no attributes', () => {
    const attrs = [{ name: 'ID', value: 'c' }, { name: 'Note', value: 'x' }, { name: 'Name', value: 'n' }, { name: 'Note', value: 'y,z' }];
    expect(attributeColumn(attrs)).toBe('ID=c;Note=x,y%2Cz;Name=n');
    expect(groupAttributes(attrs)).toEqual([{ name: 'ID', value: 'c' }, { name: 'Note', value: 'x' }, { name: 'Note', value: 'y,z' }, { name: 'Name', value: 'n' }]);
    expect(attributeColumn([])).toBe('.');
  });
  it('writes nine tab-separated columns with “.” for an empty source, score and phase', () => {
    expect(gff3Line(line())).toBe('s\t.\tgene\t1\t3\t.\t+\t.\t.');
    expect(gff3Line(line({ source: 'src', score: '1.5', strand: '?', phase: '2', type: 'CDS', start: 10, end: 20, attrs: [{ name: 'ID', value: 'a' }] }))).toBe('s\tsrc\tCDS\t10\t20\t1.5\t?\t2\tID=a');
    expect(gff3Line(line({ phase: '' }))).toBe('s\t.\tgene\t1\t3\t.\t+\t.\t.');
  });
  it('writes version, regions, lines and a ##FASTA section of fixed width, ending with one line feed', () => {
    const seq = 'ACGT'.repeat(40);
    const text = writeGff3({ sequences: [{ seqid: 'a;b', description: 'two\nlines', seq }, { seqid: 'c', description: '', seq: 'AC' }], lines: [line({ seqid: 'a;b' })], withSequences: true, comments: ['hello\nworld'] });
    const rows = text.split('\n');
    expect(rows.slice(0, 5)).toEqual(['##gff-version 3', '# hello world', '##sequence-region a%3Bb 1 160', '##sequence-region c 1 2', 'a%3Bb\t.\tgene\t1\t3\t.\t+\t.\t.']);
    expect(rows[5]).toBe('##FASTA');
    expect(rows[6]).toBe('>a;b two lines');
    expect(rows[7]).toBe(seq.slice(0, FASTA_WIDTH));
    expect(rows.filter((r) => /^[ACGT]+$/.test(r)).every((r) => r.length <= FASTA_WIDTH)).toBe(true);
    expect(text.endsWith('AC\n')).toBe(true);
    expect(text.endsWith('\n\n')).toBe(false);
    expect(text.includes('\r')).toBe(false);
    // and without sequences
    const bare = writeGff3({ sequences: [{ seqid: 'c', description: '', seq: 'AC' }], lines: [], withSequences: false });
    expect(bare).toBe('##gff-version 3\n##sequence-region c 1 2\n');
  });
  it('is read back by the reader: names, sequences, regions and every column', () => {
    const lines = [line({ seqid: 'a%b', source: 's', score: '2', strand: '-', phase: '1', type: 'CDS', start: 2, end: 4, attrs: [{ name: 'ID', value: 'x' }, { name: 'Note', value: 'a,b' }] }), line({ seqid: 'a%b', strand: '-', phase: '2', type: 'CDS', start: 8, end: 9, attrs: [{ name: 'ID', value: 'x' }, { name: 'Note', value: 'a,b' }] })];
    const rd = readGff3(writeGff3({ sequences: [{ seqid: 'a%b', description: 'd e', seq: 'ACGTACGTAC' }], lines, withSequences: true }));
    expect(rd.issues).toEqual([]);
    expect(rd.seqs).toEqual([{ id: 'a%b', description: 'd e', seq: 'ACGTACGTAC', line: expect.any(Number) }]);
    expect(rd.regions.get('a%b')).toMatchObject({ start: 1, end: 10 });
    expect(rd.feats).toHaveLength(1);
    expect(rd.feats[0]).toMatchObject({ seqid: 'a%b', type: 'CDS', strand: '-', source: 's', score: '2' });
    expect(rd.feats[0]?.parts.map((p) => [p.start, p.end, p.phase])).toEqual([[2, 4, '1'], [8, 9, '2']]);
    expect(rd.feats[0]?.attrs).toEqual([{ name: 'ID', value: 'x' }, { name: 'Note', value: 'a,b' }]);
  });
});
