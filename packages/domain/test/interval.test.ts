/**
 * mapInterval carries a feature's first and last symbol through committed sequence edits. Checked against a model that tracks
 * the identity of every symbol (not the code under test): an interval is unplaceable exactly when one of its end symbols is gone.
 */
import { describe, expect, it } from 'vitest';
import { invertSeqEdits, mapInterval, type RevisionNode, type SeqEdit } from '../src/index';

const node = (edits: SeqEdit[]): RevisionNode => ({ seqEdits: edits } as unknown as RevisionNode);
const fwd = (...e: SeqEdit[][]) => e.map((x) => ({ node: node(x), dir: 'fwd' as const }));
const ed = (start: number, before: string, after: string): SeqEdit => ({ recordId: 'r', start, before, after });

describe('mapInterval (hand-checked)', () => {
  it('an interval is unchanged by edits after it and moved by edits before it', () => {
    expect(mapInterval(fwd([ed(20, 'ac', '')]), 'r', 5, 9)).toEqual({ first: 5, last: 9, status: 'unchanged' });
    expect(mapInterval(fwd([ed(0, 'ac', '')]), 'r', 5, 9)).toEqual({ first: 3, last: 7, status: 'moved' });
    expect(mapInterval(fwd([ed(5, '', 'ttt')]), 'r', 5, 9)).toEqual({ first: 8, last: 12, status: 'moved' }); // inserted exactly before the first symbol
    expect(mapInterval(fwd([ed(10, '', 'ttt')]), 'r', 5, 9)).toEqual({ first: 5, last: 9, status: 'unchanged' }); // inserted exactly after the last symbol
  });
  it('edits inside make it edited and keep both ends placed', () => {
    expect(mapInterval(fwd([ed(7, '', 'tt')]), 'r', 5, 9)).toEqual({ first: 5, last: 11, status: 'edited' });
    expect(mapInterval(fwd([ed(7, 'ab', '')]), 'r', 5, 9)).toEqual({ first: 5, last: 7, status: 'edited' });
    expect(mapInterval(fwd([ed(7, 'a', 'c')]), 'r', 5, 9)).toEqual({ first: 5, last: 9, status: 'edited' });
  });
  it('an end symbol removed or replaced by text of another length cannot be placed', () => {
    expect(mapInterval(fwd([ed(5, 'a', '')]), 'r', 5, 9)).toBeNull();
    expect(mapInterval(fwd([ed(9, 'a', 'cc')]), 'r', 5, 9)).toBeNull();
    expect(mapInterval(fwd([ed(3, 'abcd', '')]), 'r', 5, 9)).toBeNull(); // removal reaching into the first symbol
    expect(mapInterval(fwd([ed(8, 'abcd', '')]), 'r', 5, 9)).toBeNull(); // removal reaching into the last symbol
    expect(mapInterval(fwd([ed(0, 'a', 'cc')]), 'r', 5, 9)).toEqual({ first: 6, last: 10, status: 'moved' });
  });
  it('ignores edits of other records and undoes through inverted edits', () => {
    expect(mapInterval(fwd([{ recordId: 'other', start: 0, before: 'ab', after: '' }]), 'r', 5, 9)).toEqual({ first: 5, last: 9, status: 'unchanged' });
    const e = [ed(0, '', 'gg')];
    const out = mapInterval(fwd(e), 'r', 5, 9)!;
    const back = mapInterval([{ node: node(e), dir: 'back' as const }], 'r', out.first, out.last);
    expect(back).toEqual({ first: 5, last: 9, status: 'moved' });
    expect(invertSeqEdits(e)[0]).toMatchObject({ before: 'gg', after: '' });
  });
});

describe('mapInterval against an identity-tracking model', () => {
  const rnd = (seed: number) => { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; };
  for (let seed = 1; seed <= 12; seed++) {
    it(`random edits, seed ${seed}`, () => {
      const r = rnd(seed);
      const n = 60;
      // model: each symbol has an id; replaced-in-place symbols keep their id and set `changed`; foreign symbols have negative ids
      let model = Array.from({ length: n }, (_, i) => ({ id: i, changed: false }));
      let foreign = -1;
      let text = 'a'.repeat(n);
      const first = 10 + Math.floor(r() * 10), last = first + 5 + Math.floor(r() * 25);
      const steps: { node: RevisionNode; dir: 'fwd' }[] = [];
      let lostNow = false;
      for (let k = 0; k < 40; k++) {
        const kind = r();
        const at = Math.floor(r() * (text.length + 1));
        let e: SeqEdit;
        if (kind < 0.35) e = ed(at, '', 'g'.repeat(1 + Math.floor(r() * 3)));
        else {
          const len = Math.min(1 + Math.floor(r() * 3), text.length - at);
          if (len <= 0) continue;
          const after = kind < 0.7 ? '' : r() < 0.5 ? 'c'.repeat(len) : 'c'.repeat(len + 1);
          e = ed(at, text.slice(at, at + len), after);
        }
        // model update
        const removed = model.slice(e.start, e.start + e.before.length);
        if (e.before.length > 0 && e.after.length === e.before.length) {
          model = [...model.slice(0, e.start), ...removed.map((m) => ({ ...m, changed: true })), ...model.slice(e.start + e.before.length)];
        } else {
          model = [...model.slice(0, e.start), ...Array.from({ length: e.after.length }, () => ({ id: foreign--, changed: false })), ...model.slice(e.start + e.before.length)];
        }
        text = text.slice(0, e.start) + e.after + text.slice(e.start + e.before.length);
        steps.push({ node: node([e]), dir: 'fwd' });
        // expected
        const pa = model.findIndex((m) => m.id === first), pb = model.findIndex((m) => m.id === last);
        const got = mapInterval(steps, 'r', first, last);
        if (pa < 0 || pb < 0) { expect(got, `step ${k} end symbol gone`).toBeNull(); lostNow = true; break; }
        const inside = model.slice(pa, pb + 1);
        const touched = inside.some((m) => m.changed || m.id < 0) || inside.length !== last - first + 1;
        expect(got, `step ${k}`).toEqual({ first: pa, last: pb, status: touched ? 'edited' : pa === first ? 'unchanged' : 'moved' });
      }
      expect(lostNow || steps.length > 10).toBe(true);
    });
  }
});
