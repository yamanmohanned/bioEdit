import { describe, expect, it } from 'vitest';
import { DomainError, History, applyPlan, makeState, mapAnchors, planOperation, ungap, type CaseState } from '@seqstudio/domain';
import { rng } from './helpers.js';

const rows = (s: CaseState) => s.records.map((r) => r.row);
const three = () => makeState('dna', true, [
  { id: 'a', header: 'a', row: 'ACGT-ACGT' },
  { id: 'b', header: 'b', row: 'ACGTTACGT' },
  { id: 'c', header: 'c', row: 'TTTTTTTTT' },
]);

describe('overwriteBlock', () => {
  it('replaces the symbols under the block, row by row, and touches nothing else', () => {
    const s = three();
    const plan = planOperation(s, { kind: 'overwriteBlock', recordId: 'a', start: 1, rows: ['GG', 'CC'] });
    expect(rows(applyPlan(s, plan))).toEqual(['AGGT-ACGT', 'ACCTTACGT', 'TTTTTTTTT']);
    expect(plan.kind).toBe('overwriteBlock');
    expect(plan.widthDelta).toBe(0);
    expect(plan.effects).toHaveLength(2);
  });
  it('starts at the named record, not at the first', () => {
    const s = three();
    expect(rows(applyPlan(s, planOperation(s, { kind: 'overwriteBlock', recordId: 'b', start: 0, rows: ['GG', 'AA'] })))).toEqual(['ACGT-ACGT', 'GGGTTACGT', 'AATTTTTTT']);
  });
  it('leaves out rows that already hold the text, and refuses a block where every row does', () => {
    const s = three();
    const plan = planOperation(s, { kind: 'overwriteBlock', recordId: 'b', start: 0, rows: ['AC', 'GG'] });
    expect(plan.effects).toHaveLength(1);
    expect(rows(applyPlan(s, plan))).toEqual(['ACGT-ACGT', 'ACGTTACGT', 'GGTTTTTTT']);
    expect(() => planOperation(s, { kind: 'overwriteBlock', recordId: 'b', start: 0, rows: ['AC', 'TT'] })).toThrowError(/equals the current content/);
  });
  it('refuses the whole block, naming the row, when one row cannot be written', () => {
    const s = three();
    for (const [bad, re] of [
      [{ rows: ['GG', 'G1'] }, /Row 2 of the block: .*'1'/],
      [{ rows: ['GG', 'GG', 'GG', 'GG'] }, /4 rows but only 3 records follow/],
      [{ start: 8, rows: ['GG'] }, /runs past the last column/],
    ] as const) {
      let err: unknown;
      try { planOperation(s, { kind: 'overwriteBlock', recordId: 'a', start: 1, ...bad }); } catch (e) { err = e; }
      expect(err).toBeInstanceOf(DomainError);
      expect((err as Error).message).toMatch(re);
    }
    expect(rows(s)).toEqual(['ACGT-ACGT', 'ACGTTACGT', 'TTTTTTTTT']); // planning never changes the state
  });
  it('says so when a pasted symbol fills a gap, and when it removes a symbol', () => {
    const s = three();
    const fill = planOperation(s, { kind: 'overwriteBlock', recordId: 'a', start: 3, rows: ['TAC'], policy: 'allow-gaps' });
    expect(fill.warnings.join(' ')).toMatch(/Sequence length changes by \+1/);
    expect(() => planOperation(s, { kind: 'overwriteBlock', recordId: 'a', start: 3, rows: ['TAC'] })).toThrowError(/is a gap/);
    const gap = planOperation(s, { kind: 'overwriteBlock', recordId: 'b', start: 0, rows: ['A-G', 'CCC'], policy: 'allow-gaps' });
    expect(gap.warnings.join(' ')).toMatch(/Row 1: Sequence length changes by -1/);
  });
  it('refuses a block that would leave a record without symbols', () => {
    const s = makeState('dna', true, [{ id: 'a', header: 'a', row: 'AC' }, { id: 'b', header: 'b', row: 'GT' }]);
    expect(() => planOperation(s, { kind: 'overwriteBlock', recordId: 'a', start: 0, rows: ['--', 'AA'], policy: 'allow-gaps' })).toThrowError(/Row 1 of the block: .*no sequence/);
  });
  it('is one revision that Undo and Redo move whole', () => {
    const h = new History('root', three(), 't');
    const plan = planOperation(h.state, { kind: 'overwriteBlock', recordId: 'a', start: 0, rows: ['TT', 'GG', 'AA'] });
    h.commit(plan, { id: 'rev1', author: 'human', createdAt: 't' });
    expect(rows(h.state)).toEqual(['TTGT-ACGT', 'GGGTTACGT', 'AATTTTTTT']);
    h.undo();
    expect(rows(h.state)).toEqual(three().records.map((r) => r.row));
    h.redo();
    expect(rows(h.state)).toEqual(['TTGT-ACGT', 'GGGTTACGT', 'AATTTTTTT']);
  });
  it('moves a bookmark only through the rows it changes, and flags the one it overwrote', () => {
    const s = three();
    const plan = planOperation(s, { kind: 'overwriteBlock', recordId: 'a', start: 0, rows: ['TT', 'GG'] });
    const mapped = mapAnchors([{ id: 'x', recordId: 'a', pos: 0 }, { id: 'y', recordId: 'a', pos: 5 }, { id: 'z', recordId: 'c', pos: 0 }], plan.seqEdits);
    expect(mapped.find((m) => m.id === 'x')).toMatchObject({ pos: 0, status: 'content-changed' });
    expect(mapped.find((m) => m.id === 'y')).toMatchObject({ pos: 5, status: 'ok' });
    expect(mapped.find((m) => m.id === 'z')).toMatchObject({ pos: 0, status: 'ok' });
  });
  it('equals a plain model on random blocks: row splices, same sequence lengths, untouched rows identical', () => {
    const rand = rng(77);
    const pick = (n: number) => Math.floor(rand() * n);
    const letters = 'ACGT';
    const word = (n: number) => Array.from({ length: n }, () => letters[pick(4)]).join('');
    for (let trial = 0; trial < 150; trial++) {
      const width = 6 + pick(20);
      const recs = Array.from({ length: 2 + pick(5) }, (_, i) => ({ id: `r${i}`, header: `h${i}`, row: word(width) }));
      const s = makeState('dna', true, recs);
      const first = pick(recs.length);
      const n = 1 + pick(recs.length - first);
      const len = 1 + pick(width);
      const start = pick(width - len + 1);
      const block = Array.from({ length: n }, () => word(len));
      const expected = recs.map((r, i) => (i >= first && i < first + n ? r.row.slice(0, start) + (block[i - first] as string) + r.row.slice(start + len) : r.row));
      if (expected.every((r, i) => r === recs[i]!.row)) continue;
      const plan = planOperation(s, { kind: 'overwriteBlock', recordId: `r${first}`, start, rows: block });
      const next = applyPlan(s, plan);
      expect(rows(next)).toEqual(expected);
      expect(next.records.map((r) => ungap(r.row).length)).toEqual(recs.map((r) => r.row.length));
    }
  });
});
