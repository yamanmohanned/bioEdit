import { describe, expect, it } from 'vitest';
import { describeBlock, parseNames, parsePaste } from '../src/paste-logic';

describe('parsePaste', () => {
  it('reads one row or several, whatever the line endings, and ignores trailing empty lines', () => {
    expect(parsePaste('ACGT')).toEqual({ ok: true, rows: ['ACGT'], spacesRemoved: 0 });
    expect(parsePaste('AC\r\nGT\r\n\r\n')).toEqual({ ok: true, rows: ['AC', 'GT'], spacesRemoved: 0 });
    expect(parsePaste('AC\rGT')).toEqual({ ok: true, rows: ['AC', 'GT'], spacesRemoved: 0 });
  });
  it('drops spaces inside a row, keeps case and gaps, and counts what it dropped', () => {
    expect(parsePaste('acgt acgt  AC-G')).toEqual({ ok: true, rows: ['acgtacgtAC-G'], spacesRemoved: 3 });
  });
  it('refuses, with a reason and a next step, text that is not rows of symbols', () => {
    for (const bad of ['', '  \n \n', 'AC\n>name\nGT', '>name\n', '>a\nAC\n>b\n', 'name\tACGT', 'AC\n\nGT']) {
      const r = parsePaste(bad);
      expect(r.ok, JSON.stringify(bad)).toBe(false);
      if (!r.ok) { expect(r.message.length).toBeGreaterThan(10); expect(r.action.length).toBeGreaterThan(5); }
    }
    expect(parsePaste('AC\n\nGT')).toMatchObject({ ok: false, message: expect.stringContaining('Line 2') });
  });
  it('bounds the block', () => {
    expect(parsePaste('A\n'.repeat(1001))).toMatchObject({ ok: false });
    expect(parsePaste('A'.repeat(1_000_001))).toMatchObject({ ok: false });
    expect(parsePaste('A\n'.repeat(1000)).ok).toBe(true);
  });
});

describe('FASTA text on the clipboard', () => {
  it('gives the sequences as rows and keeps the names apart; wrapped lines and spaces are joined', () => {
    expect(parsePaste('>a one\nACGT AC\nGT\n\n>b\nTTTT\n')).toEqual({ ok: true, rows: ['ACGTACGT', 'TTTT'], spacesRemoved: 1, names: ['a one', 'b'] });
    expect(parsePaste('  \n>a\r\nAC\r\n')).toEqual({ ok: true, rows: ['AC'], spacesRemoved: 0, names: ['a'] });
  });
  it('refuses a record with no sequence and text with symbols before the first name', () => {
    expect(parsePaste('>a\n>b\nAC')).toMatchObject({ ok: false, message: expect.stringContaining('Record 1') });
    expect(parsePaste('>a\nAC\n>b\n')).toMatchObject({ ok: false, message: expect.stringContaining('Record 2') });
  });
  it('bounds the number of records', () => {
    expect(parsePaste('>x\nA\n'.repeat(1001))).toMatchObject({ ok: false });
    expect(parsePaste('>x\nA\n'.repeat(1000)).ok).toBe(true);
  });
});

describe('parseNames', () => {
  it('takes one name per line, skips blank lines, trims, and uses the first field before a tab', () => {
    expect(parseNames('  alpha \n\nbeta\r\ngamma\tACGT\n')).toEqual({ ok: true, names: ['alpha', 'beta', 'gamma'], notes: ['1 line has a tab; only the text before it was used as the name.'] });
  });
  it('takes the name lines of FASTA text and nothing else', () => {
    expect(parseNames('>a one\nACGT\n>b\nTT\n')).toEqual({ ok: true, names: ['a one', 'b'], notes: [] });
  });
  it('refuses nothing, an empty name and too many names', () => {
    expect(parseNames('')).toMatchObject({ ok: false });
    expect(parseNames('>a\nAC\n>\nGT\n')).toMatchObject({ ok: false, message: expect.stringContaining('Name 2') });
    expect(parseNames('\tAC')).toMatchObject({ ok: false, message: expect.stringContaining('Name 1') });
    expect(parseNames('n\n'.repeat(1001))).toMatchObject({ ok: false });
    expect(parseNames('n\n'.repeat(1000)).ok).toBe(true);
  });
});

describe('describeBlock', () => {
  it('names the size', () => {
    expect(describeBlock(['AC', 'GT', 'TT'])).toBe('3 rows × 2 columns');
    expect(describeBlock(['A'])).toBe('1 row × 1 column');
    expect(describeBlock(['AC', 'G'])).toBe('2 rows × up to 2 columns');
  });
});
