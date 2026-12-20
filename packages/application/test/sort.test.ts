/**
 * Sorting the rows of a case through the application layer: one revision that only reorders, records keep their ids and
 * their symbols, bookmarks and annotation follow the record, Undo / Redo / restart / replay behave, and exports show the new order.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AnnotationPreview, BookmarkView, CaseSummary, CommitResult, ExportResult, FeatureList, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });
const H = () => h as Harness;

const FASTA = '>s10 ten\nACGTACGTAC\n>s2 two\nACG\n>S1 one\nACGTA\n>a first\nACGTRY\n';
const ALIGNED = '>ref\nACGTACGTAC\n>half\nACGTTTTTAC\n>gappy\nAC----GTAC\n>same\nACGTACGTAC\n>allgap\n----------\n';
const headers = (s: CaseSummary) => s.records.map((r) => r.header.split(' ')[0]);
const idsOf = (s: CaseSummary) => s.records.map((r) => r.id);
let n = 0;
const sortOp = (by: string, direction = 'asc', referenceId?: string) => ({ kind: 'sortRecords', by, direction, ...(referenceId ? { referenceId } : {}) });
async function preview(caseId: string, base: string, operation: Record<string, unknown>): Promise<PreviewResult> {
  return H().ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation });
}
async function commit(caseId: string, base: string, operation: Record<string, unknown>, requestId = `sort-${++n}`): Promise<CommitResult> {
  const p = await preview(caseId, base, operation);
  return H().ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId, previewId: p.previewId });
}
const rows = async (s: CaseSummary) => (await H().ok<{ rows: string[] }>('case.window', { caseId: s.caseId, revision: s.revision, rowStart: 0, rowEnd: s.records.length, colStart: 0, colEnd: s.width })).rows;

describe('sorting rows (application)', () => {
  it('previews without writing, commits one revision that only reorders, and keeps ids, headers and symbols', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'u.fasta', FASTA, { aligned: false });
    const before = Object.fromEntries(summary.records.map((r) => [r.id, r.header]));
    const rowsBefore = await rows(summary);
    const p = await preview(caseId, summary.revision, sortOp('name'));
    expect(p).toMatchObject({ kind: 'sortRecords', widthDelta: 0, effects: [] });
    expect(p.summary).toBe('Sort records by name (A to Z)');
    expect(p.warnings).toEqual(['Changes row order only.']);
    // nothing was written by the preview
    expect((await H().ok<CaseSummary>('cases.open', { caseId })).revision).toBe(summary.revision);

    const done = await H().ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'sort-a', previewId: p.previewId });
    expect(done.order).toEqual(['r4', 'r3', 'r2', 'r1']);
    const after = await H().ok<CaseSummary>('cases.open', { caseId });
    expect(after.revisionNumber).toBe(summary.revisionNumber + 1);
    expect(headers(after)).toEqual(['a', 'S1', 's2', 's10']);
    expect(Object.fromEntries(after.records.map((r) => [r.id, r.header]))).toEqual(before);
    const rowsAfter = await rows(after);
    const byId = (s: CaseSummary, r: string[]) => Object.fromEntries(s.records.map((x, i) => [x.id, r[i]]));
    expect(byId(after, rowsAfter)).toEqual(byId(summary, rowsBefore));
    expect(after.width).toBe(summary.width);
  });

  it('undo, redo, replay of the same request, and a restart all keep the order', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'u.fasta', FASTA, { aligned: false });
    const pv = await preview(caseId, summary.revision, sortOp('length', 'desc'));
    const done = await H().ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'sort-len', previewId: pv.previewId });
    const sorted = await H().ok<CaseSummary>('cases.open', { caseId });
    expect(headers(sorted)).toEqual(['s10', 'a', 'S1', 's2']);
    const again = await H().ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'sort-len', previewId: pv.previewId });
    expect(again.replayed).toBe(true);
    expect(again.revision).toBe(done.revision);

    const undone = await H().ok<CommitResult>('edit.undo', { caseId, baseRevision: done.revision });
    expect(headers(await H().ok<CaseSummary>('cases.open', { caseId }))).toEqual(['s10', 's2', 'S1', 'a']);
    const redone = await H().ok<CommitResult>('edit.redo', { caseId, baseRevision: undone.revision });
    expect(redone.revision).toBe(done.revision);
    await H().restart();
    const reopened = await H().ok<CaseSummary>('cases.open', { caseId });
    expect(headers(reopened)).toEqual(['s10', 'a', 'S1', 's2']);
    expect(reopened.canUndo).toBe(true);
  });

  it('refuses in words, and writes nothing, when a key does not fit the case', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'u.fasta', FASTA, { aligned: false });
    for (const [op, code, text] of [
      [sortOp('gaps'), 'UNSUPPORTED', /needs an alignment/],
      [sortOp('identity', 'asc', 'r1'), 'UNSUPPORTED', /needs an alignment/],
    ] as const) {
      const r = await H().call('edit.preview', { caseId, baseRevision: summary.revision, operation: op });
      expect(r).toMatchObject({ ok: false, error: { code } });
      expect((r as { error: { message: string } }).error.message).toMatch(text);
    }
    const al = await importText(H(), 'a.fasta', ALIGNED, { aligned: true });
    expect(await H().call('edit.preview', { caseId: al.caseId, baseRevision: al.summary.revision, operation: sortOp('identity') })).toMatchObject({ ok: false, error: { code: 'STRATEGY_REQUIRED' } });
    expect(await H().call('edit.preview', { caseId: al.caseId, baseRevision: al.summary.revision, operation: sortOp('identity', 'asc', 'nope') })).toMatchObject({ ok: false, error: { code: 'UNKNOWN_RECORD' } });
    const c = await commit(caseId, summary.revision, sortOp('name'));
    // sorting twice by the same key has nothing to do
    expect(await H().call('edit.preview', { caseId, baseRevision: c.revision, operation: sortOp('name') })).toMatchObject({ ok: false, error: { code: 'NOOP' } });
    // a request outside the allowed values never reaches the domain
    expect(await H().call('edit.preview', { caseId, baseRevision: c.revision, operation: { kind: 'sortRecords', by: 'colour', direction: 'asc' } })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
  });

  it('sorts an alignment by gaps and by identity to a chosen reference, and the stored symbols stay the same', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'a.fasta', ALIGNED, { aligned: true });
    const refId = summary.records[0]?.id as string;
    const c = await commit(caseId, summary.revision, sortOp('identity', 'desc', refId));
    const s = await H().ok<CaseSummary>('cases.open', { caseId });
    expect(headers(s)).toEqual(['ref', 'gappy', 'same', 'half', 'allgap']);
    const p = await preview(caseId, c.revision, sortOp('gaps', 'desc'));
    expect(p.warnings).toEqual(['Changes row order only.']);
    const c2 = await H().ok<CommitResult>('edit.commit', { caseId, baseRevision: c.revision, requestId: 'sort-g', previewId: p.previewId });
    expect(headers(await H().ok<CaseSummary>('cases.open', { caseId }))).toEqual(['allgap', 'gappy', 'ref', 'same', 'half']);
    // the identity sort named a record without a value (all gaps) and said so
    const again = await preview(caseId, c2.revision, sortOp('identity', 'asc', refId));
    expect(again.warnings.join(' ')).toMatch(/1 record has no value to sort by and is placed last/);
  });

  it('bookmarks and the reference follow the record to its new row', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'a.fasta', ALIGNED, { aligned: true });
    const target = summary.records[3]?.id as string; // "same"
    await H().ok('bookmarks.add', { caseId, revision: summary.revision, recordId: target, column: 6, note: 'here' });
    const c = await commit(caseId, summary.revision, sortOp('name'));
    const s = await H().ok<CaseSummary>('cases.open', { caseId });
    expect(headers(s)).toEqual(['allgap', 'gappy', 'half', 'ref', 'same']);
    const marks = await H().ok<BookmarkView[]>('bookmarks.list', { caseId });
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ recordId: target, column: 6, status: 'ok', note: 'here' });
    // the reference is a record, not a row number: the differences from it are the same wherever it sits
    const ref = summary.records[0]?.id;
    const was = await H().ok<{ columns: number[] }>('reference.differences', { caseId, revision: summary.revision, referenceId: ref });
    const now = await H().ok<{ columns: number[] }>('reference.differences', { caseId, revision: c.revision, referenceId: ref });
    expect(now.columns).toEqual(was.columns);
    expect(now.columns.length).toBeGreaterThan(0);
  });

  it('an attached annotation file stays on its record', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'u.fasta', '>chr1 first\nACGTACGTACGTACGTACGT\n>chr2 second\nTTTTGGGGCCCCAAAATTTT\n', { aligned: false });
    const gff = ['##gff-version 3', ['chr2', 's', 'gene', 3, 9, '.', '+', '.', 'ID=g2'].join('\t'), ''].join('\n');
    const p = await H().ok<AnnotationPreview>('annotation.preview', { caseId, grantId: H().openGrant(writeFixture(H().work, 'a.gff3', gff)) });
    await H().ok('annotation.attach', { caseId, previewId: p.previewId, choices: {} });
    const c = await commit(caseId, summary.revision, sortOp('name', 'desc'));
    const s = await H().ok<CaseSummary>('cases.open', { caseId });
    expect(idsOf(s)).toEqual(['r2', 'r1']);
    const f = await H().ok<FeatureList>('features.list', { caseId, revision: c.revision });
    expect(f.records.map((r) => [r.recordId, r.features.map((x) => x.location)])).toEqual([['r2', ['3..9']]]);
  });

  it('an export shows the new order, and the copy of the original does not', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'u.fasta', '>b\nCC\n>a\nAA\n', { aligned: false });
    await commit(caseId, summary.revision, sortOp('name'));
    const out = join(H().work, 'sorted.fasta');
    const e = await H().ok<ExportResult>('export.run', { caseId, requestId: 'ex-sort', grantId: H().saveGrant(out), kind: 'aligned-fasta' });
    expect(e.verified).toBe(true);
    expect(readFileSync(out, 'utf8')).toBe('>a\nAA\n>b\nCC\n');
    const orig = join(H().work, 'original.fasta');
    await H().ok<ExportResult>('export.run', { caseId, requestId: 'ex-orig', grantId: H().saveGrant(orig), kind: 'original-copy' });
    expect(readFileSync(orig, 'utf8')).toBe('>b\nCC\n>a\nAA\n');
    const report = join(H().work, 'report.tsv');
    await H().ok<ExportResult>('export.run', { caseId, requestId: 'ex-rep', grantId: H().saveGrant(report), kind: 'change-report' });
    expect(readFileSync(report, 'utf8')).toContain('Sort records');
  });
});
