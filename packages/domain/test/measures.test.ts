import { describe, expect, it } from 'vitest';
import { DomainError, makeState, planOperation, applyPlan, recordMeasures, sortedOrder, type CaseState } from '@seqstudio/domain';
import { rng } from './helpers.js';

/** A plain model written without the domain's helpers: what a person would count by hand. */
function plain(state: CaseState, refIndex: number | null) {
  const amb = state.alphabet === 'dna' || state.alphabet === 'rna' ? 'RYSWKMBDHVN' : state.alphabet === 'protein' ? 'BZXJ' : '';
  return state.records.map((r) => {
    const row = r.row;
    const symbols = row.split('').filter((c) => c !== '-').length;
    const gaps = row.split('').filter((c) => c === '-').length;
    const ambiguous = row.split('').filter((c) => amb.includes(c.toUpperCase())).length;
    let identity: number | null = null;
    if (refIndex !== null) {
      const ref = (state.records[refIndex] as { row: string }).row;
      const both = [...row].map((c, i) => [c, ref[i] as string] as const).filter(([a, b]) => a !== '-' && b !== '-');
      identity = both.length === 0 ? null : both.filter(([a, b]) => a.toUpperCase() === b.toUpperCase()).length / both.length;
    }
    return { symbols, gapShare: row.length === 0 ? 0 : gaps / row.length, ambiguous, identity };
  });
}

describe('record measures', () => {
  const aligned = makeState('dna', true, [
    { id: 'r1', header: 'ref', row: 'ACGTACGTAC' },
    { id: 'r2', header: 'half', row: 'ACGTTTTTAC' },
    { id: 'r3', header: 'gappy', row: 'AC----GTAC' },
    { id: 'r4', header: 'amb', row: 'ACNTRCGTAc' },
    { id: 'r5', header: 'allgap', row: '----------' },
  ]);

  it('matches hand-computed values', () => {
    const m = recordMeasures(aligned, 'r1');
    expect(m.symbols).toEqual([10, 10, 6, 10, 0]);
    expect(m.gapShare).toEqual([0, 0, 0.4, 0, 1]);
    expect(m.ambiguous).toEqual([0, 0, 0, 2, 0]);
    // r2 differs from ref at the five columns TTTTT vs ACGTAC... computed by hand: ACGTTTTTAC vs ACGTACGTAC → A C G T match, T/A no, T/C no, T/G no, T/T yes, A, C yes = 7/10
    expect(m.identity?.[1]).toBeCloseTo(0.7, 12);
    // gappy: columns 0,1,6..9 hold symbols in both: all equal → 6/6
    expect(m.identity?.[2]).toBe(1);
    // amb: N/G no, R/A no, the lower-case c matches C, a/A… col 9 'c' vs 'C' equal, col 8 'A' = 'A': 8/10
    expect(m.identity?.[3]).toBeCloseTo(0.8, 12);
    // a record that shares no column with the reference has no identity
    expect(m.identity?.[4]).toBeNull();
    expect(m.identity?.[0]).toBe(1);
  });

  it('says which measures exist for the case', () => {
    const unaligned = makeState('dna', false, [{ id: 'a', header: 'a', row: 'ACGT' }, { id: 'b', header: 'b', row: 'ACG' }]);
    const m = recordMeasures(unaligned);
    expect(m.symbols).toEqual([4, 3]);
    expect(m.gapShare).toBeNull();
    expect(m.identity).toBeNull();
    expect(m.ambiguous).toEqual([0, 0]);
    expect(() => recordMeasures(unaligned, 'a')).toThrow(DomainError);
    expect(() => recordMeasures(aligned, 'nope')).toThrow(DomainError);
    const anyLetters = makeState('unknown', false, [{ id: 'a', header: 'a', row: 'XYZ' }]);
    expect(recordMeasures(anyLetters).ambiguous).toBeNull();
    const protein = makeState('protein', false, [{ id: 'a', header: 'a', row: 'MKXB' }]);
    expect(recordMeasures(protein).ambiguous).toEqual([2]);
  });

  it('equals the plain model on 300 random alignments, and ranks records as Sort does', () => {
    const rand = rng(20260909);
    for (let t = 0; t < 300; t++) {
      const width = 1 + Math.floor(rand() * 24);
      const n = 2 + Math.floor(rand() * 7);
      const alpha = 'ACGTACGTACGTNRY-- acgt'.split('');
      const records = Array.from({ length: n }, (_, i) => ({
        id: `r${i + 1}`, header: `s${i + 1}`, row: Array.from({ length: width }, () => alpha[Math.floor(rand() * alpha.length)] as string).join('').replace(/ /g, ''),
      }));
      // the generator can drop spaces; keep rows equal in width for an alignment
      const rows = records.map((r) => r.row.padEnd(width, '-').slice(0, width));
      const state = makeState('dna', true, records.map((r, i) => ({ ...r, row: rows[i] as string })));
      const refIndex = Math.floor(rand() * n);
      const got = recordMeasures(state, `r${refIndex + 1}`);
      const want = plain(state, refIndex);
      want.forEach((w, i) => {
        expect(got.symbols[i]).toBe(w.symbols);
        expect(got.gapShare?.[i]).toBeCloseTo(w.gapShare, 12);
        expect(got.ambiguous?.[i]).toBe(w.ambiguous);
        if (w.identity === null) expect(got.identity?.[i]).toBeNull();
        else expect(got.identity?.[i]).toBeCloseTo(w.identity, 12);
      });
      // Sort and the filter use one definition: ordering by each measure gives what sorting by that key gives
      for (const [key, vals] of [['gaps', got.gapShare], ['ambiguous', got.ambiguous]] as const) {
        const order = sortedOrder(state, { by: key, direction: 'asc' }).order;
        const values = order.map((id) => (vals as readonly number[])[state.records.findIndex((r) => r.id === id)] as number);
        expect(values).toEqual([...values].sort((a, b) => a - b));
      }
    }
  });

  it('is unchanged by sorting the records (values follow the record, not the row number)', () => {
    const before = recordMeasures(aligned, 'r1');
    const sorted = applyPlan(aligned, planOperation(aligned, { kind: 'sortRecords', by: 'name', direction: 'asc' }));
    const after = recordMeasures(sorted, 'r1');
    for (const r of aligned.records) {
      const i = aligned.records.findIndex((x) => x.id === r.id), j = sorted.records.findIndex((x) => x.id === r.id);
      expect(after.symbols[j]).toBe(before.symbols[i]);
      expect(after.gapShare?.[j]).toBe(before.gapShare?.[i]);
      expect(after.identity?.[j]).toBe(before.identity?.[i]);
    }
  });
});
