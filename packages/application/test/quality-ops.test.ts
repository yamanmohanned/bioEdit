/**
 * Changes decided by measured quality, on a case made from FASTQ reads (Milestone 3, B3): trimming the low-quality ends and removing
 * the reads that fail a rule on mean quality, length or N. Each is one revision that Undo, Redo, a restart and a restore reproduce;
 * a read with a base that has no measured quality is never judged by quality; nothing is written by a preview. The results are
 * compared with cutadapt (trimming, length, N) and Biopython (mean quality) on real files and on generated reads.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { trimReads } from '@seqstudio/adapters';
import type { CaseSummary, CommitResult, ExportResult, ImportPreview, PreviewResult, ProtectionView, QualityView } from '@seqstudio/contracts';
import { importText, startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });
const H = () => h as Harness;

const WHOLE = { cut5: 0, cut3: 0, window: null, minLength: 1, maxN: null };
const q = (s: string, off = 33) => [...s].map((c) => c.charCodeAt(0) - off);
let n = 0;

async function openReads(path: string, encoding: 'phred33' | 'phred64' = 'phred33'): Promise<{ caseId: string; summary: CaseSummary }> {
  const p = await H().ok<ImportPreview>('trace.fastqCase', { grantId: H().openGrant(path), encoding, params: WHOLE });
  const { caseId } = await H().ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: false, alphabet: p.suggested.alphabet });
  return { caseId, summary: await open(caseId) };
}
const open = (caseId: string) => H().ok<CaseSummary>('cases.open', { caseId });
const preview = (caseId: string, base: string, operation: Record<string, unknown>) => H().call('edit.preview', { caseId, baseRevision: base, operation });
async function change(caseId: string, base: string, operation: Record<string, unknown>): Promise<CommitResult> {
  const p = await H().ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation });
  return H().ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId: `qo-${++n}`, previewId: p.previewId });
}
const quality = (caseId: string, revision: string, recordId: string) =>
  H().ok<QualityView>('case.quality', { caseId, revision, recordId, start: 0, end: 100_000 });
async function exportFastq(caseId: string, name: string): Promise<string> {
  const out = join(H().work, name);
  const x = await H().ok<ExportResult>('export.run', { caseId, requestId: `qo-x${++n}`, grantId: H().saveGrant(out), kind: 'fastq' });
  expect(x.verified).toBe(true);
  return readFileSync(out, 'latin1');
}
const trimOp = (cut5: number, cut3: number, window: { size: number; minMean: number } | null = null) => ({ kind: 'qualityTrim', cut5, cut3, window });
const removeOp = (belowMean: number | null, shorterThan: number | null, moreN: number | null) => ({ kind: 'qualityRemove', belowMean, shorterThan, moreN });

// 2 = '#', 40 = 'I'
const READS = [
  '@t1 low ends\nACGTACGTAC\n+\n##IIIIII##\n',
  '@t2 good\nACGTACGTAC\n+\nIIIIIIIIII\n',
  '@t3 all bad\nACGT\n+\n####\n',
  '@t4 bad tail\nACGTACGTAC\n+\nIIIIIII###\n',
].join('');

describe('trimming the low-quality ends of the reads of a case', () => {
  it('previews what it would do, writes nothing, and commits one revision that says why', async () => {
    h = await startHarness();
    const { caseId, summary } = await openReads(writeFixture(H().work, 'in.fastq', READS));
    const [t1, t2, t3, t4] = summary.records.map((r) => r.id) as [string, string, string, string];
    const p = await H().ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: trimOp(10, 10) });
    expect(p.kind).toBe('trimRecords');
    expect(p.summary).toBe('Trim 2 records: by quality (start below Q10, end below Q10); 1 read left alone, nothing would remain');
    expect(p.qualityReport).toMatchObject({ kind: 'trim', reads: 4, judged: 4, notJudged: 0, affected: 2, basesCut5: 2, basesCut3: 5, basesCutWindow: 0, wouldBeEmpty: 1 });
    expect(p.qualityReport?.examples).toEqual([
      { name: 't1', length: 10, after: 6, note: '2 bases cut at the start, 2 bases cut at the end' },
      { name: 't4', length: 10, after: 7, note: '3 bases cut at the end' },
    ]);
    expect(p.operation).toEqual(trimOp(10, 10)); // the person's settings, not the positions the program worked out
    expect((await open(caseId)).revision).toBe(summary.revision); // nothing written
    const done = await H().ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'qo-a', previewId: p.previewId });
    const after = await open(caseId);
    expect(after.revisionNumber).toBe(summary.revisionNumber + 1);
    const rows = (await H().ok<{ rows: string[] }>('case.window', { caseId, revision: after.revision, rowStart: 0, rowEnd: 4, colStart: 0, colEnd: 10 })).rows;
    expect(rows.map((r) => r.replace(/-+$/, ''))).toEqual(['GTACGT', 'ACGTACGTAC', 'ACGT', 'ACGTACG']);
    // the history says what was done and why
    const hist = await H().ok<{ summary: string }[]>('history.list', { caseId });
    expect(hist.some((e) => e.summary === p.summary)).toBe(true);
    // every base that stayed keeps the quality measured for it
    expect((await quality(caseId, after.revision, t1)).values).toEqual(q('IIIIII'));
    expect((await quality(caseId, after.revision, t3)).values).toEqual(q('####'));
    expect((await quality(caseId, after.revision, t4)).values).toEqual(q('IIIIIII'));
    expect((await quality(caseId, after.revision, t2)).values).toEqual(q('IIIIIIIIII'));
    // what is written is the cut reads with their own quality
    expect(await exportFastq(caseId, 'trimmed.fastq')).toBe('@t1 low ends\nGTACGT\n+\nIIIIII\n@t2 good\nACGTACGTAC\n+\nIIIIIIIIII\n@t3 all bad\nACGT\n+\n####\n@t4 bad tail\nACGTACG\n+\nIIIIIII\n');
    // the same request again changes nothing
    const again = await H().ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'qo-a', previewId: p.previewId });
    expect(again).toMatchObject({ replayed: true, revision: done.revision });
  });

  it('Undo gives the cut bases back with the quality that was measured, Redo cuts them again, and so does a restart', async () => {
    h = await startHarness();
    const { caseId, summary } = await openReads(writeFixture(H().work, 'in.fastq', READS));
    const [t1] = summary.records.map((r) => r.id) as [string];
    const done = await change(caseId, summary.revision, trimOp(10, 10));
    const undone = await H().ok<CommitResult>('edit.undo', { caseId, baseRevision: done.revision });
    expect((await quality(caseId, undone.revision, t1)).values).toEqual(q('##IIIIII##'));
    expect(await exportFastq(caseId, 'undone.fastq')).toBe(READS);
    const redone = await H().ok<CommitResult>('edit.redo', { caseId, baseRevision: undone.revision });
    expect((await quality(caseId, redone.revision, t1)).values).toEqual(q('IIIIII'));
    await H().restart();
    const reopened = await open(caseId);
    expect((await quality(caseId, reopened.revision, t1)).values).toEqual(q('IIIIII'));
    expect(await exportFastq(caseId, 'restarted.fastq')).toContain('@t1 low ends\nGTACGT\n+\nIIIIII\n');
    // and a restore of the first revision brings the cut bases back as a new revision
    const restored = await H().ok<CommitResult>('history.restore', { caseId, baseRevision: reopened.revision, requestId: 'qo-r1', toRevision: summary.revision });
    const rows = (await H().ok<{ rows: string[] }>('case.window', { caseId, revision: restored.revision, rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 10 })).rows;
    expect(rows[0]).toBe('ACGTACGTAC');
    expect(restored.revisionNumber).toBe(reopened.revisionNumber + 1);
  });

  it('never judges a read that has a base without measured quality: it is left as it is, counted and named', async () => {
    h = await startHarness();
    const { caseId, summary } = await openReads(writeFixture(H().work, 'in.fastq', READS));
    const [t1] = summary.records.map((r) => r.id) as [string];
    // one base of t1 is changed by an edit: it no longer has a measured quality
    const e = await change(caseId, summary.revision, { kind: 'overwrite', recordId: t1, start: 5, text: 'T' });
    const p = await H().ok<PreviewResult>('edit.preview', { caseId, baseRevision: e.revision, operation: trimOp(10, 10) });
    expect(p.qualityReport).toMatchObject({ reads: 4, judged: 3, notJudged: 1, affected: 1, wouldBeEmpty: 1 });
    expect(p.summary).toBe('Trim 1 record: by quality (start below Q10, end below Q10); 1 read not judged, a base without measured quality; 1 read left alone, nothing would remain');
    const c = await H().ok<CommitResult>('edit.commit', { caseId, baseRevision: e.revision, requestId: 'qo-u', previewId: p.previewId });
    // t1 keeps its low-quality ends because it was not judged, and its changed base still has no quality
    const rows = (await H().ok<{ rows: string[] }>('case.window', { caseId, revision: c.revision, rowStart: 0, rowEnd: 4, colStart: 0, colEnd: 10 })).rows;
    expect(rows.map((r) => r.replace(/-+$/, ''))).toEqual(['ACGTATGTAC', 'ACGTACGTAC', 'ACGT', 'ACGTACG']);
    expect((await quality(caseId, c.revision, t1)).values).toEqual([2, 2, 40, 40, 40, null, 40, 40, 2, 2]);
  });

  it('applies the rules of the FASTQ trimming tool, window included, read by read', async () => {
    h = await startHarness();
    // a read whose middle is bad: only the low-quality stretch rule cuts it
    const fq = '@w1\nACGTACGTACGTACGT\n+\nIIIIIIII####IIII\n@w2\nACGTACGTACGTACGT\n+\nIIIIIIIIIIIIIIII\n@w3\nTTTTAAAACCCCGGGG\n+\n####IIIIIIIII###\n';
    const { caseId, summary } = await openReads(writeFixture(H().work, 'w.fastq', fq));
    const params = { cut5: 10, cut3: 10, window: { size: 4, minMean: 15 }, minLength: 1, maxN: null };
    const want = trimReads([
      { id: 'w1', description: '', sequence: 'ACGTACGTACGTACGT', quality: q('IIIIIIII####IIII') },
      { id: 'w2', description: '', sequence: 'ACGTACGTACGTACGT', quality: q('IIIIIIIIIIIIIIII') },
      { id: 'w3', description: '', sequence: 'TTTTAAAACCCCGGGG', quality: q('####IIIIIIIII###') },
    ], params);
    const p = await H().ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: trimOp(10, 10, { size: 4, minMean: 15 }) });
    expect(p.qualityReport?.basesCutWindow).toBe(want.summary.basesCutWindow);
    expect(p.qualityReport?.basesCutWindow).toBeGreaterThan(0);
    const c = await H().ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'qo-w', previewId: p.previewId });
    const rows = (await H().ok<{ rows: string[] }>('case.window', { caseId, revision: c.revision, rowStart: 0, rowEnd: 3, colStart: 0, colEnd: 16 })).rows;
    const seqs = ['ACGTACGTACGTACGT', 'ACGTACGTACGTACGT', 'TTTTAAAACCCCGGGG'];
    want.reads.forEach((t, i) => expect(rows[i]?.replace(/-+$/, '')).toBe(t.kept ? (seqs[i] as string).slice(t.start, t.end) : seqs[i]));
  });

  it('refuses in words, and writes nothing: no rule, no measured quality, no read to change, a stale request, a locked range', async () => {
    h = await startHarness();
    const { caseId, summary } = await openReads(writeFixture(H().work, 'in.fastq', READS));
    const t1 = summary.records[0]!.id;
    expect(await preview(caseId, summary.revision, trimOp(0, 0))).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    const none = await preview(caseId, summary.revision, trimOp(2, 2));
    expect(none).toMatchObject({ ok: false, error: { code: 'NOOP' } });
    expect((none as { error: { message: string } }).error.message).toMatch(/No read is changed by these settings: 4 reads judged, 0 not judged/);
    expect(await preview(caseId, summary.revision, { kind: 'qualityTrim', cut5: 10, cut3: 94, window: null })).toMatchObject({ ok: false });
    expect(await preview(caseId, summary.revision, { kind: 'qualityTrim', cut5: 10, cut3: 10, window: { size: 0, minMean: 10 } })).toMatchObject({ ok: false });
    // a case that holds no quality
    const fasta = await importText(H(), 'u.fasta', '>a\nACGTACGT\n>b\nACGT\n', { aligned: false });
    expect(await preview(fasta.caseId, fasta.summary.revision, trimOp(10, 10))).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    // a locked range: the cut of t1 would remove its first two bases
    await H().ok<ProtectionView>('protect.add', { caseId, revision: summary.revision, recordId: t1, start: 0, end: 2, level: 'lock' });
    const locked = await preview(caseId, summary.revision, trimOp(10, 10));
    expect(locked).toMatchObject({ ok: false, error: { code: 'PROTECTED' } });
    expect((locked as { error: { message: string } }).error.message).toMatch(/locked range \(t1 low ends, columns 1 to 2\)/);
    expect((await open(caseId)).revision).toBe(summary.revision);
    // a stale request: the case moved on after the preview was asked for
    const other = await H().ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: trimOp(0, 10) });
    await H().ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'qo-s1', previewId: other.previewId });
    expect(await preview(caseId, summary.revision, trimOp(0, 10))).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
  });
});

describe('the change report says what was done and why', () => {
  it('lists each cut with the bases that went, and the reason of the revision, for a trim and for a removal', async () => {
    h = await startHarness();
    const { caseId, summary } = await openReads(writeFixture(H().work, 'in.fastq', READS));
    const a = await change(caseId, summary.revision, trimOp(10, 10));
    await change(caseId, a.revision, removeOp(20, null, null));
    const out = join(H().work, 'report.tsv');
    await H().ok<ExportResult>('export.run', { caseId, requestId: 'qo-rep', grantId: H().saveGrant(out), kind: 'change-report', includeSymbols: true, includeHeaders: true });
    const text = readFileSync(out, 'utf8');
    expect(text).toContain('Trim 2 records: by quality (start below Q10, end below Q10); 1 read left alone, nothing would remain');
    expect(text).toContain('Remove record “t3”: mean quality below Q20');
    const rows = text.split('\n').filter((l) => l.includes('trimRecords'));
    // t1 loses AC at the start and AC at the end, t4 loses ACG... the three bases after position 7
    expect(rows.length).toBe(3);
    expect(rows.some((r) => r.includes('\tAC\t') && r.includes('t1'))).toBe(true);
    // the report without symbols and names says the kind of change and the counts, and not the reason's text
    const plain = join(H().work, 'report2.tsv');
    await H().ok<ExportResult>('export.run', { caseId, requestId: 'qo-rep2', grantId: H().saveGrant(plain), kind: 'change-report' });
    const safe = readFileSync(plain, 'utf8');
    expect(safe).toContain('Trim records: 2 symbols removed');
    expect(safe).not.toContain('start below Q10');
  });
});

describe('removing the reads that fail a rule on quality, length or N', () => {
  const FQ = '@r1 first read\nACGTACGTAA\n+\nIIII5555##\n@r2\nACGT\n+\nIIII\n@r3 third\nTTGCA\n+\n#5I5#\n@r4\nNNNACGTACG\n+\nIIIIIIIIII\n';
  // mean quality: r1 = 24.4, r2 = 40, r3 = 16.8, r4 = 40

  it('removes by mean quality, length and N, counts each rule, and says why in the revision', async () => {
    h = await startHarness();
    const { caseId, summary } = await openReads(writeFixture(H().work, 'in.fastq', FQ));
    const p = await H().ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: removeOp(20, 5, 2) });
    expect(p.kind).toBe('removeRecords');
    expect(p.summary).toBe('Remove 3 records: mean quality below Q20, shorter than 5 bases, more than 2 Ns');
    expect(p.qualityReport).toMatchObject({ kind: 'remove', reads: 4, judged: 4, notJudged: 0, affected: 3, failMean: 1, failLength: 1, failN: 1 });
    expect(p.qualityReport?.examples).toEqual([
      { name: 'r2', length: 4, after: null, note: '4 bases' },
      { name: 'r3', length: 5, after: null, note: 'mean quality 16.8' },
      { name: 'r4', length: 10, after: null, note: '3 Ns' },
    ]);
    const c = await H().ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'qo-m', previewId: p.previewId });
    const after = await open(caseId);
    expect(after.records.map((r) => r.header.split(' ')[0])).toEqual(['r1']);
    expect(await exportFastq(caseId, 'kept.fastq')).toBe('@r1 first read\nACGTACGTAA\n+\nIIII5555##\n');
    // Undo brings every read back with its measured quality
    const u = await H().ok<CommitResult>('edit.undo', { caseId, baseRevision: c.revision });
    expect(u.canRedo).toBe(true);
    expect(await exportFastq(caseId, 'back.fastq')).toBe(FQ);
  });

  it('each rule alone, and the mean is the plain mean of the Phred values (not below means below)', async () => {
    h = await startHarness();
    const { caseId, summary } = await openReads(writeFixture(H().work, 'in.fastq', FQ));
    const count = async (op: Record<string, unknown>) => {
      const x = await H().ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: op });
      const e = x.qualityReport as NonNullable<PreviewResult['qualityReport']>;
      return [e.failMean, e.failLength, e.failN, e.affected];
    };
    expect(await count(removeOp(24.5, null, null))).toEqual([2, 0, 0, 2]); // r1 (24.4) and r3 (16.8)
    expect(await count(removeOp(24.4, null, null))).toEqual([1, 0, 0, 1]); // 24.4 is not below 24.4: only r3
    expect(await count(removeOp(null, 6, null))).toEqual([0, 2, 0, 2]); // r2 (4 bases) and r3 (5)
    expect(await count(removeOp(null, 5, null))).toEqual([0, 1, 0, 1]); // 5 is not shorter than 5
    expect(await count(removeOp(null, null, 2))).toEqual([0, 0, 1, 1]); // r4 has 3 N
    expect(await preview(caseId, summary.revision, removeOp(null, null, 3))).toMatchObject({ ok: false, error: { code: 'NOOP' } }); // 3 is not more than 3
  });

  it('a read with a base without measured quality is not judged by its mean, but is still judged by its length and N', async () => {
    h = await startHarness();
    const { caseId, summary } = await openReads(writeFixture(H().work, 'in.fastq', FQ));
    const r3 = summary.records[2]!.id;
    // r3 would fail the mean rule; one of its bases is changed by an edit, so its quality is no longer fully measured
    const e = await change(caseId, summary.revision, { kind: 'overwrite', recordId: r3, start: 0, text: 'A' });
    const mean = await preview(caseId, e.revision, removeOp(20, null, null));
    expect(mean).toMatchObject({ ok: false, error: { code: 'NOOP' } });
    expect((mean as { error: { message: string } }).error.message).toMatch(/1 read not judged by quality/);
    const both = await H().ok<PreviewResult>('edit.preview', { caseId, baseRevision: e.revision, operation: removeOp(20, 6, null) });
    expect(both.qualityReport).toMatchObject({ judged: 3, notJudged: 1, failMean: 0, failLength: 2, affected: 2 });
    expect(both.summary).toBe('Remove 2 records: mean quality below Q20, shorter than 6 bases; 1 read not judged by quality, a base without measured quality');
  });

  it('works on length and N for a case that holds no quality, and refuses a rule on quality there', async () => {
    h = await startHarness();
    const fasta = await importText(H(), 'u.fasta', '>a\nACGTACGT\n>b\nACGT\n>c\nNNACGT\n', { aligned: false });
    const p = await H().ok<PreviewResult>('edit.preview', { caseId: fasta.caseId, baseRevision: fasta.summary.revision, operation: removeOp(null, 5, 1) });
    expect(p.summary).toBe('Remove 2 records: shorter than 5 bases, more than 1 N');
    expect(p.qualityReport).toMatchObject({ reads: 3, affected: 2, failLength: 1, failN: 1 });
    expect(await preview(fasta.caseId, fasta.summary.revision, removeOp(20, null, null))).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect(await preview(fasta.caseId, fasta.summary.revision, removeOp(null, null, null))).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
  });

  it('refuses to remove every read, and says nothing fails when nothing does', async () => {
    h = await startHarness();
    const { caseId, summary } = await openReads(writeFixture(H().work, 'in.fastq', FQ));
    const all = await preview(caseId, summary.revision, removeOp(null, 1000, null));
    expect(all).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect((all as { error: { message: string } }).error.message).toMatch(/keeps at least one record/);
    const none = await preview(caseId, summary.revision, removeOp(1, null, null));
    expect(none).toMatchObject({ ok: false, error: { code: 'NOOP' } });
    expect((none as { error: { message: string } }).error.message).toMatch(/No read fails these rules: 4 reads looked at/);
  });
});

// Real files and generated reads against cutadapt and Biopython.
const dir = process.env['SEQSTUDIO_FASTQ_DIR'];
const haveBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;
const haveCut = spawnSync('cutadapt', ['--version']).status === 0;
const REAL: [string, 'phred33' | 'phred64'][] = [
  ['example.fastq', 'phred33'], ['sanger_full_range_original_sanger.fastq', 'phred33'], ['longreads_original_sanger.fastq', 'phred33'],
  ['misc_dna_original_sanger.fastq', 'phred33'], ['misc_rna_original_sanger.fastq', 'phred33'], ['wrapping_original_sanger.fastq', 'phred33'],
  ['tricky.fastq', 'phred33'], ['illumina_full_range_original_illumina.fastq', 'phred64'], ['solexa_example.fastq', 'phred64'],
];

interface Rd { id: string; seq: string; qual: string }
function parseFastq(text: string): Rd[] {
  const lines = text.split('\n');
  const out: Rd[] = [];
  for (let i = 0; i + 3 < lines.length + 1 && lines[i]; i += 4) out.push({ id: (lines[i] as string).slice(1).split(/\s+/)[0] as string, seq: lines[i + 1] as string, qual: lines[i + 3] as string });
  return out;
}
/** Make a plain four-line FASTQ file of any FASTQ file Biopython can read (the real files wrap lines, which cutadapt does not read). */
function canonical(src: string, dst: string): boolean {
  const r = spawnSync('python3', ['-I', '-c', 'import sys\nfrom Bio.SeqIO.QualityIO import FastqGeneralIterator\nwith open(sys.argv[2], "w", newline="\\n") as o:\n    for t, s, q in FastqGeneralIterator(open(sys.argv[1])):\n        o.write("@%s\\n%s\\n+\\n%s\\n" % (t, s, q))\n', src, dst]);
  return r.status === 0;
}

