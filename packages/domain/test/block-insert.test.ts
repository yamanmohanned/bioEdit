/**
 * Block insert: rows of symbols (or gaps) put into consecutive records at one column, gaps put into several rows at once, and the
 * gaps under a block closed up. Every expected row below is written out by hand from the fixture; the random checks compare the
 * result with properties that do not depend on how the operation is built (the declared sequences, the rectangle, rows outside
 * the block, and the inverse operation).
 */
import { describe, expect, it } from 'vitest';
import { DomainError, History, applyPlan, makeState, mapAnchors, planOperation, ungap, type CaseState, type Operation } from '@seqstudio/domain';
import { rng } from './helpers.js';

const rows = (s: CaseState) => s.records.map((r) => r.row);
const four = () => makeState('dna', true, [
  { id: 'a', header: 'a', row: 'AC-GTACG--' },
  { id: 'b', header: 'b', row: 'ACGTTA--GT' },
  { id: 'c', header: 'c', row: 'A--CGTACGT' },
  { id: 'd', header: 'd', row: 'TTTTTTTTTT' },
]);
const run = (s: CaseState, op: Operation) => applyPlan(s, planOperation(s, op));
function refusal(s: CaseState, op: Operation): DomainError {
  try { planOperation(s, op); } catch (e) { if (e instanceof DomainError) return e; throw e; }
  throw new Error('the operation was not refused');
}

