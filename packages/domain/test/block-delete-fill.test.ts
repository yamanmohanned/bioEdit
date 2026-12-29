/**
 * Block delete and block fill: the symbols under a rectangle (several consecutive rows, a range of columns) deleted, or replaced
 * by one symbol. Every expected row below is written out by hand from the fixture; the random checks compare the result with a
 * model that works one cell at a time and with properties that do not depend on how the operations are built (the declared
 * sequences, the rectangle, rows outside the block, the width and the inverse).
 */
import { spawnSync } from 'node:child_process';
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
const del = (strategy?: 'leave-gaps' | 'close-up' | 'remove-columns', over: Partial<Extract<Operation, { kind: 'deleteBlock' }>> = {}): Operation =>
  ({ kind: 'deleteBlock', recordId: 'a', rowCount: 3, start: 2, end: 6, ...(strategy ? { strategy } : {}), ...over });

describe('deleteBlock, aligned', () => {
  it("leave-gaps: every symbol under the block becomes a gap, nothing moves, and the rows outside the block stay", () => {
    const s = four();
    const plan = planOperation(s, del('leave-gaps'));
    expect(rows(applyPlan(s, plan))).toEqual(['AC----CG--', 'AC------GT', 'A-----ACGT', 'TTTTTTTTTT']);
    expect(plan.kind).toBe('deleteBlock');
    expect(plan.widthDelta).toBe(0);
    expect(plan.summary).toBe('Delete 10 symbols in 3 rows, columns 3–6, leaving gaps');
    expect(plan.seqEdits).toEqual([
      { recordId: 'a', start: 2, before: 'GTA', after: '' },
      { recordId: 'b', start: 2, before: 'GTTA', after: '' },
      { recordId: 'c', start: 1, before: 'CGT', after: '' },
    ]);
    expect(plan.effects.map((e) => [e.recordId, e.before, e.after, e.label])).toEqual([
      ['a', '-GTA', '----', 'Delete'],
      ['b', 'GTTA', '----', 'Delete'],
      ['c', '-CGT', '----', 'Delete'],
    ]);
  });

  it('close-up: the cells are cut out, the rest of each row moves left and gaps are added at its right end', () => {
    const s = four();
    const plan = planOperation(s, del('close-up'));
    expect(rows(applyPlan(s, plan))).toEqual(['ACCG------', 'AC--GT----', 'A-ACGT----', 'TTTTTTTTTT']);
    expect(plan.widthDelta).toBe(0);
    expect(plan.summary).toBe('Delete 10 symbols in 3 rows, columns 3–6, closing up the rows');
    expect(plan.effects.map((e) => [e.before, e.after])).toEqual([['-GTA', ''], ['GTTA', ''], ['-CGT', '']]);
    expect(plan.seqEdits.map((e) => [e.recordId, e.before])).toEqual([['a', 'GTA'], ['b', 'GTTA'], ['c', 'CGT']]);
    const w = plan.warnings.join(' ');
    expect(w).toMatch(/moves left by 4 columns, and 4 gaps are added at its right end\. The width stays 10\./);
    expect(w).toMatch(/Rows outside the block keep their columns/);
  });

  it('close-up of a block that reaches the right end only removes it', () => {
    const s = four();
    expect(rows(run(s, del('close-up', { start: 7, end: 10 })))).toEqual(['AC-GTAC---', 'ACGTTA----', 'A--CGTA---', 'TTTTTTTTTT']);
  });

  it('remove-columns: the columns leave every row and the width shrinks, when the other rows hold only gaps there', () => {
    const s = makeState('dna', true, [
      { id: 'x', header: 'x', row: 'ATGCA--T' },
      { id: 'y', header: 'y', row: 'ATGCAC-T' },
      { id: 'z', header: 'z', row: 'AT----GT' },
    ]);
    const plan = planOperation(s, { kind: 'deleteBlock', recordId: 'x', rowCount: 2, start: 2, end: 5, strategy: 'remove-columns' });
    expect(rows(applyPlan(s, plan))).toEqual(['AT--T', 'ATC-T', 'AT-GT']);
    expect(plan.widthDelta).toBe(-3);
    expect(plan.seqEdits).toEqual([{ recordId: 'x', start: 2, before: 'GCA', after: '' }, { recordId: 'y', start: 2, before: 'GCA', after: '' }]);
    expect(plan.effects.map((e) => e.recordId)).toEqual(['x', 'y']);
    expect(applyPlan(s, plan).width).toBe(5);
  });

  it('remove-columns refuses when a row outside the block holds a symbol there, and names it', () => {
    const e = refusal(four(), del('remove-columns'));
    expect(e.code).toBe('COLUMN_NOT_EMPTY');
    expect(e.message).toMatch(/^Row d has symbols in these columns/);
  });

  it('remove-columns takes the columns out of a block row that holds only gaps there, too', () => {
    const s = makeState('dna', true, [
      { id: 'x', header: 'x', row: 'ATGC--AT' },
      { id: 'y', header: 'y', row: 'AT----AT' },
    ]);
    const next = run(s, { kind: 'deleteBlock', recordId: 'x', rowCount: 2, start: 2, end: 5, strategy: 'remove-columns' });
    // x loses GC and a gap, y three gaps; both rows lose the same three columns and the width goes from 8 to 5.
    expect(rows(next)).toEqual(['AT-AT', 'AT-AT']);
    expect(next.width).toBe(5);
  });

  it('asks for the strategy in an alignment, naming the three choices', () => {
    const e = refusal(four(), del());
    expect(e.code).toBe('STRATEGY_REQUIRED');
    expect(e.detail).toMatchObject({ options: ['leave-gaps', 'close-up', 'remove-columns'] });
  });

  it('names one column as a column, not as a range', () => {
    const s = four();
    expect(planOperation(s, { kind: 'deleteBlock', recordId: 'b', rowCount: 2, start: 3, end: 4, strategy: 'leave-gaps' }).summary).toBe('Delete 2 symbols in 2 rows, column 4, leaving gaps');
    expect(planOperation(s, { kind: 'fillBlock', recordId: 'd', rowCount: 1, start: 3, end: 4, symbol: 'N' }).summary).toBe("Fill 1 cell with 'N' in 1 row, column 4");
  });

  it('refuses a block with only gaps in it, whatever the strategy', () => {
    const s = makeState('dna', true, [
      { id: 'a', header: 'a', row: 'AC----GT' },
      { id: 'b', header: 'b', row: 'AT----GA' },
    ]);
    for (const st of ['leave-gaps', 'close-up', 'remove-columns'] as const) {
      const e = refusal(s, { kind: 'deleteBlock', recordId: 'a', rowCount: 2, start: 2, end: 6, strategy: st });
      expect(e.code).toBe('NOOP');
      expect(e.message).toMatch(/only gaps/);
    }
  });

  it('refuses to empty a record, naming the row of the block', () => {
    const s = makeState('dna', true, [
      { id: 'a', header: 'a', row: 'ACGT--' },
      { id: 'b', header: 'b', row: '--AC--' },
    ]);
    const e = refusal(s, { kind: 'deleteBlock', recordId: 'a', rowCount: 2, start: 2, end: 4, strategy: 'leave-gaps' });
    expect(e.code).toBe('EMPTY_RECORD');
    expect(e.message).toMatch(/^Row 2 of the block: This would delete every symbol of b/);
  });

  it('close-up leaves out a block row that would not change at all, and counts only the rows that do', () => {
    const s = makeState('dna', true, [
      { id: 'a', header: 'a', row: 'ACGT--' },
      { id: 'b', header: 'b', row: 'AC----' },
    ]);
    const plan = planOperation(s, { kind: 'deleteBlock', recordId: 'a', rowCount: 2, start: 2, end: 4, strategy: 'close-up' });
    expect(rows(applyPlan(s, plan))).toEqual(['AC----', 'AC----']);
    // Row b holds only gaps from column 3 on, so cutting two gap cells and adding two at the end changes nothing there.
    expect(plan.patches.flatMap((p) => ('recordId' in p ? [p.recordId] : []))).toEqual(['a']);
    expect(plan.effects.map((e) => e.recordId)).toEqual(['a']);
    expect(plan.summary).toBe('Delete 2 symbols in 1 row, columns 3–4, closing up the rows');
  });

  it('keeps a row that holds only gaps under the block where it is for leave-gaps, and moves it for close-up', () => {
    const s = makeState('dna', true, [
      { id: 'a', header: 'a', row: 'ACGTAC' },
      { id: 'b', header: 'b', row: 'A--TAC' },
    ]);
    const leave = planOperation(s, { kind: 'deleteBlock', recordId: 'a', rowCount: 2, start: 1, end: 3, strategy: 'leave-gaps' });
    expect(rows(applyPlan(s, leave))).toEqual(['A--TAC', 'A--TAC']);
    expect(leave.warnings.join(' ')).toMatch(/1 row holds no symbol in these columns and stays as it is/);
    // Closing up moves the tail of the gap-only row left with the others, so the tails still line up.
    const close = planOperation(s, { kind: 'deleteBlock', recordId: 'a', rowCount: 2, start: 1, end: 3, strategy: 'close-up' });
    expect(rows(applyPlan(s, close))).toEqual(['ATAC--', 'ATAC--']);
    expect(close.warnings.join(' ')).toMatch(/1 row holds only gaps in these columns; it still moves with the rest of the block/);
  });

  it('is one revision that Undo and Redo move whole', () => {
    const h = new History('root', four(), 't');
    h.commit(planOperation(h.state, del('close-up')), { id: 'rev1', author: 'human', createdAt: 't' });
    const after = ['ACCG------', 'AC--GT----', 'A-ACGT----', 'TTTTTTTTTT'];
    expect(rows(h.state)).toEqual(after);
    h.undo();
    expect(rows(h.state)).toEqual(rows(four()));
    h.redo();
    expect(rows(h.state)).toEqual(after);
    h.undo();
    expect(rows(h.state)).toEqual(rows(four()));
  });

  it('moves a bookmark behind a deleted stretch back by its length, in the block rows only', () => {
    const s = four();
    const plan = planOperation(s, del('close-up'));
    const mapped = mapAnchors([{ id: 'x', recordId: 'a', pos: 1 }, { id: 'y', recordId: 'a', pos: 6 }, { id: 'z', recordId: 'b', pos: 7 }, { id: 'w', recordId: 'd', pos: 5 }], plan.seqEdits);
    // a lost sequence positions 3-5, b lost 3-6; d is not in the block.
    expect(mapped.find((m) => m.id === 'x')?.pos).toBe(1);
    expect(mapped.find((m) => m.id === 'y')?.pos).toBe(3);
    expect(mapped.find((m) => m.id === 'z')?.pos).toBe(3);
    expect(mapped.find((m) => m.id === 'w')?.pos).toBe(5);
  });
});

