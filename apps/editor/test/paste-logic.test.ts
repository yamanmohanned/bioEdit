import { describe, expect, it } from 'vitest';
import { describeBlock, parsePaste } from '../src/paste-logic';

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
    for (const bad of ['', '  \n \n', '>name\nACGT', 'name\tACGT', 'AC\n\nGT']) {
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

describe('describeBlock', () => {
  it('names the size', () => {
    expect(describeBlock(['AC', 'GT', 'TT'])).toBe('3 rows × 2 columns');
    expect(describeBlock(['A'])).toBe('1 row × 1 column');
    expect(describeBlock(['AC', 'G'])).toBe('2 rows × up to 2 columns');
  });
});
