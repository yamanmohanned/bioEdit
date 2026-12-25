/**
 * C1: the hits of a BLAST+ search follow the edits of the case, as feature positions do. The oracle is BLAST+ itself: after an edit
 * that only moves a hit, a NEW search of the edited case must report the hit at exactly the place the program carried it to; a hit
 * whose own text was edited is reported as edited, and a hit whose end residue was removed is reported as lost, never moved by a guess.
 * Skipped, with the reason, when BLAST+ is not installed.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findBlast } from '@seqstudio/adapters';
import type { BlastLocated, BlastResult, CaseSummary, CommitResult, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const inst = findBlast();
const have = inst.dir !== null && inst.problems.length === 0;
const d = have ? describe : describe.skip;

let seed = 777;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 12; };
const dna = (n: number) => Array.from({ length: n }, () => 'ACGT'[rnd() % 4]).join('');
const rc = (s: string) => [...s].reverse().map((c) => ({ A: 'T', C: 'G', G: 'C', T: 'A' }[c] as string)).join('');
const params = { program: 'blastn' as const, task: 'blastn' as const, evalue: 1e-10, maxTargets: 20, filter: false };

let rid = 0;
async function commit(harness: Harness, caseId: string, base: string, operation: Record<string, unknown>): Promise<CommitResult> {
  const p = await harness.ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation });
  return harness.ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId: `c1-${++rid}`, previewId: p.previewId });
}

d('BLAST hits follow the edits of the case', () => {
  const subject = dna(600);
  const other = dna(600);
  const work = mkdtempSync(join(tmpdir(), 'blast-locate-'));
  const fasta = writeFixture(work, 'subjects.fasta', `>target one\n${subject}\n>other\n${other}\n`);

  const search = (harness: Harness, caseId: string, revision: string, ids: string[]) =>
    harness.ok<BlastResult>('analysis.blast', { caseId, revision, recordIds: ids, subject: { kind: 'fasta', grantId: harness.openGrant(fasta) }, params });
  const locate = (harness: Harness, resultId: string, revision?: string) => harness.ok<BlastLocated>('analysis.blastLocate', revision ? { resultId, revision } : { resultId });

  it('keeps every hit where it is when nothing changed, and moves it when text is inserted before it (checked by searching again)', async () => {
    h = await startHarness();
    const a = subject.slice(100, 220);
    const b = rc(other.slice(300, 400));
    const { caseId, summary } = await importText(h, 'follow.fasta', `>qa\n${dna(30)}${a}${dna(30)}\n>qb\n${dna(10)}${b}${dna(25)}\n`, { aligned: false });
    const ids = summary.records.map((r) => r.id);
    const r0 = await search(h, caseId, summary.revision, ids);
    expect(r0.hits).toHaveLength(2);
    const same = await locate(h, r0.resultId);
    expect(same).toMatchObject({ resultRevision: summary.revision, revision: summary.revision, counts: { unchanged: 2, moved: 0, edited: 0, lost: 0, 'record-removed': 0 } });
    same.places.forEach((p, i) => {
      const x = r0.hits[i]!;
      expect(p).toEqual({ place: 'unchanged', first: Math.min(x.qStart, x.qEnd) - 1, last: Math.max(x.qStart, x.qEnd) - 1, columns: x.columns });
    });

    // 7 residues in front of the first record: its hit moves by 7, the second does not move
    const e1 = await commit(h, caseId, summary.revision, { kind: 'insertSymbols', recordId: ids[0], at: 0, text: 'GATTACA', strategy: 'add-columns' });
    const moved = await locate(h, r0.resultId);
    expect(moved.revision).toBe(e1.revision);
    expect(moved.counts).toMatchObject({ unchanged: 1, moved: 1, edited: 0, lost: 0 });
    const ha = r0.hits.findIndex((x) => x.queryRecordId === ids[0]);
    const hb = r0.hits.findIndex((x) => x.queryRecordId === ids[1]);
    expect(moved.places[ha]).toMatchObject({ place: 'moved', first: r0.hits[ha]!.qStart - 1 + 7, last: r0.hits[ha]!.qEnd - 1 + 7 });
    expect(moved.places[hb]).toMatchObject({ place: 'unchanged' });
    // the oracle: BLAST+ on the edited case finds the same alignments at the places the program carried them to
    const fresh = await search(h, caseId, e1.revision, ids);
    expect(fresh.hits).toHaveLength(2);
    fresh.hits.forEach((x) => {
      const i = r0.hits.findIndex((y) => y.queryRecordId === x.queryRecordId);
      const p = moved.places[i]!;
      expect([p.first, p.last]).toEqual([Math.min(x.qStart, x.qEnd) - 1, Math.max(x.qStart, x.qEnd) - 1]);
      expect(p.columns).toEqual(x.columns);
      expect(x.qseq).toBe(r0.hits[i]!.qseq);
      expect(x.sStart).toBe(r0.hits[i]!.sStart);
    });

    // an earlier revision can be named: from the later one back to the searched one the hit is where it was
    const back = await locate(h, r0.resultId, summary.revision);
    expect(back.counts.unchanged).toBe(2);
    // undo: the head is the searched revision again
    const undone = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: e1.revision });
    expect((await locate(h, r0.resultId)).counts.unchanged).toBe(2);
    // redo brings the move back
    await h.ok<CommitResult>('edit.redo', { caseId, baseRevision: undone.revision });
    expect((await locate(h, r0.resultId)).counts).toMatchObject({ unchanged: 1, moved: 1 });
  }, 120_000);

  it('says a hit was edited when text inside it changed, lost when an end residue is gone, and that the record is gone when it was removed', async () => {
    h = await startHarness();
    const a = subject.slice(150, 270);
    const { caseId, summary } = await importText(h, 'follow2.fasta', `>qa\n${dna(20)}${a}${dna(20)}\n>qb\n${dna(15)}${other.slice(10, 130)}${dna(15)}\n>qc\n${dna(40)}\n`, { aligned: false });
    const ids = summary.records.map((r) => r.id);
    const r0 = await search(h, caseId, summary.revision, ids.slice(0, 2));
    expect(r0.hits).toHaveLength(2);
    const ha = r0.hits.findIndex((x) => x.queryRecordId === ids[0]);
    const hb = r0.hits.findIndex((x) => x.queryRecordId === ids[1]);
    const qa = r0.hits[ha]!;

    // one residue inside the hit replaced by another of the same length: the ends stay, the text between them is not what BLAST+ aligned
    const mid = qa.qStart - 1 + 40;
    const cur = (await h.ok<{ rows: string[] }>('case.window', { caseId, revision: summary.revision, rowStart: 0, rowEnd: 1, colStart: mid, colEnd: mid + 1 })).rows[0]!;
    const swap = cur === 'A' ? 'C' : 'A';
    const e1 = await commit(h, caseId, summary.revision, { kind: 'overwrite', recordId: ids[0], start: mid, text: swap });
    const l1 = await locate(h, r0.resultId);
    expect(l1.places[ha]).toMatchObject({ place: 'edited', first: qa.qStart - 1, last: qa.qEnd - 1 });
    expect(l1.places[hb]).toMatchObject({ place: 'unchanged' });

    // one residue taken out between the ends: still edited, and the last residue is now one earlier
    const e2 = await commit(h, caseId, e1.revision, { kind: 'deleteSymbols', recordId: ids[0], start: mid + 10, end: mid + 11 });
    const l2 = await locate(h, r0.resultId);
    expect(l2.places[ha]).toMatchObject({ place: 'edited', first: qa.qStart - 1, last: qa.qEnd - 2 });

    // the last residue of the hit taken out: no place can be named without a guess
    const e3 = await commit(h, caseId, e2.revision, { kind: 'deleteSymbols', recordId: ids[0], start: qa.qEnd - 2, end: qa.qEnd - 1 });
    const l3 = await locate(h, r0.resultId);
    expect(l3.places[ha]).toEqual({ place: 'lost', first: null, last: null, columns: null });
    expect(l3.counts).toMatchObject({ lost: 1, unchanged: 1 });

    // undo three times: the hit is back, exactly where it was found
    let rev = e3.revision;
    for (let i = 0; i < 3; i++) rev = (await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: rev })).revision;
    expect((await locate(h, r0.resultId)).counts.unchanged).toBe(2);

    // the whole record taken out of the case
    const e4 = await commit(h, caseId, rev, { kind: 'removeRecords', recordIds: [ids[1]] });
    const l4 = await locate(h, r0.resultId);
    expect(l4.places[hb]).toEqual({ place: 'record-removed', first: null, last: null, columns: null });
    expect(l4.places[ha]).toMatchObject({ place: 'unchanged' });
    expect(l4.revision).toBe(e4.revision);

    // refusals: a result that is not kept, a revision that does not exist
    expect(await h.call('analysis.blastLocate', { resultId: 'blast-0-none' })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await h.call('analysis.blastLocate', { resultId: r0.resultId, revision: 'no-such-revision' })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  }, 120_000);

  it('names the alignment columns of a moved hit in an alignment with gaps, equal to what a new search reports', async () => {
    h = await startHarness();
    const piece = subject.slice(200, 280);
    let row = '';
    let k = 0;
    for (let i = 0; i < piece.length + 6; i++) row += [2, 9, 10, 41, 70, 71].includes(i) ? '-' : piece[k++];
    const other1 = dna(row.length);
    const { caseId, summary } = await importText(h, 'follow3.fasta', `>gapped\n${row}\n>second\n${other1}\n`, { aligned: true });
    const ids = summary.records.map((r) => r.id);
    const first = ids[0] as string;
    const r0 = await search(h, caseId, summary.revision, [first]);
    expect(r0.hits).toHaveLength(1);
    expect(r0.hits[0]!.columns).toEqual({ start: 0, end: 86 });
    // three columns of gaps put in at the start of the alignment, then four residues put in before the hit in the first row
    const e1 = await commit(h, caseId, summary.revision, { kind: 'insertBlockGaps', recordId: ids[0], rowCount: 2, at: 0, count: 3, strategy: 'widen' });
    const l1 = await locate(h, r0.resultId);
    expect(l1.places[0]).toMatchObject({ place: 'unchanged', first: 0, last: 79 });
    expect(l1.places[0]!.columns).toEqual({ start: 3, end: 89 });
    const fresh = await search(h, caseId, e1.revision, [first]);
    expect(fresh.hits[0]!.columns).toEqual(l1.places[0]!.columns);
    const e2 = await commit(h, caseId, e1.revision, { kind: 'insertSymbols', recordId: ids[0], at: 0, text: 'GGTC', strategy: 'consume-gaps' });
    const l2 = await locate(h, r0.resultId);
    expect(l2.revision).toBe(e2.revision);
    expect(l2.places[0]!.place).toBe('moved');
    const fresh2 = await search(h, caseId, e2.revision, [first]);
    expect([l2.places[0]!.first, l2.places[0]!.last]).toEqual([Math.min(fresh2.hits[0]!.qStart, fresh2.hits[0]!.qEnd) - 1, Math.max(fresh2.hits[0]!.qStart, fresh2.hits[0]!.qEnd) - 1]);
    expect(l2.places[0]!.columns).toEqual(fresh2.hits[0]!.columns);
    expect(JSON.stringify(summary)).toBeTruthy();
  }, 120_000);

  it('does not write anything: the case and its history are the same after locating', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'follow4.fasta', `>q\n${subject.slice(10, 130)}\n`, { aligned: false });
    const r0 = await search(h, caseId, summary.revision, [summary.records[0]!.id]);
    const before = JSON.stringify([await h.ok<CaseSummary>('cases.open', { caseId }), await h.ok('history.list', { caseId })]);
    await locate(h, r0.resultId);
    await locate(h, r0.resultId, summary.revision);
    expect(JSON.stringify([await h.ok<CaseSummary>('cases.open', { caseId }), await h.ok('history.list', { caseId })])).toBe(before);
    rmSync(work, { recursive: true, force: true });
  }, 60_000);
});