describe('insertBlock, aligned', () => {
  it('uses the gaps to the right in each row: the width stays and only the block rows change', () => {
    const s = four();
    const plan = planOperation(s, { kind: 'insertBlock', recordId: 'a', at: 3, rows: ['TT', 'GG'], strategy: 'consume-gaps' });
    expect(rows(applyPlan(s, plan))).toEqual(['AC-TTGTACG', 'ACGGGTTAGT', 'A--CGTACGT', 'TTTTTTTTTT']);
    expect(plan.kind).toBe('insertBlock');
    expect(plan.widthDelta).toBe(0);
    expect(plan.effects.map((e) => e.recordId)).toEqual(['a', 'b']);
    // Declared against the sequence: TT goes after the first two symbols of a, GG after the first three of b.
    expect(plan.seqEdits).toEqual([
      { recordId: 'a', start: 2, before: '', after: 'TT' },
      { recordId: 'b', start: 3, before: '', after: 'GG' },
    ]);
  });
  it('adds columns: the block rows receive the text, every other row receives gaps, and nothing else changes', () => {
    const s = four();
    const plan = planOperation(s, { kind: 'insertBlock', recordId: 'a', at: 3, rows: ['TT', 'GG'], strategy: 'add-columns' });
    expect(rows(applyPlan(s, plan))).toEqual(['AC-TTGTACG--', 'ACGGGTTA--GT', 'A----CGTACGT', 'TTT--TTTTTTT']);
    expect(plan.widthDelta).toBe(2);
    expect(plan.warnings.join(' ')).toMatch(/Adds 2 columns; the 2 other rows receive gaps there/);
  });
  it('starts at the named record, not at the first', () => {
    const s = four();
    expect(rows(run(s, { kind: 'insertBlock', recordId: 'c', at: 10, rows: ['AA', 'CC'], strategy: 'add-columns' }))).toEqual(['AC-GTACG----', 'ACGTTA--GT--', 'A--CGTACGTAA', 'TTTTTTTTTTCC']);
  });
  it('fills a shorter row with gaps on the right when columns are added, and says so', () => {
    const s = four();
    const plan = planOperation(s, { kind: 'insertBlock', recordId: 'a', at: 3, rows: ['TT', 'G'], strategy: 'add-columns' });
    expect(rows(applyPlan(s, plan))).toEqual(['AC-TTGTACG--', 'ACGG-TTA--GT', 'A----CGTACGT', 'TTT--TTTTTTT']);
    expect(plan.warnings.join(' ')).toMatch(/1 row is shorter than the longest and is filled with gaps on the right/);
  });
  it('keeps the gaps of a block copied from another alignment, and a row of gaps only is a gap insertion', () => {
    const s = four();
    expect(rows(run(s, { kind: 'insertBlock', recordId: 'a', at: 3, rows: ['T-T', 'G-G'], strategy: 'add-columns' }))).toEqual(['AC-T-TGTACG--', 'ACGG-GTTA--GT', 'A-----CGTACGT', 'TTT---TTTTTTT']);
    const plan = planOperation(s, { kind: 'insertBlock', recordId: 'a', at: 3, rows: ['--', 'TT'], strategy: 'consume-gaps' });
    expect(rows(applyPlan(s, plan))).toEqual(['AC---GTACG', 'ACGTTTTAGT', 'A--CGTACGT', 'TTTTTTTTTT']);
    // The first row only moved symbols; only the second row declares a sequence change.
    expect(plan.seqEdits.map((e) => e.recordId)).toEqual(['b']);
    expect(plan.effects.map((e) => e.label)).toEqual(['Gap', 'Insert']);
  });
  it('may insert at either end of the alignment', () => {
    const s = four();
    expect(rows(run(s, { kind: 'insertBlock', recordId: 'a', at: 0, rows: ['G'], strategy: 'consume-gaps' }))).toEqual(['GACGTACG--', 'ACGTTA--GT', 'A--CGTACGT', 'TTTTTTTTTT']);
    expect(rows(run(s, { kind: 'insertBlock', recordId: 'a', at: 10, rows: ['G', 'C'], strategy: 'add-columns' }))).toEqual(['AC-GTACG--G', 'ACGTTA--GTC', 'A--CGTACGT-', 'TTTTTTTTTT-']);
  });
  it('is one revision that Undo and Redo move whole', () => {
    const h = new History('root', four(), 't');
    h.commit(planOperation(h.state, { kind: 'insertBlock', recordId: 'b', at: 3, rows: ['TT', 'GG'], strategy: 'add-columns' }), { id: 'rev1', author: 'human', createdAt: 't' });
    const after = ['AC---GTACG--', 'ACGTTTTA--GT', 'A--GGCGTACGT', 'TTT--TTTTTTT'];
    expect(rows(h.state)).toEqual(after);
    h.undo();
    expect(rows(h.state)).toEqual(rows(four()));
    h.redo();
    expect(rows(h.state)).toEqual(after);
    expect(h.state.width).toBe(12);
    h.undo();
    expect(rows(h.state)).toEqual(rows(four()));
  });
  it('moves a bookmark only through the rows the block touches', () => {
    const s = four();
    const plan = planOperation(s, { kind: 'insertBlock', recordId: 'a', at: 3, rows: ['TT', 'GG'], strategy: 'consume-gaps' });
    const mapped = mapAnchors([{ id: 'x', recordId: 'a', pos: 1 }, { id: 'y', recordId: 'a', pos: 3 }, { id: 'z', recordId: 'b', pos: 5 }, { id: 'w', recordId: 'c', pos: 5 }], plan.seqEdits);
    expect(mapped.map((m) => [m.id, m.pos])).toEqual([['x', 1], ['y', 5], ['z', 7], ['w', 5]]);
  });
});

