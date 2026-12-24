/** The pure parts of saved runs (G2): the canonical text of a result, its digest, and the comparison of the rows a run read with the rows now. */
import { describe, expect, it } from 'vitest';
import type { AnalysisResult } from '@seqstudio/contracts';
import { canonicalJson, compareInputs, recordDigest, resultDigest } from '../src/analysis-runs.js';

const result = (over: Partial<AnalysisResult> = {}): AnalysisResult => ({
  task: 'composition', caseId: 'c1', revision: 'v1', inputDigest: 'a'.repeat(64), algorithm: 'symbol counts', parameters: { records: 2, b: true }, elapsedMs: 5,
  definition: 'counts', warnings: ['w'], table: { columns: ['n', 'len'], rows: [['one', 8], ['two', 4]], truncated: false }, blocks: [{ title: 't', text: 'x' }], ...over,
});

describe('canonical JSON', () => {
  it('puts the keys of every object in order and leaves out members that are not set', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: undefined, x: null }], c: 'é' } })).toBe('{"a":{"c":"é","d":[3,{"x":null,"z":1}]},"b":1}');
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
    expect(canonicalJson([undefined, 1])).toBe('[null,1]');
    expect(canonicalJson('a"b')).toBe('"a\\"b"');
  });
});

describe('result digest', () => {
  const base = resultDigest(result());
  it('is 64 hex digits and does not depend on the case, the revision, the time it took or the run it was kept as', () => {
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(resultDigest(result({ caseId: 'other', revision: 'v9', elapsedMs: 99_999, runId: 'r-1' }))).toBe(base);
    // the order in which an object's members were written does not matter
    expect(resultDigest(result({ parameters: { b: true, records: 2 } }))).toBe(base);
  });
  it('follows everything the result says: the task, the rows it read, the method, the settings, the definition, the warnings, the table, the blocks and the tree', () => {
    const changed: Partial<AnalysisResult>[] = [
      { task: 'identity' }, { inputDigest: 'b'.repeat(64) }, { algorithm: 'other' }, { parameters: { records: 3, b: true } }, { definition: 'counts.' }, { warnings: [] },
      { table: { columns: ['n', 'len'], rows: [['one', 8], ['two', 5]], truncated: false } }, { table: { columns: ['n', 'len'], rows: [['one', 8], ['two', 4]], truncated: true } },
      { table: null }, { blocks: [{ title: 't', text: 'y' }] }, { blocks: [] },
      { tree: { name: null, length: null, children: [], recordId: null, support: null } as unknown as AnalysisResult['tree'] },
    ];
    for (const c of changed) expect(resultDigest(result(c)), JSON.stringify(c).slice(0, 60)).not.toBe(base);
  });
});

describe('comparing the rows a run read with the rows now', () => {
  const d = (s: string) => recordDigest({ header: s, row: s });
  const was = [{ id: 'a', digest: d('a') }, { id: 'b', digest: d('b') }, { id: 'c', digest: d('c') }];
  it('says current for the same rows in the same order', () => {
    expect(compareInputs(was, was)).toEqual({ changed: [], removed: [], added: [], reordered: false, stale: false });
  });
  it('names the records that changed, were removed or were added, and a change of order', () => {
    expect(compareInputs(was, [was[0] as never, { id: 'b', digest: d('B') }, was[2] as never])).toMatchObject({ changed: ['b'], removed: [], added: [], reordered: false, stale: true });
    expect(compareInputs(was, [was[0] as never, was[2] as never])).toMatchObject({ changed: [], removed: ['b'], added: [], reordered: false, stale: true });
    expect(compareInputs(was, [...was, { id: 'z', digest: d('z') }])).toMatchObject({ changed: [], removed: [], added: ['z'], reordered: false, stale: true });
    expect(compareInputs(was, [was[2] as never, was[0] as never, was[1] as never])).toMatchObject({ changed: [], removed: [], added: [], reordered: true, stale: true });
  });
  it('a record digest covers the header and the row, and cannot be fooled by moving a character from one to the other', () => {
    expect(recordDigest({ header: 'ab', row: 'c' })).not.toBe(recordDigest({ header: 'a', row: 'bc' }));
    expect(recordDigest({ header: 'a', row: 'b' })).not.toBe(recordDigest({ header: 'a', row: 'B' }));
    expect(recordDigest({ header: 'a', row: 'b' })).toBe(recordDigest({ header: 'a', row: 'b' }));
  });
});