describe('deleteBlock, range and unaligned cases', () => {
  it('refuses a block that runs past the last record, a column outside the case and an empty range', () => {
    const s = four();
    expect(refusal(s, del('leave-gaps', { recordId: 'c', rowCount: 3 })).code).toBe('OUT_OF_RANGE');
    expect(refusal(s, del('leave-gaps', { end: 11 })).code).toBe('OUT_OF_RANGE');
    expect(refusal(s, del('leave-gaps', { start: 4, end: 4 })).code).toBe('OUT_OF_RANGE');
    expect(refusal(s, del('leave-gaps', { rowCount: 0 })).code).toBe('OUT_OF_RANGE');
  });

  it('in an unaligned case each row loses the symbols it has in the columns; no strategy is asked for', () => {
    const s = makeState('dna', false, [
      { id: 'a', header: 'a', row: 'ACGTACGT' },
      { id: 'b', header: 'b', row: 'ACG' },
      { id: 'c', header: 'c', row: 'TTTTTTTTTTTT' },
    ]);
    const plan = planOperation(s, { kind: 'deleteBlock', recordId: 'a', rowCount: 3, start: 2, end: 6 });
    expect(rows(applyPlan(s, plan))).toEqual(['ACGT', 'AC', 'TTTTTTTT']);
    // The longest record (12) became 8, so the case gets narrower.
    expect(plan.widthDelta).toBe(-4);
    expect(applyPlan(s, plan).width).toBe(8);
    expect(plan.summary).toBe('Delete 9 symbols in 3 rows, columns 3–6');
  });

  it('in an unaligned case a row that is shorter than the start is left as it is', () => {
    const s = makeState('dna', false, [
      { id: 'a', header: 'a', row: 'ACGTACGT' },
      { id: 'b', header: 'b', row: 'ACG' },
    ]);
    const plan = planOperation(s, { kind: 'deleteBlock', recordId: 'a', rowCount: 2, start: 4, end: 6 });
    expect(rows(applyPlan(s, plan))).toEqual(['ACGTGT', 'ACG']);
    expect(plan.effects.map((e) => e.recordId)).toEqual(['a']);
    expect(plan.warnings.join(' ')).toMatch(/1 row holds no symbol in these columns and stays as it is/);
  });

  it('in an unaligned case refuses to empty a record', () => {
    const s = makeState('dna', false, [{ id: 'a', header: 'a', row: 'ACGTACGT' }, { id: 'b', header: 'b', row: 'ACG' }]);
    const e = refusal(s, { kind: 'deleteBlock', recordId: 'a', rowCount: 2, start: 0, end: 3 });
    expect(e.code).toBe('EMPTY_RECORD');
    expect(e.message).toMatch(/^Row 2 of the block:/);
  });
});

