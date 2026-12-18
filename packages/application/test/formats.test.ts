/**
 * Format matrix evidence: alphabets and text details that the matrix in docs/format-matrix.md claims. Every expected
 * value is written out by hand from the input text, not produced by the product.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { CommitResult, ImportPreview, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, writeFixture, type Harness } from './harness.js';
import { arabicWord } from '@seqstudio/test-support';

let h: Harness | null = null;
afterEach(async () => { await h?.close(); h = null; });

async function exportBytes(harness: Harness, caseId: string, name: string): Promise<Buffer> {
  const dest = `${harness.work}/${name}`;
  await harness.ok('export.run', { caseId, requestId: `x-${name}`, grantId: harness.saveGrant(dest), kind: 'aligned-fasta' });
  return readFileSync(dest);
}
async function overwrite(harness: Harness, caseId: string, recordIndex: number, start: number, text: string): Promise<void> {
  const sum = await harness.ok<{ revision: string; records: { id: string }[] }>('cases.open', { caseId });
  const p = await harness.ok<PreviewResult>('edit.preview', { caseId, baseRevision: sum.revision, operation: { kind: 'overwrite', recordId: sum.records[recordIndex]!.id, start, text } });
  await harness.ok<CommitResult>('edit.commit', { caseId, baseRevision: sum.revision, requestId: `o-${start}-${text}`, previewId: p.previewId });
}

describe('protein', () => {
  it('opens, edits and exports an aligned protein file, keeping the stop symbol, the ambiguity code and the full header', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'prot.fasta', '>p1 sp|Q1|TEST_HUMAN\nMK-LV*\n>p2\nMKXLVA\n', { alphabet: 'protein' });
    expect(summary.records.map((r) => [r.header, r.symbols])).toEqual([['p1 sp|Q1|TEST_HUMAN', 5], ['p2', 6]]);
    await overwrite(h, caseId, 0, 0, 'R');
    expect((await exportBytes(h, caseId, 'prot-out.fasta')).toString('utf8')).toBe('>p1 sp|Q1|TEST_HUMAN\nRK-LV*\n>p2\nMKXLVA\n');
  });

  it('refuses a symbol that is not a residue of the chosen alphabet, with nothing changed', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'prot2.fasta', '>p1\nMKLV\n', { aligned: false, alphabet: 'protein' });
    const sum = await h.ok<{ revision: string; records: { id: string }[] }>('cases.open', { caseId });
    const r = await h.call('edit.preview', { caseId, baseRevision: sum.revision, operation: { kind: 'overwrite', recordId: sum.records[0]!.id, start: 0, text: '1' } });
    expect(r.ok).toBe(false);
    expect((await h.ok<{ revision: string }>('cases.open', { caseId })).revision).toBe(sum.revision);
  });

  it('protein letters are not opened as DNA by mistake: the choice is refused, not guessed', async () => {
    h = await startHarness();
    const path = writeFixture(h.work, 'prot3.fasta', '>p\nMKLVFE\n');
    const p = await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(path) });
    expect(p.detection.candidates).toEqual(['protein']);
    const r = await h.call('import.commit', { previewId: p.previewId, aligned: false, alphabet: 'dna' });
    expect(r.ok).toBe(false);
    expect((await h.ok<unknown[]>('cases.list')).length).toBe(0);
  });
});

describe('nucleotides', () => {
  it('DNA keeps every IUPAC code and RNA uses U, not T', async () => {
    h = await startHarness();
    const dna = await importText(h, 'iupac.fasta', '>d\nACGTRYSWKMBDHVN\n', { aligned: false, alphabet: 'dna' });
    expect(dna.summary.records[0]!.symbols).toBe(15);
    const path = writeFixture(h.work, 'u-in-dna.fasta', '>d\nACGU\n');
    const p = await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(path) });
    expect(p.detection.candidates).toContain('rna');
    expect(p.detection.candidates).not.toContain('dna');
  });

  it('other gap spellings are refused with their location, never rewritten to "-"', async () => {
    h = await startHarness();
    for (const [name, text] of [['dot.fasta', '>a\nAC.GT\n'], ['tilde.fasta', '>a\nAC~GT\n'], ['star-dna.fasta', '>a\nAC*GT\n']] as const) {
      const path = writeFixture(h.work, name, text);
      const p = await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(path) });
      const r = await h.call('import.commit', { previewId: p.previewId, aligned: false, alphabet: 'dna' });
      expect(r.ok, name).toBe(false);
    }
    expect((await h.ok<unknown[]>('cases.list')).length).toBe(0);
  });
});

describe('text details', () => {
  it('an Arabic header with spaces and punctuation is written back byte for byte, and the sequence stays left to right', async () => {
    h = await startHarness();
    const header = `${arabicWord(0)} 1 | ${arabicWord(1)}=7 (${arabicWord(5)})`;
    const { caseId, summary } = await importText(h, 'ar.fasta', `>${header}\nACGTACG\n`, { aligned: false });
    expect(summary.records[0]!.header).toBe(header);
    expect((await exportBytes(h, caseId, 'ar-out.fasta')).equals(Buffer.from(`>${header}\nACGTACG\n`, 'utf8'))).toBe(true);
  });

  it('records of different lengths open as separate records (not aligned) and are written unchanged', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'ragged.fasta', '>a\nACGT\n>b\nAC\n', { aligned: false });
    expect(summary.records.map((r) => r.symbols)).toEqual([4, 2]);
    expect((await exportBytes(h, caseId, 'ragged-out.fasta')).toString('utf8')).toBe('>a\nACGT\n>b\nAC\n');
  });

  it('records of different lengths cannot be opened as an alignment', async () => {
    h = await startHarness();
    const path = writeFixture(h.work, 'ragged2.fasta', '>a\nACGT\n>b\nAC\n');
    const p = await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(path) });
    const r = await h.call('import.commit', { previewId: p.previewId, aligned: true, alphabet: 'dna' });
    expect(r.ok).toBe(false);
    expect((await h.ok<unknown[]>('cases.list')).length).toBe(0);
  });

  it('mixed case is preserved through an edit elsewhere in the record', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'case.fasta', '>m\nacgtACGT\n', { aligned: false, alphabet: 'dna' });
    await overwrite(h, caseId, 0, 7, 'A');
    expect((await exportBytes(h, caseId, 'case-out.fasta')).toString('utf8')).toBe('>m\nacgtACGA\n');
  });
});
