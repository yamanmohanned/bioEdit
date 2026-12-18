import { describe, expect, it } from 'vitest';
import {
  History,
  applyPlan,
  buildRowIndex,
  canonicalize,
  describeColumn,
  planOperation,
  readoutText,
  statesEqual,
  ungap,
  DomainError,
} from '@seqstudio/domain';
import { a01 } from './helpers.js';

const readout = (row: string, col1: number) => readoutText(describeColumn(row, buildRowIndex(row), col1 - 1));

describe('A01 coordinates', () => {
  it('reports a gap at alignment 3 without inventing a sequence position', () => {
    expect(readout('AC-GTNA', 3)).toBe('Alignment 3 · Gap · between sequence 2 and 3');
  });
  it('reports alignment 6 as sequence 5, and row B as sequence 6', () => {
    expect(readout('AC-GTNA', 6)).toBe('Alignment 6 · Sequence 5 · N');
    expect(readout('ACTGTCA', 6)).toBe('Alignment 6 · Sequence 6 · C');
  });
  it('words gaps at the ends and in an all-gap row', () => {
    expect(readout('-AC', 1)).toBe('Alignment 1 · Gap · before sequence 1');
    expect(readout('AC--', 4)).toBe('Alignment 4 · Gap · after sequence 2');
    expect(readout('---', 2)).toBe('Alignment 2 · Gap · row has no sequence');
  });
  it('rejects columns outside the row', () => {
    expect(() => describeColumn('AC', buildRowIndex('AC'), 2)).toThrow(DomainError);
  });
});

describe('A01 edit, undo, redo', () => {
  it('previews one substitution N → C at row A sequence interval [4,5), alignment [5,6)', () => {
    const plan = planOperation(a01(), { kind: 'overwrite', recordId: 'r1', start: 5, text: 'C' });
    expect(plan.effects).toHaveLength(1);
    const e = plan.effects[0]!;
    expect(e.alignment).toEqual({ start: 5, end: 6 });
    expect(e.sequenceBefore).toEqual({ start: 4, end: 5 });
    expect(e.before).toBe('N');
    expect(e.after).toBe('C');
    expect(plan.summary).toBe('1 substitution, N → C, at r1 sequence position 5');
    expect(plan.seqEdits).toEqual([{ recordId: 'r1', start: 4, before: 'N', after: 'C' }]);
  });

  it('commits AC-GTCA, leaves row B alone, and the source state object untouched', () => {
    const src = a01();
    const h = new History('rev0', src, 't0');
    const plan = planOperation(h.state, { kind: 'overwrite', recordId: 'r1', start: 5, text: 'C' });
    h.commit(plan, { id: 'rev1', author: 'human', createdAt: 't1' });
    expect(h.state.records.map((r) => r.row)).toEqual(['AC-GTCA', 'ACTGTCA']);
    expect(src.records.map((r) => r.row)).toEqual(['AC-GTNA', 'ACTGTCA']);
  });

  it('undo restores the original; redo restores the edit; both byte-identical', () => {
    const src = a01();
    const h = new History('rev0', src, 't0');
    h.commit(planOperation(h.state, { kind: 'overwrite', recordId: 'r1', start: 5, text: 'C' }), { id: 'rev1', author: 'human', createdAt: 't1' });
    const edited = canonicalize(h.state);
    h.undo();
    expect(canonicalize(h.state)).toBe(canonicalize(src));
    h.redo();
    expect(canonicalize(h.state)).toBe(edited);
  });

  it('restoring the original adds a revision and keeps the edited one reachable', () => {
    const h = new History('rev0', a01(), 't0');
    h.commit(planOperation(h.state, { kind: 'overwrite', recordId: 'r1', start: 5, text: 'C' }), { id: 'rev1', author: 'human', createdAt: 't1' });
    const { node } = h.restore('rev0', { id: 'rev2', author: 'human', createdAt: 't2' });
    expect(node.parent).toBe('rev1');
    expect(h.state.records[0]!.row).toBe('AC-GTNA');
    expect(h.stateAt('rev1').records[0]!.row).toBe('AC-GTCA');
    h.undo();
    expect(h.state.records[0]!.row).toBe('AC-GTCA');
  });

  it('a new edit after undo branches and labels the abandoned branch, never deleting it', () => {
    const h = new History('rev0', a01(), 't0');
    h.commit(planOperation(h.state, { kind: 'overwrite', recordId: 'r1', start: 5, text: 'C' }), { id: 'rev1', author: 'human', createdAt: 't1' });
    h.undo();
    const { branchedFrom } = h.commit(planOperation(h.state, { kind: 'overwrite', recordId: 'r1', start: 5, text: 'G' }), { id: 'rev2', author: 'human', createdAt: 't2' });
    expect(branchedFrom?.id).toBe('rev1');
    expect(h.node('rev1').label).toMatch(/Branch before/);
    expect(h.stateAt('rev1').records[0]!.row).toBe('AC-GTCA');
    expect(h.canRedo).toBe(false);
  });

  it('refuses a stale plan', () => {
    const h = new History('rev0', a01(), 't0');
    const plan = planOperation(h.state, { kind: 'overwrite', recordId: 'r1', start: 5, text: 'C' });
    h.commit(plan, { id: 'rev1', author: 'human', createdAt: 't1' });
    expect(() => applyPlan(h.state, plan)).toThrowError(/no longer holds/);
  });
});

describe('A01 input checks', () => {
  it('rejects a pasted block with an invalid character and changes nothing', () => {
    const s = a01();
    expect(() => planOperation(s, { kind: 'overwrite', recordId: 'r1', start: 0, text: 'AC!G' })).toThrowError(/'!'.*position 3/);
    expect(s.records[0]!.row).toBe('AC-GTNA');
  });
  it('rejects a gap target and a no-op entry', () => {
    expect(() => planOperation(a01(), { kind: 'overwrite', recordId: 'r1', start: 2, text: 'T' })).toThrowError(/gap/);
    expect(() => planOperation(a01(), { kind: 'overwrite', recordId: 'r1', start: 5, text: 'N' })).toThrowError(/equals/);
  });
  it('first and last columns', () => {
    const first = planOperation(a01(), { kind: 'overwrite', recordId: 'r2', start: 0, text: 'T' });
    expect(first.effects[0]!.sequenceBefore).toEqual({ start: 0, end: 1 });
    const last = planOperation(a01(), { kind: 'overwrite', recordId: 'r1', start: 6, text: 'G' });
    expect(last.effects[0]!.sequenceBefore).toEqual({ start: 5, end: 6 });
    expect(() => planOperation(a01(), { kind: 'overwrite', recordId: 'r1', start: 7, text: 'A' })).toThrow(DomainError);
  });
  it('handles consecutive gaps and an all-gap row', () => {
    expect(readout('A--T', 2)).toBe('Alignment 2 · Gap · between sequence 1 and 2');
    expect(readout('A--T', 3)).toBe('Alignment 3 · Gap · between sequence 1 and 2');
    expect(ungap('-----')).toBe('');
  });
});
