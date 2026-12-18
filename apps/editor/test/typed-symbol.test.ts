/** A01: a typed letter must not silently change the case of a lower-case region. */
import { describe, expect, it } from 'vitest';
import type { Readout } from '@seqstudio/contracts';
import { typedSymbol } from '../src/store';

const readout = (symbol: string | null, col = 4): Readout => ({ text: '', column: col, kind: symbol ? 'symbol' : 'gap', sequence: symbol ? 1 : null, symbol, recordId: 'r1', header: 'h', ambiguous: false });
const sel = { recordId: 'r1', col: 4 };

describe('typedSymbol', () => {
  it('keeps lower case over a lower-case symbol and upper case over an upper-case one', () => {
    expect(typedSymbol('a', readout('g'), sel)).toBe('a');
    expect(typedSymbol('A', readout('g'), sel)).toBe('a');
    expect(typedSymbol('a', readout('G'), sel)).toBe('A');
    expect(typedSymbol('a', readout('N'), sel)).toBe('A');
  });
  it('falls back to upper case for a gap, no readout, or a readout of another cell', () => {
    expect(typedSymbol('a', readout(null), sel)).toBe('A');
    expect(typedSymbol('a', null, sel)).toBe('A');
    expect(typedSymbol('a', readout('g', 9), sel)).toBe('A');
    expect(typedSymbol('a', readout('g'), null)).toBe('A');
  });
  it('leaves the gap and stop symbols alone', () => {
    expect(typedSymbol('-', readout('g'), sel)).toBe('-');
    expect(typedSymbol('*', readout('g'), sel)).toBe('*');
  });
});