describe('insertBlock, refusals and unaligned cases', () => {
  it('refuses a row without room, naming the row, and changes nothing', () => {
    const s = four();
    const e = refusal(s, { kind: 'insertBlock', recordId: 'b', at: 3, rows: ['A', 'A'], strategy: 'consume-gaps' });
    expect(e.code).toBe('NO_GAP_SPACE');
    expect(e.message).toMatch(/^Row 2 of the block: Only 0 gaps follow column 3; 1 needed/);
    expect(rows(s)).toEqual(['AC-GTACG--', 'ACGTTA--GT', 'A--CGTACGT', 'TTTTTTTTTT']);
    // One gap is "follows", several or none "follow".
    expect(refusal(s, { kind: 'insertBlock', recordId: 'a', at: 8, rows: ['AAA'], strategy: 'consume-gaps' }).message).toMatch(/^Row 1 of the block: Only 2 gaps follow column 8; 3 needed/);
    expect(refusal(s, { kind: 'insertBlock', recordId: 'b', at: 5, rows: ['AAA'], strategy: 'consume-gaps' }).message).toMatch(/^Row 1 of the block: Only 2 gaps follow column 5; 3 needed/);
    expect(refusal(s, { kind: 'insertBlock', recordId: 'b', at: 7, rows: ['AA'], strategy: 'consume-gaps' }).message).toMatch(/^Row 1 of the block: Only 1 gap follows column 7; 2 needed/);
  });
  it('refuses an invalid symbol with its row, a missing strategy, a bad boundary, too many rows and an unknown record', () => {
    const s = four();
    expect(refusal(s, { kind: 'insertBlock', recordId: 'a', at: 3, rows: ['TT', 'G1'], strategy: 'add-columns' })).toMatchObject({ code: 'INVALID_SYMBOL', message: expect.stringMatching(/^Row 2 of the block: .*'1'/) });
    expect(refusal(s, { kind: 'insertBlock', recordId: 'a', at: 3, rows: ['TT'] }).code).toBe('STRATEGY_REQUIRED');
    expect(refusal(s, { kind: 'insertBlock', recordId: 'a', at: 11, rows: ['TT'], strategy: 'add-columns' }).code).toBe('OUT_OF_RANGE');
    expect(refusal(s, { kind: 'insertBlock', recordId: 'c', at: 3, rows: ['A', 'A', 'A'], strategy: 'add-columns' }).message).toMatch(/3 rows but only 2 records follow/);
    expect(refusal(s, { kind: 'insertBlock', recordId: 'zz', at: 3, rows: ['A'], strategy: 'add-columns' }).code).toBe('UNKNOWN_RECORD');
    expect(refusal(s, { kind: 'insertBlock', recordId: 'a', at: 3, rows: [], strategy: 'add-columns' }).code).toBe('NOOP');
    expect(refusal(s, { kind: 'insertBlock', recordId: 'a', at: 3, rows: ['A', ''], strategy: 'add-columns' }).message).toMatch(/^Row 2 of the block: Nothing to enter/);
    expect(refusal(s, { kind: 'insertBlock', recordId: 'a', at: 3, rows: Array(1001).fill('A'), strategy: 'add-columns' }).code).toBe('TOO_LARGE');
  });
  it('inserts into records of different lengths at a sequence position, and refuses a record that is too short', () => {
    const s = makeState('dna', false, [
      { id: 'a', header: 'a', row: 'ACGTACGT' },
      { id: 'b', header: 'b', row: 'ACG' },
      { id: 'c', header: 'c', row: 'AC' },
    ]);
    const plan = planOperation(s, { kind: 'insertBlock', recordId: 'a', at: 2, rows: ['TT', 'GG'] });
    expect(rows(applyPlan(s, plan))).toEqual(['ACTTGTACGT', 'ACGGG', 'AC']);
    expect(plan.widthDelta).toBe(2);
    expect(rows(run(s, { kind: 'insertBlock', recordId: 'b', at: 2, rows: ['TTTTTTTTTT', 'A'] }))).toEqual(['ACGTACGT', 'ACTTTTTTTTTTG', 'ACA']);
    const e = refusal(s, { kind: 'insertBlock', recordId: 'a', at: 3, rows: ['A', 'A', 'A'] });
    expect(e.message).toMatch(/^Row 3 of the block: Insertion boundary 3 is outside 0\.\.2/);
    // A gap is not a symbol of an unaligned case.
    expect(refusal(s, { kind: 'insertBlock', recordId: 'a', at: 0, rows: ['A-'] }).code).toBe('INVALID_SYMBOL');
  });
});

