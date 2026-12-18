import { describe, expect, it } from 'vitest';
import { DomainError, makeState, stepInRow } from '@seqstudio/domain';
import { rng } from './helpers.js';

const one = (row: string, alphabet: 'dna' | 'protein' | 'unknown' = 'dna') => makeState(alphabet, true, [{ id: 'a', header: 'a', row }]);

describe('stepInRow', () => {
  it('moves from gap run to gap run, forward and back, and wraps once round the row', () => {
    const s = one('AC--GT-A---C');
    expect(stepInRow(s, 'a', 0, 1, 'gap')).toEqual({ start: 2, end: 4, wrapped: false });
    expect(stepInRow(s, 'a', 2, 1, 'gap')).toEqual({ start: 6, end: 7, wrapped: false }); // from inside a run it leaves the run
    expect(stepInRow(s, 'a', 3, 1, 'gap')).toEqual({ start: 6, end: 7, wrapped: false });
    expect(stepInRow(s, 'a', 8, 1, 'gap')).toEqual({ start: 2, end: 4, wrapped: true });
    expect(stepInRow(s, 'a', 11, -1, 'gap')).toEqual({ start: 8, end: 11, wrapped: false });
    expect(stepInRow(s, 'a', 3, -1, 'gap')).toEqual({ start: 2, end: 4, wrapped: false }); // inside a run, back goes to its start
    expect(stepInRow(s, 'a', 2, -1, 'gap')).toEqual({ start: 8, end: 11, wrapped: true });
  });
  it('treats neighbouring ambiguity codes as one stop and knows the codes of each alphabet', () => {
    expect(stepInRow(one('ACNNNGTRA'), 'a', 0, 1, 'ambiguous')).toEqual({ start: 2, end: 5, wrapped: false });
    expect(stepInRow(one('ACNNNGTRA'), 'a', 2, 1, 'ambiguous')).toEqual({ start: 7, end: 8, wrapped: false });
    expect(stepInRow(one('MKXDB', 'protein'), 'a', 0, 1, 'ambiguous')).toEqual({ start: 2, end: 3, wrapped: false });
    expect(stepInRow(one('MKXDB', 'protein'), 'a', 2, 1, 'ambiguous')).toEqual({ start: 4, end: 5, wrapped: false }); // D is not ambiguous, B is
  });
  it('says there is none, and refuses ambiguity codes for "any letters"', () => {
    expect(stepInRow(one('ACGT'), 'a', 0, 1, 'gap')).toBeNull();
    expect(stepInRow(one('ACGT'), 'a', 0, -1, 'ambiguous')).toBeNull();
    expect(() => stepInRow(one('ACGT', 'unknown'), 'a', 0, 1, 'ambiguous')).toThrowError(DomainError);
    expect(() => stepInRow(one('ACGT'), 'nope', 0, 1, 'gap')).toThrowError(/Unknown record/);
  });
  it('equals a plain regular-expression model on 400 random rows, from every column, both ways', () => {
    const rand = rng(31);
    const pick = (s: string) => s[Math.floor(rand() * s.length)] as string;
    for (let t = 0; t < 400; t++) {
      const row = Array.from({ length: 1 + Math.floor(rand() * 30) }, () => pick('ACGT--NRY')).join('');
      const s = one(row);
      for (const [kind, re] of [['gap', /-+/g], ['ambiguous', /[NRYSWKMBDHV]+/g]] as const) {
        const runs = [...row.matchAll(re)].map((m) => ({ start: m.index as number, end: (m.index as number) + m[0].length }));
        for (let from = 0; from < row.length; from++) {
          const nextModel = runs.find((r) => r.start > from);
          const prevModel = [...runs].reverse().find((r) => r.start < from);
          const next = stepInRow(s, 'a', from, 1, kind);
          const prev = stepInRow(s, 'a', from, -1, kind);
          if (runs.length === 0) { expect(next).toBeNull(); expect(prev).toBeNull(); continue; }
          expect(next, `${kind} next ${from} in ${row}`).toEqual({ ...(nextModel ?? runs[0]), wrapped: !nextModel });
          expect(prev, `${kind} prev ${from} in ${row}`).toEqual({ ...(prevModel ?? runs[runs.length - 1]), wrapped: !prevModel });
        }
      }
    }
  });
});
