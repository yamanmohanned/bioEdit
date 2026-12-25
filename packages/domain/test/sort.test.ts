import { describe, expect, it } from 'vitest';
import {
  DomainError,
  History,
  applyPatches,
  applyPlan,
  canonicalize,
  identityTo,
  invertPatches,
  makeState,
  naturalCompare,
  planOperation,
  sortedOrder,
  statesEqual,
  ungap,
  type CaseState,
  type SortKey,
} from '@seqstudio/domain';
import { rng } from './helpers.js';

const names = (s: CaseState) => s.records.map((r) => r.header);
const ids = (s: CaseState) => s.records.map((r) => r.id);
const sort = (s: CaseState, by: SortKey, direction: 'asc' | 'desc' = 'asc', referenceId?: string) =>
  applyPlan(s, planOperation(s, { kind: 'sortRecords', by, direction, ...(referenceId ? { referenceId } : {}) }));

const unaligned = () =>
  makeState('dna', false, [
    { id: 'r1', header: 's10', row: 'ACGTACGTAC' },
    { id: 'r2', header: 's2', row: 'ACG' },
    { id: 'r3', header: 'S1', row: 'ACGTA' },
    { id: 'r4', header: 'a', row: 'ACGTRY' },
  ]);

const aligned = () =>
  makeState('dna', true, [
    { id: 'r1', header: 'ref', row: 'ACGTACGTAC' },
    { id: 'r2', header: 'half', row: 'ACGTTTTTAC' },
    { id: 'r3', header: 'gappy', row: 'AC----GTAC' },
    { id: 'r4', header: 'same', row: 'ACGTACGTAC' },
    { id: 'r5', header: 'allgap', row: '----------' },
  ]);

describe('natural order of names', () => {
  it('counts digit runs as numbers and ignores case', () => {
    expect(naturalCompare('s2', 's10')).toBeLessThan(0);
    expect(naturalCompare('s10', 's2')).toBeGreaterThan(0);
    expect(naturalCompare('abc', 'ABD')).toBeLessThan(0);
    expect(naturalCompare('ABC', 'abc')).toBeLessThan(0); // equal ignoring case, then plain string order
    expect(naturalCompare('x', 'x')).toBe(0);
  });
  it('puts numbers before letters and shorter names first', () => {
    expect(naturalCompare('12', 'a')).toBeLessThan(0);
    expect(naturalCompare('s', 's1')).toBeLessThan(0);
    expect(naturalCompare('s7', 's07')).toBeLessThan(0);
    expect(naturalCompare('s07', 's8')).toBeLessThan(0);
  });
  it('is a consistent total order on a random set', () => {
    const rand = rng(7);
    const words = Array.from({ length: 60 }, () => Array.from({ length: 1 + Math.floor(rand() * 4) }, () => (rand() < 0.5 ? String(Math.floor(rand() * 120)) : 'aAbB_x'[Math.floor(rand() * 6)])).join(''));
    for (const a of words) {
      expect(naturalCompare(a, a)).toBe(0);
      for (const b of words) {
        expect(Math.sign(naturalCompare(a, b)) + Math.sign(naturalCompare(b, a))).toBe(0);
        for (const c of words.slice(0, 12)) {
          if (naturalCompare(a, b) <= 0 && naturalCompare(b, c) <= 0) expect(naturalCompare(a, c)).toBeLessThanOrEqual(0);
        }
      }
    }
  });
});

