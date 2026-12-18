import { describe, expect, it } from 'vitest';
import { parseGoto, recordsNamed } from '../src/goto-logic';

const ok = (raw: string, coord: 'alignment' | 'sequence' | 'record' = 'alignment') => { const r = parseGoto(raw, coord); return r.ok ? r.target : r; };

describe('parseGoto', () => {
  it('reads a position, with a thousands separator', () => {
    expect(ok('250')).toEqual({ kind: 'point', n: 250 });
    expect(ok(' 1,200 ')).toEqual({ kind: 'point', n: 1200 });
    expect(ok('1 200')).toEqual({ kind: 'point', n: 1200 });
  });
  it('reads a range written with -, an en dash or ..', () => {
    for (const r of ['100-250', '100 - 250', '100–250', '100..250', '1,000..2,500']) expect(parseGoto(r, 'alignment').ok, r).toBe(true);
    expect(ok('100-250')).toEqual({ kind: 'range', from: 100, to: 250 });
    expect(ok('1,000..2,500')).toEqual({ kind: 'range', from: 1000, to: 2500 });
    expect(ok('7-7')).toEqual({ kind: 'range', from: 7, to: 7 });
  });
  it('reads a move from the selected cell, in columns or rows only', () => {
    expect(ok('+100')).toEqual({ kind: 'relative', by: 100 });
    expect(ok('-20')).toEqual({ kind: 'relative', by: -20 });
    expect(ok('+5', 'record')).toEqual({ kind: 'relative', by: 5 });
    expect(parseGoto('+5', 'sequence')).toMatchObject({ ok: false, message: expect.stringContaining('columns or rows') });
  });
  it('refuses, with a reason and a next step, what is not a position', () => {
    for (const bad of ['', '  ', '0', '12x', 'abc', '-0', '+0', '250-100', '0-5', '1.5']) {
      const r = parseGoto(bad, 'alignment');
      expect(r.ok, JSON.stringify(bad)).toBe(false);
      if (!r.ok) { expect(r.message.length).toBeGreaterThan(5); expect(r.action.length).toBeGreaterThan(5); }
    }
    expect(parseGoto('250-100', 'alignment')).toMatchObject({ message: expect.stringContaining('backwards'), action: 'Write it as 100-250.' });
  });
  it('in record mode a name is accepted and a range is not', () => {
    expect(ok('Sample_12', 'record')).toEqual({ kind: 'name', text: 'Sample_12' });
    expect(ok('3', 'record')).toEqual({ kind: 'point', n: 3 });
    expect(parseGoto('3-5', 'record')).toMatchObject({ ok: false });
  });
});

describe('recordsNamed', () => {
  const recs = [{ id: 'a', header: 'Sample_1 first' }, { id: 'b', header: 'Sample_12 second' }, { id: 'c', header: 'Control' }];
  it('prefers a whole name, then any part, in any case', () => {
    expect(recordsNamed(recs, 'control').map((r) => r.id)).toEqual(['c']);
    expect(recordsNamed(recs, 'SAMPLE_1').map((r) => r.id)).toEqual(['a', 'b']);
    expect(recordsNamed(recs, 'Sample_1 first').map((r) => r.id)).toEqual(['a']);
    expect(recordsNamed(recs, 'zzz')).toEqual([]);
    expect(recordsNamed(recs, '  ')).toEqual([]);
  });
});