describe('insertBlockGaps', () => {
  it('uses the gaps to the right in each row and leaves the other rows alone', () => {
    const s = four();
    const plan = planOperation(s, { kind: 'insertBlockGaps', recordId: 'a', rowCount: 2, at: 3, count: 2, strategy: 'consume-gaps' });
    expect(rows(applyPlan(s, plan))).toEqual(['AC---GTACG', 'ACG--TTAGT', 'A--CGTACGT', 'TTTTTTTTTT']);
    expect(plan.widthDelta).toBe(0);
    expect(plan.seqEdits).toEqual([]);
    expect(plan.warnings[0]).toBe('Gap-only change: every sequence stays exactly as it was.');
  });
  it('widens the alignment: the block rows get the gaps where asked, every other row gets them at its right end', () => {
    const s = four();
    const plan = planOperation(s, { kind: 'insertBlockGaps', recordId: 'a', rowCount: 2, at: 3, count: 2, strategy: 'widen' });
    expect(rows(applyPlan(s, plan))).toEqual(['AC---GTACG--', 'ACG--TTA--GT', 'A--CGTACGT--', 'TTTTTTTTTT--']);
    expect(plan.widthDelta).toBe(2);
    expect(plan.warnings.join(' ')).toMatch(/Adds 2 columns: these rows get the gaps at column 4; the 2 other rows get gaps at the right end/);
  });
  it('shifts one row to the right against the others by widening', () => {
    const s = four();
    const widened = run(s, { kind: 'insertBlockGaps', recordId: 'd', rowCount: 1, at: 0, count: 3, strategy: 'widen' });
    expect(rows(widened)).toEqual(['AC-GTACG-----', 'ACGTTA--GT---', 'A--CGTACGT---', '---TTTTTTTTTT']);
  });
  it('widens a block that is every row as plain gap columns, and warns when the new columns are gaps everywhere', () => {
    const s = four();
    expect(rows(run(s, { kind: 'insertBlockGaps', recordId: 'a', rowCount: 4, at: 3, count: 1, strategy: 'widen' }))).toEqual(['AC--GTACG--', 'ACG-TTA--GT', 'A---CGTACGT', 'TTT-TTTTTTT']);
    const end = planOperation(s, { kind: 'insertBlockGaps', recordId: 'a', rowCount: 4, at: 10, count: 2, strategy: 'widen' });
    expect(end.warnings.join(' ')).toMatch(/The last 2 columns will be gaps in every row/);
    // Row a ends in two gaps, so pushing its symbols right by two leaves the new last columns empty everywhere; row b does not.
    expect(planOperation(s, { kind: 'insertBlockGaps', recordId: 'a', rowCount: 1, at: 3, count: 2, strategy: 'widen' }).warnings.join(' ')).toMatch(/The last 2 columns will be gaps in every row/);
    expect(planOperation(s, { kind: 'insertBlockGaps', recordId: 'b', rowCount: 1, at: 3, count: 2, strategy: 'widen' }).warnings.join(' ')).not.toMatch(/gaps in every row/);
  });
  it('leaves out a row whose gaps already sit there, and refuses the block when every row is like that', () => {
    const s = four();
    // Row b has gaps at columns 7 and 8: a gap put before column 7 is used up by them, so nothing would change in that row.
    const plan = planOperation(s, { kind: 'insertBlockGaps', recordId: 'a', rowCount: 2, at: 6, count: 1, strategy: 'consume-gaps' });
    expect(plan.effects.map((e) => e.recordId)).toEqual(['a']);
    expect(rows(applyPlan(s, plan))).toEqual(['AC-GTA-CG-', 'ACGTTA--GT', 'A--CGTACGT', 'TTTTTTTTTT']);
    expect(plan.warnings.join(' ')).toMatch(/1 row already has gaps there and is left as it is/);
    expect(refusal(s, { kind: 'insertBlockGaps', recordId: 'b', rowCount: 1, at: 6, count: 1, strategy: 'consume-gaps' }).code).toBe('NOOP');
  });
  it('refuses a row without enough gap space (naming it), an unaligned case, a missing strategy and bad numbers', () => {
    const s = four();
    expect(refusal(s, { kind: 'insertBlockGaps', recordId: 'a', rowCount: 4, at: 3, count: 1, strategy: 'consume-gaps' }).message).toMatch(/^Row 3 of the block: Only 0 gaps follow column 3; 1 needed/);
    expect(refusal(s, { kind: 'insertBlockGaps', recordId: 'a', rowCount: 2, at: 3, count: 5, strategy: 'consume-gaps' }).code).toBe('NO_GAP_SPACE');
    expect(refusal(s, { kind: 'insertBlockGaps', recordId: 'a', rowCount: 2, at: 3, count: 1 }).code).toBe('STRATEGY_REQUIRED');
    expect(refusal(s, { kind: 'insertBlockGaps', recordId: 'a', rowCount: 2, at: 11, count: 1, strategy: 'widen' }).code).toBe('OUT_OF_RANGE');
    expect(refusal(s, { kind: 'insertBlockGaps', recordId: 'a', rowCount: 2, at: 3, count: 0, strategy: 'widen' }).code).toBe('OUT_OF_RANGE');
    expect(refusal(s, { kind: 'insertBlockGaps', recordId: 'c', rowCount: 3, at: 3, count: 1, strategy: 'widen' }).message).toMatch(/3 rows but only 2 records follow/);
    const unaligned = makeState('dna', false, [{ id: 'a', header: 'a', row: 'ACGT' }, { id: 'b', header: 'b', row: 'ACG' }]);
    expect(refusal(unaligned, { kind: 'insertBlockGaps', recordId: 'a', rowCount: 2, at: 1, count: 1, strategy: 'widen' }).code).toBe('UNSUPPORTED');
  });
  it('changes no sequence, is one revision, and Undo gives back exactly the rows it started from', () => {
    const h = new History('root', four(), 't');
    h.commit(planOperation(h.state, { kind: 'insertBlockGaps', recordId: 'a', rowCount: 3, at: 3, count: 1, strategy: 'widen' }), { id: 'rev1', author: 'human', createdAt: 't' });
    expect(rows(h.state)).toEqual(['AC--GTACG--', 'ACG-TTA--GT', 'A---CGTACGT', 'TTTTTTTTTT-']);
    expect(h.state.records.map((r) => ungap(r.row))).toEqual(four().records.map((r) => ungap(r.row)));
    h.undo();
    expect(rows(h.state)).toEqual(rows(four()));
    h.redo();
    expect(h.state.width).toBe(11);
  });
});

