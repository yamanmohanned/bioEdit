import { describe, expect, it } from 'vitest';
import {
  DomainError,
  History,
  applyPatches,
  applyPlan,
  applySeqEdits,
  canonicalize,
  findLockViolation,
  invertPatches,
  makeState,
  planOperation,
  qualityTrack,
  trackSources,
  ungap,
  type CaseState,
  type Operation,
  type ProtectedRange,
  type RecordCut,
} from '@seqstudio/domain';
import { rng } from './helpers.js';

const reads = () =>
  makeState('dna', false, [
    { id: 'r1', header: 'one', row: 'ACGTACGTAC' },
    { id: 'r2', header: 'two', row: 'ACG' },
    { id: 'r3', header: 'three', row: 'ACGTAGGTTA' },
  ]);
const aligned = () =>
  makeState('dna', true, [
    { id: 'r1', header: 'ref', row: 'ACGTACGTAC' },
    { id: 'r2', header: 'half', row: 'ACGTTTTT--' },
  ]);
const trim = (_s: CaseState, cuts: RecordCut[], because = 'quality test'): Operation => ({ kind: 'trimRecords', cuts, because });
const code = (s: CaseState, op: Operation): string => {
  try {
    planOperation(s, op);
    return 'none';
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    throw e;
  }
};
const meta = (n: number) => ({ id: `v${n}`, author: 'human' as const, createdAt: 't' });
const rowOf = (s: CaseState, id: string) => (s.records.find((r) => r.id === id) as { row: string }).row;

