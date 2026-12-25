/**
 * Editing a read without inventing quality. The oracle (oracle/fastq_edit_oracle.py) applies 400 random lists of edits with
 * Biopython's SeqRecord slicing and addition, which keep quality aligned to its base; the rest are hand-worked cases of the rules.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  FastqEditError, applyOp, applyOps, cellsOf, correspondenceProblems, countEdits, describeOps, toRead, unknownPositions,
  type FastqEditOp,
} from '../src/index';

interface OCase { sequence: string; quality: number[]; ops: FastqEditOp[]; final: string; finalQuality: number[]; sources: (number | null)[]; fastq?: string }
const oracle = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'oracle', 'fastq_edit_oracle.json'), 'utf8')) as { cases: OCase[] };

const read = { sequence: 'ACGTACGT', quality: [40, 30, 20, 10, 11, 21, 31, 41] };
const q = (cells: ReturnType<typeof cellsOf>) => cells.map((c) => c.quality);

describe('the rules, worked by hand', () => {
  it('a substitution keeps the other qualities and makes its own unknown; the measured value is kept aside', () => {
    const c = applyOps(read, [{ kind: 'substitute', at: 2, base: 'T' }]);
    expect(c.map((x) => x.base).join('')).toBe('ACTTACGT');
    expect(q(c)).toEqual([40, 30, null, 10, 11, 21, 31, 41]);
    expect(c[2]).toMatchObject({ change: 'substituted', source: 2, measuredBase: 'G', measuredQuality: 20 });
  });

  it('putting the measured base back brings the measured quality back; another base does not', () => {
    const sub = applyOps(read, [{ kind: 'substitute', at: 2, base: 'T' }, { kind: 'substitute', at: 2, base: 'A' }]);
    expect(q(sub)[2]).toBeNull();
    expect(sub[2]).toMatchObject({ base: 'A', change: 'substituted', measuredBase: 'G', measuredQuality: 20 });
    const back = applyOps(read, [{ kind: 'substitute', at: 2, base: 'T' }, { kind: 'substitute', at: 2, base: 'G' }]);
    expect(back).toEqual(cellsOf(read));
    // the same through the case of the letter
    expect(applyOps({ sequence: 'acgt', quality: [1, 2, 3, 4] }, [{ kind: 'substitute', at: 0, base: 'T' }, { kind: 'substitute', at: 0, base: 'A' }]).map((x) => x.base)).toEqual(['a', 'c', 'g', 't']);
  });

  it('an insertion has unknown quality and moves nothing else; a deletion takes its qualities with it', () => {
    const ins = applyOps(read, [{ kind: 'insert', at: 3, bases: 'NN' }]);
    expect(ins.map((x) => x.base).join('')).toBe('ACGNNTACGT');
    expect(q(ins)).toEqual([40, 30, 20, null, null, 10, 11, 21, 31, 41]);
    expect(ins.map((x) => x.source)).toEqual([0, 1, 2, null, null, 3, 4, 5, 6, 7]);
    const del = applyOps(read, [{ kind: 'delete', at: 1, count: 3 }]);
    expect(del.map((x) => x.base).join('')).toBe('AACGT');
    expect(q(del)).toEqual([40, 11, 21, 31, 41]);
    // an insertion at either end
    expect(applyOps(read, [{ kind: 'insert', at: 0, bases: 'G' }])[0]).toMatchObject({ base: 'G', quality: null });
    expect(applyOps(read, [{ kind: 'insert', at: 8, bases: 'G' }])[8]).toMatchObject({ base: 'G', quality: null, source: null });
  });

  it('trimming cuts bases and qualities together at either end, and counts what was removed', () => {
    const c = applyOps(read, [{ kind: 'trim5', count: 2 }, { kind: 'trim3', count: 3 }]);
    expect(c.map((x) => x.base).join('')).toBe('GTA');
    expect(q(c)).toEqual([20, 10, 11]);
    expect(countEdits(c, 8)).toEqual({ length: 3, originalLength: 8, substituted: 0, inserted: 0, removed: 5, unknownQuality: 0 });
    const mixed = applyOps(read, [{ kind: 'substitute', at: 0, base: 'C' }, { kind: 'insert', at: 4, bases: 'T' }, { kind: 'trim3', count: 1 }]);
    expect(countEdits(mixed, 8)).toEqual({ length: 8, originalLength: 8, substituted: 1, inserted: 1, removed: 1, unknownQuality: 2 });
    expect(unknownPositions(mixed)).toEqual([1, 5]);
  });

  it('writing a read with an unknown quality is refused, naming how many and where; a declared quality fills them and says how many', () => {
    const c = applyOps(read, [{ kind: 'substitute', at: 0, base: 'C' }, { kind: 'insert', at: 4, bases: 'TT' }]);
    expect(() => toRead(c, null)).toThrow(/3 bases have no measured quality \(first at position 1\)/);
    const w = toRead(c, 2);
    expect(w).toMatchObject({ sequence: 'CCGTTTACGT', filled: 3 });
    expect(w.quality).toEqual([2, 30, 20, 10, 2, 2, 11, 21, 31, 41]);
    expect(() => toRead(c, 94)).toThrow(/0 to 93/);
    expect(() => toRead(c, 1.5)).toThrow(/whole number/);
    // a read with every quality measured is written as it is, and nothing is filled
    expect(toRead(applyOps(read, [{ kind: 'delete', at: 0, count: 1 }]), null).filled).toBe(0);
  });

  it('refuses what cannot be applied, naming the operation, and never leaves an empty read', () => {
    const bad: [FastqEditOp[], RegExp][] = [
      [[{ kind: 'substitute', at: 8, base: 'A' }], /position 9 is outside the read \(it has 8 bases\)/],
      [[{ kind: 'substitute', at: 0, base: 'A' }], /already A/],
      [[{ kind: 'substitute', at: 0, base: 'a' }], /"a" is not a base.*capital/],
      [[{ kind: 'substitute', at: 0, base: 'U' }], /"U" is not a base/],
      [[{ kind: 'substitute', at: 0, base: 'CC' }], /one base/],
      [[{ kind: 'insert', at: 9, bases: 'A' }], /outside the read/],
      [[{ kind: 'insert', at: 0, bases: '' }], /No bases/],
      [[{ kind: 'insert', at: 0, bases: 'A-' }], /"-" is not a base/],
      [[{ kind: 'delete', at: 6, count: 3 }], /positions 7–9 are outside/],
      [[{ kind: 'delete', at: 0, count: 8 }], /empty read/],
      [[{ kind: 'trim5', count: 8 }], /empty read/],
      [[{ kind: 'trim3', count: 0 }], /cannot be cut/],
      [[{ kind: 'trim3', count: 9 }], /cannot be cut/],
      [[{ kind: 'delete', at: 0, count: 1.5 }], /outside the read/],
    ];
    for (const [ops, re] of bad) expect(() => applyOps(read, ops), JSON.stringify(ops)).toThrow(re);
    try { applyOps(read, [{ kind: 'delete', at: 0, count: 1 }, { kind: 'substitute', at: 99, base: 'A' }]); } catch (e) { expect((e as FastqEditError).opIndex).toBe(1); }
    expect(() => cellsOf({ sequence: 'AC', quality: [1] })).toThrow(/different number/);
    // applyOp never changes the cells it was given
    const cells = cellsOf(read);
    applyOp(cells, { kind: 'delete', at: 0, count: 2 });
    expect(cells).toEqual(cellsOf(read));
  });

  it('describes every operation for the report with the quality as measured or unknown', () => {
    const rows = describeOps(read, [{ kind: 'substitute', at: 2, base: 'T' }, { kind: 'insert', at: 0, bases: 'N' }, { kind: 'delete', at: 4, count: 2 }, { kind: 'trim3', count: 1 }]);
    expect(rows).toEqual([
      { op: 1, kind: 'substitute', position: 3, length: 1, before: 'G', after: 'T', qualityBefore: '20', qualityAfter: 'unknown' },
      { op: 2, kind: 'insert', position: 1, length: 1, before: '', after: 'N', qualityBefore: '', qualityAfter: 'unknown' },
      { op: 3, kind: 'delete', position: 5, length: 2, before: 'TA', qualityBefore: '10,11', after: '', qualityAfter: '' },
      { op: 4, kind: 'trim3', position: 7, length: 1, before: 'T', qualityBefore: '41', after: '', qualityAfter: '' },
    ]);
  });
});

describe('against Biopython', () => {
  it('gives the same bases and the same quality (or unknown) for 400 random lists of edits, and the same FASTQ text where nothing is unknown', () => {
    let ops = 0, withFastq = 0;
    for (const c of oracle.cases) {
      const cells = applyOps({ sequence: c.sequence, quality: c.quality }, c.ops);
      expect(cells.map((x) => x.base).join('')).toBe(c.final);
      expect(cells.map((x) => (x.quality === null ? -1 : x.quality))).toEqual(c.finalQuality);
      expect(cells.map((x) => x.source)).toEqual(c.sources);
      expect(correspondenceProblems({ sequence: c.sequence, quality: c.quality }, cells, null)).toEqual([]);
      ops += c.ops.length;
      if (c.fastq) {
        const w = toRead(cells, null);
        const text = `@r\n${w.sequence}\n+\n${w.quality.map((v) => String.fromCharCode(v + 33)).join('')}\n`;
        expect(text).toBe(c.fastq);
        withFastq++;
      }
    }
    expect(ops).toBeGreaterThan(1500);
    expect(withFastq).toBeGreaterThan(40);
  });

  it('the correspondence check finds a quality that moved, a made-up quality and a written read that differs', () => {
    const cells = applyOps(read, [{ kind: 'delete', at: 0, count: 1 }, { kind: 'insert', at: 2, bases: 'N' }]);
    expect(correspondenceProblems(read, cells, null)).toEqual([]);
    const moved = cells.map((x) => ({ ...x }));
    (moved[0] as { quality: number | null }).quality = 99;
    expect(correspondenceProblems(read, moved, null).join(' ')).toMatch(/Base 1 has quality 99 but was measured 30/);
    const made = cells.map((x) => ({ ...x }));
    (made[2] as { quality: number | null }).quality = 30;
    expect(correspondenceProblems(read, made, null).join(' ')).toMatch(/inserted and has a quality/);
    const w = toRead(cells, 5);
    expect(correspondenceProblems(read, cells, w)).toEqual([]);
    expect(correspondenceProblems(read, cells, { sequence: w.sequence, quality: w.quality.map((v, i) => (i === 0 ? v + 1 : v)) }).join(' ')).toMatch(/Written quality 1 differs/);
    const reordered = [cells[1] as (typeof cells)[number], cells[0] as (typeof cells)[number]];
    expect(correspondenceProblems(read, reordered, null).join(' ')).toMatch(/out of order/);
  });
});