describe('removeBlockGaps', () => {
  it('takes the gaps under the block out of each row, moves the rest left and pads the right end', () => {
    const s = four();
    const plan = planOperation(s, { kind: 'removeBlockGaps', recordId: 'a', rowCount: 2, start: 2, end: 9 });
    expect(rows(applyPlan(s, plan))).toEqual(['ACGTACG---', 'ACGTTAGT--', 'A--CGTACGT', 'TTTTTTTTTT']);
    expect(plan.seqEdits).toEqual([]);
    expect(plan.widthDelta).toBe(0);
    expect(plan.summary).toBe('Close 4 gaps in 2 rows, columns 3–9');
    expect(plan.effects.map((e) => [e.recordId, e.before, e.after])).toEqual([['a', '-GTACG-', 'GTACG'], ['b', 'GTTA--G', 'GTTAG']]);
  });
  it('leaves a row without a gap there as it is, and says so', () => {
    const s = four();
    const plan = planOperation(s, { kind: 'removeBlockGaps', recordId: 'a', rowCount: 2, start: 1, end: 6 });
    expect(rows(applyPlan(s, plan))).toEqual(['ACGTACG---', 'ACGTTA--GT', 'A--CGTACGT', 'TTTTTTTTTT']);
    expect(plan.effects).toHaveLength(1);
    expect(plan.warnings.join(' ')).toMatch(/1 row has no gap in these columns and stays as it is/);
  });
  it('refuses a block that holds no gap, an unaligned case and a bad range', () => {
    const s = four();
    expect(refusal(s, { kind: 'removeBlockGaps', recordId: 'd', rowCount: 1, start: 0, end: 10 }).code).toBe('NOOP');
    expect(refusal(s, { kind: 'removeBlockGaps', recordId: 'a', rowCount: 1, start: 4, end: 4 }).code).toBe('OUT_OF_RANGE');
    expect(refusal(s, { kind: 'removeBlockGaps', recordId: 'a', rowCount: 1, start: 4, end: 11 }).code).toBe('OUT_OF_RANGE');
    expect(refusal(s, { kind: 'removeBlockGaps', recordId: 'c', rowCount: 3, start: 0, end: 4 }).code).toBe('OUT_OF_RANGE');
    const unaligned = makeState('dna', false, [{ id: 'a', header: 'a', row: 'ACGT' }]);
    expect(refusal(unaligned, { kind: 'removeBlockGaps', recordId: 'a', rowCount: 1, start: 0, end: 2 }).code).toBe('UNSUPPORTED');
  });
  it('is one revision of compact span patches that Undo and Redo move whole', () => {
    const h = new History('root', four(), 't');
    const plan = planOperation(h.state, { kind: 'removeBlockGaps', recordId: 'a', rowCount: 3, start: 0, end: 10 });
    expect(plan.patches.every((p) => p.t === 'spans')).toBe(true);
    h.commit(plan, { id: 'rev1', author: 'human', createdAt: 't' });
    expect(rows(h.state)).toEqual(['ACGTACG---', 'ACGTTAGT--', 'ACGTACGT--', 'TTTTTTTTTT']);
    h.undo();
    expect(rows(h.state)).toEqual(rows(four()));
    h.redo();
    expect(rows(h.state)).toEqual(['ACGTACG---', 'ACGTTAGT--', 'ACGTACGT--', 'TTTTTTTTTT']);
  });
});

