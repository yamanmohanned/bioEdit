import { describe, expect, it } from 'vitest';
import {
  DomainError,
  History,
  applyPatches,
  applyPlan,
  canonicalize,
  diffStates,
  findLockViolation,
  invertPatches,
  makeState,
  planOperation,
  statesEqual,
  type CaseState,
  type Operation,
  type ProtectedRange,
} from '@seqstudio/domain';
import { rng } from './helpers.js';

const unaligned = () =>
  makeState('dna', false, [
    { id: 'r1', header: 'one', row: 'ACGTACGTAC' },
    { id: 'r2', header: 'two', row: 'ACG' },
    { id: 'r3', header: 'three', row: 'ACGTA' },
    { id: 'r4', header: 'four', row: 'ACGTRY' },
  ]);
const aligned = () =>
  makeState('dna', true, [
    { id: 'r1', header: 'ref', row: 'ACGTACGTAC' },
    { id: 'r2', header: 'half', row: 'ACGTTTTT--' },
    { id: 'r3', header: 'gappy', row: 'AC----GTAC' },
  ]);
const ids = (s: CaseState) => s.records.map((r) => r.id);
const remove = (s: CaseState, recordIds: string[]) => applyPlan(s, planOperation(s, { kind: 'removeRecords', recordIds }));
const meta = (n: number) => ({ id: `v${n}`, author: 'human' as const, createdAt: 't' });

