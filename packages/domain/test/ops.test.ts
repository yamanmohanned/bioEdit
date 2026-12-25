import { describe, expect, it } from 'vitest';
import {
  DomainError,
  History,
  applyPlan,
  detectAlphabet,
  diffSequences,
  compareStates,
  makeState,
  mapAnchors,
  planOperation,
  referenceDifferences,
  searchState,
  statesEqual,
  ungap,
  canonicalize,
  type CaseState,
  type Operation,
} from '@seqstudio/domain';
import { a01, rng } from './helpers.js';

const rows = (s: CaseState) => s.records.map((r) => r.row);
const ids = (s: CaseState) => s.records.map((r) => r.id);

describe('inserting symbols into an aligned row', () => {
  it('requires an explicit strategy', () => {
    expect(() => planOperation(a01(), { kind: 'insertSymbols', recordId: 'r1', at: 1, text: 'G' })).toThrowError(/Choose how/);
  });
  it('add-columns gives every other row gaps and grows the width', () => {
    const plan = planOperation(a01(), { kind: 'insertSymbols', recordId: 'r1', at: 1, text: 'G', strategy: 'add-columns' });
    const next = applyPlan(a01(), plan);
    expect(rows(next)).toEqual(['AGC-GTNA', 'A-CTGTCA']);
    expect(next.width).toBe(8);
    expect(plan.widthDelta).toBe(1);
  });
  it('consume-gaps uses the gap to the right and keeps the width', () => {
    const plan = planOperation(a01(), { kind: 'insertSymbols', recordId: 'r1', at: 1, text: 'G', strategy: 'consume-gaps' });
    const next = applyPlan(a01(), plan);
    expect(rows(next)).toEqual(['AGCGTNA', 'ACTGTCA']);
    expect(next.width).toBe(7);
  });
  it('refuses consume-gaps without enough gap space', () => {
    expect(() => planOperation(a01(), { kind: 'insertSymbols', recordId: 'r1', at: 1, text: 'GG', strategy: 'consume-gaps' })).toThrowError(/Only 1 gap/);
  });
});

describe('deleting symbols', () => {
  it('leave-gaps keeps the column grid', () => {
    const plan = planOperation(a01(), { kind: 'deleteSymbols', recordId: 'r2', start: 3, end: 5, strategy: 'leave-gaps' });
    expect(rows(applyPlan(a01(), plan))[1]).toBe('ACT--CA');
  });
  it('remove-columns refuses to delete another row’s symbols', () => {
    expect(() => planOperation(a01(), { kind: 'deleteSymbols', recordId: 'r2', start: 3, end: 5, strategy: 'remove-columns' })).toThrowError(/Nothing was changed/);
  });
  it('remove-columns works when others are gaps', () => {
    const s = makeState('dna', true, [
      { id: 'a', header: 'a', row: 'ACGT' },
      { id: 'b', header: 'b', row: 'A--T' },
    ]);
    const plan = planOperation(s, { kind: 'deleteSymbols', recordId: 'a', start: 1, end: 3, strategy: 'remove-columns' });
    const next = applyPlan(s, plan);
    expect(rows(next)).toEqual(['AT', 'AT']);
    expect(next.width).toBe(2);
  });
});

