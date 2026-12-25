import { describe, expect, it } from 'vitest';
import { editForKey, planTraceEdit, traceCountsLine } from '../src/trace-case-logic';

describe('the edits of the base calls of a trace case', () => {
  it('changing a base is an overwrite of that one position and keeps it selected', () => {
    expect(planTraceEdit('r1', 'ACGT', 2, { kind: 'change', letter: 'T' })).toMatchObject({ operation: { kind: 'overwrite', recordId: 'r1', start: 2, text: 'T' }, selectAfter: 2, done: 'Base 3 changed from G to T.' });
  });
  it('changing a base to the letter it has is not an edit', () => {
    expect(planTraceEdit('r1', 'ACGT', 1, { kind: 'change', letter: 'C' })).toEqual({ problem: 'Base 2 is already C.' });
    expect(planTraceEdit('r1', 'acgt', 1, { kind: 'change', letter: 'C' })).toEqual({ problem: 'Base 2 is already C.' });
  });
  it('adding a base before or after the selected one, and selecting the new one', () => {
    expect(planTraceEdit('r1', 'ACGT', 1, { kind: 'insert', letter: 'N', where: 'before' })).toMatchObject({ operation: { kind: 'insertSymbols', at: 1, text: 'N' }, selectAfter: 1 });
    expect(planTraceEdit('r1', 'ACGT', 1, { kind: 'insert', letter: 'N', where: 'after' })).toMatchObject({ operation: { kind: 'insertSymbols', at: 2, text: 'N' }, selectAfter: 2 });
    expect(planTraceEdit('r1', 'ACGT', 3, { kind: 'insert', letter: 'A', where: 'after' })).toMatchObject({ operation: { at: 4 } });
  });
  it('deleting a base takes out exactly that base and selects its neighbour, never past the end', () => {
    expect(planTraceEdit('r1', 'ACGT', 1, { kind: 'delete' })).toMatchObject({ operation: { kind: 'deleteSymbols', start: 1, end: 2 }, selectAfter: 1 });
    expect(planTraceEdit('r1', 'ACGT', 3, { kind: 'delete' })).toMatchObject({ operation: { start: 3, end: 4 }, selectAfter: 2 });
  });
  it('refuses with a reason when nothing is selected, the selection is outside the text, or the last base would go', () => {
    expect(planTraceEdit('r1', 'ACGT', null, { kind: 'delete' })).toEqual({ problem: 'Select a base first.' });
    expect(planTraceEdit('r1', 'ACGT', 4, { kind: 'delete' })).toEqual({ problem: 'Select a base first.' });
    expect(planTraceEdit('r1', 'A', 0, { kind: 'delete' })).toMatchObject({ problem: expect.stringMatching(/at least one base/) });
  });
  it('maps keys: letters change, Delete and Backspace delete, anything with a modifier or any other key is left alone', () => {
    expect(editForKey({ key: 'g' })).toEqual({ kind: 'change', letter: 'G' });
    expect(editForKey({ key: 'N' })).toEqual({ kind: 'change', letter: 'N' });
    expect(editForKey({ key: 'Delete' })).toEqual({ kind: 'delete' });
    expect(editForKey({ key: 'Backspace' })).toEqual({ kind: 'delete' });
    expect(editForKey({ key: 'x' })).toBeNull();
    expect(editForKey({ key: 'ArrowRight' })).toBeNull();
    expect(editForKey({ key: 'a', ctrlKey: true })).toBeNull();
    expect(editForKey({ key: 'c', metaKey: true })).toBeNull();
  });
  it('says what became of the calls of the file', () => {
    expect(traceCountsLine({ unchanged: 12, changed: 0, inserted: 0, deleted: 0, callsInFile: 12 }, 12)).toBe('12 bases in the text, from 12 calls in the file: 12 bases as called.');
    expect(traceCountsLine({ unchanged: 8, changed: 1, inserted: 2, deleted: 1, callsInFile: 10 }, 11)).toBe('11 bases in the text, from 10 calls in the file: 8 bases as called, 1 changed, 2 added, 1 call deleted.');
  });
});