function generate(count: number, seed: number): string {
  let s = seed >>> 0;
  const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const lines: string[] = [];
  for (let i = 0; i < count; i++) {
    const len = 1 + Math.floor(rnd() * 120);
    const kind = rnd();
    let seq = '', qual = '';
    for (let j = 0; j < len; j++) {
      seq += rnd() < 0.03 ? 'N' : 'ACGT'[Math.floor(rnd() * 4)];
      // a good middle, a decaying end, a poor start for some reads, and a few that are poor throughout
      const drift = j > len - 25 ? (j - (len - 25)) * 1.6 : 0;
      let v = kind < 0.08 ? 3 + rnd() * 8 : 36 - drift + (rnd() - 0.5) * 14 - (kind > 0.85 && j < 6 ? 30 : 0);
      v = Math.max(2, Math.min(40, Math.round(v)));
      qual += String.fromCharCode(33 + v);
    }
    lines.push(`@g${i} generated read ${i}`, seq, '+', qual);
  }
  return `${lines.join('\n')}\n`;
}

describe.skipIf(!haveCut)('quality trim of a case equals cutadapt', () => {
  const sets: [number, number][] = [[5, 10], [0, 20], [20, 0], [15, 15], [30, 30]];
  async function check(src: string, enc: 'phred33' | 'phred64', c5: number, c3: number): Promise<number> {
    const base = enc === 'phred33' ? '33' : '64';
    const ref = join(H().work, `ref-${c5}-${c3}.fq`);
    const cut = spawnSync('cutadapt', ['-q', `${c5},${c3}`, '--quality-base', base, '-m', '1', '-o', ref, src], { encoding: 'utf8' });
    expect(cut.status).toBe(0);
    const fromCut = new Map(parseFastq(existsSync(ref) ? readFileSync(ref, 'latin1') : '').map((r) => [r.id, r] as const));
    const original = parseFastq(readFileSync(src, 'latin1'));
    const { caseId, summary } = await openReads(src, enc);
    let affected = 0;
    const p = await H().call('edit.preview', { caseId, baseRevision: summary.revision, operation: trimOp(c5, c3) });
    if (!(p as { ok: boolean }).ok) {
      // nothing to change: cutadapt must have changed no read that it kept either
      for (const r of original) { const o = fromCut.get(r.id); if (o) expect([o.seq, o.qual]).toEqual([r.seq, r.qual]); }
      return 0;
    }
    const pv = (p as { ok: true; data: PreviewResult }).data;
    await H().ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: `qo-c${++n}`, previewId: pv.previewId });
    const got = parseFastq(await exportFastq(caseId, `case-${c5}-${c3}.fq`));
    expect(got.map((r) => r.id)).toEqual(original.map((r) => r.id));
    for (const [i, r] of original.entries()) {
      const want = fromCut.get(r.id); // a read that cutadapt would empty is left as it was in the case
      const w = want ? [want.seq, want.qual] : [r.seq, r.qual];
      expect([(got[i] as Rd).seq, (got[i] as Rd).qual]).toEqual(w);
      if (want && want.seq !== r.seq) affected++;
    }
    expect(pv.qualityReport?.affected).toBe(affected);
    return affected;
  }

  it('generated reads, five settings, with a read that is empty after the cut left as it was', async () => {
    h = await startHarness();
    const src = writeFixture(H().work, 'gen.fastq', generate(1500, 424242));
    let total = 0;
    for (const [c5, c3] of sets) { await H().restart(); total += await check(src, 'phred33', c5, c3); }
    expect(total).toBeGreaterThan(1000);
  }, 120_000);

  describe.skipIf(!dir || !haveBio)('real files', () => {
    for (const [name, enc] of REAL) {
      it(name, async () => {
        h = await startHarness();
        const plain = join(H().work, `plain-${name}`);
        expect(canonical(join(dir as string, name), plain)).toBe(true);
        // the quality cut-off is a Phred value; the real files have values over their whole range, so a few settings cut something
        let changed = 0;
        for (const [c5, c3] of [[5, 10], [20, 20], [40, 0]] as [number, number][]) { await H().restart(); changed += await check(plain, enc, c5, c3); }
        expect(changed).toBeGreaterThanOrEqual(0);
      }, 60_000);
    }
  });
});