describe('removing whole records', () => {
  it('takes the named records out and keeps the others in their order', () => {
    expect(ids(remove(unaligned(), ['r2']))).toEqual(['r1', 'r3', 'r4']);
    expect(ids(remove(unaligned(), ['r4', 'r1']))).toEqual(['r2', 'r3']);
    expect(ids(remove(unaligned(), ['r1', 'r2', 'r3']))).toEqual(['r4']);
  });
  it('plans one records patch with the place, name and row of each record, and no sequence edits', () => {
    const plan = planOperation(unaligned(), { kind: 'removeRecords', recordIds: ['r4', 'r2'] });
    expect(plan.kind).toBe('removeRecords');
    expect(plan.patches).toEqual([
      { t: 'records', removed: [{ index: 1, id: 'r2', header: 'two', row: 'ACG' }, { index: 3, id: 'r4', header: 'four', row: 'ACGTRY' }], inserted: [] },
    ]);
    expect(plan.seqEdits).toEqual([]);
    expect(plan.summary).toBe('Remove 2 records');
    expect(planOperation(unaligned(), { kind: 'removeRecords', recordIds: ['r3'] }).summary).toBe('Remove record “three”');
    expect(plan.warnings.join(' ')).toMatch(/9 symbols/);
  });
  it('keeps the width of an aligned case (every remaining row still has it)', () => {
    const s = remove(aligned(), ['r3']);
    expect(s.width).toBe(10);
    expect(s.records.every((r) => r.row.length === 10)).toBe(true);
  });
  it('shrinks the width of a case that is not aligned when the longest record goes', () => {
    const plan = planOperation(unaligned(), { kind: 'removeRecords', recordIds: ['r1'] });
    expect(plan.widthDelta).toBe(-4);
    expect(applyPlan(unaligned(), plan).width).toBe(6);
  });
  it('refuses an empty list, a repeated record, an unknown record and removing every record', () => {
    const code = (ids: string[]) => {
      try {
        planOperation(unaligned(), { kind: 'removeRecords', recordIds: ids });
        return 'none';
      } catch (e) {
        if (e instanceof DomainError) return e.code;
        throw e;
      }
    };
    expect(code([])).toBe('NOOP');
    expect(code(['r1', 'r1'])).toBe('INVARIANT');
    expect(code(['r9'])).toBe('UNKNOWN_RECORD');
    expect(code(['r1', 'r9'])).toBe('UNKNOWN_RECORD');
    expect(code(['r1', 'r2', 'r3', 'r4'])).toBe('UNSUPPORTED');
  });
  it('the inverse patch puts the records back at their places, with the same text', () => {
    for (const set of [['r1'], ['r4'], ['r2', 'r3'], ['r1', 'r4'], ['r1', 'r2', 'r3']]) {
      const start = unaligned();
      const plan = planOperation(start, { kind: 'removeRecords', recordIds: set });
      const back = applyPatches(applyPlan(start, plan), invertPatches(plan.patches));
      expect(canonicalize(back)).toBe(canonicalize(start));
    }
  });
  it('is refused when a record is no longer what the change was made against, or already gone', () => {
    const start = unaligned();
    const plan = planOperation(start, { kind: 'removeRecords', recordIds: ['r2'] });
    const edited = applyPatches(start, [{ t: 'row', recordId: 'r2', start: 0, removed: 'ACG', inserted: 'ACC' }]);
    expect(() => applyPatches(edited, plan.patches)).toThrowError(/no longer what this change was made against/);
    const gone = applyPlan(start, plan);
    expect(() => applyPatches(gone, plan.patches)).toThrow(DomainError);
    const renamed = applyPatches(start, [{ t: 'header', recordId: 'r2', before: 'two', after: 'zwei' }]);
    expect(() => applyPatches(renamed, plan.patches)).toThrow(DomainError);
  });
  it('a change of the set of records stands alone and is checked', () => {
    const start = unaligned();
    const slot = { index: 0, id: 'r1', header: 'one', row: 'ACGTACGTAC' };
    expect(() => applyPatches(start, [{ t: 'records', removed: [slot], inserted: [] }, { t: 'header', recordId: 'r2', before: 'two', after: 'x' }])).toThrow(DomainError);
    expect(() => applyPatches(start, [{ t: 'records', removed: [slot], inserted: [] }, { t: 'records', removed: [], inserted: [] }])).toThrow(DomainError);
    // not ascending
    const two = [{ index: 1, id: 'r2', header: 'two', row: 'ACG' }, { index: 0, id: 'r1', header: 'one', row: 'ACGTACGTAC' }];
    expect(() => applyPatches(start, [{ t: 'records', removed: two, inserted: [] }])).toThrow(DomainError);
    // a record that is already in the case cannot join again
    expect(() => applyPatches(start, [{ t: 'records', removed: [], inserted: [{ index: 0, id: 'r3', header: 'x', row: 'A' }] }])).toThrow(DomainError);
    // a place past the end
    expect(() => applyPatches(start, [{ t: 'records', removed: [], inserted: [{ index: 9, id: 'r9', header: 'x', row: 'A' }] }])).toThrow(DomainError);
  });
  it('a record joining an aligned case must have the width of the case', () => {
    const start = aligned();
    const patches = [{ t: 'records' as const, removed: [], inserted: [{ index: 1, id: 'r9', header: 'new', row: 'ACGT' }] }];
    expect(() => applyPlan(start, { patches, seqEdits: [] })).toThrow(DomainError);
  });
});

describe('a locked range protects its record from removal', () => {
  const lock: ProtectedRange = { id: 'p1', recordId: 'r2', start: 4, end: 6, level: 'lock' };
  it('refuses a plan that removes the locked record, and no other', () => {
    const s = unaligned();
    const hit = findLockViolation(planOperation(s, { kind: 'removeRecords', recordIds: ['r1', 'r2'] }), [lock]);
    expect(hit).toMatchObject({ recordId: 'r2', protectionId: 'p1' });
    expect(findLockViolation(planOperation(s, { kind: 'removeRecords', recordIds: ['r1', 'r3'] }), [lock])).toBeNull();
  });
  it('a caution range does not block it', () => {
    const s = unaligned();
    expect(findLockViolation(planOperation(s, { kind: 'removeRecords', recordIds: ['r2'] }), [{ ...lock, level: 'caution' }])).toBeNull();
  });
});

