/**
 * What became of each base call of a trace in a case. The rules for which call a base descends from are those of the quality of a
 * read, so the same 400 random edit lists that the FASTQ viewer is checked with against Biopython (`oracle/fastq_edit_oracle.py`)
 * are made here as real case operations and the answers are compared with the viewer's own cells: the call each base descends
 * from, which bases the viewer calls substituted or inserted, and how many calls are gone. The rest are worked by hand.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  History, NO_SOURCE, applyOps, baseChanges, followBases, makeState, planOperation, trackSources, ungap,
  type BaseEditStep, type FastqEditOp, type Operation, type SeqEdit,
} from '../src/index';

interface OCase { sequence: string; quality: number[]; ops: FastqEditOp[]; final: string; finalQuality: number[]; sources: (number | null)[] }
const oracle = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'oracle', 'fastq_edit_oracle.json'), 'utf8')) as { cases: OCase[] };

const edit = (start: number, before: string, after: string): SeqEdit => ({ recordId: 'r1', start, before, after });
const step = (n: number, ...edits: SeqEdit[]): BaseEditStep => ({ step: n, edits });
const ROOT = 'ACGTACGT';
const run = (current: string, steps: BaseEditStep[], root = ROOT) => baseChanges(current, root, followBases(root.length, steps));

describe('base calls changed in a case, worked by hand', () => {
  it('without edits nothing differs from the calls of the base caller', () => {
    expect(run(ROOT, [])).toEqual([]);
    const p = followBases(8, []);
    expect(Array.from(p.sources)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(Array.from(p.touched)).toEqual(Array(8).fill(-1));
    expect(p.deleted).toEqual([]);
  });
  it('a substitution is a change of that one base, with the call it replaced and the revision that made it', () => {
    expect(run('ACTTACGT', [step(3, edit(2, 'G', 'T'))])).toEqual([{ kind: 'changed', position: 2, source: 2, was: 'G', now: 'T', step: 3 }]);
  });
  it('a base changed twice is reported once, with the last change; changed back to the call, it is not reported at all', () => {
    expect(run('ACATACGT', [step(1, edit(2, 'G', 'T')), step(2, edit(2, 'T', 'A'))])).toEqual([{ kind: 'changed', position: 2, source: 2, was: 'G', now: 'A', step: 2 }]);
    expect(run('ACGTACGT', [step(1, edit(2, 'G', 'T')), step(2, edit(2, 'T', 'G'))])).toEqual([]);
    // the same through the case of the letter
    expect(run('acgtacgt', [step(1, edit(0, 'ACGTACGT', 'acgtacgt'))])).toEqual([]);
  });
  it('an insertion is reported with no call; the bases after it keep their own calls', () => {
    const steps = [step(1, edit(3, '', 'NN'))];
    expect(run('ACGNNTACGT', steps)).toEqual([
      { kind: 'inserted', position: 3, source: null, was: null, now: 'N', step: 1 },
      { kind: 'inserted', position: 4, source: null, was: null, now: 'N', step: 1 },
    ]);
    expect(Array.from(followBases(8, steps).sources)).toEqual([0, 1, 2, NO_SOURCE, NO_SOURCE, 3, 4, 5, 6, 7]);
  });
  it('a deletion is reported as the calls that are gone, at the place they were, with the revision that took them out', () => {
    expect(run('AACGT', [step(4, edit(1, 'CGT', ''))])).toEqual([
      { kind: 'deleted', position: 1, source: 1, was: 'C', now: null, step: 4 },
      { kind: 'deleted', position: 1, source: 2, was: 'G', now: null, step: 4 },
      { kind: 'deleted', position: 1, source: 3, was: 'T', now: null, step: 4 },
    ]);
    // the end of the text
    expect(run('ACGTAC', [step(1, edit(6, 'GT', ''))]).map((c) => [c.kind, c.position, c.source])).toEqual([['deleted', 6, 6], ['deleted', 6, 7]]);
  });
  it('an edit that writes a block keeps the revision of the bases it leaves as they are', () => {
    // revision 1 changes base 1 to T; revision 2 writes TTG over bases 1..3 (CGT -> TTG... only where the letters differ are bases touched)
    const steps = [step(1, edit(1, 'C', 'T')), step(2, edit(1, 'TGT', 'TAT'))];
    expect(run('ATATACGT', steps)).toEqual([
      { kind: 'changed', position: 1, source: 1, was: 'C', now: 'T', step: 1 },
      { kind: 'changed', position: 2, source: 2, was: 'G', now: 'A', step: 2 },
    ]);
    expect(Array.from(followBases(8, steps).touched)).toEqual([-1, 1, 2, -1, -1, -1, -1, -1]);
  });
  it('calls deleted by different revisions are listed in the order of the calls, each with the revision that took it out', () => {
    // revision 1 takes out call 6 (G), revision 2 takes out call 1 (C): the later revision names the earlier call
    const steps = [step(1, edit(6, 'G', '')), step(2, edit(1, 'C', ''))];
    const out = run('AGTACT', steps);
    expect(out.map((c) => [c.kind, c.position, c.source, c.was, c.step])).toEqual([['deleted', 1, 1, 'C', 2], ['deleted', 5, 6, 'G', 1]]);
  });
  it('inserting the base that was deleted gives a new base, not the call back', () => {
    expect(run('ACGTACGT', [step(1, edit(2, 'G', '')), step(2, edit(2, '', 'G'))]).map((c) => [c.kind, c.position, c.source, c.step])).toEqual([['inserted', 2, null, 2], ['deleted', 3, 2, 1]]);
  });
  it('text replaced by text of the same length changes each base that differs; one that stays what it was is not a change', () => {
    expect(run('ACTTTCGT', [step(1, edit(2, 'GTA', 'TTT'))]).map((c) => [c.position, c.was, c.now])).toEqual([[2, 'G', 'T'], [4, 'A', 'T']]);
  });
  it('text replaced by text of another length deletes the old bases and inserts the new ones: which became which would be a guess', () => {
    expect(run('ACTCGT', [step(1, edit(2, 'GTA', 'T'))]).map((c) => [c.kind, c.position, c.source])).toEqual([['inserted', 2, null], ['deleted', 3, 2], ['deleted', 3, 3], ['deleted', 3, 4]]);
  });
  it('edits are applied one after the other, each on the text the one before left', () => {
    const steps = [step(1, edit(0, 'AC', '')), step(2, edit(0, 'G', 'T'))];
    expect(run('TTACGT', steps).map((c) => [c.kind, c.position, c.source, c.was, c.now, c.step])).toEqual([
      ['deleted', 0, 0, 'A', null, 1], ['deleted', 0, 1, 'C', null, 1], ['changed', 0, 2, 'G', 'T', 2],
    ]);
  });
  it('refuses edits that do not fit the text and a text that the edits do not lead to', () => {
    expect(() => followBases(8, [step(1, edit(7, 'TT', ''))])).toThrow(/outside the sequence/);
    expect(() => followBases(8, [step(1, edit(-1, 'T', ''))])).toThrow(/outside the sequence/);
    expect(() => baseChanges('ACG', ROOT, followBases(8, []))).toThrow(/do not lead to this sequence/);
  });
});

/** The case operation that does what a viewer operation does, on a read of `len` bases. */
function operationFor(op: FastqEditOp, len: number): Operation {
  switch (op.kind) {
    case 'substitute': return { kind: 'overwrite', recordId: 'r1', start: op.at, text: op.base };
    case 'insert': return { kind: 'insertSymbols', recordId: 'r1', at: op.at, text: op.bases };
    case 'delete': return { kind: 'deleteSymbols', recordId: 'r1', start: op.at, end: op.at + op.count };
    case 'trim5': return { kind: 'deleteSymbols', recordId: 'r1', start: 0, end: op.count };
    case 'trim3': return { kind: 'deleteSymbols', recordId: 'r1', start: len - op.count, end: len };
  }
}