describe('trimming records to the part that is kept', () => {
  it('keeps the named part of each record and leaves the others alone', () => {
    const s = reads();
    const next = applyPlan(s, planOperation(s, trim(s, [{ recordId: 'r1', keepStart: 2, keepEnd: 8 }, { recordId: 'r3', keepStart: 0, keepEnd: 7 }])));
    expect(rowOf(next, 'r1')).toBe('GTACGT');
    expect(rowOf(next, 'r2')).toBe('ACG');
    expect(rowOf(next, 'r3')).toBe('ACGTAGG');
  });
  it('plans one spans patch per record with the head and the tail that go, and sequence edits last base first', () => {
    const s = reads();
    const plan = planOperation(s, trim(s, [{ recordId: 'r1', keepStart: 2, keepEnd: 8 }, { recordId: 'r3', keepStart: 3, keepEnd: 10 }], 'start below Q5'));
    expect(plan.kind).toBe('trimRecords');
    expect(plan.summary).toBe('Trim 2 records: start below Q5');
    expect(plan.patches).toEqual([
      { t: 'spans', recordId: 'r1', edits: [{ at: 0, removed: 'AC', inserted: '' }, { at: 8, removed: 'AC', inserted: '' }] },
      { t: 'spans', recordId: 'r3', edits: [{ at: 0, removed: 'ACG', inserted: '' }] },
    ]);
    expect(plan.seqEdits).toEqual([
      { recordId: 'r1', start: 8, before: 'AC', after: '' },
      { recordId: 'r1', start: 0, before: 'AC', after: '' },
      { recordId: 'r3', start: 0, before: 'ACG', after: '' },
    ]);
    expect(plan.widthDelta).toBe(-3); // the longest record was 10 and is now 7 (r3) or 6 (r1)
    expect(plan.warnings.join(' ')).toMatch(/7 bases are cut off the ends of 2 records/);
  });
  it('a cut that keeps the whole record is not a change; when nothing is left to cut it is a no-op', () => {
    const s = reads();
    const plan = planOperation(s, trim(s, [{ recordId: 'r2', keepStart: 0, keepEnd: 3 }, { recordId: 'r1', keepStart: 1, keepEnd: 10 }]));
    expect(plan.patches.length).toBe(1);
    expect(plan.summary).toBe('Trim 1 record: quality test');
    expect(code(s, trim(s, [{ recordId: 'r2', keepStart: 0, keepEnd: 3 }]))).toBe('NOOP');
  });
  it('refuses a record that would be left without a base, an unknown record, a repeated record and a part outside the record', () => {
    const s = reads();
    expect(code(s, trim(s, [{ recordId: 'r1', keepStart: 4, keepEnd: 4 }]))).toBe('EMPTY_RECORD');
    expect(code(s, trim(s, [{ recordId: 'r9', keepStart: 0, keepEnd: 1 }]))).toBe('UNKNOWN_RECORD');
    expect(code(s, trim(s, [{ recordId: 'r1', keepStart: 0, keepEnd: 5 }, { recordId: 'r1', keepStart: 1, keepEnd: 5 }]))).toBe('INVARIANT');
    expect(code(s, trim(s, [{ recordId: 'r1', keepStart: 0, keepEnd: 11 }]))).toBe('OUT_OF_RANGE');
    expect(code(s, trim(s, [{ recordId: 'r1', keepStart: 5, keepEnd: 3 }]))).toBe('OUT_OF_RANGE');
    expect(code(s, trim(s, [{ recordId: 'r1', keepStart: -1, keepEnd: 3 }]))).toBe('OUT_OF_RANGE');
    expect(code(s, trim(s, [{ recordId: 'r1', keepStart: 0.5, keepEnd: 3 }]))).toBe('OUT_OF_RANGE');
    expect(code(s, trim(s, []))).toBe('OUT_OF_RANGE');
  });
  it('refuses all of a plan when one record in it is refused', () => {
    const s = reads();
    expect(code(s, trim(s, [{ recordId: 'r1', keepStart: 1, keepEnd: 5 }, { recordId: 'r3', keepStart: 6, keepEnd: 6 }]))).toBe('EMPTY_RECORD');
  });
  it('is for sequences that are not aligned, and not for a row that holds a gap', () => {
    const a = aligned();
    expect(code(a, trim(a, [{ recordId: 'r1', keepStart: 1, keepEnd: 5 }]))).toBe('UNSUPPORTED');
    const gappy = makeState('dna', false, [{ id: 'g1', header: 'g', row: 'AC-GTACGT' }, { id: 'g2', header: 'h', row: 'ACGT' }]);
    expect(code(gappy, trim(gappy, [{ recordId: 'g1', keepStart: 1, keepEnd: 5 }]))).toBe('UNSUPPORTED');
  });
  it('needs a reason that is one line and not long', () => {
    const s = reads();
    const cuts = [{ recordId: 'r1', keepStart: 1, keepEnd: 5 }];
    expect(code(s, trim(s, cuts, ''))).toBe('INVALID_SYMBOL');
    expect(code(s, trim(s, cuts, '   '))).toBe('INVALID_SYMBOL');
    expect(code(s, trim(s, cuts, 'a\nb'))).toBe('INVALID_SYMBOL');
    expect(code(s, trim(s, cuts, 'x'.repeat(301)))).toBe('TOO_LARGE');
    expect(code(s, trim(s, cuts, 'x'.repeat(300)))).toBe('none');
  });
  it('the reason is part of a removal summary as well, and a removal without one is as before', () => {
    const s = reads();
    expect(planOperation(s, { kind: 'removeRecords', recordIds: ['r1', 'r2'], because: 'shorter than 20 bases' }).summary).toBe('Remove 2 records: shorter than 20 bases');
    expect(planOperation(s, { kind: 'removeRecords', recordIds: ['r1', 'r2'] }).summary).toBe('Remove 2 records');
    expect(code(s, { kind: 'removeRecords', recordIds: ['r1'], because: '' })).toBe('INVALID_SYMBOL');
  });
  it('the inverse patches put every cut base back', () => {
    const s = reads();
    const plan = planOperation(s, trim(s, [{ recordId: 'r1', keepStart: 2, keepEnd: 8 }, { recordId: 'r3', keepStart: 1, keepEnd: 9 }]));
    const back = applyPatches(applyPlan(s, plan), invertPatches(plan.patches));
    expect(canonicalize(back)).toBe(canonicalize(s));
  });
  it('is refused when a record is no longer what the change was made against', () => {
    const s = reads();
    const plan = planOperation(s, trim(s, [{ recordId: 'r1', keepStart: 2, keepEnd: 8 }]));
    const edited = applyPatches(s, [{ t: 'row', recordId: 'r1', start: 0, removed: 'A', inserted: 'T' }]);
    expect(() => applyPatches(edited, plan.patches)).toThrow(DomainError);
  });
});

