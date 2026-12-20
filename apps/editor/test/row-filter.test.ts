import { describe, expect, it } from 'vitest';
import { EMPTY_CRITERIA, NO_RANGE, applyFilter, criteriaProblem, isEmpty, nameTerms, neededMeasures, type FilterCriteria, type FilterRecord, type FilterValues } from '../src/row-filter';

const recs: FilterRecord[] = [
  { id: 'a', header: 'Sample-01 forward', symbols: 100 },
  { id: 'b', header: 'sample-02 REVERSE', symbols: 80 },
  { id: 'c', header: 'control', symbols: 60 },
  { id: 'd', header: 'sample-10 forward', symbols: 0 },
];
const values: FilterValues = {
  gapShare: new Map([['a', 0], ['b', 0.1], ['c', 0.5], ['d', 1]]),
  ambiguous: new Map([['a', 0], ['b', 3], ['c', 1], ['d', 0]]),
  identity: new Map<string, number | null>([['a', 1], ['b', 0.95], ['c', 0.5], ['d', null]]),
};
const crit = (p: Partial<FilterCriteria>): FilterCriteria => ({ ...EMPTY_CRITERIA, ...p });
const shownOf = (p: Partial<FilterCriteria>, v: FilterValues = values) => applyFilter(recs, v, crit(p)).shown;