describe('gap-only operations (W05)', () => {
  const s = makeState('dna', true, [
    { id: 'a', header: 'a', row: 'AC--GT' },
    { id: 'b', header: 'b', row: 'ACGTGT' },
  ]);
  it('slides a block into gap space and preserves every ungapped row', () => {
    const plan = planOperation(s, { kind: 'slide', recordId: 'a', start: 4, end: 6, delta: -2 });
    const next = applyPlan(s, plan);
    expect(rows(next)[0]).toBe('ACGT--');
    expect(next.records.map((r) => ungap(r.row))).toEqual(s.records.map((r) => ungap(r.row)));
    expect(plan.seqEdits).toEqual([]);
  });
  it('refuses a move that would pass over a symbol', () => {
    expect(() => planOperation(s, { kind: 'slide', recordId: 'a', start: 0, end: 2, delta: 3 })).toThrowError(/pass over a symbol/);
  });
  it('insert gap consumes gap space without discarding symbols', () => {
    const plan = planOperation(s, { kind: 'insertGaps', recordId: 'a', at: 1, count: 1, strategy: 'consume-gaps' });
    const next = applyPlan(s, plan);
    expect(rows(next)[0]).toBe('A-C-GT');
    expect(ungap(next.records[0]!.row)).toBe('ACGT');
  });
  it('insert gap with add-columns keeps the rectangle', () => {
    const next = applyPlan(s, planOperation(s, { kind: 'insertGaps', recordId: 'a', at: 2, count: 2, strategy: 'add-columns' }));
    expect(next.width).toBe(8);
    expect(next.records.every((r) => r.row.length === 8)).toBe(true);
  });
  it('removes only all-gap columns', () => {
    const t = makeState('dna', true, [
      { id: 'a', header: 'a', row: 'A--T' },
      { id: 'b', header: 'b', row: 'A--T' },
    ]);
    expect(rows(applyPlan(t, planOperation(t, { kind: 'removeGapColumns', start: 1, end: 3 })))).toEqual(['AT', 'AT']);
    expect(() => planOperation(s, { kind: 'removeGapColumns', start: 0, end: 1 })).toThrowError(/symbols/);
  });
});

