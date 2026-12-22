/**
 * A case made from FASTQ reads keeps the quality the instrument measured next to the sequence. These tests open reads as a case, edit
 * it through the ordinary operations, close and reopen it, undo and redo, and write it back as FASTQ: the quality of a base the edits
 * never touched is the measured one, a changed or added base has none, and the file written equals the file the FASTQ viewer writes
 * for the same edits, byte for byte. Real files from Biopython's tests are read back with Biopython.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, CommitResult, ExportResult, FastqEditOp, FastqEditSaveResult, ImportPreview, PreviewResult, QualityView, Readout } from '@seqstudio/contracts';
import { startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

// I = 40, 5 = 20, # = 2
const FQ = '@r1 first read\nACGTACGTAA\n+\nIIII5555##\n@r2\nACGT\n+\nIIII\n@r3 third\nTTGCA\n+\n#5I5#\n';
const q = (s: string, off = 33) => [...s].map((c) => c.charCodeAt(0) - off);
const WHOLE = { cut5: 0, cut3: 0, window: null, minLength: 1, maxN: null };

async function openReads(h: Harness, path: string, encoding: 'phred33' | 'phred64' = 'phred33', params = WHOLE): Promise<{ caseId: string; summary: CaseSummary }> {
  const p = await h.ok<ImportPreview>('trace.fastqCase', { grantId: h.openGrant(path), encoding, params });
  const { caseId } = await h.ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: false, alphabet: p.suggested.alphabet });
  return { caseId, summary: await h.ok<CaseSummary>('cases.open', { caseId }) };
}

let n = 0;
async function change(h: Harness, caseId: string, base: string, operation: Record<string, unknown>): Promise<CommitResult> {
  const pv = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation });
  return h.ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId: `fq-${++n}`, previewId: pv.previewId });
}
const qualityOf = async (h: Harness, caseId: string, revision: string, recordId: string, end = 100_000) =>
  h.ok<QualityView>('case.quality', { caseId, revision, recordId, start: 0, end });

describe('quality stored with a case made from FASTQ reads', () => {
  it('keeps every measured quality, says where it came from, and reads it back after the case is closed and reopened', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'in.fastq', FQ);
    const { caseId, summary } = await openReads(h, src);
    expect(summary.quality).toMatchObject({ encoding: 'phred33', fileName: 'in.fastq', readsInFile: 3, readsInCase: 3, trimming: null, path: src });
    expect(summary.quality?.digest).toMatch(/^[0-9a-f]{64}$/);
    const ids = summary.records.map((r) => r.id);
    const whole = await Promise.all(ids.map((id) => qualityOf(h!, caseId, summary.revision, id)));
    expect(whole.map((v) => v.values)).toEqual([q('IIII5555##'), q('IIII'), q('#5I5#')]);
    expect(whole[0]).toMatchObject({ length: 10, measured: 10, unknown: 0, min: 2, max: 40, mean: 24.4 });
    // a range, and the readout of a base
    expect((await h.ok<QualityView>('case.quality', { caseId, revision: summary.revision, recordId: ids[0], start: 3, end: 6 })).values).toEqual([40, 20, 20]);
    const r = await h.ok<Readout>('case.readout', { caseId, revision: summary.revision, recordId: ids[0], column: 4 });
    expect(r.quality).toEqual({ value: 20, measured: 10, unknown: 0 });
    // after a restart the case holds the same quality, and the summary still says where it came from
    await h.restart();
    const again = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(again.quality).toEqual(summary.quality);
    expect((await qualityOf(h, caseId, again.revision, ids[2]!)).values).toEqual(q('#5I5#'));
  });

  it('follows edits: a changed or added base has no quality, the others keep theirs, a deleted base takes its quality with it', async () => {
    h = await startHarness();
    const { caseId, summary } = await openReads(h, writeFixture(h.work, 'in.fastq', FQ));
    const [a, b] = summary.records.map((r) => r.id) as [string, string];
    const sub = await change(h, caseId, summary.revision, { kind: 'overwrite', recordId: a, start: 2, text: 'T' });
    expect((await qualityOf(h, caseId, sub.revision, a)).values).toEqual([40, 40, null, 40, 20, 20, 20, 20, 2, 2]);
    const ins = await change(h, caseId, sub.revision, { kind: 'insertSymbols', recordId: a, at: 5, text: 'NN' });
    expect((await qualityOf(h, caseId, ins.revision, a)).values).toEqual([40, 40, null, 40, 20, null, null, 20, 20, 20, 2, 2]);
    const del = await change(h, caseId, ins.revision, { kind: 'deleteSymbols', recordId: a, start: 0, end: 2 });
    const v = await qualityOf(h, caseId, del.revision, a);
    expect(v.values).toEqual([null, 40, 20, null, null, 20, 20, 20, 2, 2]);
    expect(v).toMatchObject({ length: 10, measured: 7, unknown: 3, min: 2, max: 40 });
    expect(v.mean).toBeCloseTo((40 + 20 + 20 + 20 + 20 + 2 + 2) / 7, 10);
    // the readout of a changed base says it is unknown; the other records are not affected
    expect((await h.ok<Readout>('case.readout', { caseId, revision: del.revision, recordId: a, column: 0 })).quality).toEqual({ value: null, measured: 7, unknown: 3 });
    expect((await qualityOf(h, caseId, del.revision, b)).values).toEqual(q('IIII'));
    // every earlier revision still answers with its own quality
    expect((await qualityOf(h, caseId, summary.revision, a)).values).toEqual(q('IIII5555##'));
    expect((await qualityOf(h, caseId, sub.revision, a)).unknown).toBe(1);
    // the measured base put back brings its measured quality back; another base does not
    const sameAgain = await change(h, caseId, del.revision, { kind: 'overwrite', recordId: b, start: 1, text: 'T' });
    const putBack = await change(h, caseId, sameAgain.revision, { kind: 'overwrite', recordId: b, start: 1, text: 'C' });
    expect((await qualityOf(h, caseId, sameAgain.revision, b)).values).toEqual([40, null, 40, 40]);
    expect((await qualityOf(h, caseId, putBack.revision, b)).values).toEqual(q('IIII'));
  });

  it('undo and redo give the quality of the revision they land on, also after the case is closed and reopened', async () => {
    h = await startHarness();
    const { caseId, summary } = await openReads(h, writeFixture(h.work, 'in.fastq', FQ));
    const a = summary.records[0]!.id;
    const c1 = await change(h, caseId, summary.revision, { kind: 'insertSymbols', recordId: a, at: 0, text: 'G' });
    const c2 = await change(h, caseId, c1.revision, { kind: 'deleteSymbols', recordId: a, start: 4, end: 6 });
    // G inserted at the front (unknown); then the 5th and 6th bases of GACGTACGTAA (T, A: measured 40 and 20) are deleted
    const atC1 = [null, ...q('IIII5555##')];
    expect((await qualityOf(h, caseId, c1.revision, a)).values).toEqual(atC1);
    const atC2 = (await qualityOf(h, caseId, c2.revision, a)).values;
    expect(atC2).toEqual([null, 40, 40, 40, 20, 20, 20, 2, 2]);
    const u1 = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: c2.revision });
    expect(u1.revision).toBe(c1.revision);
    expect((await qualityOf(h, caseId, u1.revision, a)).values).toEqual([null, ...q('IIII5555##')]);
    const u2 = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: u1.revision });
    expect((await qualityOf(h, caseId, u2.revision, a)).values).toEqual(q('IIII5555##'));
    // a different edit after the undo starts a branch; the quality of both branches is kept apart
    const branch = await change(h, caseId, u2.revision, { kind: 'overwrite', recordId: a, start: 9, text: 'G' });
    expect((await qualityOf(h, caseId, branch.revision, a)).values).toEqual([...q('IIII5555#'), null]);
    expect((await qualityOf(h, caseId, c2.revision, a)).values).toEqual(atC2);
    await h.restart();
    const again = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(again.revision).toBe(branch.revision);
    expect((await qualityOf(h, caseId, again.revision, a)).values).toEqual([...q('IIII5555#'), null]);
    expect((await qualityOf(h, caseId, c2.revision, a)).values).toEqual(atC2);
    // restoring a revision adds a new one with that revision's text. A base the restore has to bring back was removed on the way, so it
    // is a new base again and has no measured quality; Undo and Redo, which only move along the history, do keep it.
    const toC2 = await h.ok<CommitResult>('history.restore', { caseId, baseRevision: again.revision, requestId: 'fq-restore', toRevision: c2.revision });
    expect((await qualityOf(h, caseId, toC2.revision, a)).values).toEqual(atC2); // nothing was removed on the way: the same quality
    const toRoot = await h.ok<CommitResult>('history.restore', { caseId, baseRevision: toC2.revision, requestId: 'fq-restore-2', toRevision: summary.revision });
    expect((await qualityOf(h, caseId, toRoot.revision, a)).values).toEqual([40, 40, 40, null, null, 20, 20, 20, 2, 2]);
  });

  it('keeps cases apart: another case from the same file, an alignment made from it, and a case that holds no quality', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'in.fastq', FQ);
    const one = await openReads(h, src);
    const two = await openReads(h, src);
    expect(two.caseId).not.toBe(one.caseId);
    const a = one.summary.records[0]!.id;
    const edited = await change(h, one.caseId, one.summary.revision, { kind: 'overwrite', recordId: a, start: 0, text: 'T' });
    expect((await qualityOf(h, one.caseId, edited.revision, a)).unknown).toBe(1);
    expect((await qualityOf(h, two.caseId, two.summary.revision, a)).values).toEqual(q('IIII5555##'));
    // an alignment made from its reads is another case (a derived copy): it holds no quality, and says so
    const aligned = await h.ok<{ caseId: string; parentCaseId: string }>('analysis.align', { caseId: one.caseId, revision: edited.revision, requestId: 'fq-align', engine: 'centre-star' });
    expect(aligned.caseId).not.toBe(one.caseId);
    expect(aligned.parentCaseId).toBe(one.caseId);
    const sum = await h.ok<CaseSummary>('cases.open', { caseId: aligned.caseId });
    expect(sum.derivedFrom).toMatchObject({ parentCaseId: one.caseId });
    expect(sum.quality).toBeNull();
    expect(await h.call('case.quality', { caseId: aligned.caseId, revision: sum.revision, recordId: sum.records[0]!.id, start: 0, end: 4 })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await h.call('export.run', { caseId: aligned.caseId, requestId: 'fq-x-aligned', grantId: h.saveGrant(join(h.work, 'aligned.fastq')), kind: 'fastq' })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    // the case it came from is as it was
    expect((await qualityOf(h, one.caseId, edited.revision, a)).unknown).toBe(1);
    // a FASTA case
    const fa = writeFixture(h.work, 'a.fasta', '>a\nACGT\n>b\nACGA\n');
    const p = await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(fa) });
    const { caseId } = await h.ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: false, alphabet: 'dna' });
    const plain = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(plain.quality).toBeNull();
    expect(await h.call('case.quality', { caseId, revision: plain.revision, recordId: plain.records[0]!.id, start: 0, end: 4 })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect((await h.ok<Readout>('case.readout', { caseId, revision: plain.revision, recordId: plain.records[0]!.id, column: 1 })).quality).toBeUndefined();
    const out = join(h.work, 'plain.fastq');
    expect(await h.call('export.run', { caseId, requestId: 'fq-x0', grantId: h.saveGrant(out), kind: 'fastq' })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect(existsSync(out)).toBe(false);
  });

  it('reads of equal length opened as an alignment keep their quality through gaps: a gap has none, the bases around it keep theirs', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'eq.fastq', '@e1\nACGTAC\n+\nIII555\n@e2\nTTGCAA\n+\n#5I5#I\n');
    const p = await h.ok<ImportPreview>('trace.fastqCase', { grantId: h.openGrant(src), params: WHOLE });
    const { caseId } = await h.ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: true, alphabet: 'dna' });
    const summary = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(summary.aligned).toBe(true);
    const [a, b] = summary.records.map((r) => r.id) as [string, string];
    // a gap goes between the 3rd and 4th base of the first read (the second read gets a column of its own)
    const gap = await change(h, caseId, summary.revision, { kind: 'insertGaps', recordId: a, at: 3, count: 2, strategy: 'add-columns' });
    const rows = await h.ok<{ rows: string[] }>('case.window', { caseId, revision: gap.revision, rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 8 });
    expect(rows.rows).toEqual(['ACG--TAC', 'TTG--CAA']);
    expect((await qualityOf(h, caseId, gap.revision, a)).values).toEqual(q('III555'));
    expect((await qualityOf(h, caseId, gap.revision, b)).values).toEqual(q('#5I5#I'));
    // the readout of a base after the gap is the quality of that base, and a gap column has none
    const after = await h.ok<Readout>('case.readout', { caseId, revision: gap.revision, recordId: a, column: 5 });
    expect(after).toMatchObject({ sequence: 4, symbol: 'T', quality: { value: 20, measured: 6, unknown: 0 } });
    expect((await h.ok<Readout>('case.readout', { caseId, revision: gap.revision, recordId: a, column: 3 })).quality).toBeUndefined();
    // changing a base next to the gap, in the alignment's own columns, makes only that base unknown
    const sub = await change(h, caseId, gap.revision, { kind: 'overwrite', recordId: a, start: 5, text: 'A' });
    expect((await qualityOf(h, caseId, sub.revision, a)).values).toEqual([40, 40, 40, null, 20, 20]);
    // the file written has the bases and qualities of the reads, without the gaps, and says so
    const out = join(h.work, 'eq-out.fastq');
    const x = await h.ok<ExportResult>('export.run', { caseId, requestId: 'fq-gap', grantId: h.saveGrant(out), kind: 'fastq', declaredQuality: 12 });
    expect(x.verified).toBe(true);
    expect(x.notes?.some((t) => /^4 gaps in the rows were left out/.test(t))).toBe(true);
    expect(readFileSync(out, 'latin1')).toBe('@e1\nACGAAC\n+\nIII-55\n@e2\nTTGCAA\n+\n#5I5#I\n');
  });

  it('refuses reads that hold a gap character, which is not a base and would shift every quality after it', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'gap.fastq', '@g1\nACGTAC\n+\nIIIIII\n@g2\nAC-TAC\n+\nIIIIII\n');
    const r = await h.call('trace.fastqCase', { grantId: h.openGrant(src), params: WHOLE });
    expect(r).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect((r as { error: { message: string } }).error.message).toMatch(/Read 2 \(g2\) has a "-" in its bases/);
    expect(await h.ok<unknown[]>('cases.list')).toHaveLength(0);
    // when trimming cuts the "-" off (the quality there is low) the rest can be opened
    const low = writeFixture(h.work, 'gap2.fastq', '@g1\nACGTAC\n+\nIIIIII\n@g2\nACGT-C\n+\nIIII##\n');
    const ok = await h.ok<ImportPreview>('trace.fastqCase', { grantId: h.openGrant(low), params: { ...WHOLE, cut3: 10 } });
    expect(ok.records.map((x) => x.length)).toEqual([6, 4]);
  });

  it('does not take another file for the case that holds these reads: the same bases with other quality, or no quality, are not the same case', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'a.fastq', FQ);
    const { caseId } = await openReads(h, src);
    // the same file again: it is the case that exists
    const again = await h.ok<ImportPreview>('trace.fastqCase', { grantId: h.openGrant(src), params: WHOLE });
    expect(again.existingCaseId).toBe(caseId);
    // the same names and bases, other quality values: a different case
    const other = writeFixture(h.work, 'b.fastq', FQ.replace('IIII5555##', 'IIII5555II'));
    const p = await h.ok<ImportPreview>('trace.fastqCase', { grantId: h.openGrant(other), params: WHOLE });
    expect(p.digest).toBe(again.digest); // the sequences and names are the same text
    expect(p.existingCaseId).toBeUndefined();
    // the same file read on the other scale gives other quality values: a different case
    const hh = writeFixture(h.work, 'hh.fastq', '@p1\nACGT\n+\nhhhh\n');
    const as33 = await openReads(h, hh, 'phred33');
    const as64 = await h.ok<ImportPreview>('trace.fastqCase', { grantId: h.openGrant(hh), encoding: 'phred64', params: WHOLE });
    expect(as64.existingCaseId).toBeUndefined();
    expect((await h.ok<ImportPreview>('trace.fastqCase', { grantId: h.openGrant(hh), encoding: 'phred33', params: WHOLE })).existingCaseId).toBe(as33.caseId);
    // a FASTA file with exactly the text of the reads is not the case that holds quality either
    const fa = writeFixture(h.work, 'same.fasta', `>r1 first read\nACGTACGTAA\n>r2\nACGT\n>r3 third\nTTGCA\n`);
    expect((await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(fa) })).existingCaseId).toBeUndefined();
    // and the other way round: reads are not the plain FASTA case
    const plain = await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(fa) });
    await h.ok('import.commit', { previewId: plain.previewId, aligned: false, alphabet: 'dna' });
    expect((await h.ok<ImportPreview>('trace.fastqCase', { grantId: h.openGrant(src), params: WHOLE })).existingCaseId).toBe(caseId);
    expect((await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(fa) })).existingCaseId).toBeDefined();
  });

  it('cuts the quality with the bases when the reads are trimmed before the case is made', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'in.fastq', FQ);
    const { caseId, summary } = await openReads(h, src, 'phred33', { cut5: 0, cut3: 3, window: null, minLength: 3, maxN: null });
    // r1: the end below Q3 is cut (IIII5555## -> IIII5555), r2 is 4 bases, r3 #5I5# -> #5I5 (cut 3 at the end: '#' is Q2)
    expect(summary.records.map((r) => r.symbols)).toEqual([8, 4, 4]);
    expect(summary.quality).toMatchObject({ readsInFile: 3, readsInCase: 3, trimming: expect.stringMatching(/end trimmed below Q3/) });
    expect((await qualityOf(h, caseId, summary.revision, summary.records[0]!.id)).values).toEqual(q('IIII5555'));
    expect((await qualityOf(h, caseId, summary.revision, summary.records[2]!.id)).values).toEqual(q('#5I5'));
    // the trimming is stated in the notes of an export
    const out = join(h.work, 'trimmed-case.fastq');
    const x = await h.ok<ExportResult>('export.run', { caseId, requestId: 'fq-x1', grantId: h.saveGrant(out), kind: 'fastq' });
    expect(x.verified).toBe(true);
    expect(x.notes?.some((t) => /trimmed before this case was made/.test(t))).toBe(true);
    expect(readFileSync(out, 'latin1')).toBe('@r1 first read [trimmed to bases 1-8 of 10]\nACGTACGT\n+\nIIII5555\n@r2\nACGT\n+\nIIII\n@r3 third [trimmed to bases 1-4 of 5]\nTTGC\n+\n#5I5\n');
  });

  it('survives a backup and a restore with its quality, and an export is refused where no quality can be written', async () => {
    h = await startHarness();
    const { caseId, summary } = await openReads(h, writeFixture(h.work, 'in.fastq', FQ));
    const a = summary.records[0]!.id;
    const c = await change(h, caseId, summary.revision, { kind: 'insertSymbols', recordId: a, at: 3, text: 'C' });
    const bk = join(h.work, 'case.ssbackup');
    await h.ok('backup.create', { caseId, grantId: h.saveGrant(bk) });
    const r = await h.ok<{ caseId: string }>('backup.restore', { grantId: h.openGrant(bk) });
    const back = await h.ok<CaseSummary>('cases.open', { caseId: r.caseId });
    expect(back.quality).toEqual(summary.quality);
    expect((await qualityOf(h, r.caseId, back.revision, a)).values).toEqual([40, 40, 40, null, 40, 20, 20, 20, 20, 2, 2]);
    expect(back.revision).toBe(c.revision);
    // unknown quality and no declaration: nothing is written
    const out = join(h.work, 'out.fastq');
    const refused = await h.call('export.run', { caseId, requestId: 'fq-x2', grantId: h.saveGrant(out), kind: 'fastq' });
    expect(refused).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect((refused as { error: { message: string } }).error.message).toMatch(/1 base in r1 \(1\) has no measured quality.*cannot hold an unknown quality\. Nothing was written/);
    expect(existsSync(out)).toBe(false);
    // undone, every base is measured again and the file is written without any declaration
    const u = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: c.revision });
    const ok = await h.ok<ExportResult>('export.run', { caseId, requestId: 'fq-x3', grantId: h.saveGrant(out), kind: 'fastq' });
    expect(ok).toMatchObject({ verified: true, revision: u.revision });
    expect(ok.notes?.[1]).toBe('Every quality value is the one the instrument measured.');
    expect(readFileSync(out, 'latin1')).toBe(FQ);
  });
});

describe('writing a case back as FASTQ', () => {
  it('writes the file the FASTQ viewer writes for the same edits, byte for byte, and declares what it did not measure', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'in.fastq', FQ);
    const ops: FastqEditOp[] = [{ kind: 'substitute', at: 2, base: 'T' }, { kind: 'insert', at: 5, bases: 'NN' }, { kind: 'delete', at: 0, count: 2 }];
    const viewerOut = join(h.work, 'viewer.fastq');
    const viewer = await h.ok<FastqEditSaveResult>('trace.fastqEditSave', { grantId: h.openGrant(src), saveGrantId: h.saveGrant(viewerOut), edits: [{ readIndex: 0, ops }], declaredQuality: 7 });
    expect(viewer.verified).toBe(true);

    const { caseId, summary } = await openReads(h, src);
    const a = summary.records[0]!.id;
    let rev = summary.revision;
    rev = (await change(h, caseId, rev, { kind: 'overwrite', recordId: a, start: 2, text: 'T' })).revision;
    rev = (await change(h, caseId, rev, { kind: 'insertSymbols', recordId: a, at: 5, text: 'NN' })).revision;
    rev = (await change(h, caseId, rev, { kind: 'deleteSymbols', recordId: a, start: 0, end: 2 })).revision;
    const out = join(h.work, 'case.fastq');
    const grant = h.saveGrant(out);
    const x = await h.ok<ExportResult>('export.run', { caseId, requestId: 'fq-b1', grantId: grant, kind: 'fastq', declaredQuality: 7 });
    expect(x.verified).toBe(true);
    expect(x.checks.map((c) => c.name)).toEqual(expect.arrayContaining(['Re-read without errors', 'The FASTQ file the reads came from is untouched']));
    expect(x.notes?.[1]).toBe('3 bases had no measured quality after the edits and were written with the declared quality Q7. This is a declaration, not a measurement.');
    expect(readFileSync(out)).toEqual(readFileSync(viewerOut));
    // r1: ACGTACGTAA -> ACTTACGTAA (G->T) -> ACTTANNCGTAA (NN) -> TTANNCGTAA (A, C removed); the measured qualities of the bases that
    // stayed are I(40) 5(20) 5 5 5 # #, and the three bases that were changed or added carry the declared 7, which is '('
    expect(readFileSync(out, 'latin1')).toBe('@r1 first read\nTTANNCGTAA\n+\n(I5((555##\n@r2\nACGT\n+\nIIII\n@r3 third\nTTGCA\n+\n#5I5#\n');
    // the same request again is a replay: nothing is written twice
    expect(await h.ok<ExportResult>('export.run', { caseId, requestId: 'fq-b1', grantId: grant, kind: 'fastq', declaredQuality: 7 })).toMatchObject({ digest: x.digest });
    // the file that was read is unchanged, and the export never overwrites it
    expect(readFileSync(src, 'latin1')).toBe(FQ);
    const over = await h.call('export.run', { caseId, requestId: 'fq-b2', grantId: h.saveGrant(src), kind: 'fastq', declaredQuality: 7, overwrite: true });
    expect(over).toMatchObject({ ok: false, error: { message: expect.stringMatching(/original source file or a private storage location\. It was not touched/) } });
    expect(readFileSync(src, 'latin1')).toBe(FQ);
  });

  it('an untouched case writes the same file as the viewer\'s trimming save with nothing trimmed', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'in.fastq', FQ);
    const viewerOut = join(h.work, 'viewer.fastq');
    await h.ok('trace.fastqSave', { grantId: h.openGrant(src), saveGrantId: h.saveGrant(viewerOut), params: WHOLE });
    const { caseId } = await openReads(h, src);
    const out = join(h.work, 'case.fastq');
    const x = await h.ok<ExportResult>('export.run', { caseId, requestId: 'fq-b3', grantId: h.saveGrant(out), kind: 'fastq' });
    expect(x.verified).toBe(true);
    expect(readFileSync(out)).toEqual(readFileSync(viewerOut));
    expect(readFileSync(out, 'latin1')).toBe(FQ);
    // a declared quality is not needed, and is not written, when every base is measured
    const out2 = join(h.work, 'case2.fastq');
    await h.ok('export.run', { caseId, requestId: 'fq-b4', grantId: h.saveGrant(out2), kind: 'fastq', declaredQuality: 9 });
    expect(readFileSync(out2, 'latin1')).toBe(FQ);
  });

  it('writes in the encoding the reads came with', async () => {
    h = await startHarness();
    // the same reads in Phred+64: 'h' = 40, 'T' = 20, 'B' = 2
    const fq64 = '@p1\nACGTAC\n+\nhhTTBB\n@p2\nGGCC\n+\nhhhh\n';
    const src = writeFixture(h.work, 'p64.fastq', fq64);
    const { caseId, summary } = await openReads(h, src, 'phred64');
    expect(summary.quality?.encoding).toBe('phred64');
    expect((await qualityOf(h, caseId, summary.revision, summary.records[0]!.id)).values).toEqual([40, 40, 20, 20, 2, 2]);
    const out = join(h.work, 'out64.fastq');
    await h.ok('export.run', { caseId, requestId: 'fq-b5', grantId: h.saveGrant(out), kind: 'fastq' });
    expect(readFileSync(out, 'latin1')).toBe(fq64);
  });

  it('refuses what a FASTQ file cannot hold, and writes nothing', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'in.fastq', FQ);
    const { caseId, summary } = await openReads(h, src);
    const a = summary.records[0]!.id;
    const out = join(h.work, 'out.fastq');
    // a record without a name (a header that starts with a space has an empty first word)
    const named = await change(h, caseId, summary.revision, { kind: 'renameRecord', recordId: a, header: ' only a description' });
    const noName = await h.call('export.run', { caseId, requestId: 'fq-n2', grantId: h.saveGrant(out), kind: 'fastq' });
    expect(noName).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect((noName as { error: { message: string } }).error.message).toMatch(/Record 1 has no name/);
    expect(existsSync(out)).toBe(false);
    // a rename that gives it a name again: the header's first word is the read name, the rest its description
    const renamed = await change(h, caseId, named.revision, { kind: 'renameRecord', recordId: a, header: 'renamed second words' });
    await h.ok('export.run', { caseId, requestId: 'fq-n5', grantId: h.saveGrant(out), kind: 'fastq' });
    expect(readFileSync(out, 'latin1')).toBe(FQ.replace('@r1 first read', '@renamed second words'));
    void renamed;
    // a declared quality outside 0 to 93 is refused before anything happens
    const none = join(h.work, 'none.fastq');
    expect(await h.call('export.run', { caseId, requestId: 'fq-n3', grantId: h.saveGrant(none), kind: 'fastq', declaredQuality: 94 })).toMatchObject({ ok: false });
    expect(await h.call('export.run', { caseId, requestId: 'fq-n4', grantId: h.saveGrant(none), kind: 'fastq', declaredQuality: -1 })).toMatchObject({ ok: false });
    expect(existsSync(none)).toBe(false);
  });
});

// Real files from Biopython's tests: the quality in the case is Biopython's, the edited case is written, and Biopython reads it back.
const dir = process.env['SEQSTUDIO_FASTQ_DIR'];
const haveBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;
const REAL: [string, 'phred33' | 'phred64'][] = [
  ['example.fastq', 'phred33'], ['sanger_full_range_original_sanger.fastq', 'phred33'], ['longreads_original_sanger.fastq', 'phred33'],
  ['misc_dna_original_sanger.fastq', 'phred33'], ['misc_rna_original_sanger.fastq', 'phred33'], ['wrapping_original_sanger.fastq', 'phred33'],
  ['tricky.fastq', 'phred33'], ['illumina_full_range_original_illumina.fastq', 'phred64'], ['solexa_example.fastq', 'phred64'],
];

describe.skipIf(!dir || !haveBio)('real FASTQ files as cases, checked with Biopython', () => {
  for (const [name, enc] of REAL) {
    it(name, async () => {
      h = await startHarness();
      const src = join(dir as string, name);
      const offset = enc === 'phred33' ? 33 : 64;
      const ref = JSON.parse(spawnSync('python3', ['-I', '-c', `
import json, sys
from Bio import SeqIO
from Bio.SeqIO.QualityIO import FastqGeneralIterator
out = []
for title, seq, qual in FastqGeneralIterator(open(sys.argv[1])):
    out.append({"title": title, "seq": seq, "qual": [ord(c) - int(sys.argv[2]) for c in qual]})
print(json.dumps(out))
`, src, String(offset)], { encoding: 'utf8' }).stdout) as { title: string; seq: string; qual: number[] }[];
      expect(ref.length).toBeGreaterThan(0);
      const { caseId, summary } = await openReads(h, src, enc);
      expect(summary.records).toHaveLength(ref.length);
      expect(summary.quality).toMatchObject({ encoding: enc, readsInFile: ref.length, readsInCase: ref.length });
      // every base of every read has Biopython's quality
      for (const [i, rec] of summary.records.entries()) {
        const want = ref[i] as (typeof ref)[number];
        expect(rec.header, `header of read ${i + 1}`).toBe(want.title);
        expect((await qualityOf(h, caseId, summary.revision, rec.id)).values, `quality of read ${i + 1}`).toEqual(want.qual);
      }
      // untouched: the same file the viewer writes (an independent writer of the same data)
      const plainOut = join(h.work, 'plain.fastq');
      const x0 = await h.ok<ExportResult>('export.run', { caseId, requestId: `fq-r0-${name}`, grantId: h.saveGrant(plainOut), kind: 'fastq' });
      expect(x0.verified).toBe(true);
      const viewerPlain = join(h.work, 'viewer-plain.fastq');
      await h.ok('trace.fastqSave', { grantId: h.openGrant(src), saveGrantId: h.saveGrant(viewerPlain), encoding: enc, params: WHOLE });
      expect(readFileSync(plainOut).equals(readFileSync(viewerPlain))).toBe(true);

      // edit the first read when it is long enough: a substitution, an insertion, a deletion
      const first = ref[0] as (typeof ref)[number];
      if (first.seq.length < 6) return;
      const base = first.seq[1] as string;
      const other = base.toUpperCase() === 'A' ? 'C' : 'A';
      const id0 = summary.records[0]!.id;
      let rev = summary.revision;
      rev = (await change(h, caseId, rev, { kind: 'overwrite', recordId: id0, start: 1, text: other })).revision;
      rev = (await change(h, caseId, rev, { kind: 'insertSymbols', recordId: id0, at: 3, text: 'NN' })).revision;
      rev = (await change(h, caseId, rev, { kind: 'deleteSymbols', recordId: id0, start: 0, end: 1 })).revision;
      const v = await qualityOf(h, caseId, rev, id0);
      expect(v.unknown).toBe(3);
      const out = join(h.work, 'edited.fastq');
      const x = await h.ok<ExportResult>('export.run', { caseId, requestId: `fq-r1-${name}`, grantId: h.saveGrant(out), kind: 'fastq', declaredQuality: 11 });
      expect(x.verified).toBe(true);
      // the viewer, given the same edits, writes the same bytes
      const viewerOut = join(h.work, 'viewer-edited.fastq');
      const ops: FastqEditOp[] = [{ kind: 'substitute', at: 1, base: other }, { kind: 'insert', at: 3, bases: 'NN' }, { kind: 'delete', at: 0, count: 1 }];
      await h.ok('trace.fastqEditSave', { grantId: h.openGrant(src), saveGrantId: h.saveGrant(viewerOut), encoding: enc, edits: [{ readIndex: 0, ops }], declaredQuality: 11 });
      expect(readFileSync(out).equals(readFileSync(viewerOut))).toBe(true);
      // and Biopython reads back what was meant: the other reads unchanged, the first read edited base by base
      const res = spawnSync('python3', ['-I', '-c', `
import json, sys
from Bio import SeqIO
src = list(SeqIO.parse(sys.argv[1], sys.argv[3]))
out = list(SeqIO.parse(sys.argv[2], sys.argv[3]))
other, declared = sys.argv[4], int(sys.argv[5])
bad = []
if len(src) != len(out): bad.append("count")
for i, (a, b) in enumerate(zip(src, out)):
    qa, qb = a.letter_annotations["phred_quality"], b.letter_annotations["phred_quality"]
    if a.description != b.description or a.id != b.id: bad.append(f"name {i}")
    if i == 0:
        s = list(str(a.seq)); q = list(qa)
        s[1] = other; q[1] = None
        s[3:3] = ["N", "N"]; q[3:3] = [None, None]
        del s[0]; del q[0]
        q = [declared if x is None else x for x in q]
        if str(b.seq) != "".join(s): bad.append("sequence 0")
        if qb != q: bad.append("quality 0")
    else:
        if str(a.seq) != str(b.seq): bad.append(f"sequence {i}")
        if qa != qb: bad.append(f"quality {i}")
print(json.dumps(bad))
`, src, out, enc === 'phred33' ? 'fastq-sanger' : 'fastq-illumina', other, '11'], { encoding: 'utf8' });
      expect(res.stderr).toBe('');
      expect(JSON.parse(res.stdout)).toEqual([]);
    }, 120_000);
  }
});