const fill = (symbol: string, gaps?: 'keep' | 'fill', over: Partial<Extract<Operation, { kind: 'fillBlock' }>> = {}): Operation =>
  ({ kind: 'fillBlock', recordId: 'a', rowCount: 3, start: 2, end: 6, symbol, ...(gaps ? { gaps } : {}), ...over });

describe('fillBlock', () => {
  it("keep: the symbols under the block are replaced, the gaps stay, and no sequence changes length", () => {
    const s = four();
    const plan = planOperation(s, fill('N', 'keep'));
    expect(rows(applyPlan(s, plan))).toEqual(['AC-NNNCG--', 'ACNNNN--GT', 'A--NNNACGT', 'TTTTTTTTTT']);
    expect(plan.kind).toBe('fillBlock');
    expect(plan.widthDelta).toBe(0);
    expect(plan.summary).toBe("Fill 10 cells with 'N' in 3 rows, columns 3–6");
    expect(plan.seqEdits).toEqual([
      { recordId: 'a', start: 2, before: 'GTA', after: 'NNN' },
      { recordId: 'b', start: 2, before: 'GTTA', after: 'NNNN' },
      { recordId: 'c', start: 1, before: 'CGT', after: 'NNN' },
    ]);
    expect(plan.warnings.join(' ')).toMatch(/Gaps in the block stay gaps, so no sequence changes length and no column moves\./);
  });

  it('fill: the gaps under the block receive the symbol too, so those sequences get longer', () => {
    const s = four();
    const plan = planOperation(s, fill('N', 'fill'));
    expect(rows(applyPlan(s, plan))).toEqual(['ACNNNNCG--', 'ACNNNN--GT', 'A-NNNNACGT', 'TTTTTTTTTT']);
    expect(plan.summary).toBe("Fill 12 cells with 'N' in 3 rows, columns 3–6 (2 gaps included)");
    expect(plan.warnings.join(' ')).toMatch(/2 gaps become 'N', so these sequences get longer by that many; the alignment width stays 10\./);
    expect(ungap(applyPlan(s, plan).records[0]!.row)).toBe('ACNNNNCG');
  });

  it('asks what to do with gaps only when the block holds one', () => {
    const s = four();
    const e = refusal(s, fill('N'));
    expect(e.code).toBe('STRATEGY_REQUIRED');
    expect(e.detail).toMatchObject({ options: ['keep', 'fill'] });
    // Row b, columns 1-6 has no gap: no choice is needed.
    expect(rows(run(s, { kind: 'fillBlock', recordId: 'b', rowCount: 1, start: 0, end: 6, symbol: 'N' }))[1]).toBe('NNNNNN--GT');
  });

  it('uses the symbol exactly as given and says when lower-case symbols are replaced by an upper-case one', () => {
    const s = makeState('dna', true, [{ id: 'a', header: 'a', row: 'acgtAC' }, { id: 'b', header: 'b', row: 'ac--AC' }]);
    const plan = planOperation(s, { kind: 'fillBlock', recordId: 'a', rowCount: 2, start: 0, end: 4, symbol: 'N', gaps: 'keep' });
    expect(rows(applyPlan(s, plan))).toEqual(['NNNNAC', 'NN--AC']);
    expect(plan.warnings.join(' ')).toMatch(/6 lower-case symbols \(for example a masked region\) are replaced by an upper-case symbol\./);
    const lower = planOperation(s, { kind: 'fillBlock', recordId: 'a', rowCount: 2, start: 0, end: 4, symbol: 'n', gaps: 'keep' });
    expect(rows(applyPlan(s, lower))).toEqual(['nnnnAC', 'nn--AC']);
    expect(lower.warnings.join(' ')).not.toMatch(/lower-case/);
  });

  it('refuses a symbol that is not one valid symbol of the alphabet, a gap, or a row count that does not fit', () => {
    const s = four();
    expect(refusal(s, fill('J', 'keep')).message).toBe("'J' is not a valid DNA symbol. Nothing was changed.");
    expect(refusal(s, fill('NN', 'keep')).message).toBe('A block is filled with one symbol; 2 were entered.');
    expect(refusal(s, fill('', 'keep')).message).toBe('Enter the one symbol to fill the block with.');
    expect(refusal(s, fill('-', 'keep')).message).toMatch(/cannot be filled with a gap here.*delete them and choose 'leave gaps'/);
    expect(refusal(s, fill('N', 'keep', { recordId: 'c', rowCount: 3 })).code).toBe('OUT_OF_RANGE');
    expect(refusal(s, fill('N', 'keep', { end: 11 })).code).toBe('OUT_OF_RANGE');
    for (const e of ['J', 'NN', '-'].map((x) => refusal(s, fill(x, 'keep')))) expect(e.code).toBe('INVALID_SYMBOL');
  });

  it('refuses a fill that would change nothing', () => {
    const s = four();
    const e = refusal(s, { kind: 'fillBlock', recordId: 'd', rowCount: 1, start: 0, end: 10, symbol: 'T' });
    expect(e.code).toBe('NOOP');
    expect(e.message).toBe("Every cell of the block already holds 'T'.");
    // With gaps in the block that are kept, the message says so.
    const g = makeState('dna', true, [{ id: 'a', header: 'a', row: 'TT-T' }]);
    expect(refusal(g, { kind: 'fillBlock', recordId: 'a', rowCount: 1, start: 0, end: 4, symbol: 'T', gaps: 'keep' }).message).toBe("Every symbol under the block is already 'T'; the gaps are left as they are.");
  });

  it('in an unaligned case only the symbols a row has are replaced; no row is made longer', () => {
    const s = makeState('dna', false, [{ id: 'a', header: 'a', row: 'ACGTACGT' }, { id: 'b', header: 'b', row: 'AC' }, { id: 'c', header: 'c', row: 'TTTT' }]);
    const plan = planOperation(s, { kind: 'fillBlock', recordId: 'a', rowCount: 3, start: 3, end: 6, symbol: 'N' });
    expect(rows(applyPlan(s, plan))).toEqual(['ACGNNNGT', 'AC', 'TTTN']);
    expect(plan.warnings.join(' ')).toMatch(/2 rows are shorter than the block; only the symbols they have are replaced, and no row is made longer\./);
    expect(plan.effects.map((e) => e.recordId)).toEqual(['a', 'c']);
  });

  it('is one revision that Undo and Redo move whole', () => {
    const h = new History('root', four(), 't');
    h.commit(planOperation(h.state, fill('N', 'fill')), { id: 'rev1', author: 'human', createdAt: 't' });
    expect(rows(h.state)[0]).toBe('ACNNNNCG--');
    h.undo();
    expect(rows(h.state)).toEqual(rows(four()));
    h.redo();
    expect(rows(h.state)[1]).toBe('ACNNNN--GT');
  });
});

