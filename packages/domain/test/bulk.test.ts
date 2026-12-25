import { describe, expect, it } from 'vitest';
import {
  History, applyPatches, diffSequences, findLiteral, invertPatch, ledgerOf, makeState, marksOf, planBulk, planOperation,
  planRemoveAllGapColumns, planUngappedCopy, searchState, ungap,
  type CaseState, type Patch, type ProtectedRange,
} from '@seqstudio/domain';

// Expected values in this file are written by hand from the specification (Sequence_Studio_Update_Prompt.md section 6),
// not computed with the code under test.

const dna = (aligned: boolean, ...rows: [string, string][]): CaseState =>
  makeState('dna', aligned, rows.map(([id, row], i) => ({ id, header: `rec ${i + 1}`, row })));

const rowsOf = (s: CaseState): string[] => s.records.map((r) => r.row);

function commit(h: History, plan: Parameters<History['commit']>[0], n: number): void {
  h.commit(plan, { id: `v${n}`, author: 'human', createdAt: '2026-01-01T00:00:00Z' });
}

describe('G01 gap cells and all-gap columns', () => {
  const state = dna(true, ['a', 'A--C-G'], ['b', 'AT-C-G']);

  it('finds exactly five literal gap cells, including consecutive ones', () => {
    const set = findLiteral(state, '-', { caseSensitive: true, scope: { kind: 'file' } });
    expect(set.rawTotal).toBe(5);
    expect(set.effectiveTotal).toBe(5);
    expect(set.records.map((r) => [r.recordId, r.starts])).toEqual([['a', [1, 2, 4]], ['b', [2, 4]]]);
  });

  it('removes only the two all-gap columns; column 2 of the first row keeps its gap', () => {
    const plan = planRemoveAllGapColumns(state, { kind: 'file' });
    expect(plan.gapReport.eligibleColumns).toBe(2);
    expect(plan.gapReport.eligibleCells).toBe(4);
    expect(plan.gapReport.mixedColumns).toBe(1);
    expect(plan.gapReport.remainingGapCells).toBe(1);
    expect(plan.widthDelta).toBe(-2);
    const h = new History('r0', state, 't');
    commit(h, plan, 1);
    expect(rowsOf(h.state)).toEqual(['A-CG', 'ATCG']);
    expect(h.state.width).toBe(4);
    h.undo();
    expect(rowsOf(h.state)).toEqual(['A--C-G', 'AT-C-G']);
    h.redo();
    expect(rowsOf(h.state)).toEqual(['A-CG', 'ATCG']);
  });

  it('a selection scope removes only eligible columns inside it', () => {
    const plan = planRemoveAllGapColumns(state, { kind: 'selection', recordId: 'a', start: 0, end: 4 });
    expect(plan.gapReport.eligibleColumns).toBe(1); // column 3 only; column 5 lies outside the selection
    expect(applyPatches(state, plan.patches).records.map((r) => r.row)).toEqual(['A-C-G', 'ATC-G']);
  });

  it('refuses when nothing is removable and says why', () => {
    const mixed = dna(true, ['a', 'A-C'], ['b', 'ATC']);
    expect(() => planRemoveAllGapColumns(mixed, { kind: 'file' })).toThrow(/gap in every record/);
  });
});

describe('G02 and G03 removing every gap in an unaligned copy', () => {
  it('G02: rows ACG and ATCG, five gap cells, same headers and order, parent unchanged', () => {
    const state = dna(true, ['a', 'A--C-G'], ['b', 'AT-C-G']);
    const copy = planUngappedCopy(state, { kind: 'file' });
    expect(copy.state.aligned).toBe(false);
    expect(rowsOf(copy.state)).toEqual(['ACG', 'ATCG']);
    expect(copy.state.records.map((r) => r.header)).toEqual(['rec 1', 'rec 2']);
    expect(copy.gapCellsRemoved).toBe(5);
    expect(copy.runs.filter((r) => r.recordId === 'a').map((r) => [r.boundary, r.gaps])).toEqual([[1, 2], [2, 1]]);
    expect(rowsOf(state)).toEqual(['A--C-G', 'AT-C-G']);
  });

  it('G03: --AC--- becomes AC with 2 before A and 3 after C and no extra width', () => {
    const state = dna(true, ['a', '--AC---']);
    const copy = planUngappedCopy(state, { kind: 'file' });
    expect(rowsOf(copy.state)).toEqual(['AC']);
    expect(copy.state.width).toBe(2);
    expect(copy.runs.map((r) => [r.boundary, r.gaps])).toEqual([[0, 2], [2, 3]]);
  });

  it('an all-gap record blocks the copy until it is left out', () => {
    const state = dna(true, ['a', 'AC-'], ['b', '---']);
    expect(() => planUngappedCopy(state, { kind: 'file' })).toThrow(/would be empty/);
    expect(rowsOf(planUngappedCopy(state, { kind: 'record', recordId: 'a' }).state)).toEqual(['AC']);
  });
});