describe('block gap operations against properties that do not depend on how they are built', () => {
  const rand = rng(2024);
  const pick = (n: number) => Math.floor(rand() * n);
  const letters = 'ACGT';
  /** A row of `width` columns with about a third gaps, and at least one symbol. */
  function rowOf(width: number): string {
    let r = Array.from({ length: width }, () => (pick(3) === 0 ? '-' : (letters[pick(4)] as string))).join('');
    if (ungap(r).length === 0) r = 'A' + r.slice(1);
    return r;
  }
  function stateOf(): { s: CaseState; width: number } {
    const width = 8 + pick(20);
    const n = 2 + pick(6);
    return { s: makeState('dna', true, Array.from({ length: n }, (_, i) => ({ id: `r${i}`, header: `h${i}`, row: rowOf(width) }))), width };
  }
  const sequences = (s: CaseState) => s.records.map((r) => ungap(r.row));

  it('insertBlockGaps never changes a sequence, keeps the rectangle and moves symbols only to the right, in the block rows only', () => {
    let widened = 0, consumed = 0;
    for (let t = 0; t < 300; t++) {
      const { s, width } = stateOf();
      const n = s.records.length;
      const first = pick(n);
      const rowCount = 1 + pick(n - first);
      const at = pick(width + 1);
      const count = 1 + pick(3);
      const strategy = pick(2) === 0 ? 'widen' : 'consume-gaps';
      let next: CaseState;
      try { next = run(s, { kind: 'insertBlockGaps', recordId: `r${first}`, rowCount, at, count, strategy }); } catch (e) {
        expect(e).toBeInstanceOf(DomainError);
        expect(['NO_GAP_SPACE', 'NOOP']).toContain((e as DomainError).code);
        continue;
      }
      expect(sequences(next)).toEqual(sequences(s));
      expect(next.records.every((r) => r.row.length === next.width)).toBe(true);
      next.records.forEach((r, i) => {
        const old = s.records[i]!.row;
        const inBlock = i >= first && i < first + rowCount;
        if (strategy === 'consume-gaps') {
          expect(next.width).toBe(width);
          if (!inBlock) expect(r.row).toBe(old);
          else {
            expect(r.row.slice(0, at)).toBe(old.slice(0, at));
            // Each symbol after the boundary ended up at the same column or further right, never to the left.
            const cols = (row: string) => [...row].flatMap((c, k) => (c === '-' ? [] : [k])).filter((k) => k >= at);
            const before = cols(old), after = cols(r.row);
            expect(after.length).toBe(before.length);
            after.forEach((c, k) => expect(c).toBeGreaterThanOrEqual(before[k]!));
          }
          consumed++;
        } else {
          expect(next.width).toBe(width + count);
          if (!inBlock) expect(r.row).toBe(old + '-'.repeat(count));
          else expect(r.row).toBe(old.slice(0, at) + '-'.repeat(count) + old.slice(at));
          widened++;
        }
      });
    }
    expect(widened).toBeGreaterThan(40);
    expect(consumed).toBeGreaterThan(40);
  });

  it('removeBlockGaps never changes a sequence, keeps the width, keeps the number of gaps of every row and equals closing the gaps one at a time', () => {
    let changed = 0;
    for (let t = 0; t < 300; t++) {
      const { s, width } = stateOf();
      const n = s.records.length;
      const first = pick(n);
      const rowCount = 1 + pick(n - first);
      const start = pick(width);
      const end = start + 1 + pick(width - start);
      let next: CaseState;
      try { next = run(s, { kind: 'removeBlockGaps', recordId: `r${first}`, rowCount, start, end }); } catch (e) {
        expect((e as DomainError).code).toBe('NOOP');
        const noGaps = s.records.slice(first, first + rowCount).every((r) => !r.row.slice(start, end).includes('-'));
        expect(noGaps).toBe(true);
        continue;
      }
      changed++;
      expect(next.width).toBe(width);
      expect(sequences(next)).toEqual(sequences(s));
      next.records.forEach((r, i) => {
        const old = s.records[i]!.row;
        const inBlock = i >= first && i < first + rowCount;
        if (!inBlock) { expect(r.row).toBe(old); return; }
        expect(r.row.split('-').length).toBe(old.split('-').length);
        // The same thing done the slow way: close the gaps in the range one at a time, always the leftmost.
        let cells = [...old];
        let stop = end;
        for (let k = start; k < stop; ) {
          if (cells[k] === '-') { cells.splice(k, 1); cells.push('-'); stop--; } else k++;
        }
        expect(r.row).toBe(cells.join(''));
      });
    }
    expect(changed).toBeGreaterThan(150);
  });

  it('insertBlock with added columns can be undone by taking those columns out again; with used gaps it only moves symbols to the right', () => {
    for (let t = 0; t < 300; t++) {
      const { s, width } = stateOf();
      const n = s.records.length;
      const first = pick(n);
      const rowCount = 1 + pick(n - first);
      const at = pick(width + 1);
      const texts = Array.from({ length: rowCount }, () => Array.from({ length: 1 + pick(4) }, () => (pick(5) === 0 ? '-' : (letters[pick(4)] as string))).join(''));
      const widest = Math.max(...texts.map((x) => x.length));
      // Added columns: columns at..at+widest hold the padded text in the block rows and gaps elsewhere; taking them out restores the rows.
      const added = run(s, { kind: 'insertBlock', recordId: `r${first}`, at, rows: texts, strategy: 'add-columns' });
      expect(added.width).toBe(width + widest);
      added.records.forEach((r, i) => {
        const old = s.records[i]!.row;
        const inBlock = i >= first && i < first + rowCount;
        expect(r.row.slice(0, at)).toBe(old.slice(0, at));
        expect(r.row.slice(at + widest)).toBe(old.slice(at));
        expect(r.row.slice(at, at + widest)).toBe(inBlock ? (texts[i - first] as string).padEnd(widest, '-') : '-'.repeat(widest));
      });
      const declared = s.records.map((r, i) => (i >= first && i < first + rowCount ? r.row.slice(0, at).replace(/-/g, '').length : -1));
      added.records.forEach((r, i) => {
        if (declared[i]! < 0) { expect(ungap(r.row)).toBe(ungap(s.records[i]!.row)); return; }
        const sq = ungap(s.records[i]!.row);
        const p = declared[i]!;
        expect(ungap(r.row)).toBe(sq.slice(0, p) + ungap(texts[i - first] as string) + sq.slice(p));
      });
      // Used gaps: the same text goes in, nothing else is lost; a row without room refuses the whole block.
      try {
        const used = run(s, { kind: 'insertBlock', recordId: `r${first}`, at, rows: texts, strategy: 'consume-gaps' });
        expect(used.width).toBe(width);
        used.records.forEach((r, i) => {
          const old = s.records[i]!.row;
          const inBlock = i >= first && i < first + rowCount;
          if (!inBlock) { expect(r.row).toBe(old); return; }
          const text = texts[i - first] as string;
          expect(r.row.slice(0, at)).toBe(old.slice(0, at));
          expect(r.row.slice(at, at + text.length)).toBe(text);
          const sq = ungap(old);
          const p = old.slice(0, at).replace(/-/g, '').length;
          expect(ungap(r.row)).toBe(sq.slice(0, p) + ungap(text) + sq.slice(p));
        });
      } catch (e) {
        expect((e as DomainError).code).toBe('NO_GAP_SPACE');
        const lacking = texts.some((x, i) => s.records[first + i]!.row.slice(at).split('-').length - 1 < x.length);
        expect(lacking).toBe(true);
      }
    }
  });
});
