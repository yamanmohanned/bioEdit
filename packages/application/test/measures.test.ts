/**
 * The values a row filter compares (`analysis.measures`): read-only, bound to a revision, and the same numbers Sort orders by.
 * The expected values are written out by hand from the fixtures below.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, CommitResult, PreviewResult, RowMeasures } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });
const H = () => h as Harness;

const ALIGNED = '>ref\nACGTACGTAC\n>half\nACGTTTTTAC\n>gappy\nAC----GTAC\n>amb\nACNTRCGTAC\n>allgap\n----------\n';
const UNALIGNED = '>s10\nACGTACGTAC\n>s2\nACG\n>S1\nACGTRA\n';

describe('analysis.measures', () => {
  it('returns hand-computed values per record, in the order of the revision, and writes nothing', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'a.fasta', ALIGNED, { aligned: true });
    const m = await H().ok<RowMeasures>('analysis.measures', { caseId, revision: summary.revision, referenceId: 'r1' });
    expect(m.recordIds).toEqual(['r1', 'r2', 'r3', 'r4', 'r5']);
    expect(m.revision).toBe(summary.revision);
    expect(m.symbols).toEqual([10, 10, 6, 10, 0]);
    expect(m.gapShare).toEqual([0, 0, 0.4, 0, 1]);
    expect(m.ambiguous).toEqual([0, 0, 0, 2, 0]);
    expect(m.identity?.[0]).toBe(1);
    expect(m.identity?.[1]).toBeCloseTo(0.7, 12);
    expect(m.identity?.[2]).toBe(1);
    expect(m.identity?.[3]).toBeCloseTo(0.8, 12);
    expect(m.identity?.[4]).toBeNull();
    expect((await H().ok<CaseSummary>('cases.open', { caseId })).revision).toBe(summary.revision);
  });

  it('omits what the case cannot have, and refuses what cannot be answered, in words', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'u.fasta', UNALIGNED, { aligned: false });
    const m = await H().ok<RowMeasures>('analysis.measures', { caseId, revision: summary.revision });
    expect(m).toMatchObject({ symbols: [10, 3, 6], gapShare: null, identity: null, ambiguous: [0, 0, 1] });
    const noIdentity = await H().call('analysis.measures', { caseId, revision: summary.revision, referenceId: 'r1' });
    expect(noIdentity).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED', message: expect.stringMatching(/needs an alignment/) } });
    const al = await importText(H(), 'a.fasta', ALIGNED, { aligned: true });
    expect(await H().call('analysis.measures', { caseId: al.caseId, revision: al.summary.revision, referenceId: 'nope' })).toMatchObject({ ok: false, error: { code: 'UNKNOWN_RECORD' } });
    expect(await H().call('analysis.measures', { caseId: al.caseId, revision: 'not-a-revision' })).toMatchObject({ ok: false });
  });

  it('follows the records through a sort and answers for the revision it was asked about', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'a.fasta', ALIGNED, { aligned: true });
    const pv = await H().ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'sortRecords', by: 'gaps', direction: 'desc' } });
    const done = await H().ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'm-sort', previewId: pv.previewId });
    const after = await H().ok<RowMeasures>('analysis.measures', { caseId, revision: done.revision, referenceId: 'r1' });
    // sorted by the share of gaps, highest first: the order the measure itself gives
    expect(after.recordIds).toEqual(['r5', 'r3', 'r1', 'r2', 'r4']);
    expect(after.gapShare).toEqual([1, 0.4, 0, 0, 0]);
    // an older revision still answers for itself
    const before = await H().ok<RowMeasures>('analysis.measures', { caseId, revision: summary.revision });
    expect(before.recordIds).toEqual(['r1', 'r2', 'r3', 'r4', 'r5']);
  });
});
