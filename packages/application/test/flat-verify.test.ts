/**
 * The read-back check of a flat-file export must fail when the written bytes differ from what was meant: a changed base, a moved
 * feature, a lost qualifier, a changed name or accession. (A check that cannot fail proves nothing.)
 */
import { describe, expect, it } from 'vitest';
import { writeEmbl, writeGenbank, type FlatRecord } from '@seqstudio/adapters';
import { FlatExportService, type FlatBuild } from '../src/flat-export.service.js';

const svc = new FlatExportService(null as never, null as never, null as never);
const seq = 'acgtacgtacgtacgtacgtacgtacgtacgtacgtacgt';
const rec: FlatRecord = {
  name: 'TESTREC', seq, protein: false, topology: 'linear', moleculeType: 'DNA', division: 'SYN', date: '01-JAN-2000', definition: 'A test', accessions: ['T00001'], version: 'T00001.1', organism: null,
  rawSections: null, notes: [], features: [
    { key: 'gene', location: '5..20', qualifiers: [{ name: 'gene', value: 'aaa' }] },
    { key: 'CDS', location: 'complement(join(25..30,35..40))', qualifiers: [{ name: 'product', value: 'p' }, { name: 'pseudo', value: null }] },
  ],
};
const build = (target: 'genbank' | 'embl'): FlatBuild => ({
  data: Buffer.from(target === 'genbank' ? writeGenbank([rec]) : writeEmbl([rec]), 'utf8'),
  notes: [],
  expected: [{
    name: 'TESTREC', seq, description: 'A test', accession: 'T00001', version: target === 'genbank' ? 'T00001.1' : 'T00001.1', topology: 'linear',
    features: [
      { key: 'gene', operator: null, parts: ['|5|20|1|0|0|0'], qualifiers: [{ name: 'gene', value: 'aaa' }] },
      { key: 'CDS', operator: 'join', parts: ['|35|40|-1|0|0|0', '|25|30|-1|0|0|0'], qualifiers: [{ name: 'product', value: 'p' }, { name: 'pseudo', value: null }] },
    ],
  }],
});
const failing = (b: FlatBuild, data: Buffer, target: 'genbank' | 'embl') => svc.verify(data, b, target).filter((c) => !c.passed).map((c) => c.name);
const tamper = (b: FlatBuild, from: string | RegExp, to: string) => Buffer.from(b.data.toString('utf8').replace(from, to), 'utf8');

for (const target of ['genbank', 'embl'] as const) {
  describe(`read-back check (${target})`, () => {
    const b = build(target);
    it('passes on what was meant', () => {
      expect(failing(b, b.data, target)).toEqual([]);
    });
    it('fails on a changed base', () => {
      expect(failing(b, tamper(b, 'acgtacgtac', 'acgtacgtaa'), target)).toContain('Sequences match the revision');
    });
    it('fails on a changed case', () => {
      expect(failing(b, tamper(b, 'acgtacgtac', 'ACGTACGTAC'), target)).toContain('Sequences match the revision');
    });
    it('fails on a moved feature, a changed strand, a lost part', () => {
      expect(failing(b, tamper(b, '5..20', '5..21'), target)).toContain('Features read back as written');
      expect(failing(b, tamper(b, 'complement(join(25..30,35..40))', 'join(25..30,35..40)'), target)).toContain('Features read back as written');
      expect(failing(b, tamper(b, 'complement(join(25..30,35..40))', 'complement(25..30)'), target)).toContain('Features read back as written');
    });
    it('fails on a lost or changed qualifier, a lost feature', () => {
      expect(failing(b, tamper(b, /^(\s+|FT\s+)\/pseudo\n/m, ''), target)).toContain('Features read back as written');
      expect(failing(b, tamper(b, '/gene="aaa"', '/gene="aab"'), target)).toContain('Features read back as written');
      expect(failing(b, tamper(b, /(gene {12}5\.\.20|gene {12}5\.\.20)\n.*\/gene="aaa"\n/, ''), target)).toContain('Features read back as written');
    });
    it('fails on a changed name, description or accession', () => {
      expect(failing(b, tamper(b, 'TESTREC', 'OTHERREC'), target)).toContain('Names, descriptions and identifiers match');
      expect(failing(b, tamper(b, 'A test', 'A tesT'), target)).toContain('Names, descriptions and identifiers match');
      expect(failing(b, tamper(b, 'T00001', 'T00002'), target)).toContain('Names, descriptions and identifiers match');
    });
    it('fails on a file that cannot be read', () => {
      expect(failing(b, Buffer.from('not a flat file\n'), target)).toContain('Re-read without errors');
    });
  });
}