describe('rename and order', () => {
  it('renames without touching the id and warns about duplicates', () => {
    const plan = planOperation(a01(), { kind: 'renameRecord', recordId: 'r2', header: 'row-a' });
    expect(plan.warnings[0]).toMatch(/already has this header/);
    const next = applyPlan(a01(), plan);
    expect(next.records.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(next.records[1]!.header).toBe('row-a');
  });
  it('rejects line breaks in a header', () => {
    expect(() => planOperation(a01(), { kind: 'renameRecord', recordId: 'r1', header: 'a\nb' })).toThrow(DomainError);
  });
  it('moves a record and keeps ids', () => {
    const next = applyPlan(a01(), planOperation(a01(), { kind: 'moveRecord', recordId: 'r2', toIndex: 0 }));
    expect(ids(next)).toEqual(['r2', 'r1']);
  });
});

describe('unaligned records', () => {
  const s = makeState('dna', false, [
    { id: 'a', header: 'a', row: 'ACGT' },
    { id: 'b', header: 'b', row: 'AC' },
  ]);
  it('insert and delete change only that record', () => {
    const ins = applyPlan(s, planOperation(s, { kind: 'insertSymbols', recordId: 'b', at: 1, text: 'TT' }));
    expect(rows(ins)).toEqual(['ACGT', 'ATTC']);
    const del = applyPlan(s, planOperation(s, { kind: 'deleteSymbols', recordId: 'a', start: 1, end: 3 }));
    expect(rows(del)).toEqual(['AT', 'AC']);
  });
  it('forbids gaps', () => {
    expect(() => planOperation(s, { kind: 'overwrite', recordId: 'a', start: 0, text: '-A', policy: 'allow-gaps' })).toThrowError(/not a valid/);
  });
});

describe('randomized edit, undo and redo (10,000 operations)', () => {
  it('undo of everything restores revision 0 byte for byte; redo restores the head', () => {
    const rand = rng(20261205);
    const root = makeState('dna', true, Array.from({ length: 6 }, (_, i) => ({
      id: `r${i}`,
      header: `seq ${i}`,
      row: Array.from({ length: 40 }, () => ('ACGT-'[Math.floor(rand() * 5)] as string)).join(''),
    })));
    const h = new History('root', root, 't');
    const rootCanon = canonicalize(root);
    let n = 0;
    let tries = 0;
    const sym = () => 'ACGTRYN'[Math.floor(rand() * 7)] as string;
    while (n < 10_000 && tries < 200_000) {
      tries++;
      const s = h.state;
      const rec = s.records[Math.floor(rand() * s.records.length)]!;
      const col = Math.floor(rand() * (s.width + 1));
      const len = 1 + Math.floor(rand() * 3);
      const pick = Math.floor(rand() * 8);
      let op: Operation;
      switch (pick) {
        case 0: op = { kind: 'overwrite', recordId: rec.id, start: Math.min(col, s.width - len), text: Array.from({ length: len }, sym).join('') }; break;
        case 1: op = { kind: 'insertSymbols', recordId: rec.id, at: col, text: sym(), strategy: rand() < 0.5 ? 'add-columns' : 'consume-gaps' }; break;
        case 2: op = { kind: 'deleteSymbols', recordId: rec.id, start: Math.min(col, s.width - 1), end: Math.min(col + len, s.width), strategy: rand() < 0.7 ? 'leave-gaps' : 'remove-columns' }; break;
        case 3: op = { kind: 'insertGaps', recordId: rec.id, at: col, count: len, strategy: rand() < 0.5 ? 'add-columns' : 'consume-gaps' }; break;
        case 4: op = { kind: 'slide', recordId: rec.id, start: Math.min(col, s.width - 1), end: Math.min(col + len, s.width), delta: rand() < 0.5 ? -1 : 1 }; break;
        case 5: op = { kind: 'removeGapColumns', start: Math.min(col, s.width - 1), end: Math.min(col + 1, s.width) }; break;
        case 6: op = { kind: 'renameRecord', recordId: rec.id, header: `h${tries}` }; break;
        default: op = { kind: 'moveRecord', recordId: rec.id, toIndex: Math.floor(rand() * s.records.length) };
      }
      try {
        const plan = planOperation(s, op);
        h.commit(plan, { id: `rev${++n}`, author: 'human', createdAt: 't' });
        // occasionally undo and redo to exercise branching without losing the invariant
        if (rand() < 0.01 && h.canUndo) { h.undo(); h.redo(); }
      } catch (e) {
        if (!(e instanceof DomainError)) throw e;
      }
    }
    expect(n).toBe(10_000);
    const headCanon = canonicalize(h.state);
    const headId = h.head;
    let steps = 0;
    while (h.canUndo) { h.undo(); steps++; }
    expect(steps).toBe(10_000);
    expect(canonicalize(h.state)).toBe(rootCanon);
    while (h.canRedo) h.redo();
    expect(h.head).toBe(headId);
    expect(canonicalize(h.state)).toBe(headCanon);
    // every revision can be rebuilt from persisted nodes
    const rebuilt = History.rebuild(root, h.all(), headId);
    expect(statesEqual(rebuilt.state, h.state)).toBe(true);
  });
});

describe('difference that survives an insertion before an earlier edit', () => {
  it('reports one insertion and one substitution, not a changed suffix', () => {
    const src = 'ACGTACGTACGTACGTACGT';
    let w = src.slice(0, 15) + 'C' + src.slice(16); // substitution at 15
    w = w.slice(0, 3) + 'G' + w.slice(3); // insertion before it
    const edits = diffSequences(src, w);
    expect(edits.map((e) => e.type)).toEqual(['insertion', 'substitution']);
    expect(edits[0]!.working).toEqual({ start: 3, end: 4 });
    expect(edits[1]!.source).toEqual({ start: 15, end: 16 });
    expect(edits[1]!.working).toEqual({ start: 16, end: 17 });
  });
  it('compares states by sequence, keeping gap-only changes separate', () => {
    const src = a01();
    const w1 = applyPlan(src, planOperation(src, { kind: 'overwrite', recordId: 'r1', start: 5, text: 'C' }));
    const cmp = compareStates(src, w1);
    expect(cmp[0]!.sequenceEdits).toHaveLength(1);
    expect(cmp[0]!.sequenceEdits[0]!.sourceColumns).toEqual({ start: 5, end: 6 });
    expect(cmp[1]!.sequenceEdits).toHaveLength(0);
    const s = makeState('dna', true, [{ id: 'a', header: 'a', row: 'AC--GT' }]);
    const w2 = applyPlan(s, planOperation(s, { kind: 'slide', recordId: 'a', start: 4, end: 6, delta: -2 }));
    expect(compareStates(s, w2)[0]).toMatchObject({ gapsChanged: true, sequenceEdits: [] });
  });
  it('random pairs: applying the reported edits reproduces the working sequence', () => {
    const rand = rng(7);
    for (let t = 0; t < 300; t++) {
      const a = Array.from({ length: 5 + Math.floor(rand() * 60) }, () => 'ACGT'[Math.floor(rand() * 4)]).join('');
      let b = a;
      for (let k = 0; k < Math.floor(rand() * 6); k++) {
        const at = Math.floor(rand() * (b.length + 1));
        const r = rand();
        if (r < 0.4) b = b.slice(0, at) + 'ACGT'[Math.floor(rand() * 4)] + b.slice(at);
        else if (r < 0.7) b = b.slice(0, at) + b.slice(at + 1);
        else b = b.slice(0, at) + 'ACGT'[Math.floor(rand() * 4)] + b.slice(at + 1);
      }
      let rebuilt = '';
      let pos = 0;
      for (const e of diffSequences(a, b)) {
        rebuilt += a.slice(pos, e.source.start) + e.after;
        pos = e.source.end;
      }
      rebuilt += a.slice(pos);
      expect(rebuilt).toBe(b);
    }
  });
});

describe('anchors follow verified mappings (regression for BioEdit B-01)', () => {
  const s = makeState('dna', false, [{ id: 'a', header: 'a', row: 'ACGTACGTACGT' }]);
  const anchors = [
    { id: 'n1', recordId: 'a', pos: 9 },
    { id: 'n2', recordId: 'a', pos: 4 },
    { id: 'n3', recordId: 'a', pos: 1 },
  ];
  it('shifts anchors after a deletion before them and flags the deleted one', () => {
    const plan = planOperation(s, { kind: 'deleteSymbols', recordId: 'a', start: 4, end: 5 });
    const mapped = mapAnchors(anchors, plan.seqEdits);
    expect(mapped.find((m) => m.id === 'n1')).toMatchObject({ pos: 8, status: 'ok' });
    expect(mapped.find((m) => m.id === 'n2')).toMatchObject({ status: 'unresolved' });
    expect(mapped.find((m) => m.id === 'n3')).toMatchObject({ pos: 1, status: 'ok' });
  });
  it('keeps the position of a substituted symbol but marks the content as changed', () => {
    const plan = planOperation(s, { kind: 'overwrite', recordId: 'a', start: 4, text: 'T' });
    expect(mapAnchors(anchors, plan.seqEdits).find((m) => m.id === 'n2')).toMatchObject({ pos: 4, status: 'content-changed' });
  });
  it('gap-only edits never move a sequence anchor', () => {
    const al = makeState('dna', true, [{ id: 'a', header: 'a', row: 'AC--GT' }]);
    const plan = planOperation(al, { kind: 'slide', recordId: 'a', start: 4, end: 6, delta: -2 });
    expect(mapAnchors([{ id: 'x', recordId: 'a', pos: 3 }], plan.seqEdits)[0]).toMatchObject({ pos: 3, status: 'ok' });
  });
});

describe('search and reference differences', () => {
  it('finds duplicate-named records separately and hits across gaps', () => {
    const s = makeState('dna', true, [
      { id: 'a', header: 'dup', row: 'AC-GT' },
      { id: 'b', header: 'dup', row: 'ACAGT' },
    ]);
    const h = searchState(s, 'dup', { caseSensitive: true, scope: 'headers' });
    expect(h.hits.map((x) => x.recordId)).toEqual(['a', 'b']);
    const sym = searchState(s, 'ACG', { caseSensitive: false, scope: 'symbols' });
    expect(sym.hits).toEqual([expect.objectContaining({ recordId: 'a', columns: { start: 0, end: 4 }, spansGap: true })]);
    expect(searchState(s, 'acg', { caseSensitive: true, scope: 'symbols' }).hits).toHaveLength(0);
  });
  it('reports differences from a reference without editing', () => {
    const s = a01();
    expect(referenceDifferences(s, 'r2').columns).toEqual([2, 5]);
    expect(rows(s)).toEqual(['AC-GTNA', 'ACTGTCA']);
  });
});

describe('alphabet detection', () => {
  it('calls ACGTN ambiguous because it is also valid protein, and shows the nucleotide share', () => {
    const d = detectAlphabet(['AC-GTNA', 'ACTGTCA']);
    expect(d.unambiguous).toBe(false);
    expect(d.candidates).toEqual(['dna', 'protein']);
    expect(d.nucleotideShare).toBe(1);
  });
  it('is unambiguous for U and for protein-only residues, and looks past the first line', () => {
    expect(detectAlphabet(['ACGU']).candidates).toEqual(['rna', 'protein']);
    expect(detectAlphabet(['ACGT', 'MKLE']).candidates).toEqual(['protein']);
    expect(detectAlphabet(['ACGT-RYK']).candidates).toEqual(['dna', 'protein']);
    expect(detectAlphabet(['1234']).candidates).toEqual(['unknown']);
  });
});