describe('history of removing records', () => {
  it('undo and redo bring the records back and take them out again', () => {
    const start = unaligned();
    const h = new History('root', start, 't');
    h.commit(planOperation(h.state, { kind: 'removeRecords', recordIds: ['r2', 'r3'] }), meta(2));
    expect(ids(h.state)).toEqual(['r1', 'r4']);
    h.undo();
    expect(statesEqual(h.state, start)).toBe(true);
    expect(canonicalize(h.state)).toBe(canonicalize(start));
    h.redo();
    expect(ids(h.state)).toEqual(['r1', 'r4']);
  });
  it('edits made after a removal and undone with it leave the earlier text alone', () => {
    const h = new History('root', unaligned(), 't');
    h.commit(planOperation(h.state, { kind: 'overwrite', recordId: 'r3', start: 0, text: 'TT' }), meta(2));
    h.commit(planOperation(h.state, { kind: 'removeRecords', recordIds: ['r3'] }), meta(3));
    h.commit(planOperation(h.state, { kind: 'renameRecord', recordId: 'r1', header: 'uno' }), meta(4));
    expect(ids(h.state)).toEqual(['r1', 'r2', 'r4']);
    h.undo();
    h.undo();
    expect(h.state.records.find((r) => r.id === 'r3')?.row).toBe('TTGTA');
    h.undo();
    expect(h.state.records.find((r) => r.id === 'r3')?.row).toBe('ACGTA');
  });
  it('moving to any revision rebuilds the content, also across a removal', () => {
    const h = new History('root', unaligned(), 't');
    const states: CaseState[] = [h.state];
    const heads = ['root'];
    const steps: Operation[] = [
      { kind: 'removeRecords', recordIds: ['r2'] },
      { kind: 'moveRecord', recordId: 'r4', toIndex: 0 },
      { kind: 'removeRecords', recordIds: ['r4', 'r1'] },
    ];
    steps.forEach((op, i) => {
      h.commit(planOperation(h.state, op), meta(i + 2));
      states.push(h.state);
      heads.push(`v${i + 2}`);
    });
    for (let i = 0; i < heads.length; i++) {
      expect(canonicalize(h.stateAt(heads[i] as string))).toBe(canonicalize(states[i] as CaseState));
    }
    const rebuilt = History.rebuild(unaligned(), h.all(), h.head);
    expect(canonicalize(rebuilt.state)).toBe(canonicalize(h.state));
  });
  it('removing again in another branch after undo keeps both branches', () => {
    const h = new History('root', unaligned(), 't');
    h.commit(planOperation(h.state, { kind: 'removeRecords', recordIds: ['r1'] }), meta(2));
    h.undo();
    const { branchedFrom } = h.commit(planOperation(h.state, { kind: 'removeRecords', recordIds: ['r2'] }), meta(3));
    expect(branchedFrom?.id).toBe('v2');
    expect(ids(h.stateAt('v2'))).toEqual(['r2', 'r3', 'r4']);
    expect(ids(h.state)).toEqual(['r1', 'r3', 'r4']);
  });
});

describe('restoring a revision with a different set of records', () => {
  it('brings back a removed record as a new revision, and keeps the revision it leaves', () => {
    const h = new History('root', unaligned(), 't');
    h.commit(planOperation(h.state, { kind: 'removeRecords', recordIds: ['r2'] }), meta(2));
    h.commit(planOperation(h.state, { kind: 'overwrite', recordId: 'r1', start: 0, text: 'TT' }), meta(3));
    const root = canonicalize(h.stateAt('root'));
    h.restore('root', meta(4));
    expect(canonicalize(h.state)).toBe(root);
    expect(h.all().length).toBe(4);
    expect(ids(h.stateAt('v3'))).toEqual(['r1', 'r3', 'r4']);
    h.undo();
    expect(ids(h.state)).toEqual(['r1', 'r3', 'r4']);
  });
  it('removes records that the revision restored to did not have', () => {
    const h = new History('root', unaligned(), 't');
    h.commit(planOperation(h.state, { kind: 'removeRecords', recordIds: ['r2'] }), meta(2));
    h.undo();
    h.commit(planOperation(h.state, { kind: 'renameRecord', recordId: 'r3', header: 'x' }), meta(3));
    h.restore('v2', meta(4));
    expect(canonicalize(h.state)).toBe(canonicalize(h.stateAt('v2')));
    expect(ids(h.state)).toEqual(['r1', 'r3', 'r4']);
  });
  it('replaces every record when the ones that stay would change their order', () => {
    const from = unaligned();
    const to = makeState('dna', false, [from.records[3], from.records[0], from.records[2]] as CaseState['records']);
    const patches = diffStates(from, to);
    expect(patches).toHaveLength(1);
    expect(canonicalize(applyPatches(from, patches))).toBe(canonicalize(to));
    expect(canonicalize(applyPatches(to, invertPatches(patches)))).toBe(canonicalize(from));
  });
  it('replaces only the records that differ and keeps the rest where they are', () => {
    const from = unaligned();
    const to = makeState('dna', false, [
      { id: 'r1', header: 'one', row: 'ACGTACGTAC' },
      { id: 'r3', header: 'three', row: 'TTTTT' },
      { id: 'r4', header: 'four', row: 'ACGTRY' },
      { id: 'r5', header: 'five', row: 'GG' },
    ]);
    const [patch] = diffStates(from, to);
    expect(patch).toMatchObject({ t: 'records' });
    if (patch?.t !== 'records') throw new Error('expected a records patch');
    expect(patch.removed.map((r) => r.id)).toEqual(['r2', 'r3']);
    expect(patch.inserted.map((r) => r.id)).toEqual(['r2'.replace('2', '3'), 'r5']);
    expect(canonicalize(applyPatches(from, [patch]))).toBe(canonicalize(to));
  });
});

