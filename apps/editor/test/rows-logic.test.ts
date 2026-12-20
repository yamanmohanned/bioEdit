import { describe, expect, it } from 'vitest';
import { MAX_PINNED_ROWS, defaultSortKey, directionLabels, livePins, sortChoices, togglePin } from '../src/rows-logic';

const present = (...ids: string[]) => new Set(ids);

describe('pinned rows', () => {
  it('keeps the order they were pinned in and drops records that are gone', () => {
    expect(livePins(['r3', 'r1', 'rX', 'r2'], present('r1', 'r2', 'r3'))).toEqual(['r3', 'r1', 'r2']);
  });
  it('shows no duplicate and no more than the limit', () => {
    expect(livePins(['r1', 'r1', 'r2'], present('r1', 'r2'))).toEqual(['r1', 'r2']);
    const many = Array.from({ length: 10 }, (_, i) => `r${i}`);
    expect(livePins(many, new Set(many))).toHaveLength(MAX_PINNED_ROWS);
  });
  it('pins, unpins and refuses when full', () => {
    const all = present('r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7');
    expect(togglePin([], all, 'r1')).toEqual({ next: ['r1'], result: 'pinned' });
    expect(togglePin(['r1'], all, 'r1')).toEqual({ next: [], result: 'unpinned' });
    const six = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'];
    expect(togglePin(six, all, 'r7')).toEqual({ next: six, result: 'full' });
    expect(togglePin(six, all, 'r3').result).toBe('unpinned');
  });
  it('does not pin an unknown record and cleans out stale pins on the way', () => {
    expect(togglePin(['gone', 'r1'], present('r1'), 'nope')).toEqual({ next: ['r1'], result: 'unknown' });
    expect(togglePin(['gone'], present('r1'), 'r1')).toEqual({ next: ['r1'], result: 'pinned' });
  });
  it('a stale pin does not use up room', () => {
    const ids = Array.from({ length: 7 }, (_, i) => `r${i}`);
    const stale = ['x1', 'x2', 'x3', 'x4', 'x5', 'x6'];
    expect(togglePin(stale, new Set(ids), 'r0').result).toBe('pinned');
  });
});

describe('what the Sort dialog offers', () => {
  it('needs an alignment for gaps and identity, and a known alphabet for ambiguity codes', () => {
    const un = sortChoices({ aligned: false, alphabet: 'unknown', records: 3 });
    expect(un.filter((c) => c.unavailable).map((c) => c.key)).toEqual(['gaps', 'ambiguous', 'identity']);
    const al = sortChoices({ aligned: true, alphabet: 'dna', records: 3 });
    expect(al.every((c) => !c.unavailable)).toBe(true);
  });
  it('words the directions to fit the key', () => {
    expect(directionLabels('name')).toEqual({ asc: 'A to Z', desc: 'Z to A' });
    expect(directionLabels('file').asc).toBe('As in the file');
    expect(directionLabels('length').desc).toBe('Highest first');
  });
  it('starts on a key that can be used', () => {
    expect(defaultSortKey({ aligned: false, alphabet: 'dna', records: 3 })).toBe('name');
  });
});
