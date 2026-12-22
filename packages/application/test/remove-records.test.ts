/**
 * Taking whole records out of a case through the application layer: one revision that Undo, Redo, a restart, a restore and a backup
 * all reproduce exactly; locked ranges, the last record and stale requests are refused in words with nothing written; a bookmark, an
 * annotation and the measured quality of a removed record come back with it; exports show the records that remain.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AnnotationPreview, BookmarkView, CaseSummary, CommitResult, ExportResult, FeatureList, ImportPreview, PreviewResult, ProtectionView, QualityView } from '@seqstudio/contracts';
import { importText, startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });
const H = () => h as Harness;

const FASTA = '>s10 ten\nACGTACGTAC\n>s2 two\nACG\n>S1 one\nACGTA\n>a first\nACGTRY\n';
const ALIGNED = '>ref\nACGTACGTAC\n>half\nACGTTTTTAC\n>gappy\nAC----GTAC\n>same\nACGTACGTAC\n';
const FQ = '@r1 first read\nACGTACGTAA\n+\nIIII5555##\n@r2\nACGT\n+\nIIII\n@r3 third\nTTGCA\n+\n#5I5#\n';
const names = (s: CaseSummary) => s.records.map((r) => r.header.split(' ')[0]);
let n = 0;
const removal = (ids: string[]) => ({ kind: 'removeRecords', recordIds: ids });
async function commit(caseId: string, base: string, operation: Record<string, unknown>): Promise<CommitResult> {
  const p = await H().ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation });
  return H().ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId: `rm-${++n}`, previewId: p.previewId });
}
const open = (caseId: string) => H().ok<CaseSummary>('cases.open', { caseId });
const rowsOf = async (s: CaseSummary) =>
  (await H().ok<{ rows: string[] }>('case.window', { caseId: s.caseId, revision: s.revision, rowStart: 0, rowEnd: s.records.length, colStart: 0, colEnd: s.width })).rows;

describe('removing records (application)', () => {
  it('previews without writing, commits one revision, and Undo, Redo, a replay and a restart all agree', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'u.fasta', FASTA, { aligned: false });
    const rowsBefore = await rowsOf(summary);
    const ids = summary.records.map((r) => r.id);
    const p = await H().ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: removal([ids[1] as string, ids[3] as string]) });
    expect(p).toMatchObject({ kind: 'removeRecords', summary: 'Remove 2 records', effects: [], widthDelta: 0 });
    expect(p.warnings.join(' ')).toMatch(/9 symbols/);
    expect((await open(caseId)).revision).toBe(summary.revision); // nothing written
    const done = await H().ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'rm-a', previewId: p.previewId });
    expect(done.dirty.all).toBe(true);
    const after = await open(caseId);
    expect(after.revisionNumber).toBe(summary.revisionNumber + 1);
    expect(names(after)).toEqual(['s10', 'S1']);
    expect(after.records.map((r) => r.id)).toEqual([ids[0], ids[2]]);
    expect(await rowsOf(after)).toEqual([rowsBefore[0], rowsBefore[2]]);
    // the same request again changes nothing
    const again = await H().ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'rm-a', previewId: p.previewId });
    expect(again).toMatchObject({ replayed: true, revision: done.revision });
    // Undo brings both back at their places, with the same text
    const undone = await H().ok<CommitResult>('edit.undo', { caseId, baseRevision: done.revision });
    const back = await open(caseId);
    expect(back.records).toEqual(summary.records);
    expect(await rowsOf(back)).toEqual(rowsBefore);
    const redone = await H().ok<CommitResult>('edit.redo', { caseId, baseRevision: undone.revision });
    expect(redone.revision).toBe(done.revision);
    await H().restart();
    const reopened = await open(caseId);
    expect(names(reopened)).toEqual(['s10', 'S1']);
    expect(reopened.canUndo).toBe(true);
    const u2 = await H().ok<CommitResult>('edit.undo', { caseId, baseRevision: reopened.revision });
    expect((await open(caseId)).records).toEqual(summary.records);
    expect(u2.canRedo).toBe(true);
  });

  it('refuses in words, and writes nothing: no record, an unknown record, a repeated record, the last records, a stale request', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'u.fasta', FASTA, { aligned: false });
    const ids = summary.records.map((r) => r.id);
    const call = (operation: Record<string, unknown>, base = summary.revision) => H().call('edit.preview', { caseId, baseRevision: base, operation });
    expect(await call(removal([]))).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await call(removal(['nope']))).toMatchObject({ ok: false, error: { code: 'UNKNOWN_RECORD' } });
    expect(await call(removal([ids[0] as string, ids[0] as string]))).toMatchObject({ ok: false, error: { code: 'INVARIANT' } });
    const all = await call(removal(ids));
    expect(all).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect((all as { error: { message: string } }).error.message).toMatch(/keeps at least one record/);
    const c = await commit(caseId, summary.revision, removal([ids[0] as string]));
    // a request made against the earlier revision is refused
    expect(await call(removal([ids[1] as string]), summary.revision)).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    // the record that is gone cannot be removed again
    expect(await call(removal([ids[0] as string]), c.revision)).toMatchObject({ ok: false, error: { code: 'UNKNOWN_RECORD' } });
    expect((await open(caseId)).revisionNumber).toBe(summary.revisionNumber + 1);
  });

  it('keeps the width of an alignment and shortens a case that is not aligned when its longest record goes', async () => {
    h = await startHarness();
    const al = await importText(H(), 'a.fasta', ALIGNED, { aligned: true });
    const c = await commit(al.caseId, al.summary.revision, removal([al.summary.records[2]!.id]));
    const s = await open(al.caseId);
    expect(s.width).toBe(al.summary.width);
    expect(c.width).toBe(al.summary.width);
    const un = await importText(H(), 'u.fasta', FASTA, { aligned: false });
    const c2 = await commit(un.caseId, un.summary.revision, removal([un.summary.records[0]!.id]));
    expect(c2.width).toBe(6);
    expect((await open(un.caseId)).width).toBe(6);
    await H().ok<CommitResult>('edit.undo', { caseId: un.caseId, baseRevision: c2.revision });
    expect((await open(un.caseId)).width).toBe(10);
  });

  it('a locked range protects its record: the removal is refused naming it, a caution range does not stop it', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'u.fasta', FASTA, { aligned: false });
    const [a, b] = summary.records as [CaseSummary['records'][0], CaseSummary['records'][0]];
    const lock = await H().ok<ProtectionView>('protect.add', { caseId, revision: summary.revision, recordId: b.id, start: 0, end: 2, level: 'lock' });
    const refused = await H().call('edit.preview', { caseId, baseRevision: summary.revision, operation: removal([a.id, b.id]) });
    expect(refused).toMatchObject({ ok: false, error: { code: 'PROTECTED' } });
    expect((refused as { error: { message: string } }).error.message).toMatch(/locked range \(s2 two/);
    expect((await open(caseId)).revision).toBe(summary.revision);
    // the record without a lock can go
    const c = await commit(caseId, summary.revision, removal([a.id]));
    expect(names(await open(caseId))).toEqual(['s2', 'S1', 'a']);
    await H().ok('protect.remove', { caseId, protectionId: lock.protectionId });
    await H().ok('protect.add', { caseId, revision: c.revision, recordId: b.id, start: 0, end: 2, level: 'caution' });
    await commit(caseId, c.revision, removal([b.id]));
    expect(names(await open(caseId))).toEqual(['S1', 'a']);
  });

  it('a bookmark on a removed record is unresolved while the record is out, and returns with it', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'a.fasta', ALIGNED, { aligned: true });
    const target = summary.records[3]!.id;
    await H().ok('bookmarks.add', { caseId, revision: summary.revision, recordId: target, column: 6, note: 'here' });
    const c = await commit(caseId, summary.revision, removal([target]));
    expect(await H().ok<BookmarkView[]>('bookmarks.list', { caseId })).toMatchObject([{ recordId: target, status: 'unresolved', note: 'here' }]);
    await H().ok<CommitResult>('edit.undo', { caseId, baseRevision: c.revision });
    expect(await H().ok<BookmarkView[]>('bookmarks.list', { caseId })).toMatchObject([{ recordId: target, column: 6, status: 'ok', note: 'here' }]);
  });

  it('an attached annotation stays with its record through removal, Undo and a restart', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'u.fasta', '>chr1 first\nACGTACGTACGTACGTACGT\n>chr2 second\nTTTTGGGGCCCCAAAATTTT\n>chr3 third\nACACACACAC\n', { aligned: false });
    const gff = ['##gff-version 3', ['chr2', 's', 'gene', 3, 9, '.', '+', '.', 'ID=g2'].join('\t'), ''].join('\n');
    const p = await H().ok<AnnotationPreview>('annotation.preview', { caseId, grantId: H().openGrant(writeFixture(H().work, 'a.gff3', gff)) });
    await H().ok('annotation.attach', { caseId, previewId: p.previewId, choices: {} });
    const second = summary.records[1]!.id;
    const a1 = await open(caseId);
    const c = await commit(caseId, a1.revision, removal([second]));
    const list = await H().ok<FeatureList>('features.list', { caseId, revision: c.revision });
    expect(JSON.stringify(list)).not.toMatch(/g2/);
    const u = await H().ok<CommitResult>('edit.undo', { caseId, baseRevision: c.revision });
    expect(JSON.stringify(await H().ok<FeatureList>('features.list', { caseId, revision: u.revision }))).toMatch(/g2/);
    await H().restart();
    const re = await open(caseId);
    expect(JSON.stringify(await H().ok<FeatureList>('features.list', { caseId, revision: re.revision }))).toMatch(/g2/);
  });

  it('edits made around a removal are kept, and a restore of an earlier revision brings the record back as a new revision', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'u.fasta', FASTA, { aligned: false });
    const [r1, r2, r3] = summary.records.map((r) => r.id) as [string, string, string];
    const e1 = await commit(caseId, summary.revision, { kind: 'overwrite', recordId: r3, start: 0, text: 'TT' });
    const e2 = await commit(caseId, e1.revision, removal([r2]));
    const e3 = await commit(caseId, e2.revision, { kind: 'renameRecord', recordId: r1, header: 'uno' });
    expect(names(await open(caseId))).toEqual(['uno', 'S1', 'a']);
    // restore the revision before the removal: the record is back, and the edits made after it are undone by the restore
    const rest = await H().ok<CommitResult>('history.restore', { caseId, baseRevision: e3.revision, requestId: 'rm-rest', toRevision: e1.revision });
    const s = await open(caseId);
    expect(names(s)).toEqual(['s10', 's2', 'S1', 'a']);
    expect((await rowsOf(s))[2]).toBe('TTGTA');
    expect(s.revisionNumber).toBe(4);
    // the revisions it left are still in history, and Undo goes back to them
    const u = await H().ok<CommitResult>('edit.undo', { caseId, baseRevision: rest.revision });
    expect(names(await open(caseId))).toEqual(['uno', 'S1', 'a']);
    expect(u.canRedo).toBe(true);
    // restoring the other way takes the record out again
    await H().ok<CommitResult>('history.restore', { caseId, baseRevision: u.revision, requestId: 'rm-rest2', toRevision: e2.revision });
    expect(names(await open(caseId))).toEqual(['s10', 'S1', 'a']);
  });

  it('the history says what was removed, and the change report lists each removed record', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'u.fasta', FASTA, { aligned: false });
    const c = await commit(caseId, summary.revision, removal([summary.records[1]!.id, summary.records[2]!.id]));
    const hist = await H().ok<{ number: number; summary: string }[]>('history.list', { caseId });
    expect(hist.at(-1)).toMatchObject({ number: 1, summary: 'Remove 2 records' });
    const out = join(H().work, 'report.tsv');
    await H().ok<ExportResult>('export.run', { caseId, requestId: 'rm-rep', grantId: H().saveGrant(out), kind: 'change-report', includeSymbols: true, includeHeaders: true });
    const lines = readFileSync(out, 'utf8').trim().split('\n');
    const removed = lines.filter((l) => l.split('\t')[2] === 'removeRecords');
    expect(removed).toHaveLength(2);
    expect(removed[0]).toMatch(/s2 two/);
    expect(removed[1]).toMatch(/S1 one/);
    expect(removed[0]!.split('\t')[9]).toBe('ACG');
    // without headers or symbols the report names no record and shows no sequence
    const out2 = join(H().work, 'report2.tsv');
    await H().ok<ExportResult>('export.run', { caseId, requestId: 'rm-rep2', grantId: H().saveGrant(out2), kind: 'change-report' });
    const text = readFileSync(out2, 'utf8');
    expect(text).not.toMatch(/two|one|ACG/);
    expect(text).toMatch(/Record 2/);
    expect(c.revision).toBeTruthy();
  });

  it('an aligned FASTA export has the records that remain, in their order, and the backup keeps the removal', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'a.fasta', ALIGNED, { aligned: true });
    await commit(caseId, summary.revision, removal([summary.records[1]!.id]));
    const out = join(H().work, 'rest.fasta');
    const x = await H().ok<ExportResult>('export.run', { caseId, requestId: 'rm-x', grantId: H().saveGrant(out), kind: 'aligned-fasta' });
    expect(x.verified).toBe(true);
    expect(readFileSync(out, 'utf8')).toBe('>ref\nACGTACGTAC\n>gappy\nAC----GTAC\n>same\nACGTACGTAC\n');
    const bk = join(H().work, 'case.ssbackup');
    await H().ok('backup.create', { caseId, grantId: H().saveGrant(bk) });
    const r = await H().ok<{ caseId: string }>('backup.restore', { grantId: H().openGrant(bk) });
    const back = await open(r.caseId);
    expect(names(back)).toEqual(['ref', 'gappy', 'same']);
    const u = await H().ok<CommitResult>('edit.undo', { caseId: r.caseId, baseRevision: back.revision });
    expect(u.canRedo).toBe(true);
    expect(names(await open(r.caseId))).toEqual(['ref', 'half', 'gappy', 'same']);
  });
});

describe('many removals', () => {
  it('a history of 55 removals (one revision checkpoint among them) reopens, backs up and restores, and Undo walks back to the first content', async () => {
    h = await startHarness();
    const text = Array.from({ length: 60 }, (_, i) => `>s${i + 1}\n${'ACGT'.repeat(1 + (i % 5))}\n`).join('');
    const { caseId, summary } = await importText(H(), 'many.fasta', text, { aligned: false });
    let base = summary.revision;
    for (let i = 0; i < 55; i++) {
      const c = await commit(caseId, base, removal([summary.records[i]!.id]));
      base = c.revision;
    }
    const last = await open(caseId);
    expect(last.records.map((r) => r.header)).toEqual(['s56', 's57', 's58', 's59', 's60']);
    expect(last.revisionNumber).toBe(55);
    await H().restart();
    const again = await open(caseId);
    expect(again.records.map((r) => r.id)).toEqual(last.records.map((r) => r.id));
    const bk = join(H().work, 'many.ssbackup');
    await H().ok('backup.create', { caseId, grantId: H().saveGrant(bk) });
    const r = await H().ok<{ caseId: string }>('backup.restore', { grantId: H().openGrant(bk) });
    expect((await open(r.caseId)).records.map((x) => x.header)).toEqual(['s56', 's57', 's58', 's59', 's60']);
    let rev = again.revision;
    for (let i = 0; i < 55; i++) rev = (await H().ok<CommitResult>('edit.undo', { caseId, baseRevision: rev })).revision;
    expect((await open(caseId)).records).toEqual(summary.records);
  });
});

describe('removing reads from a case made from FASTQ', () => {
  async function openReads(path: string): Promise<{ caseId: string; summary: CaseSummary }> {
    const p = await H().ok<ImportPreview>('trace.fastqCase', { grantId: H().openGrant(path), encoding: 'phred33', params: { cut5: 0, cut3: 0, window: null, minLength: 1, maxN: null } });
    const { caseId } = await H().ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: false, alphabet: p.suggested.alphabet });
    return { caseId, summary: await open(caseId) };
  }
  const q = (s: string) => [...s].map((c) => c.charCodeAt(0) - 33);
  const quality = (caseId: string, revision: string, recordId: string) =>
    H().ok<QualityView>('case.quality', { caseId, revision, recordId, start: 0, end: 100_000 });

  it('writes the reads that remain, byte for byte; Undo brings a read back with the quality that was measured', async () => {
    h = await startHarness();
    const { caseId, summary } = await openReads(writeFixture(H().work, 'in.fastq', FQ));
    const [r1, r2, r3] = summary.records.map((r) => r.id) as [string, string, string];
    // an edit before the removal, so the removed read has a base without quality
    const e = await commit(caseId, summary.revision, { kind: 'insertSymbols', recordId: r2, at: 2, text: 'C' });
    const c = await commit(caseId, e.revision, removal([r2]));
    expect((await open(caseId)).quality).toMatchObject({ readsInCase: 3 });
    const out = join(H().work, 'rest.fastq');
    const x = await H().ok<ExportResult>('export.run', { caseId, requestId: 'rm-fq1', grantId: H().saveGrant(out), kind: 'fastq' });
    expect(x.verified).toBe(true);
    expect(readFileSync(out, 'latin1')).toBe('@r1 first read\nACGTACGTAA\n+\nIIII5555##\n@r3 third\nTTGCA\n+\n#5I5#\n');
    const py = spawnSync('python3', ['-I', '-c', 'import sys\nfrom Bio import SeqIO\nfor r in SeqIO.parse(sys.argv[1], "fastq"): print(r.id, len(r.seq), r.letter_annotations["phred_quality"][0])', out], { encoding: 'utf8', env: { ...process.env, PATH: `${process.env.SEQSTUDIO_PYBIN ?? ''}:${process.env.PATH ?? ''}` } });
    if (py.status === 0) expect(py.stdout.trim().split('\n')).toEqual(['r1 10 40', 'r3 5 2']);
    const u = await H().ok<CommitResult>('edit.undo', { caseId, baseRevision: c.revision });
    const back = await open(caseId);
    expect(back.records.map((r) => r.id)).toEqual([r1, r2, r3]);
    // the inserted base has no quality; every other base of the removed read has the measured one
    expect((await quality(caseId, back.revision, r2)).values).toEqual([40, 40, null, 40, 40]);
    // the reads that stayed are untouched
    expect((await quality(caseId, back.revision, r1)).values).toEqual(q('IIII5555##'));
    expect((await quality(caseId, back.revision, r3)).values).toEqual(q('#5I5#'));
    // the quality of a removed read is also right after a restart and after Redo and Undo again
    await H().restart();
    const r = await open(caseId);
    const redo = await H().ok<CommitResult>('edit.redo', { caseId, baseRevision: r.revision });
    expect((await open(caseId)).records.map((x) => x.id)).toEqual([r1, r3]);
    await H().ok<CommitResult>('edit.undo', { caseId, baseRevision: redo.revision });
    const s2 = await open(caseId);
    expect((await quality(caseId, s2.revision, r2)).values).toEqual([40, 40, null, 40, 40]);
    expect(u.canRedo).toBe(true);
  });

  it('a removal that leaves the measured quality of the other reads exactly as it was is checked against the viewer', async () => {
    h = await startHarness();
    const { caseId, summary } = await openReads(writeFixture(H().work, 'in.fastq', FQ));
    const [r1] = summary.records.map((r) => r.id) as [string];
    const c = await commit(caseId, summary.revision, removal([r1]));
    const s = await open(caseId);
    expect(s.records.map((r) => r.header.split(' ')[0])).toEqual(['r2', 'r3']);
    const [a, b] = s.records;
    expect((await quality(caseId, c.revision, a!.id)).values).toEqual(q('IIII'));
    expect((await quality(caseId, c.revision, b!.id)).values).toEqual(q('#5I5#'));
    // the removed read has no quality in this revision
    expect(await H().call('case.quality', { caseId, revision: c.revision, recordId: r1, start: 0, end: 10 })).toMatchObject({ ok: false, error: { code: 'UNKNOWN_RECORD' } });
  });
});
