/** B07: accurate classification, true resulting dimensions, and no empty output. Expected values are computed by hand. */
import { describe, expect, it } from 'vitest';
import { applyPlan, makeState, planOperation, type CaseState } from '../src/index.js';

const make = (aligned: boolean, ...rows: string[]): CaseState =>
  makeState('dna', aligned, rows.map((row, i) => ({ id: `r${i + 1}`, header: `h${i + 1}`, row })));

describe('B07 classification of overwrites', () => {
  it('describes a symbol turned into a gap as a removal, not a substitution', () => {
    const s = make(true, 'ACGT');
    const p = planOperation(s, { kind: 'overwrite', recordId: 'r1', start: 1, text: '-', policy: 'allow-gaps' });
    expect(p.summary).toContain('1 symbol removed');
    expect(p.summary).not.toContain('substitution');
    expect(p.summary).toContain('C → gap');
    expect(p.warnings.join(' ')).toContain('-1');
  });
  it('describes a gap filled by a symbol as a fill, and a symbol change as a substitution', () => {
    const s = make(true, 'AC-T');
    expect(planOperation(s, { kind: 'overwrite', recordId: 'r1', start: 2, text: 'G', policy: 'allow-gaps' }).summary).toContain('1 gap filled with a symbol');
    expect(planOperation(s, { kind: 'overwrite', recordId: 'r1', start: 0, text: 'T' }).summary).toContain('1 substitution');
  });
  it('counts mixed changes separately', () => {
    const s = make(true, 'ACGT-');
    const p = planOperation(s, { kind: 'overwrite', recordId: 'r1', start: 0, text: 'T-GTA', policy: 'allow-gaps' });
    expect(p.summary).toContain('1 substitution');
    expect(p.summary).toContain('1 symbol removed');
    expect(p.summary).toContain('1 gap filled');
  });
  it('refuses to leave a record with no symbols', () => {
    const s = make(true, 'AC', 'AC');
    expect(() => planOperation(s, { kind: 'overwrite', recordId: 'r1', start: 0, text: '--', policy: 'allow-gaps' })).toThrow(/no sequence/);
  });
});

describe('B07 deletion', () => {
  it('reports the real width change of an unaligned case', () => {
    const s = make(false, 'ACGT', 'GA');
    const p = planOperation(s, { kind: 'deleteSymbols', recordId: 'r1', start: 1, end: 3 });
    expect(p.widthDelta).toBe(-2);
    expect(applyPlan(s, p).width - s.width).toBe(p.widthDelta);
  });
  it('keeps the width when another record is just as long', () => {
    const s = make(false, 'ACGT', 'GAAA');
    const p = planOperation(s, { kind: 'deleteSymbols', recordId: 'r1', start: 1, end: 3 });
    expect(p.widthDelta).toBe(0);
  });
  it('blocks deleting every symbol of a record, in either layout', () => {
    expect(() => planOperation(make(false, 'A'), { kind: 'deleteSymbols', recordId: 'r1', start: 0, end: 1 })).toThrowError(/every symbol/);
    expect(() => planOperation(make(true, 'AC', 'AC'), { kind: 'deleteSymbols', recordId: 'r1', start: 0, end: 2, strategy: 'leave-gaps' })).toThrowError(/every symbol/);
  });
  it('warns when the last symbol of a record goes', () => {
    const s = make(false, 'ACGT', 'ACGT');
    const p = planOperation(s, { kind: 'deleteSymbols', recordId: 'r1', start: 3, end: 4 });
    expect(p.warnings.join(' ')).toContain('last symbol');
    const q = planOperation(s, { kind: 'deleteSymbols', recordId: 'r1', start: 0, end: 1 });
    expect(q.warnings.join(' ')).not.toContain('last symbol');
  });
  it('explains a pure-gap selection instead of just doing nothing', () => {
    const s = make(true, 'AC--GT', 'ACTTGT');
    try {
      planOperation(s, { kind: 'deleteSymbols', recordId: 'r1', start: 2, end: 4, strategy: 'leave-gaps' });
      expect.unreachable();
    } catch (e) {
      const err = e as { code: string; message: string; detail?: { gapOnly?: boolean } };
      expect(err.code).toBe('NOOP');
      expect(err.detail?.gapOnly).toBe(true);
      expect(err.message).toContain('Remove All-Gap Columns');
    }
  });
});
