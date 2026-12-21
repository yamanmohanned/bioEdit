/**
 * Pasting names: one revision renames consecutive records and touches nothing else. Expected values come from the input text.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, CommitResult, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });
let n = 0;
const rid = () => `rn-${(++n).toString(36)}`;
const headers = async (harness: Harness, caseId: string) => (await harness.ok<CaseSummary>('cases.open', { caseId })).records.map((r) => r.header);
const rowsOf = async (harness: Harness, caseId: string) => {
  const s = await harness.ok<CaseSummary>('cases.open', { caseId });
  return (await harness.ok<{ rows: string[] }>('case.window', { caseId, revision: s.revision, rowStart: 0, rowEnd: s.records.length, colStart: 0, colEnd: s.width })).rows;
};

describe('renameRecords', () => {
  it('renames consecutive records in one revision; sequences, ids and width are untouched; undo and redo and a restart agree', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'n.fasta', '>a\nAC-GT\n>b\nACAGT\n>c\nTTTTT\n>d\nGGGGG\n');
    const ids = summary.records.map((r) => r.id);
    const rows = await rowsOf(h, caseId);
    const pv = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'renameRecords', recordId: ids[1], headers: ['beta', 'c', 'gamma'] } });
    expect(pv.summary).toBe('Change the names of 2 records');
    const done = await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: rid(), previewId: pv.previewId });
    expect(await headers(h, caseId)).toEqual(['a', 'beta', 'c', 'gamma']);
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).records.map((r) => r.id)).toEqual(ids);
    expect(await rowsOf(h, caseId)).toEqual(rows);
    // the record at position 3 already had the name c: it is not touched, and 'd' was renamed gamma
    expect(done.changedRecords.map((r) => r.id).sort()).toEqual([ids[1], ids[3]].sort());
    const undone = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: done.revision });
    expect(await headers(h, caseId)).toEqual(['a', 'b', 'c', 'd']);
    await h.ok<CommitResult>('edit.redo', { caseId, baseRevision: undone.revision });
    await h.restart();
    expect(await headers(h, caseId)).toEqual(['a', 'beta', 'c', 'gamma']);
  });

  it('refuses, naming the reason and changing nothing: too many names, an empty name, a line break, no change, no names', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'n.fasta', '>a\nACGT\n>b\nACGT\n');
    const first = summary.records[0]!.id;
    const second = summary.records[1]!.id;
    const cases: [Record<string, unknown>, string][] = [
      [{ kind: 'renameRecords', recordId: second, headers: ['x', 'y'] }, 'OUT_OF_RANGE'],
      [{ kind: 'renameRecords', recordId: first, headers: ['x', '  '] }, 'INVALID_SYMBOL'],
      [{ kind: 'renameRecords', recordId: first, headers: ['x\ny'] }, 'INVALID_SYMBOL'],
      [{ kind: 'renameRecords', recordId: first, headers: ['a', 'b'] }, 'NOOP'],
      [{ kind: 'renameRecords', recordId: first, headers: [] }, 'BAD_REQUEST'],
    ];
    for (const [operation, code] of cases) {
      const r = await h.call('edit.preview', { caseId, baseRevision: summary.revision, operation });
      expect(r.ok, JSON.stringify(operation)).toBe(false);
      expect(!r.ok && r.error.code, JSON.stringify(operation)).toBe(code);
    }
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).revision).toBe(summary.revision);
  });

  it('says when two records now share a name, and still renames', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'n.fasta', '>a\nACGT\n>b\nACGT\n');
    const pv = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'renameRecords', recordId: summary.records[0]!.id, headers: ['same', 'same'] } });
    expect(pv.warnings.join(' ')).toMatch(/more than one record/);
    await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: rid(), previewId: pv.previewId });
    expect(await headers(h, caseId)).toEqual(['same', 'same']);
  });
});