describe('a locked range protects the bases around it from a trim', () => {
  const lock: ProtectedRange = { id: 'p1', recordId: 'r1', start: 0, end: 2, level: 'lock' };
  it('refuses a trim that cuts into a locked range, and not one that stays away from it', () => {
    const s = reads();
    const hit = findLockViolation(planOperation(s, trim(s, [{ recordId: 'r1', keepStart: 3, keepEnd: 10 }])), [lock]);
    expect(hit).toMatchObject({ recordId: 'r1', protectionId: 'p1' });
    expect(findLockViolation(planOperation(s, trim(s, [{ recordId: 'r1', keepStart: 0, keepEnd: 6 }])), [lock])).toBeNull();
    expect(findLockViolation(planOperation(s, trim(s, [{ recordId: 'r3', keepStart: 3, keepEnd: 10 }])), [lock])).toBeNull();
  });
});

describe('history of a trim', () => {
  it('undo and redo give back the cut bases and cut them again, and any revision can be rebuilt', () => {
    const start = reads();
    const h = new History('root', start, 't');
    h.commit(planOperation(h.state, trim(h.state, [{ recordId: 'r1', keepStart: 2, keepEnd: 8 }])), meta(2));
    h.commit(planOperation(h.state, { kind: 'overwrite', recordId: 'r3', start: 0, text: 'TT' }), meta(3));
    h.commit(planOperation(h.state, trim(h.state, [{ recordId: 'r3', keepStart: 4, keepEnd: 10 }])), meta(4));
    const final = canonicalize(h.state);
    h.undo();
    h.undo();
    h.undo();
    expect(canonicalize(h.state)).toBe(canonicalize(start));
    h.redo();
    h.redo();
    h.redo();
    expect(canonicalize(h.state)).toBe(final);
    expect(rowOf(h.state, 'r3')).toBe('TAGGTTA'.slice(1)); // TTGTAGGTTA, first 4 cut
    const rebuilt = History.rebuild(reads(), h.all(), h.head);
    expect(canonicalize(rebuilt.state)).toBe(final);
    expect(canonicalize(h.stateAt('v2'))).not.toBe(final);
  });
  it('restoring the revision before a trim brings the cut bases back as a new revision', () => {
    const h = new History('root', reads(), 't');
    h.commit(planOperation(h.state, trim(h.state, [{ recordId: 'r1', keepStart: 2, keepEnd: 8 }, { recordId: 'r3', keepStart: 0, keepEnd: 4 }])), meta(2));
    h.restore('root', meta(3));
    expect(canonicalize(h.state)).toBe(canonicalize(reads()));
    expect(h.all().length).toBe(3);
    h.undo();
    expect(rowOf(h.state, 'r1')).toBe('GTACGT');
  });
});

