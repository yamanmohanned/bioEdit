/** Motif search through the channels: results belong to the revision asked for, nothing is written, refusals say why. */
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, MotifResultView, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

describe('motif.find', () => {
  it('lists places with names and columns, counts them all, and answers for the revision it is asked about', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'm.fasta', '>one\nAC--GAATTCAC\n>two\nGGGGAATTCCCC\n>three\nTTTTTTTTTTTT\n');
    const r = await h.ok<MotifResultView>('motif.find', { caseId, revision: summary.revision, pattern: 'gaattc', bothStrands: true, ambiguity: 'certain' });
    expect(r).toMatchObject({ pattern: 'GAATTC', palindromic: true, total: 2, recordsWithHits: 2, truncated: false });
    expect(r.hits.map((x) => [x.header, x.strand, x.range.start, x.columns.start, x.columns.end, x.matched])).toEqual([['one', '±', 2, 4, 10, 'GAATTC'], ['two', '±', 3, 3, 9, 'GAATTC']]);
    expect(r.hits[0]!.sequencePosition).toBe('Sequence 3–8 · Alignment 5–10');
    // an edit moves the place; the earlier revision still answers as it was
    const p = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: summary.records[1]!.id, start: 4, text: 'T' } });
    await h.ok('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'mt-1', previewId: p.previewId });
    const head = await h.ok<CaseSummary>('cases.open', { caseId });
    expect((await h.ok<MotifResultView>('motif.find', { caseId, revision: head.revision, pattern: 'GAATTC', bothStrands: false, ambiguity: 'certain' })).total).toBe(1);
    expect((await h.ok<MotifResultView>('motif.find', { caseId, revision: summary.revision, pattern: 'GAATTC', bothStrands: false, ambiguity: 'certain' })).total).toBe(2);
    expect(head.revisionNumber).toBe(1); // searching never writes
  });
  it('refuses a symbol the alphabet does not have, a gap, an empty or oversized motif, and says where', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'm.fasta', '>one\nACGTACGT\n');
    const ask = (pattern: string) => h!.call('motif.find', { caseId, revision: summary.revision, pattern, bothStrands: false, ambiguity: 'certain' });
    for (const [pattern, re] of [['AC1', /'1' at position 3/], ['AC-', /gap at position 3/], ['ACU', /'U' at position 3/]] as const) {
      const r = await ask(pattern);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.message).toMatch(re);
    }
    expect((await ask('')).ok).toBe(false);
    expect((await ask('A'.repeat(201))).ok).toBe(false);
  });
});

describe('case.step', () => {
  it('finds the next gap or ambiguity code along a row for the revision asked, and says when there is none', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 's.fasta', '>one\nAC--GTNNA-C\n>two\nACGTACGTACG\n');
    const a = summary.records[0]!.id;
    const b = summary.records[1]!.id;
    const ask = (recordId: string, from: number, direction: 'next' | 'previous', kind: 'gap' | 'ambiguous') =>
      h!.ok<{ stop: { start: number; end: number; wrapped: boolean } | null }>('case.step', { caseId, revision: summary.revision, recordId, from, direction, kind });
    expect((await ask(a, 0, 'next', 'gap')).stop).toEqual({ start: 2, end: 4, wrapped: false });
    expect((await ask(a, 2, 'next', 'ambiguous')).stop).toEqual({ start: 6, end: 8, wrapped: false });
    expect((await ask(a, 6, 'previous', 'gap')).stop).toEqual({ start: 2, end: 4, wrapped: false });
    expect((await ask(a, 10, 'next', 'gap')).stop).toEqual({ start: 2, end: 4, wrapped: true });
    expect((await ask(b, 0, 'next', 'gap')).stop).toBeNull();
    expect((await h.call('case.step', { caseId, revision: summary.revision, recordId: 'nope', from: 0, direction: 'next', kind: 'gap' })).ok).toBe(false);
  });
});