describe('G04 contiguous literal matching never crosses a gap', () => {
  it('literal mode finds nothing in A--C; the ungapped option finds one non-contiguous hit', () => {
    const state = dna(true, ['a', 'A--C']);
    expect(findLiteral(state, 'AC', { caseSensitive: true, scope: { kind: 'file' } }).effectiveTotal).toBe(0);
    const ungapped = searchState(state, 'AC', { caseSensitive: true, scope: 'symbols' });
    expect(ungapped.hits).toHaveLength(1);
    expect(ungapped.hits[0]?.spansGap).toBe(true);
  });
});

describe('G05 case, identical headers and record identity', () => {
  it('replaces lowercase c only in the first record, and undo restores the exact case', () => {
    const state = makeState('dna', false, [
      { id: 'one', header: 'same', row: 'AcAc' },
      { id: 'two', header: 'same', row: 'ACAC' },
    ]);
    const plan = planBulk(state, { query: 'c', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'replace', replacement: 'T' } });
    expect(plan.bulk.applied).toBe(2);
    expect(plan.bulk.affectedRecords).toBe(1);
    const h = new History('r0', state, 't');
    commit(h, plan, 1);
    expect(rowsOf(h.state)).toEqual(['ATAT', 'ACAC']);
    h.undo();
    expect(rowsOf(h.state)).toEqual(['AcAc', 'ACAC']);
  });

  it('a case-insensitive search matches both cases and reports the actual text replaced', () => {
    const state = dna(false, ['one', 'AcAc'], ['two', 'ACAC']);
    const plan = planBulk(state, { query: 'c', caseSensitive: false, scope: { kind: 'file' }, action: { kind: 'replace', replacement: 'T' } });
    expect(plan.bulk.applied).toBe(4);
    expect(applyPatches(state, plan.patches).records.map((r) => r.row)).toEqual(['ATAT', 'ATAT']);
  });
});

describe('G06 overlapping matches and replacement growth', () => {
  it('AA in AAAAA: four raw, two effective, result TTA', () => {
    const state = dna(false, ['a', 'AAAAA']);
    const plan = planBulk(state, { query: 'AA', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'replace', replacement: 'T' } });
    expect(plan.bulk.rawMatches).toBe(4);
    expect(plan.bulk.effectiveMatches).toBe(2);
    expect(applyPatches(state, plan.patches).records[0]?.row).toBe('TTA');
    expect(plan.warnings.join(' ')).toMatch(/overlapping/);
  });

  it('A to AA in AAA gives six As and stops: inserted text is never rescanned', () => {
    const state = dna(false, ['a', 'AAA']);
    const plan = planBulk(state, { query: 'A', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'replace', replacement: 'AA' } });
    expect(plan.bulk.applied).toBe(3);
    expect(applyPatches(state, plan.patches).records[0]?.row).toBe('AAAAAA');
    expect(plan.widthDelta).toBe(3);
  });

  it('a replacement equal to the text already there is unchanged, not an edit', () => {
    const state = dna(false, ['a', 'ACGT']);
    const plan = planBulk(state, { query: 'A', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'replace', replacement: 'A' } });
    expect(plan.bulk.unchanged).toBe(1);
    expect(plan.bulk.applied).toBe(0);
    expect(plan.canApply).toBe(false);
  });
});

describe('G07 more than a page of matches in one atomic change', () => {
  it('deletes all 10,001 As at once and one undo restores every byte', () => {
    const original = 'A'.repeat(10_001) + 'C';
    const state = dna(false, ['a', original]);
    const plan = planBulk(state, { query: 'A', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'delete' } });
    expect(plan.bulk.effectiveMatches).toBe(10_001);
    expect(plan.bulk.applied).toBe(10_001);
    expect(plan.patches).toHaveLength(1);
    const patch = plan.patches[0] as Extract<Patch, { t: 'spans' }>;
    expect(patch.edits).toHaveLength(1); // one run, not 10,001 spans
    const h = new History('r0', state, 't');
    commit(h, plan, 1);
    expect(h.state.records[0]?.row).toBe('C');
    h.undo();
    expect(h.state.records[0]?.row).toBe(original);
    h.redo();
    expect(h.state.records[0]?.row).toBe('C');
  });

  it('disjoint matches in many records are one revision', () => {
    const rows: [string, string][] = Array.from({ length: 200 }, (_, i) => [`r${i}`, 'ACGT'.repeat(250)]);
    const state = dna(false, ...rows);
    const plan = planBulk(state, { query: 'CG', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'delete' } });
    expect(plan.bulk.applied).toBe(200 * 250);
    expect(plan.patches).toHaveLength(200);
    const h = new History('r0', state, 't');
    commit(h, plan, 1);
    expect(h.state.records[7]?.row).toBe('AT'.repeat(250));
    h.undo();
    expect(rowsOf(h.state)).toEqual(rowsOf(state));
  });
});

