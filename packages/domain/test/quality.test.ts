/**
 * Quality that follows the edits of a case. The same 400 random edit lists that the FASTQ viewer is checked with against Biopython
 * (`oracle/fastq_edit_oracle.py`) are made here as real case operations (overwrite, insert, delete) in a revision history, and the
 * quality worked out by walking the history must equal the quality Biopython keeps for each base. The rest are worked by hand.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  History, NO_SOURCE, applyOps, makeState, planOperation, qualityTrack, summariseQuality, trackSources, ungap,
  type FastqEditOp, type Operation, type SeqEdit,
} from '../src/index';

interface OCase { sequence: string; quality: number[]; ops: FastqEditOp[]; final: string; finalQuality: number[]; sources: number[] }
const oracle = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'oracle', 'fastq_edit_oracle.json'), 'utf8')) as { cases: OCase[] };

const edit = (start: number, before: string, after: string): SeqEdit => ({ recordId: 'r1', start, before, after });
const root = { sequence: 'ACGTACGT', quality: [40, 30, 20, 10, 11, 21, 31, 41] };
const track = (seq: string, edits: SeqEdit[]) => qualityTrack(seq, root, trackSources(root.sequence.length, edits));

describe('quality followed through sequence edits, worked by hand', () => {
  it('without edits every base has its measured quality', () => {
    expect(track(root.sequence, [])).toEqual(root.quality);
  });
  it('a substitution makes its own quality unknown and leaves the others', () => {
    expect(track('ACTTACGT', [edit(2, 'G', 'T')])).toEqual([40, 30, null, 10, 11, 21, 31, 41]);
  });
  it('the measured base put back brings the measured quality back; another base does not', () => {
    expect(track('ACGTACGT', [edit(2, 'G', 'T'), edit(2, 'T', 'G')])).toEqual(root.quality);
    expect(track('ACATACGT', [edit(2, 'G', 'T'), edit(2, 'T', 'A')])).toEqual([40, 30, null, 10, 11, 21, 31, 41]);
    // the same through the case of the letter
    expect(track('acgtacgt', [edit(0, 'ACGTACGT', 'acgtacgt')])).toEqual(root.quality);
  });
  it('an insertion has unknown quality and moves nothing else; a deletion takes its quality with it', () => {
    expect(track('ACGNNTACGT', [edit(3, '', 'NN')])).toEqual([40, 30, 20, null, null, 10, 11, 21, 31, 41]);
    expect(track('AACGT', [edit(1, 'CGT', '')])).toEqual([40, 11, 21, 31, 41]);
  });
  it('an insertion of the base that was deleted does not bring its quality back: it is a new base', () => {
    expect(track('ACGTACGT', [edit(2, 'G', ''), edit(2, '', 'G')])).toEqual([40, 30, null, 10, 11, 21, 31, 41]);
  });
  it('text replaced by text of the same length is a substitution of each base: a base that stays what it was keeps its quality', () => {
    expect(track('ACTTTCGT', [edit(2, 'GTA', 'TTT')])).toEqual([40, 30, null, 10, null, 21, 31, 41]);
  });
  it('text replaced by text of another length has unknown quality and the old bases are gone: which became which is a guess', () => {
    expect(track('ACTTTTCGT', [edit(2, 'GTA', 'TTTT')])).toEqual([40, 30, null, null, null, null, 21, 31, 41]);
    expect(track('ACTCGT', [edit(2, 'GTA', 'T')])).toEqual([40, 30, null, 21, 31, 41]);
  });
  it('edits are applied one after the other, each on the sequence the one before left', () => {
    // delete the first two bases, then substitute the new first base
    expect(track('GTACGT', [edit(0, 'AC', '')])).toEqual([20, 10, 11, 21, 31, 41]);
    expect(track('TTACGT', [edit(0, 'AC', ''), edit(0, 'G', 'T')])).toEqual([null, 10, 11, 21, 31, 41]);
  });
  it('refuses edits that do not fit the sequence, and a track that does not match it', () => {
    expect(() => trackSources(8, [edit(7, 'TT', '')])).toThrow(/outside the sequence/);
    expect(() => trackSources(8, [edit(-1, 'T', '')])).toThrow(/outside the sequence/);
    expect(() => qualityTrack('ACG', root, trackSources(8, []))).toThrow(/do not lead to this sequence/);
    expect(() => qualityTrack('ACGTACGT', { sequence: 'ACGTACGT', quality: [1] }, trackSources(8, []))).toThrow(/different length/);
  });
  it('summarises what is measured and what is not', () => {
    expect(summariseQuality([40, null, 20, null])).toEqual({ length: 4, measured: 2, unknown: 2, mean: 30, min: 20, max: 40 });
    expect(summariseQuality([null])).toEqual({ length: 1, measured: 0, unknown: 1, mean: null, min: null, max: null });
    expect(NO_SOURCE).toBe(-1);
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

function walk(h: History, id: string, rootSeq: string, rootQ: number[]): (number | null)[] {
  const edits = h.chain(id).flatMap((n) => n.seqEdits.filter((e) => e.recordId === 'r1'));
  return qualityTrack(ungap((h.stateAt(id).records[0] as { row: string }).row), { sequence: rootSeq, quality: rootQ }, trackSources(rootSeq.length, edits));
}

describe('the same edits as case operations give the quality Biopython keeps', () => {
  it('400 random edit lists, base by base, including the base that is put back', () => {
    let compared = 0, restored = 0;
    oracle.cases.forEach((c, n) => {
      const h = new History('v0', makeState('dna', false, [{ id: 'r1', header: 'read', row: c.sequence }]), 't');
      let len = c.sequence.length;
      c.ops.forEach((op, i) => {
        const plan = planOperation(h.state, operationFor(op, len));
        h.commit(plan, { id: `v${i + 1}`, author: 'human', createdAt: 't' });
        len = ungap((h.state.records[0] as { row: string }).row).length;
      });
      const head = h.head;
      const got = walk(h, head, c.sequence, c.quality);
      expect(got.map((q) => (q === null ? -1 : q)), `case ${n}`).toEqual(c.finalQuality);
      // the viewer's own model gives the same
      expect(applyOps({ sequence: c.sequence, quality: c.quality }, c.ops).map((x) => (x.quality === null ? -1 : x.quality)), `viewer ${n}`).toEqual(c.finalQuality);
      // undo to the start gives the measured quality back; every revision on the way gives what the viewer gives after that many edits
      expect(walk(h, 'v0', c.sequence, c.quality)).toEqual(c.quality);
      const k = Math.floor(c.ops.length / 2);
      expect(walk(h, (h.chain(head)[k] as { id: string }).id, c.sequence, c.quality), `halfway ${n}`).toEqual(applyOps({ sequence: c.sequence, quality: c.quality }, c.ops.slice(0, k)).map((x) => x.quality));
      compared += got.length;
      if (c.ops.some((o) => o.kind === 'substitute')) restored++;
    });
    expect(compared).toBeGreaterThan(8000);
    expect(restored).toBeGreaterThan(100);
  });
});