/** A plain model with one object per base and splice, written apart from `followBases`, for the step that last wrote each base. */
function model(rootLength: number, steps: readonly BaseEditStep[]): { src: number; step: number }[] {
  const bases = Array.from({ length: rootLength }, (_, i) => ({ src: i, step: -1 }));
  for (const s of steps) {
    for (const e of s.edits) {
      if (e.before.length === e.after.length) {
        for (let k = 0; k < e.before.length; k++) if (e.before[k] !== e.after[k]) (bases[e.start + k] as { step: number }).step = s.step;
      } else {
        bases.splice(e.start, e.before.length, ...Array.from(e.after, () => ({ src: NO_SOURCE, step: s.step })));
      }
    }
  }
  return bases;
}

describe('the same edits as case operations give what the FASTQ viewer gives', () => {
  it('400 random edit lists: the call of each base, substituted and inserted bases, deleted calls, and the revision of each change', () => {
    let compared = 0, changed = 0, inserted = 0, deleted = 0;
    oracle.cases.forEach((c, n) => {
      const h = new History('v0', makeState('dna', false, [{ id: 'r1', header: 'read', row: c.sequence }]), 't');
      let len = c.sequence.length;
      c.ops.forEach((op, i) => {
        h.commit(planOperation(h.state, operationFor(op, len)), { id: `v${i + 1}`, author: 'human', createdAt: 't' });
        len = ungap((h.state.records[0] as { row: string }).row).length;
      });
      const chain = h.chain(h.head);
      const steps: BaseEditStep[] = chain.map((node, k) => ({ step: k, edits: node.seqEdits.filter((e) => e.recordId === 'r1') }));
      const current = ungap((h.stateAt(h.head).records[0] as { row: string }).row);
      expect(current, `text ${n}`).toBe(c.final);
      const prov = followBases(c.sequence.length, steps);
      // the call each base descends from: the viewer's own source, and `trackSources` of the quality code
      expect(Array.from(prov.sources).map((s) => (s === NO_SOURCE ? null : s)), `sources ${n}`).toEqual(c.sources);
      expect(Array.from(prov.sources), `track ${n}`).toEqual(Array.from(trackSources(c.sequence.length, steps.flatMap((s) => s.edits))));
      const cells = applyOps({ sequence: c.sequence, quality: c.quality }, c.ops);
      const list = baseChanges(current, c.sequence, prov);
      const viewerChanged = cells.flatMap((x, i) => (x.change === 'substituted' ? [i] : []));
      const viewerInserted = cells.flatMap((x, i) => (x.change === 'inserted' ? [i] : []));
      expect(list.filter((x) => x.kind === 'changed').map((x) => x.position), `changed ${n}`).toEqual(viewerChanged);
      expect(list.filter((x) => x.kind === 'inserted').map((x) => x.position), `inserted ${n}`).toEqual(viewerInserted);
      // calls gone = calls of the read minus the bases that still descend from one
      expect(prov.deleted.length, `deleted ${n}`).toBe(c.sequence.length - cells.filter((x) => x.source !== null).length);
      for (const x of list.filter((y) => y.kind === 'changed')) expect(x.was, `was ${n}`).toBe((cells[x.position] as { measuredBase: string | null }).measuredBase);
      // the revision of each change, against a plain model
      const m = model(c.sequence.length, steps);
      expect(m.map((b) => b.src), `model sources ${n}`).toEqual(Array.from(prov.sources));
      expect(m.map((b) => b.step), `model steps ${n}`).toEqual(Array.from(prov.touched));
      for (const x of list) if (x.kind !== 'deleted') expect(x.step).toBe((m[x.position] as { step: number }).step);
      compared += current.length; changed += viewerChanged.length; inserted += viewerInserted.length; deleted += prov.deleted.length;
    });
    expect(compared).toBeGreaterThan(8000);
    expect(changed).toBeGreaterThan(200);
    expect(inserted).toBeGreaterThan(100);
    expect(deleted).toBeGreaterThan(100);
  });
});