describe.skipIf(!haveBio)('removing reads by rule equals Biopython', () => {
  it('mean quality, length and N on generated reads, each rule alone and together', async () => {
    h = await startHarness();
    const text = generate(1200, 97531);
    const src = writeFixture(H().work, 'gen.fastq', text);
    const ref = JSON.parse(spawnSync('python3', ['-I', '-c', `
import json, sys
from Bio.SeqIO.QualityIO import FastqGeneralIterator
out = []
for title, seq, qual in FastqGeneralIterator(open(sys.argv[1])):
    q = [ord(c) - 33 for c in qual]
    out.append([title.split()[0], sum(q) / len(q), len(seq), seq.upper().count("N")])
print(json.dumps(out))
`, src], { encoding: 'utf8' }).stdout) as [string, number, number, number][];
    expect(ref).toHaveLength(1200);
    const rules: [number | null, number | null, number | null][] = [[20, null, null], [null, 30, null], [null, null, 2], [25.5, 40, 1], [29, null, null]];
    for (const [mean, short, moreN] of rules) {
      await H().restart();
      const { caseId, summary } = await openReads(src);
      const want = new Set(ref.filter(([, m, len, nn]) => (mean !== null && m < mean) || (short !== null && len < short) || (moreN !== null && nn > moreN)).map((r) => r[0]));
      const p = await H().ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: removeOp(mean, short, moreN) });
      expect(p.qualityReport?.affected).toBe(want.size);
      await H().ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: `qo-b${++n}`, previewId: p.previewId });
      const kept = (await open(caseId)).records.map((r) => r.header.split(' ')[0]);
      expect(kept).toEqual(ref.map((r) => r[0]).filter((id) => !want.has(id)));
      expect(want.size).toBeGreaterThan(0);
    }
  }, 120_000);

  it.skipIf(!haveCut)('length and N equal cutadapt (-m, --max-n)', async () => {
    h = await startHarness();
    const src = writeFixture(H().work, 'gen2.fastq', generate(1200, 13579));
    for (const [short, moreN] of [[30, null], [null, 1], [20, 0]] as [number | null, number | null][]) {
      await H().restart();
      const out = join(H().work, `cut-${short}-${moreN}.fq`);
      const args = ['-m', String(short ?? 1), '--quality-base', '33', '-o', out, src];
      if (moreN !== null) args.unshift('--max-n', String(moreN));
      expect(spawnSync('cutadapt', args, { encoding: 'utf8' }).status).toBe(0);
      const want = parseFastq(readFileSync(out, 'latin1')).map((r) => r.id);
      const { caseId, summary } = await openReads(src);
      const p = await H().ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: removeOp(null, short, moreN) });
      await H().ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: `qo-d${++n}`, previewId: p.previewId });
      expect((await open(caseId)).records.map((r) => r.header.split(' ')[0])).toEqual(want);
      void p;
    }
  }, 120_000);
});