describe('random operations against a plain model', () => {
  it('matches an array model across many removals, undos, redos, sorts and restores', () => {
    const rand = rng(2024);
    for (let trial = 0; trial < 60; trial++) {
      const n = 3 + Math.floor(rand() * 6);
      const records = Array.from({ length: n }, (_, i) => ({
        id: `r${i + 1}`,
        header: `s${Math.floor(rand() * 20)}`,
        row: Array.from({ length: 1 + Math.floor(rand() * 9) }, () => 'ACGT'[Math.floor(rand() * 4)]).join(''),
      }));
      const start = makeState('dna', false, records);
      const h = new History('root', start, 't');
      // model: the list of ids per revision id, and the head
      const model = new Map<string, string[]>([['root', ids(start)]]);
      let counter = 1;
      for (let step = 0; step < 14; step++) {
        const roll = rand();
        const now = ids(h.state);
        if (roll < 0.4 && now.length > 1) {
          const pick = now.filter(() => rand() < 0.35);
          if (pick.length === 0 || pick.length >= now.length) continue;
          counter++;
          const id = `v${counter}`;
          h.commit(planOperation(h.state, { kind: 'removeRecords', recordIds: pick }), meta(counter));
          model.set(id, now.filter((x) => !pick.includes(x)));
        } else if (roll < 0.55 && now.length > 1) {
          counter++;
          const id = `v${counter}`;
          const to = Math.floor(rand() * now.length);
          const who = now[Math.floor(rand() * now.length)] as string;
          try {
            h.commit(planOperation(h.state, { kind: 'moveRecord', recordId: who, toIndex: to }), meta(counter));
          } catch (e) {
            if (e instanceof DomainError && e.code === 'NOOP') { counter--; continue; }
            throw e;
          }
          const m = now.filter((x) => x !== who);
          m.splice(to, 0, who);
          model.set(id, m);
        } else if (roll < 0.7) {
          if (h.canUndo) h.undo();
        } else if (roll < 0.85) {
          if (h.canRedo) h.redo();
        } else {
          const all = [...model.keys()];
          const target = all[Math.floor(rand() * all.length)] as string;
          counter++;
          try {
            h.restore(target, meta(counter));
          } catch (e) {
            if (e instanceof DomainError && e.code === 'NOOP') { counter--; continue; }
            throw e;
          }
          model.set(`v${counter}`, model.get(target) as string[]);
        }
        expect(ids(h.state)).toEqual(model.get(h.head));
        // every record is whole: its row is one of the rows it could have had (here no row is ever edited)
        for (const r of h.state.records) expect(r.row).toBe((start.records.find((x) => x.id === r.id) as { row: string }).row);
      }
      // a rebuild from the stored nodes reproduces every revision
      const rebuilt = History.rebuild(start, h.all(), h.head);
      for (const [rev, list] of model) expect(ids(rebuilt.stateAt(rev))).toEqual(list);
    }
  });
});