describe('row filter', () => {
  it('matches names in any case, by several comma-separated names, or by none of them', () => {
    expect(shownOf({ name: { text: 'SAMPLE', mode: 'contains' } })).toEqual(['a', 'b', 'd']);
    expect(shownOf({ name: { text: 'reverse, control', mode: 'contains' } })).toEqual(['b', 'c']);
    expect(shownOf({ name: { text: 'forward', mode: 'excludes' } })).toEqual(['b', 'c']);
    expect(shownOf({ name: { text: ' , ', mode: 'contains' } })).toEqual(['a', 'b', 'c', 'd']);
    expect(nameTerms(' A , ,b ')).toEqual(['a', 'b']);
  });

  it('matches the name that is shown and the name in the file for names in other scripts', () => {
    const word = String.fromCodePoint(0x639, 0x64a, 0x646, 0x629); // a name in Arabic script, built from code points
    const arabic: FilterRecord[] = [{ id: 'x', header: `${word}-1`, symbols: 5 }, { id: 'y', header: 'plain', symbols: 5 }];
    const out = applyFilter(arabic, { gapShare: null, ambiguous: null, identity: null }, crit({ name: { text: word, mode: 'contains' } }));
    expect(out.shown).toEqual(['x']);
    const byAlias = applyFilter(arabic, { gapShare: null, ambiguous: null, identity: null }, crit({ name: { text: 'text', mode: 'contains' } }));
    expect(byAlias.shown).toEqual(['x']);
  });

  it('applies length, gaps, ambiguity and identity ranges, both ends inclusive', () => {
    expect(shownOf({ length: { min: 80, max: null } })).toEqual(['a', 'b']);
    expect(shownOf({ length: { min: 60, max: 80 } })).toEqual(['b', 'c']);
    expect(shownOf({ gapPercent: { min: null, max: 10 } })).toEqual(['a', 'b']);
    expect(shownOf({ gapPercent: { min: 50, max: 100 } })).toEqual(['c', 'd']);
    expect(shownOf({ ambiguous: { min: 1, max: 3 } })).toEqual(['b', 'c']);
    expect(shownOf({ identityPercent: { min: 95, max: null } })).toEqual(['a', 'b']);
  });

  it('needs every condition to hold', () => {
    expect(shownOf({ name: { text: 'sample', mode: 'contains' }, length: { min: 90, max: null } })).toEqual(['a']);
    expect(shownOf({ name: { text: 'control', mode: 'contains' }, length: { min: 90, max: null } })).toEqual([]);
  });

  it('counts the records that are left out only for want of a value', () => {
    const out = applyFilter(recs, values, crit({ identityPercent: { min: 0, max: 100 } }));
    expect(out.shown).toEqual(['a', 'b', 'c']);
    expect(out.hidden).toEqual(['d']);
    expect(out.noValue).toBe(1);
    // a record that fails another condition first is not counted as having no value
    expect(applyFilter(recs, values, crit({ length: { min: 1, max: null }, identityPercent: { min: 0, max: 100 } })).noValue).toBe(0);
  });

  it('says what cannot be applied to the case, and shows nothing then', () => {
    const none: FilterValues = { gapShare: null, ambiguous: null, identity: null };
    for (const [p, re] of [
      [{ gapPercent: { min: 0, max: 5 } }, /needs an alignment/], [{ ambiguous: { min: 1, max: null } }, /only known for DNA/], [{ identityPercent: { min: 90, max: null } }, /alignment and a reference/],
    ] as const) {
      const out = applyFilter(recs, none, crit(p));
      expect(out.unavailable).toMatch(re);
      expect(out.shown).toEqual([]);
    }
    expect(applyFilter(recs, none, crit({ length: { min: 1, max: null } })).unavailable).toBeNull();
  });

  it('checks the numbers typed', () => {
    expect(criteriaProblem(crit({ length: { min: 5, max: 3 } }))).toMatch(/lowest value is above the highest/);
    expect(criteriaProblem(crit({ gapPercent: { min: -1, max: null } }))).toMatch(/not negative/);
    expect(criteriaProblem(crit({ identityPercent: { min: null, max: 101 } }))).toMatch(/most that can be entered is 100/);
    expect(criteriaProblem(crit({ ambiguous: { min: Number.NaN, max: null } }))).toMatch(/not negative/);
    expect(criteriaProblem(crit({ length: { min: 0, max: 0 } }))).toBeNull();
    expect(isEmpty(EMPTY_CRITERIA)).toBe(true);
    expect(isEmpty(crit({ name: { text: ' ', mode: 'excludes' } }))).toBe(true);
    expect(isEmpty(crit({ length: { min: 0, max: null } }))).toBe(false);
    expect(neededMeasures(crit({ gapPercent: { min: 0, max: 1 }, identityPercent: NO_RANGE }))).toEqual({ gapShare: true, ambiguous: false, identity: false });
  });

  it('agrees with a plain model on 300 random sets of records and conditions (float edges included)', () => {
    let s = 4242;
    const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    const pickRange = (top: number): Range2 => (rand() < 0.5 ? { min: null, max: null } : { min: rand() < 0.6 ? Math.floor(rand() * top) : null, max: rand() < 0.6 ? Math.floor(rand() * top) : null });
    type Range2 = { min: number | null; max: number | null };
    for (let t = 0; t < 300; t++) {
      const n = 1 + Math.floor(rand() * 30);
      const records: FilterRecord[] = Array.from({ length: n }, (_, i) => ({ id: `r${i}`, header: `${['alpha', 'Beta', 'GAMMA', 'delta'][Math.floor(rand() * 4)]}-${i}`, symbols: Math.floor(rand() * 200) }));
      const total = Math.floor(rand() * 10) + 1;
      const share = () => Math.floor(rand() * (total + 1)) / total; // many exact percent values such as 0.1, 0.3, 0.7
      const v: FilterValues = {
        gapShare: new Map(records.map((r) => [r.id, share()])),
        ambiguous: new Map(records.map((r) => [r.id, Math.floor(rand() * 6)])),
        identity: new Map(records.map((r) => [r.id, rand() < 0.15 ? null : share()])),
      };
      const c: FilterCriteria = {
        name: { text: rand() < 0.5 ? '' : ['a', 'beta', 'x', 'gamma,delta'][Math.floor(rand() * 4)] as string, mode: rand() < 0.5 ? 'contains' : 'excludes' },
        length: pickRange(200), gapPercent: pickRange(100), identityPercent: pickRange(100), ambiguous: pickRange(6),
      };
      // plain model: one expression per condition, percent compared as integers (value * total rounded) so no float edge hides a fault
      const inRange = (x: number, r: Range2) => (r.min === null || x >= r.min) && (r.max === null || x <= r.max);
      const terms = c.name.text.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
      const want = records.filter((r) => {
        if (terms.length > 0) {
          const hit = terms.some((x) => r.header.toLowerCase().includes(x));
          if (c.name.mode === 'contains' ? !hit : hit) return false;
        }
        if (!inRange(r.symbols, c.length)) return false;
        if (c.gapPercent.min !== null || c.gapPercent.max !== null) { if (!inRange(Math.round((v.gapShare?.get(r.id) as number) * 1e6) / 1e4, c.gapPercent)) return false; }
        if (c.ambiguous.min !== null || c.ambiguous.max !== null) { if (!inRange(v.ambiguous?.get(r.id) as number, c.ambiguous)) return false; }
        if (c.identityPercent.min !== null || c.identityPercent.max !== null) {
          const x = v.identity?.get(r.id);
          if (x === null || x === undefined || !inRange(Math.round(x * 1e6) / 1e4, c.identityPercent)) return false;
        }
        return true;
      }).map((r) => r.id);
      const got = applyFilter(records, v, c);
      expect(got.shown).toEqual(want);
      expect(got.shown.length + got.hidden.length).toBe(records.length);
      expect(new Set([...got.shown, ...got.hidden]).size).toBe(records.length);
    }
  });
});
