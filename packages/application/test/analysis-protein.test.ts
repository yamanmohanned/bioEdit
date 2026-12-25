/**
 * Protein pairwise alignment through the application layer: a substitution matrix scores the pair, the result names the matrix and
 * its parameters, a nucleotide case refuses a matrix, and a stop through the job channel still writes nothing. Expected values are
 * worked by hand (the textbook local alignment of HEAGAWGHEE and PAWHEAE) or come from the Biopython comparison in the domain tests.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { AnalysisResult, CaseSummary, ImportPreview } from '@seqstudio/contracts';
import { startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

async function open(harness: Harness, text: string, alphabet: 'dna' | 'protein'): Promise<{ caseId: string; summary: CaseSummary }> {
  const path = writeFixture(harness.work, `in-${alphabet}.fasta`, text);
  const p = await harness.ok<ImportPreview>('import.preview', { grantId: harness.openGrant(path) });
  const { caseId } = await harness.ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: false, alphabet });
  return { caseId, summary: await harness.ok<CaseSummary>('cases.open', { caseId }) };
}

describe('protein pairwise alignment with a matrix', () => {
  it('scores the textbook pair 17 with BLOSUM62, 11 and 1, names the matrix, and reports the similar share', async () => {
    h = await startHarness();
    const { caseId, summary } = await open(h, '>x\nHEAGAWGHEE\n>y\nPAWHEAE\n', 'protein');
    const a = summary.records[0]!, b = summary.records[1]!;
    const r = await h.ok<AnalysisResult>('analysis.run', {
      caseId, revision: summary.revision,
      request: { task: 'pairwise', aRecordId: a.id, bRecordId: b.id, mode: 'local', match: 1, mismatch: 0, gapOpen: 11, gapExtend: 1, matrix: 'BLOSUM62' },
    });
    expect(r.parameters).toMatchObject({ matrix: 'BLOSUM62', gapOpen: 11, gapExtend: 1 });
    expect(r.parameters).not.toHaveProperty('match');
    const row = (label: string) => r.table!.rows.find((x) => x[0] === label)!;
    expect(row('Score')[1]).toBe(17);
    expect(r.table!.rows.map((x) => x[0])).toContain('Similar %');
    expect(r.definition).toMatch(/BLOSUM62 scores/);
    // two different alignments score 17 here (HEA/HEA = 8+5+4, and AWGHE against AW-HE); the fixed tie order shows the first
    expect(r.blocks[0]!.text).toContain('HEA');
  });

  it('a nucleotide case refuses a matrix with the reason, and changes nothing', async () => {
    h = await startHarness();
    const { caseId, summary } = await open(h, '>x\nACGTACGT\n>y\nACGTTCGT\n', 'dna');
    const a = summary.records[0]!, b = summary.records[1]!;
    const res = await h.call('analysis.run', {
      caseId, revision: summary.revision,
      request: { task: 'pairwise', aRecordId: a.id, bRecordId: b.id, mode: 'global', match: 2, mismatch: -3, gapOpen: 5, gapExtend: 2, matrix: 'BLOSUM62' },
    });
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error.code).toBe('UNSUPPORTED');
    expect(!res.ok && res.error.message).toMatch(/scores protein residues/);
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).revision).toBe(summary.revision);
  });

  it('without a matrix the nucleotide scores are used as before', async () => {
    h = await startHarness();
    const { caseId, summary } = await open(h, '>x\nACGTACGT\n>y\nACGTTCGT\n', 'dna');
    const a = summary.records[0]!, b = summary.records[1]!;
    const r = await h.ok<AnalysisResult>('analysis.run', { caseId, revision: summary.revision, request: { task: 'pairwise', aRecordId: a.id, bRecordId: b.id, mode: 'global', match: 2, mismatch: -3, gapOpen: 5, gapExtend: 2 } });
    expect(r.table!.rows.find((x) => x[0] === 'Score')![1]).toBe(7 * 2 - 3); // seven equal columns, one mismatch
    expect(r.parameters).toMatchObject({ match: 2, mismatch: -3 });
    expect(r.table!.rows.map((x) => x[0])).not.toContain('Similar %');
  });
});

describe('codon usage through the analysis channel', () => {
  it('returns all 64 codons with amino acid, count, per 1000 and RSCU, bound to the revision, and refuses a protein record', async () => {
    h = await startHarness();
    const { caseId, summary } = await open(h, '>x\nGCTGCTGCCGCAAAAAAGTAA\n', 'dna');
    const rec = summary.records[0]!;
    const r = await h.ok<AnalysisResult>('analysis.run', { caseId, revision: summary.revision, request: { task: 'codons', recordId: rec.id, code: 1, frame: 1 } });
    expect(r.table!.columns).toEqual(['Codon', 'Amino acid', 'Count', 'Per 1000', 'RSCU']);
    expect(r.table!.rows).toHaveLength(64);
    expect(r.table!.rows.find((x) => x[0] === 'GCT')).toEqual(['GCT', 'A', 2, 285.71, 2]);
    expect(r.parameters).toMatchObject({ geneticCode: 1, frame: 1, codonsCounted: 7 });
    expect(r.revision).toBe(summary.revision);
    const prot = await open(h, '>p\nMKV\n', 'protein');
    const bad = await h.call('analysis.run', { caseId: prot.caseId, revision: prot.summary.revision, request: { task: 'codons', recordId: prot.summary.records[0]!.id, code: 1, frame: 1 } });
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.error.code).toBe('UNSUPPORTED');
  });
});