describe('the quality of what stays follows the bases it was measured for', () => {
  it('after a trim every remaining base has the quality measured for it, and the cut ones are gone', () => {
    const rootRow = 'ACGTACGTAC';
    const quality = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
    const s = makeState('dna', false, [{ id: 'r1', header: 'one', row: rootRow }]);
    const plan = planOperation(s, trim(s, [{ recordId: 'r1', keepStart: 2, keepEnd: 8 }]));
    const next = applyPlan(s, plan);
    const track = qualityTrack(ungap(rowOf(next, 'r1')), { sequence: rootRow, quality }, trackSources(rootRow.length, plan.seqEdits));
    expect(track).toEqual([12, 13, 14, 15, 16, 17]);
  });
  it('random reads, random cuts and random earlier edits: the sequence equals the slice and the quality the measured slice', () => {
    const rand = rng(77);
    const pick = (n: number) => Math.floor(rand() * n);
    for (let trial = 0; trial < 60; trial++) {
      const count = 2 + pick(5);
      const rows: string[] = [];
      const quals: number[][] = [];
      for (let i = 0; i < count; i++) {
        const n = 1 + pick(40);
        rows.push(Array.from({ length: n }, () => 'ACGT'[pick(4)]).join(''));
        quals.push(Array.from({ length: n }, () => pick(42)));
      }
      const start = makeState('dna', false, rows.map((row, i) => ({ id: `r${i}`, header: `read${i}`, row })));
      const h = new History('root', start, 't');
      const edits: { recordId: string; start: number; before: string; after: string }[] = [];
      let step = 2;
      // an earlier edit on one read (it makes its bases unknown where it changes them), then the trim
      const e = pick(count);
      const row = rowOf(h.state, `r${e}`);
      if (row.length > 1) {
        const at = pick(row.length);
        const plan = planOperation(h.state, { kind: 'overwrite', recordId: `r${e}`, start: at, text: row[at] === 'A' ? 'C' : 'A' });
        h.commit(plan, meta(step++));
        edits.push(...plan.seqEdits);
      }
      const cuts: RecordCut[] = [];
      for (let i = 0; i < count; i++) {
        const n = rowOf(h.state, `r${i}`).length;
        const keepStart = pick(n);
        const keepEnd = keepStart + 1 + pick(n - keepStart);
        cuts.push({ recordId: `r${i}`, keepStart, keepEnd });
      }
      const before = h.state;
      const plan = planOperation(before, trim(before, cuts));
      h.commit(plan, meta(step++));
      edits.push(...plan.seqEdits);
      for (const c of cuts) {
        const was = rowOf(before, c.recordId);
        expect(rowOf(h.state, c.recordId)).toBe(was.slice(c.keepStart, c.keepEnd));
        const index = Number(c.recordId.slice(1));
        const mine = edits.filter((x) => x.recordId === c.recordId);
        const rootSeq = rows[index] as string;
        const track = qualityTrack(ungap(rowOf(h.state, c.recordId)), { sequence: rootSeq, quality: quals[index] as number[] }, trackSources(rootSeq.length, mine));
        // the measured value of each base that is still the base the instrument called, the sequence edits' view of what stays
        const sources = trackSources(rootSeq.length, mine);
        expect(track.length).toBe(c.keepEnd - c.keepStart);
        const text = ungap(rowOf(h.state, c.recordId));
        sources.forEach((src, i) => {
          // a base that descends from a base of the first revision and is still that base has its measured value; any other has none
          expect(track[i]).toBe(src >= 0 && text[i] === rootSeq[src] ? (quals[index] as number[])[src] : null);
        });
        expect(applySeqEdits(rootSeq, mine)).toBe(rowOf(h.state, c.recordId));
      }
      h.undo();
      expect(canonicalize(h.state)).toBe(canonicalize(before));
      h.redo();
    }
  });
});

describe('a trim of as many reads as a case can hold', () => {
  it('can be undone, redone and rebuilt: the edits of 150,000 reads do not have to fit in one call', () => {
    const count = 150_000;
    const rows = Array.from({ length: count }, (_, i) => ({ id: `r${i}`, header: `read${i}`, row: 'ACGTACGTAC' }));
    const start = makeState('dna', false, rows);
    const h = new History('root', start, 't');
    const cuts: RecordCut[] = rows.map((r) => ({ recordId: r.id, keepStart: 2, keepEnd: 8 }));
    const plan = planOperation(h.state, trim(h.state, cuts, 'many reads'));
    expect(plan.seqEdits.length).toBe(2 * count);
    h.commit(plan, meta(2));
    expect(rowOf(h.state, 'r149999')).toBe('GTACGT');
    h.undo();
    expect(rowOf(h.state, 'r149999')).toBe('ACGTACGTAC');
    h.redo();
    const rebuilt = History.rebuild(start, h.all(), h.head);
    expect(rowOf(rebuilt.state, 'r0')).toBe('GTACGT');
    expect(rebuilt.state.records.length).toBe(count);
  }, 60_000);
});