describe('block delete and fill against a model that works one cell at a time', () => {
  const rand = rng(46);
  const pick = (n: number) => Math.floor(rand() * n);
  const letters = 'ACGT';
  function rowOf(width: number, gapShare = 3): string {
    let r = Array.from({ length: width }, () => (pick(gapShare) === 0 ? '-' : (letters[pick(4)] as string))).join('');
    if (ungap(r).length === 0) r = 'A' + r.slice(1);
    return r;
  }
  const symbolsOf = (row: string) => [...row].filter((c) => c !== '-').join('');
  const without = (row: string, start: number, end: number) => [...row].filter((c, k) => c !== '-' && !(k >= start && k < end)).join('');

  it('deleteBlock equals the cell-by-cell model for all three strategies, and a refusal happens exactly when the model says it must', () => {
    const outcomes = { 'leave-gaps': 0, 'close-up': 0, 'remove-columns': 0 };
    const refused: Record<string, number> = {};
    for (let t = 0; t < 600; t++) {
      const width = 6 + pick(22);
      const n = 2 + pick(6);
      const recs = Array.from({ length: n }, (_, i) => ({ id: `r${i}`, header: `h${i}`, row: rowOf(width) }));
      const first = pick(n);
      const count = 1 + pick(n - first);
      const start = pick(width);
      const end = start + 1 + pick(Math.min(6, width - start));
      const strategy = (['leave-gaps', 'close-up', 'remove-columns'] as const)[pick(3)] as 'leave-gaps' | 'close-up' | 'remove-columns';
      const inBlock = (i: number) => i >= first && i < first + count;
      if (strategy === 'remove-columns' && pick(3) > 0) {
        // Make the rows outside the block gaps in these columns, so that the strategy can be exercised.
        recs.forEach((r, i) => {
          if (inBlock(i)) return;
          const cells = [...r.row].map((c, k) => (k >= start && k < end ? '-' : c));
          if (ungap(cells.join('')).length === 0) cells[(end) % width === start ? 0 : (end % width)] = 'A';
          r.row = cells.join('');
        });
      }
      const s = makeState('dna', true, recs);
      // The model: what must happen, written for one cell at a time.
      const must = new Set<string>();
      let total = 0;
      recs.forEach((r, i) => {
        if (strategy === 'remove-columns' && !inBlock(i) && [...r.row].slice(start, end).some((c) => c !== '-')) must.add('COLUMN_NOT_EMPTY');
        if (!inBlock(i)) return;
        const k = [...r.row].slice(start, end).filter((c) => c !== '-').length;
        total += k;
        if (k > 0 && symbolsOf(r.row).length === k) must.add('EMPTY_RECORD');
      });
      if (total === 0) must.add('NOOP');
      const op: Operation = { kind: 'deleteBlock', recordId: `r${first}`, rowCount: count, start, end, strategy };
      let next: CaseState;
      try { next = run(s, op); } catch (e) {
        expect(e).toBeInstanceOf(DomainError);
        const code = (e as DomainError).code;
        expect(must.size, `a refusal ${code} that the model does not expect (${JSON.stringify(op)} on ${JSON.stringify(rows(s))})`).toBeGreaterThan(0);
        expect([...must]).toContain(code);
        expect(rows(s)).toEqual(recs.map((r) => r.row));
        refused[code] = (refused[code] ?? 0) + 1;
        continue;
      }
      expect(must.size, `the model expects a refusal ${[...must].join(', ')} (${JSON.stringify(op)} on ${JSON.stringify(rows(s))})`).toBe(0);
      const span = end - start;
      const expected = recs.map((r, i) => {
        const cells = [...r.row];
        if (strategy === 'remove-columns') cells.splice(start, span);
        else if (inBlock(i) && strategy === 'leave-gaps') for (let k = start; k < end; k++) cells[k] = '-';
        else if (inBlock(i)) { cells.splice(start, span); for (let k = 0; k < span; k++) cells.push('-'); }
        return cells.join('');
      });
      expect(rows(next)).toEqual(expected);
      expect(next.width).toBe(strategy === 'remove-columns' ? width - span : width);
      // The declared sequences: only the symbols under the block are gone, in the block rows only.
      recs.forEach((r, i) => expect(ungap(next.records[i]!.row)).toBe(inBlock(i) ? without(r.row, start, end) : symbolsOf(r.row)));
      // Undo through a history restores every row exactly.
      const h = new History('root', s, 't');
      h.commit(planOperation(s, op), { id: 'rev', author: 'human', createdAt: 't' });
      expect(rows(h.state)).toEqual(expected);
      h.undo();
      expect(rows(h.state)).toEqual(recs.map((r) => r.row));
      outcomes[strategy]++;
    }
    expect(outcomes['leave-gaps']).toBeGreaterThan(60);
    expect(outcomes['close-up']).toBeGreaterThan(60);
    expect(outcomes['remove-columns']).toBeGreaterThan(25);
    expect(refused['NOOP']).toBeGreaterThan(0);
    expect(refused['COLUMN_NOT_EMPTY']).toBeGreaterThan(0);
  });

  it('deleteBlock in an unaligned case equals removing the characters row by row', () => {
    let done = 0;
    for (let t = 0; t < 300; t++) {
      const n = 2 + pick(5);
      const recs = Array.from({ length: n }, (_, i) => ({ id: `r${i}`, header: `h${i}`, row: Array.from({ length: 2 + pick(18) }, () => letters[pick(4)] as string).join('') }));
      const s = makeState('dna', false, recs);
      const first = pick(n);
      const count = 1 + pick(n - first);
      const start = pick(s.width);
      const end = start + 1 + pick(Math.min(6, s.width - start));
      const op: Operation = { kind: 'deleteBlock', recordId: `r${first}`, rowCount: count, start, end };
      const empties = recs.some((r, i) => i >= first && i < first + count && r.row.length > start && r.row.length <= end && start === 0);
      const touched = recs.some((r, i) => i >= first && i < first + count && r.row.length > start);
      let next: CaseState;
      try { next = run(s, op); } catch (e) {
        const code = (e as DomainError).code;
        expect(code === 'EMPTY_RECORD' ? empties : code === 'NOOP' ? !touched : false, `${code} for ${JSON.stringify(op)} on ${JSON.stringify(rows(s))}`).toBe(true);
        continue;
      }
      const expected = recs.map((r, i) => (i >= first && i < first + count ? r.row.slice(0, start) + r.row.slice(end) : r.row));
      expect(rows(next)).toEqual(expected);
      expect(next.width).toBe(Math.max(...expected.map((r) => r.length)));
      done++;
    }
    expect(done).toBeGreaterThan(150);
  });

  it('fillBlock equals the cell-by-cell model; keep never changes a gap or a length, fill changes only the block rows', () => {
    let kept = 0, filled = 0, refusedNoop = 0;
    for (let t = 0; t < 600; t++) {
      const width = 6 + pick(22);
      const n = 2 + pick(6);
      const recs = Array.from({ length: n }, (_, i) => ({ id: `r${i}`, header: `h${i}`, row: rowOf(width) }));
      const s = makeState('dna', true, recs);
      const first = pick(n);
      const count = 1 + pick(n - first);
      const start = pick(width);
      const end = start + 1 + pick(Math.min(8, width - start));
      const symbol = 'ACGTN'[pick(5)] as string;
      const gaps = pick(2) === 0 ? 'keep' : 'fill';
      const op: Operation = { kind: 'fillBlock', recordId: `r${first}`, rowCount: count, start, end, symbol, gaps };
      const inBlock = (i: number) => i >= first && i < first + count;
      const expected = recs.map((r, i) => (!inBlock(i) ? r.row : [...r.row].map((c, k) => (k < start || k >= end ? c : c === '-' ? (gaps === 'fill' ? symbol : '-') : symbol)).join('')));
      const same = expected.every((r, i) => r === recs[i]!.row);
      let next: CaseState;
      try { next = run(s, op); } catch (e) {
        expect(e).toBeInstanceOf(DomainError);
        expect((e as DomainError).code).toBe('NOOP');
        expect(same).toBe(true);
        refusedNoop++;
        continue;
      }
      expect(same).toBe(false);
      expect(rows(next)).toEqual(expected);
      expect(next.width).toBe(width);
      recs.forEach((r, i) => {
        const row = next.records[i]!.row;
        if (!inBlock(i)) { expect(row).toBe(r.row); return; }
        expect(row.slice(0, start)).toBe(r.row.slice(0, start));
        expect(row.slice(end)).toBe(r.row.slice(end));
        if (gaps === 'keep') {
          expect([...row].map((c) => c === '-')).toEqual([...r.row].map((c) => c === '-'));
          expect(ungap(row).length).toBe(ungap(r.row).length);
        }
      });
      const h = new History('root', s, 't');
      h.commit(planOperation(s, op), { id: 'rev', author: 'human', createdAt: 't' });
      h.undo();
      expect(rows(h.state)).toEqual(recs.map((r) => r.row));
      if (gaps === 'keep') kept++; else filled++;
    }
    expect(kept).toBeGreaterThan(100);
    expect(filled).toBeGreaterThan(100);
    expect(refusedNoop).toBeGreaterThan(0);
  });
});