describe('G08 protected ranges block a match, and nothing is written until it is excluded', () => {
  const state = dna(false, ['a', 'ACACA']);
  const lock: ProtectedRange = { id: 'p1', recordId: 'a', start: 2, end: 3, level: 'lock' };
  const request = { query: 'A', caseSensitive: true, scope: { kind: 'file' } as const, action: { kind: 'replace', replacement: 'G' } as const };

  it('three matches, one blocked, no partial write', () => {
    const plan = planBulk(state, request, [lock]);
    expect(plan.bulk.effectiveMatches).toBe(3);
    expect(plan.bulk.blocked).toBe(1);
    expect(plan.bulk.blockedMatches[0]).toMatchObject({ recordId: 'a', start: 2, reason: 'locked', protectionId: 'p1' });
    expect(plan.canApply).toBe(false);
    expect(plan.patches).toEqual([]);
  });

  it('excluding the lock explicitly and previewing again changes positions 1 and 5 only', () => {
    const plan = planBulk(state, { ...request, excluded: [{ recordId: 'a', start: 2 }] }, [lock]);
    expect(plan.canApply).toBe(true);
    expect(plan.bulk.excluded).toBe(1);
    expect(applyPatches(state, plan.patches).records[0]?.row).toBe('GCACG');
  });

  it('a caution range does not block but asks for acknowledgment', () => {
    const plan = planBulk(state, request, [{ ...lock, level: 'caution' }]);
    expect(plan.canApply).toBe(true);
    expect(plan.acknowledgments.map((a) => a.code)).toContain('caution-range');
  });

  it('Replace selected: only the named matches are touched', () => {
    const plan = planBulk(state, { ...request, only: [{ recordId: 'a', start: 4 }] });
    expect(applyPatches(state, plan.patches).records[0]?.row).toBe('ACACG');
  });
});