describe('sorting records', () => {
  it('by name, both ways', () => {
    expect(names(sort(unaligned(), 'name'))).toEqual(['a', 'S1', 's2', 's10']);
    // the fixture is already in descending order, so Z to A has nothing to do until the order is changed
    expect(() => sort(unaligned(), 'name', 'desc')).toThrowError(/already in this order/);
    expect(names(sort(sort(unaligned(), 'name'), 'name', 'desc'))).toEqual(['s10', 's2', 'S1', 'a']);
  });
  it('by length counts symbols without gaps', () => {
    expect(names(sort(unaligned(), 'length'))).toEqual(['s2', 'S1', 'a', 's10']);
    expect(names(sort(unaligned(), 'length', 'desc'))).toEqual(['s10', 'a', 'S1', 's2']);
    // gaps do not count: the gappy row holds 6 symbols
    expect(sort(aligned(), 'length').records.map((r) => ungap(r.row).length)).toEqual([0, 6, 10, 10, 10]);
  });
  it('by ambiguity codes counts only ambiguity symbols', () => {
    expect(names(sort(unaligned(), 'ambiguous', 'desc'))[0]).toBe('a');
    const withN = makeState('dna', false, [
      { id: 'r1', header: 'x', row: 'ACGT' },
      { id: 'r2', header: 'y', row: 'NNNA' },
      { id: 'r3', header: 'z', row: 'ARGT' },
    ]);
    expect(names(sort(withN, 'ambiguous', 'desc'))).toEqual(['y', 'z', 'x']);
  });
  it('by share of gaps', () => {
    expect(names(sort(aligned(), 'gaps'))).toEqual(['ref', 'half', 'same', 'gappy', 'allgap']);
    expect(names(sort(aligned(), 'gaps', 'desc'))).toEqual(['allgap', 'gappy', 'ref', 'half', 'same']);
  });
  it('by identity to the reference record, with empty comparisons last in both directions', () => {
    expect(identityTo('ACGT', 'ACGA')).toBe(0.75);
    expect(identityTo('AC--', '--GT')).toBeNull();
    expect(identityTo('acgt', 'ACGT')).toBe(1);
    expect(identityTo('A-GT', 'ACGT')).toBe(1); // gap columns are not compared
    // half 8/10, ref 10/10, gappy 6/6 (its gap columns are not compared), same 10/10; equal ones keep their order
    expect(names(sort(aligned(), 'identity', 'asc', 'r1'))).toEqual(['half', 'ref', 'gappy', 'same', 'allgap']);
    expect(names(sort(aligned(), 'identity', 'desc', 'r1'))).toEqual(['ref', 'gappy', 'same', 'half', 'allgap']);
  });
  it('by file order restores the order records were read in', () => {
    const shuffled = sort(unaligned(), 'name');
    expect(ids(shuffled)).not.toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(ids(sort(shuffled, 'file'))).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(ids(sort(unaligned(), 'file', 'desc'))).toEqual(['r4', 'r3', 'r2', 'r1']);
  });
  it('keeps records that compare equal in their current order, in both directions', () => {
    const s = makeState('dna', false, [
      { id: 'r1', header: 'k', row: 'AC' },
      { id: 'r2', header: 'j', row: 'AC' },
      { id: 'r3', header: 'i', row: 'AC' },
      { id: 'r4', header: 'h', row: 'ACG' },
    ]);
    expect(sortedOrder(s, { by: 'length', direction: 'asc' }).order).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(ids(sort(s, 'length', 'desc'))).toEqual(['r4', 'r1', 'r2', 'r3']);
  });
  it('leaves symbols, headers and ids untouched', () => {
    const before = aligned();
    const after = sort(before, 'gaps', 'desc');
    const byId = (s: CaseState) => Object.fromEntries(s.records.map((r) => [r.id, [r.header, r.row]]));
    expect(byId(after)).toEqual(byId(before));
    expect(after.width).toBe(before.width);
  });
});

describe('refusals', () => {
  const refuses = (s: CaseState, by: SortKey, code: string, ref?: string) => {
    try {
      planOperation(s, { kind: 'sortRecords', by, direction: 'asc', ...(ref ? { referenceId: ref } : {}) });
    } catch (e) {
      expect(e).toBeInstanceOf(DomainError);
      expect((e as DomainError).code).toBe(code);
      return;
    }
    throw new Error('expected a refusal');
  };
  it('refuses gaps and identity when the records are not aligned', () => {
    refuses(unaligned(), 'gaps', 'UNSUPPORTED');
    refuses(unaligned(), 'identity', 'UNSUPPORTED', 'r1');
  });
  it('refuses ambiguity codes when the alphabet is unknown', () => {
    const s = makeState('unknown', false, [{ id: 'r1', header: 'a', row: 'xyz' }, { id: 'r2', header: 'b', row: 'q' }]);
    refuses(s, 'ambiguous', 'UNSUPPORTED');
  });
  it('asks for a reference when sorting by identity', () => {
    refuses(aligned(), 'identity', 'STRATEGY_REQUIRED');
  });
  it('does nothing when the order would not change, and with fewer than two records', () => {
    refuses(sort(unaligned(), 'name'), 'name', 'NOOP');
    refuses(makeState('dna', false, [{ id: 'r1', header: 'a', row: 'AC' }]), 'name', 'NOOP');
  });
  it('names records without a value in the warnings', () => {
    const plan = planOperation(aligned(), { kind: 'sortRecords', by: 'identity', direction: 'asc', referenceId: 'r1' });
    expect(plan.warnings.join(' ')).toMatch(/1 record has no value to sort by and is placed last/);
    expect(plan.patches).toHaveLength(1);
    expect(plan.patches[0]).toMatchObject({ t: 'order' });
    expect(plan.seqEdits).toEqual([]);
  });
});

