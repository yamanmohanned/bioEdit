/**
 * The bundled sample alignment: it opens as an aligned DNA case without any file, carries what the first lessons need (single
 * differences, gaps, one ambiguity code), is opened again rather than duplicated, never touches a file on disk, and is an
 * ordinary case that can be edited and undone. Expected rows are spelled out here, not read from the constant.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseListItem, CaseSummary, CommitResult, PreviewResult } from '@seqstudio/contracts';
import { startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

describe('sample alignment', () => {
  it('opens as an aligned DNA case of six rows of 72 columns, with the lesson material in it', async () => {
    h = await startHarness();
    const { caseId, created } = await h.ok<{ caseId: string; created: boolean }>('sample.open');
    expect(created).toBe(true);
    const s = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(s).toMatchObject({ aligned: true, alphabet: 'dna', width: 72, alias: 'Sample alignment (synthetic)' });
    expect(s.records.map((r) => r.header)).toEqual(['Sample_ref synthetic', 'Sample_A synthetic', 'Sample_B synthetic', 'Sample_C synthetic', 'Sample_D synthetic', 'Sample_E synthetic']);
    const w = await h.ok<{ rows: string[] }>('case.window', { caseId, revision: s.revision, rowStart: 0, rowEnd: 6, colStart: 0, colEnd: 72 });
    expect(w.rows[0]).toBe('TTTCCTCATGCAATTCAAAACCATGTCCGTAATGTAGGCGAAATAGTAAACCATTTTACGGAGGATACCAAA');
    expect(w.rows[5]).toBe('TTTCCTCATGCAATTCAAAACCATGTCCGTAATGTAGGCGAAATAGTAAACCATTTTACGGAGGAT------');
    expect(w.rows.every((r) => r.length === 72)).toBe(true);
    expect(w.rows.some((r) => r.includes('-'))).toBe(true);
    expect(w.rows.some((r) => r.includes('R'))).toBe(true);
    // Sample_A differs from the reference at exactly one column (21)
    const diffs = [...w.rows[0]!].flatMap((c, i) => (c !== w.rows[1]![i] ? [i + 1] : []));
    expect(diffs).toEqual([21]);
  });

  it('is opened again, not duplicated, and names no file on disk', async () => {
    h = await startHarness();
    const first = await h.ok<{ caseId: string; created: boolean }>('sample.open');
    const second = await h.ok<{ caseId: string; created: boolean }>('sample.open');
    expect(second).toEqual({ caseId: first.caseId, created: false });
    const list = await h.ok<CaseListItem[]>('cases.list');
    expect(list.filter((c) => c.alias === 'Sample alignment (synthetic)')).toHaveLength(1);
    const s = await h.ok<CaseSummary>('cases.open', { caseId: first.caseId });
    expect(JSON.stringify(s)).not.toContain(h.work);
  });

  it('is an ordinary case: an edit is one revision, Undo takes it back, and it survives a restart', async () => {
    h = await startHarness();
    const { caseId } = await h.ok<{ caseId: string }>('sample.open');
    const s = await h.ok<CaseSummary>('cases.open', { caseId });
    const pv = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: s.revision, operation: { kind: 'overwrite', recordId: s.records[1]!.id, start: 20, text: 'C' } });
    const res = await h.ok<CommitResult>('edit.commit', { caseId, requestId: 'req-sample-1', previewId: pv.previewId, baseRevision: s.revision });
    expect(res.revisionNumber).toBe(1);
    await h.restart();
    const again = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(again.revisionNumber).toBe(1);
    const w = await h.ok<{ rows: string[] }>('case.window', { caseId, revision: again.revision, rowStart: 1, rowEnd: 2, colStart: 20, colEnd: 21 });
    expect(w.rows).toEqual(['C']);
    const undone = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: again.revision });
    expect(undone.revisionNumber).toBe(0);
  });
});