describe('against Biopython', () => {
  const hasBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;
  const SCRIPT = `
import sys, json
from Bio.Seq import Seq
from Bio.SeqRecord import SeqRecord
from Bio.Align import MultipleSeqAlignment
out = []
for c in json.load(sys.stdin):
    aln = MultipleSeqAlignment([SeqRecord(Seq(r), id='r%d' % i) for i, r in enumerate(c['rows'])])
    s, e, w = c['start'], c['end'], len(c['rows'][0])
    res = aln[:, e:] if s == 0 else aln[:, :s] if e == w else aln[:, :s] + aln[:, e:]
    out.append([str(r.seq) for r in res])
json.dump(out, sys.stdout)
`;
  it.skipIf(!hasBio)('removing the columns under a block that covers every row equals Biopython column slicing (aln[:, :start] + aln[:, end:])', () => {
    const rand = rng(4646);
    const pick = (n: number) => Math.floor(rand() * n);
    const cases: { rows: string[]; start: number; end: number }[] = [];
    const ours: string[][] = [];
    for (let t = 0; t < 400; t++) {
      const width = 6 + pick(30);
      const n = 2 + pick(6);
      const recs = Array.from({ length: n }, (_, i) => {
        let r = Array.from({ length: width }, () => (pick(3) === 0 ? '-' : ('ACGT'[pick(4)] as string))).join('');
        if (ungap(r).length === 0) r = 'A' + r.slice(1);
        return { id: `r${i}`, header: `h${i}`, row: r };
      });
      const start = pick(width);
      const end = start + 1 + pick(Math.min(8, width - start));
      const s = makeState('dna', true, recs);
      let next: CaseState;
      try { next = run(s, { kind: 'deleteBlock', recordId: 'r0', rowCount: n, start, end, strategy: 'remove-columns' }); } catch (e) {
        // Refused: a row would be left without a symbol, or the block holds no symbol at all. Nothing to compare.
        expect(['EMPTY_RECORD', 'NOOP']).toContain((e as DomainError).code);
        continue;
      }
      cases.push({ rows: recs.map((r) => r.row), start, end });
      ours.push(rows(next));
    }
    expect(cases.length).toBeGreaterThan(250);
    const r = spawnSync('python3', ['-I', '-c', SCRIPT], { input: JSON.stringify(cases), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual(ours);
  });
});
