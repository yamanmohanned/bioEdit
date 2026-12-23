/**
 * Stockholm files in the import path: a file with several alignments is opened one alignment at a time, each its own case that keeps the
 * whole file; the markup is counted and the file is kept with it; "." gaps are read as "-". Real Pfam and Rfam files (Biopython's test
 * data, SEQSTUDIO_ALIGNMENT_DIR) are opened end to end.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, ImportPreview } from '@seqstudio/contracts';
import { startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

const TWO = '# STOCKHOLM 1.0\n#=GF ID first\n#=GF AC PF00001\n#=GS a DE one\na  ACGT\nb  AC.T\n#=GC SS_cons ....\n//\n# STOCKHOLM 1.0\n#=GF ID second\nc  GGGGGG\nd  GG.GGG\n//\n';

describe('a Stockholm file with several alignments', () => {
  it('previews the first, lists all, and opens the one chosen as its own case that keeps the whole file', async () => {
    h = await startHarness();
    const path = writeFixture(h.work, 'two.sto', TWO);
    const p = await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(path) });
    expect(p.format).toBe('stockholm');
    expect(p.alignment).toBe(1);
    expect(p.alignments?.map((a) => [a.index, a.id, a.accession, a.sequences, a.columns])).toEqual([[1, 'first', 'PF00001', 2, 4], [2, 'second', null, 2, 6]]);
    expect(p.records.map((r) => r.header)).toEqual(['a', 'b']);
    expect(p.issues.map((i) => i.code)).toEqual(expect.arrayContaining(['STOCKHOLM_SEVERAL', 'STOCKHOLM_MARKUP', 'STOCKHOLM_GAP']));
    // choosing the second alignment gives its records, its notes, and nothing of the first
    const q = await h.ok<ImportPreview>('import.revalidate', { previewId: p.previewId, aligned: true, alphabet: 'dna', alignment: 2 });
    expect(q.alignment).toBe(2);
    expect(q.records.map((r) => r.header)).toEqual(['c', 'd']);
    const mk = q.issues.find((i) => i.code === 'STOCKHOLM_MARKUP')?.message ?? '';
    expect(mk).toContain('1 #=GF (about the alignment).');
    expect(mk).not.toMatch(/#=GS|#=GC/);
    const { caseId } = await h.ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: true, alphabet: 'dna', alignment: 2 });
    const s = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(s.records.map((r) => r.header)).toEqual(['c', 'd']);
    const rows = await h.ok<{ rows: string[] }>('case.window', { caseId, revision: s.revision, rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 6 });
    expect(rows.rows).toEqual(['GGGGGG', 'GG-GGG']);
    expect(s.alias).toBe('two (second)');
    // the case keeps the whole file, markup and the other alignment included, exactly as it was written
    const bytes = Buffer.from(TWO);
    expect(readFileSync(join(h.profile, 'cases', caseId, 'sources', `${sha(bytes)}.src`))).toEqual(bytes);
    expect(sha(readFileSync(path))).toBe(sha(bytes));
  });

  it('each alignment is its own case: opening the file again offers the case of the alignment that is open, not of the other', async () => {
    h = await startHarness();
    const path = writeFixture(h.work, 'two.sto', TWO);
    const open = async (alignment: number) => {
      const p = await h!.ok<ImportPreview>('import.preview', { grantId: h!.openGrant(path) });
      const q = await h!.ok<ImportPreview>('import.revalidate', { previewId: p.previewId, aligned: true, alphabet: 'dna', alignment });
      return { p, q };
    };
    const a = await open(2);
    expect(a.q.existingCaseId).toBeUndefined();
    const c2 = await h.ok<{ caseId: string }>('import.commit', { previewId: a.p.previewId, aligned: true, alphabet: 'dna', alignment: 2 });
    // alignment 1 is not "already open" because alignment 2 is
    const b = await open(1);
    expect(b.q.existingCaseId).toBeUndefined();
    // alignment 2 is
    const again = await open(2);
    expect(again.q.existingCaseId).toBe(c2.caseId);
    const c1 = await h.ok<{ caseId: string }>('import.commit', { previewId: b.p.previewId, aligned: true, alphabet: 'dna', alignment: 1 });
    expect(c1.caseId).not.toBe(c2.caseId);
    const list = await h.ok<{ caseId: string; alias: string }[]>('cases.list');
    expect(list.map((x) => x.alias).sort()).toEqual(['two (first)', 'two (second)']);
    // and now each one is found by its own alignment
    expect((await open(1)).q.existingCaseId).toBe(c1.caseId);
    expect((await open(2)).q.existingCaseId).toBe(c2.caseId);
  });

  it('an alignment that cannot be read is refused when chosen, nothing is created, and the other opens', async () => {
    h = await startHarness();
    const path = writeFixture(h.work, 'bad.sto', TWO.replace('d  GG.GGG', 'd  GG.G'));
    const p = await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(path) });
    expect(p.canOpen).toBe(true);
    expect(p.alignments?.[1]?.problem).toBe('“d” has 4 columns but “c” has 6.');
    const q = await h.ok<ImportPreview>('import.revalidate', { previewId: p.previewId, aligned: true, alphabet: 'dna', alignment: 2 });
    expect(q.canOpen).toBe(false);
    const r = await h.call('import.commit', { previewId: p.previewId, aligned: true, alphabet: 'dna', alignment: 2 });
    expect(r.ok).toBe(false);
    expect((await h.ok<unknown[]>('cases.list')).length).toBe(0);
    const ok = await h.ok<ImportPreview>('import.revalidate', { previewId: p.previewId, aligned: true, alphabet: 'dna', alignment: 1 });
    expect(ok.canOpen).toBe(true);
  });

  it('a file with one alignment is named by its file as before, and has no list of alignments', async () => {
    h = await startHarness();
    const p = await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(writeFixture(h.work, 'one.sto', '# STOCKHOLM 1.0\n#=GF ID only\na  AC-T\nb  ACGT\n//\n')) });
    expect(p.alignments).toBeUndefined();
    expect(p.alignment).toBeUndefined();
    const { caseId } = await h.ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: true, alphabet: 'dna' });
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).alias).toBe('one');
  });
});

const DIR = process.env['SEQSTUDIO_ALIGNMENT_DIR'];
const STO = DIR ? join(DIR, 'Stockholm') : '';
describe.skipIf(!DIR || !existsSync(STO))('real Pfam and Rfam Stockholm files open end to end', () => {
  const files = DIR && existsSync(STO) ? readdirSync(STO).filter((f) => /\.(sth|seed\.txt)$/.test(f)) : [];
  it('every Pfam and Rfam seed file and every Stockholm example opens as an alignment once its kind of sequence is chosen, with its markup counted', async () => {
    h = await startHarness();
    const results: string[] = [];
    for (const f of files) {
      const p = await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(join(STO, f)) });
      expect(p.format, f).toBe('stockholm');
      expect(p.issues.some((i) => i.code === 'STOCKHOLM_MARKUP'), `${f} markup note`).toBe(true);
      let opened = false;
      for (const alphabet of ['protein', 'rna', 'dna'] as const) {
        const q = await h.ok<ImportPreview>('import.revalidate', { previewId: p.previewId, aligned: true, alphabet });
        if (q.canOpen) { opened = true; expect(q.hasGaps || q.recordCount > 0).toBe(true); break; }
      }
      results.push(`${f}:${opened}`);
      expect(opened, `${f} opens as protein, RNA or DNA: ${JSON.stringify(p.issues.filter((i) => i.severity === 'error').slice(0, 2))}`).toBe(true);
    }
    expect(results.length).toBe(files.length);
    expect(files.length).toBeGreaterThanOrEqual(20);
  });
});