describe('rules for what a bulk change may do', () => {
  it('a blank replacement is an error, never a silent deletion', () => {
    const state = dna(false, ['a', 'ACGT']);
    expect(() => planBulk(state, { query: 'A', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'replace', replacement: '' } })).toThrow(/empty/);
  });

  it('rejects empty queries, unsupported replacement symbols and a gap in an unaligned case', () => {
    const state = dna(false, ['a', 'ACGT']);
    const base = { caseSensitive: true, scope: { kind: 'file' } as const };
    expect(() => planBulk(state, { ...base, query: '', action: { kind: 'delete' } })).toThrow(/Enter the symbols/);
    expect(() => planBulk(state, { ...base, query: 'A', action: { kind: 'replace', replacement: 'Z' } })).toThrow(/not a valid DNA/);
    expect(() => planBulk(state, { ...base, query: '-', action: { kind: 'delete' } })).toThrow(/not a DNA symbol/);
  });

  it('in an alignment a replacement keeps its columns', () => {
    const state = dna(true, ['a', 'AC-GT'], ['b', 'ACTGT']);
    const request = { caseSensitive: true, scope: { kind: 'file' } as const };
    expect(() => planBulk(state, { ...request, query: 'AC', action: { kind: 'replace', replacement: 'A' } })).toThrow(/same length/);
    const ok = planBulk(state, { ...request, query: 'AC', action: { kind: 'replace', replacement: 'TT' } });
    expect(rowsOf(applyPatches(state, ok.patches))).toEqual(['TT-GT', 'TTTGT']);
    expect(ok.widthDelta).toBe(0);
  });

  it('deleting symbols in an alignment turns them into gaps and keeps the width', () => {
    const state = dna(true, ['a', 'ACGT'], ['b', 'ACGT']);
    const plan = planBulk(state, { query: 'CG', caseSensitive: true, scope: { kind: 'record', recordId: 'a' }, action: { kind: 'delete' } });
    expect(rowsOf(applyPatches(state, plan.patches))).toEqual(['A--T', 'ACGT']);
    expect(plan.acknowledgments.map((a) => a.code)).toContain('symbol-removal');
  });

  it('gaps cannot be deleted one by one in an alignment', () => {
    const state = dna(true, ['a', 'A-C']);
    expect(() => planBulk(state, { query: '-', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'delete' } })).toThrow(/Remove All-Gap Columns/);
  });

  it('never empties a record, and says which matches were refused', () => {
    const state = dna(false, ['a', 'AAA'], ['b', 'ACA']);
    const plan = planBulk(state, { query: 'A', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'delete' } });
    expect(plan.canApply).toBe(false);
    expect(plan.bulk.blockedMatches.every((m) => m.reason === 'empty-record' && m.recordId === 'a')).toBe(true);
    const withoutA = planBulk(state, { query: 'A', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'delete' }, excluded: [0, 1, 2].map((start) => ({ recordId: 'a', start })) });
    expect(applyPatches(state, withoutA.patches).records.map((r) => r.row)).toEqual(['AAA', 'C']);
  });

  it('a selection scope only matches inside the selected columns', () => {
    const state = dna(false, ['a', 'AAAAAA']);
    const plan = planBulk(state, { query: 'A', caseSensitive: true, scope: { kind: 'selection', recordId: 'a', start: 2, end: 4 }, action: { kind: 'replace', replacement: 'C' } });
    expect(applyPatches(state, plan.patches).records[0]?.row).toBe('AACCAA');
  });

  it('a multi-record whole-file change needs acknowledgment, a single record does not', () => {
    const state = dna(false, ['a', 'ACGT'], ['b', 'ACGT']);
    const file = planBulk(state, { query: 'C', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'replace', replacement: 'T' } });
    expect(file.acknowledgments.map((a) => a.code)).toContain('multi-record');
    const one = planBulk(state, { query: 'C', caseSensitive: true, scope: { kind: 'record', recordId: 'a' }, action: { kind: 'replace', replacement: 'T' } });
    expect(one.acknowledgments.map((a) => a.code)).not.toContain('multi-record');
  });
});

describe('span patches', () => {
  it('invert and reapply restore the row for randomly generated edits', () => {
    let seed = 12345;
    const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let round = 0; round < 200; round++) {
      const row = Array.from({ length: 1 + Math.floor(rand() * 60) }, () => 'ACGT'[Math.floor(rand() * 4)]).join('');
      const edits: { at: number; removed: string; inserted: string }[] = [];
      let at = 0;
      while (at < row.length && rand() < 0.8) {
        at += Math.floor(rand() * 5);
        if (at > row.length) break;
        const len = Math.min(row.length - at, Math.floor(rand() * 4));
        edits.push({ at, removed: row.slice(at, at + len), inserted: 'ACGT'.slice(0, Math.floor(rand() * 4)) });
        at += len + 1;
      }
      const state = dna(false, ['a', row]);
      const patch: Patch = { t: 'spans', recordId: 'a', edits };
      const next = applyPatches(state, [patch]);
      const back = applyPatches(next, [invertPatch(patch)]);
      expect(back.records[0]?.row).toBe(row);
    }
  });

  it('refuses a stale span', () => {
    const state = dna(false, ['a', 'ACGT']);
    expect(() => applyPatches(state, [{ t: 'spans', recordId: 'a', edits: [{ at: 1, removed: 'G', inserted: '' }] }])).toThrow(/no longer holds/);
  });
});

