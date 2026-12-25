/**
 * W02, W03, W05, W06, W07 and W08 against the real application layer. Expected values are computed here from the
 * input text; nothing is read back from the code under test to decide what is right.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BatchItem, BookmarkView, CaseSummary, CommitResult, ExportResult, PreviewResult, SearchResult } from '@seqstudio/contracts';
import { importText, startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const ungap = (s: string) => s.replace(/-/g, '');
async function commit(harness: Harness, caseId: string, base: string, operation: Record<string, unknown>, id: string): Promise<CommitResult> {
  const p = await harness.ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation });
  return harness.ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId: id, previewId: p.previewId });
}
async function rows(harness: Harness, caseId: string, s: CaseSummary): Promise<string[]> {
  return (await harness.ok<{ rows: string[] }>('case.window', { caseId, revision: s.revision, rowStart: 0, rowEnd: s.records.length, colStart: 0, colEnd: s.width })).rows;
}

const ALN = [
  '>dup | lane 1', 'ACGTACGTAC-GTACGTACGTAAAA',
  '>dup | lane 1', 'ACGTACGTACGTACGTACGTAAAAA',
  '>other | lane 2', 'ACGTAC------TACGTACGTAAAA',
].map((l, i) => (i % 2 === 0 ? l : l)).join('\n') + '\n';

describe('W02 search', () => {
  it('keeps records with the same name distinct and finds a hit that crosses a gap and the column-10 group separator', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'w02.fasta', ALN);
    const byHeader = await h.ok<SearchResult>('search.run', { caseId, revision: summary.revision, query: 'dup', scope: 'headers', caseSensitive: true });
    expect(byHeader.hits.map((x) => x.recordId).sort()).toEqual([summary.records[0]!.id, summary.records[1]!.id].sort());
    expect(new Set(byHeader.hits.map((x) => x.recordId)).size).toBe(2);
    // GTACG is split by the gap in row 1 (columns 10-11) and by the separator after column 10 in every row
    const hits = await h.ok<SearchResult>('search.run', { caseId, revision: summary.revision, query: 'ACGTACGTACGTACG', scope: 'symbols', caseSensitive: false });
    const first = hits.hits.find((x) => x.recordId === summary.records[0]!.id);
    expect(first, 'row 1 matches across its gap').toBeDefined();
    expect(first!.spansGap).toBe(true);
    // independent expectation: position of the match in the ungapped text, and the alignment columns it covers
    const un = ungap('ACGTACGTAC-GTACGTACGTAAAA');
    const at = un.indexOf('ACGTACGTACGTACG');
    expect(first!.range.start).toBe(at);
    expect(first!.columns!.start).toBe(0);
    expect(first!.columns!.end).toBe(16); // 15 symbols plus one gap column
    // row 2 has no gap: same text, no gap flag
    const second = hits.hits.find((x) => x.recordId === summary.records[1]!.id)!;
    expect(second.spansGap).toBe(false);
  });
});

describe('W03 reference differences', () => {
  it('lists differences without changing the revision, and never edits anything by itself', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'w03.fasta', ALN);
    const before = await h.ok<CaseSummary>('cases.open', { caseId });
    const diff = await h.ok<unknown>('reference.differences', { caseId, revision: summary.revision, referenceId: summary.records[1]!.id });
    expect(JSON.stringify(diff).length).toBeGreaterThan(2);
    const after = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(after.revisionNumber).toBe(before.revisionNumber);
    expect(after.revision).toBe(before.revision);
    expect((await rows(h, caseId, after))).toEqual(['ACGTACGTAC-GTACGTACGTAAAA', 'ACGTACGTACGTACGTACGTAAAAA', 'ACGTAC------TACGTACGTAAAA']);
  });
});

describe('W05 gap-only operations', () => {
  it('slides a block into gap space, preserving every ungapped row and the rectangle; refuses a move over a symbol', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'w05.fasta', ALN);
    const before = await rows(h, caseId, summary);
    // row 3 has a block of five symbols ("ACGTAC" then 5 gaps): slide the symbol at column 5 one step into the gap run
    const r = await commit(h, caseId, summary.revision, { kind: 'slide', recordId: summary.records[2]!.id, start: 5, end: 6, delta: 1 }, 'w05-a');
    const s2 = await h.ok<CaseSummary>('cases.open', { caseId });
    const after = await rows(h, caseId, s2);
    expect(after.map(ungap)).toEqual(before.map(ungap)); // every ungapped row is unchanged
    expect(new Set(after.map((x) => x.length)).size).toBe(1); // still rectangular
    expect(s2.width).toBe(summary.width);
    expect(after[2]).not.toBe(before[2]);
    expect(r.revisionNumber).toBe(1);
    // a slide that would pass over a symbol is refused and creates no revision
    const refused = await h.call('edit.preview', { caseId, baseRevision: s2.revision, operation: { kind: 'slide', recordId: summary.records[2]!.id, start: 0, end: 1, delta: 3 } });
    expect(refused.ok).toBe(false);
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).revisionNumber).toBe(1);
  });
});

describe('W06 bookmarks follow edits or say they cannot', () => {
  it('moves with a verified mapping after an insertion before it and becomes unresolved when its symbol is deleted', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'w06.fasta', '>a\nACGTTTGACCA\n>b\nACGTTTGACCA\n');
    const a = summary.records[0]!.id;
    await h.ok('bookmarks.add', { caseId, revision: summary.revision, recordId: a, column: 6, note: 'check this G' });
    // insert two symbols before it (add-columns keeps the rectangle)
    const r1 = await commit(h, caseId, summary.revision, { kind: 'insertSymbols', recordId: a, at: 2, text: 'TT', strategy: 'add-columns' }, 'w06-a');
    let list = await h.ok<BookmarkView[]>('bookmarks.list', { caseId });
    expect(list).toHaveLength(1);
    expect(list[0]!.status).toBe('ok');
    expect(list[0]!.column).toBe(8); // 6 + 2 inserted columns
    expect(list[0]!.sequence).toBe(9); // one-based for display: symbol 7 became symbol 9
    const s1 = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(s1.revision).toBe(r1.revision);
    // delete the bookmarked symbol: the note stays and says it is unresolved
    await commit(h, caseId, s1.revision, { kind: 'deleteSymbols', recordId: a, start: 8, end: 9, strategy: 'leave-gaps' }, 'w06-b');
    list = await h.ok<BookmarkView[]>('bookmarks.list', { caseId });
    expect(list[0]!.status).toBe('unresolved');
    expect(list[0]!.note).toBe('check this G');
    expect(list[0]!.resolved).toBe(false);
  });
});

describe('W07 folder batch', () => {
  it('opens valid files, lists a damaged file and a duplicate, and one bad file does not touch another case', async () => {
    h = await startHarness();
    const good = writeFixture(join(h.work, 'folder'), 'good.fasta', '>x\nACGTACGT\n>y\nACGAACGT\n');
    const same = writeFixture(join(h.work, 'folder'), 'same-bytes.fasta', '>x\nACGTACGT\n>y\nACGAACGT\n');
    const empty = writeFixture(join(h.work, 'folder'), 'empty.fasta', '');
    const noHeader = writeFixture(join(h.work, 'folder'), 'no-header.fasta', 'ACGTACGT\n');
    const other = writeFixture(join(h.work, 'folder'), 'other.fasta', '>z\nTTTTGGGG\n');
    const grants = [good, same, empty, noHeader, other].map((p) => h!.openGrant(p));
    // ACGT is valid DNA and valid protein: without a choice the files are skipped and listed, never guessed
    const unclear = await h.ok<BatchItem[]>('import.batch', { grantIds: grants, commit: false });
    expect(unclear.map((x) => x.status)).toEqual(['skipped', 'skipped', 'failed', 'failed', 'skipped']);
    expect(unclear[0]!.message).toMatch(/unclear/);
    const preview = await h.ok<BatchItem[]>('import.batch', { grantIds: grants, commit: false, assumeAlphabet: 'dna' });
    expect(preview.map((x) => x.status)).toEqual(['ready', 'duplicate', 'failed', 'failed', 'ready']);
    // a kind the symbols are not valid in is refused for that file only
    const asRna = await h.ok<BatchItem[]>('import.batch', { grantIds: grants, commit: false, assumeAlphabet: 'rna' });
    expect(asRna.map((x) => x.status)).toEqual(['skipped', 'skipped', 'failed', 'failed', 'skipped']);
    const opened = await h.ok<BatchItem[]>('import.batch', { grantIds: grants, commit: true, assumeAlphabet: 'dna' });
    expect(opened.map((x) => x.status)).toEqual(['opened', 'duplicate', 'failed', 'failed', 'opened']);
    // the failures carry a message and no case
    for (const i of [2, 3]) { expect(opened[i]!.message).toBeTruthy(); expect(opened[i]!.caseId).toBeUndefined(); }
    const list = await h.ok<{ caseId: string; status: string }[]>('cases.list');
    expect(list).toHaveLength(2);
    expect(list.every((c) => c.status === 'ok')).toBe(true);
    const s = await h.ok<CaseSummary>('cases.open', { caseId: opened[0]!.caseId! });
    expect(await rows(h, s.caseId, s)).toEqual(['ACGTACGT', 'ACGAACGT']);
    // each source file is untouched
    expect(readFileSync(good, 'utf8')).toBe('>x\nACGTACGT\n>y\nACGAACGT\n');
  });
});

describe('W08 change report', () => {
  it('has one row per committed change, hides symbols and names by default and shows them only when asked', async () => {
    h = await startHarness();
    const header = 'PRIVATE-NAME patient 77 | ward 3';
    const { caseId, summary } = await importText(h, 'w08.fasta', `>${header}\nACGTTGCA\n>other row\nACGTTGCA\n`);
    const a = summary.records[0]!.id;
    const c1 = await commit(h, caseId, summary.revision, { kind: 'overwrite', recordId: a, start: 4, text: 'C' }, 'w08-a');
    const c2 = await commit(h, caseId, c1.revision, { kind: 'overwrite', recordId: a, start: 0, text: 'G' }, 'w08-b');
    const c3 = await commit(h, caseId, c2.revision, { kind: 'renameRecord', recordId: a, header: 'RENAMED-IDENTIFIER visit 9' }, 'w08-c');
    const out = (name: string) => join(h!.work, name);
    const run = async (name: string, opts: Record<string, unknown>) => {
      const r = await h!.ok<ExportResult>('export.run', { caseId, requestId: `r-${name}`, grantId: h!.saveGrant(out(name)), kind: 'change-report', ...opts });
      expect(r.checks.every((c) => c.passed)).toBe(true);
      return readFileSync(out(name), 'utf8').trim().split('\n').map((l) => l.split('\t'));
    };
    const plain = await run('plain.tsv', {});
    expect(plain).toHaveLength(1 + 3); // header + one row per committed change
    expect(plain.slice(1).map((r) => r[0])).toEqual(['1', '2', '3']);
    const text = plain.map((r) => r.join('\t')).join('\n');
    expect(text).not.toContain('PRIVATE-NAME');
    expect(text).not.toContain('patient 77');
    expect(text).not.toContain('RENAMED-IDENTIFIER');
    expect(text).not.toContain('visit 9');
    expect(plain[1]![4]).toBe('Record 1');
    // old and new values are counts, not symbols
    expect(plain[1]![9]).toMatch(/^1 symbol$/);
    expect(plain[1]![10]).toMatch(/^1 symbol$/);
    // the other columns still say what changed and where
    expect(plain[1]![5]).toBe('5'); // alignment start, one-based
    expect(c3.revisionNumber).toBe(3);
    const full = await run('full.tsv', { includeSymbols: true, includeHeaders: true });
    expect(full.slice(1, 3).map((r) => [r[4], r[9], r[10]])).toEqual([['RENAMED-IDENTIFIER visit 9', 'T', 'C'], ['RENAMED-IDENTIFIER visit 9', 'A', 'G']]); // rows name the record by its current name
    expect(full.map((r) => r.join('\t')).join('\n')).toContain('RENAMED-IDENTIFIER visit 9');
  });
});