describe('sorting is one reversible revision', () => {
  it('undo and redo return the same order', () => {
    const start = unaligned();
    const h = new History('root', start, 't');
    h.commit(planOperation(h.state, { kind: 'sortRecords', by: 'name', direction: 'asc' }), { id: 'v2', author: 'human', createdAt: 't' });
    expect(names(h.state)).toEqual(['a', 'S1', 's2', 's10']);
    h.undo();
    expect(statesEqual(h.state, start)).toBe(true);
    h.redo();
    expect(names(h.state)).toEqual(['a', 'S1', 's2', 's10']);
  });
  it('the inverse patch restores the order exactly', () => {
    const start = aligned();
    const plan = planOperation(start, { kind: 'sortRecords', by: 'gaps', direction: 'desc' });
    const back = applyPatches(applyPlan(start, plan), invertPatches(plan.patches));
    expect(canonicalize(back)).toBe(canonicalize(start));
  });
  it('matches a plain model on random cases: a sort, then the sorted list is a permutation ordered by the key', () => {
    const rand = rng(99);
    for (let t = 0; t < 300; t++) {
      const n = 2 + Math.floor(rand() * 8);
      const width = 1 + Math.floor(rand() * 12);
      const recs = Array.from({ length: n }, (_, i) => ({
        id: `r${i + 1}`,
        header: `${'abc'[Math.floor(rand() * 3)]}${Math.floor(rand() * 30)}`,
        row: Array.from({ length: width }, () => 'ACGT-N'[Math.floor(rand() * 6)]).join(''),
      }));
      const s = makeState('dna', true, recs);
      const by = (['name', 'length', 'gaps', 'ambiguous', 'identity', 'file'] as const)[Math.floor(rand() * 6)] as SortKey;
      const direction = rand() < 0.5 ? 'asc' : 'desc';
      let out: { order: readonly string[] };
      try {
        out = sortedOrder(s, { by, direction, referenceId: 'r1' });
      } catch (e) {
        if (e instanceof DomainError && e.code === 'NOOP') continue;
        throw e;
      }
      expect([...out.order].sort()).toEqual(ids(s).sort());
      const value = (id: string) => {
        const r = s.records.find((x) => x.id === id) as { header: string; row: string };
        switch (by) {
          case 'length': return ungap(r.row).length;
          case 'gaps': return [...r.row].filter((c) => c === '-').length / r.row.length;
          case 'ambiguous': return [...r.row].filter((c) => c === 'N').length;
          case 'identity': return identityTo((s.records[0] as { row: string }).row, r.row);
          case 'file': return Number(id.slice(1));
          default: return r.header;
        }
      };
      for (let i = 1; i < out.order.length; i++) {
        const a = value(out.order[i - 1] as string), b = value(out.order[i] as string);
        if (a === null || b === null) { if (a === null) expect(b).toBeNull(); continue; }
        const c = typeof a === 'string' ? naturalCompare(a, b as string) : a === b ? 0 : a < (b as number) ? -1 : 1;
        expect(direction === 'asc' ? c : -c).toBeLessThanOrEqual(0);
        if (c === 0) expect(ids(s).indexOf(out.order[i - 1] as string)).toBeLessThan(ids(s).indexOf(out.order[i] as string));
      }
    }
  });
});