describe('G11 deletion evidence follows committed operations, not a text comparison', () => {
  const original = dna(false, ['a', 'GAAAC']);

  function build(): History {
    const h = new History('r0', original, 't');
    commit(h, planOperation(h.state, { kind: 'deleteSymbols', recordId: 'a', start: 1, end: 2 }), 1);
    return h;
  }
  const ledger = (h: History) => ledgerOf(h.chain(h.head));

  it('records the exact original column of the removed symbol, which a value diff cannot', () => {
    const h = build();
    const [first] = ledger(h);
    expect(first?.event.removed).toEqual({ start: 1, end: 2 });
    expect(first?.event.removedText).toBe('A');
    expect(marksOf(ledger(h))[0]).toMatchObject({ recordId: 'a', boundary: 1, removedSymbols: 1, removedGaps: 0 });
    // Contrast: comparing the two values attributes the deletion of the first A of AAAC to the third position.
    expect(diffSequences('AAAC', 'AAC')[0]?.source).toEqual({ start: 2, end: 3 });
  });

  it('G11 literal case: deleting the first A of AAAC keeps original column 1 in the audit record', () => {
    const h = new History('r0', dna(false, ['a', 'AAAC']), 't');
    commit(h, planOperation(h.state, { kind: 'deleteSymbols', recordId: 'a', start: 0, end: 1 }), 1);
    expect(h.state.records[0]?.row).toBe('AAC');
    const [e] = ledger(h);
    expect(e?.event.removed).toEqual({ start: 0, end: 1 });
    expect(marksOf(ledger(h))[0]?.boundary).toBe(0);
  });

  it('an insertion before the area moves the mark, undo and redo hide and restore it', () => {
    const h = build();
    commit(h, planOperation(h.state, { kind: 'insertSymbols', recordId: 'a', at: 0, text: 'T' }), 2);
    expect(h.state.records[0]?.row).toBe('TGAAC');
    expect(marksOf(ledger(h)).map((m) => m.boundary)).toEqual([2]);
    h.undo();
    expect(marksOf(ledger(h)).map((m) => m.boundary)).toEqual([1]);
    h.undo();
    expect(marksOf(ledger(h))).toEqual([]);
    h.redo();
    h.redo();
    expect(marksOf(ledger(h)).map((m) => m.boundary)).toEqual([2]);
    // the audit record of the original deletion is unchanged
    expect(ledger(h).find((m) => m.event.kind === 'delete')?.event.removed).toEqual({ start: 1, end: 2 });
  });

  it('a mark from an abandoned branch never appears on the active branch', () => {
    const h = build();
    h.undo();
    commit(h, planOperation(h.state, { kind: 'deleteSymbols', recordId: 'a', start: 4, end: 5 }), 3);
    const marks = marksOf(ledger(h));
    expect(h.state.records[0]?.row).toBe('GAAA');
    expect(marks.map((m) => m.boundary)).toEqual([4]);
    expect(marks.flatMap((m) => m.events.map((e) => e.event.revisionId))).toEqual(['v3']);
  });

  it('several removals that collapse onto one boundary are grouped and each source event is kept', () => {
    const h = new History('r0', dna(false, ['a', 'GAAAC']), 't');
    commit(h, planOperation(h.state, { kind: 'deleteSymbols', recordId: 'a', start: 1, end: 2 }), 1);
    commit(h, planOperation(h.state, { kind: 'deleteSymbols', recordId: 'a', start: 1, end: 2 }), 2);
    const marks = marksOf(ledger(h));
    expect(marks).toHaveLength(1);
    expect(marks[0]?.boundary).toBe(1);
    expect(marks[0]?.removedSymbols).toBe(2);
    expect(marks[0]?.events.map((e) => e.event.revisionId)).toEqual(['v1', 'v2']);
  });

  it('a later deletion that swallows a boundary collapses the mark onto itself and keeps the event', () => {
    const h = new History('r0', dna(false, ['a', 'GAAACTT']), 't');
    commit(h, planOperation(h.state, { kind: 'deleteSymbols', recordId: 'a', start: 2, end: 3 }), 1);
    commit(h, planOperation(h.state, { kind: 'deleteSymbols', recordId: 'a', start: 1, end: 4 }), 2);
    const l = ledger(h);
    expect(l.find((m) => m.event.revisionId === 'v1')?.status).toBe('collapsed');
    expect(marksOf(l)).toHaveLength(1);
  });

  it('bulk deletions record every run with its original columns', () => {
    const h = new History('r0', dna(false, ['a', 'ACGTACGT']), 't');
    commit(h, planBulk(h.state, { query: 'CG', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'delete' } }), 1);
    expect(h.state.records[0]?.row).toBe('ATAT');
    const l = ledger(h);
    expect(l.map((m) => m.event.removed)).toEqual([{ start: 1, end: 3 }, { start: 5, end: 7 }]);
    expect(marksOf(l).map((m) => m.boundary)).toEqual([1, 3]);
  });

  it('removing all-gap columns leaves a gap-run mark in every row', () => {
    const h = new History('r0', dna(true, ['a', 'A--C-G'], ['b', 'AT-C-G']), 't');
    commit(h, planRemoveAllGapColumns(h.state, { kind: 'file' }), 1);
    const marks = marksOf(ledger(h));
    expect(marks.map((m) => [m.recordId, m.boundary, m.removedGaps])).toEqual([['a', 2, 1], ['b', 2, 1], ['a', 3, 1], ['b', 3, 1]].sort((x, y) => (x[1] as number) - (y[1] as number) || String(x[0]).localeCompare(String(y[0]))));
    expect(ungap(h.state.records[0]!.row)).toBe(ungap('A--C-G'));
  });
});
