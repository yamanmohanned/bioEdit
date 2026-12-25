/**
 * The conditions of the Filter rows dialog, and which records meet them. No screen and no application call here: the values
 * come in as numbers, so the rule can be checked against a plain model of it.
 *
 * Every condition that is set must hold (AND). A record that has no value for a measure that is asked for (for example no
 * column shared with the reference record) does not meet that condition, and is counted so the dialog can say so.
 */
import { displayName } from './alias';

export interface Range { min: number | null; max: number | null }

export interface FilterCriteria {
  /** Names, separated by commas. A record meets it when its name contains one of them (any case), or none of them for "excludes". */
  name: { text: string; mode: 'contains' | 'excludes' };
  /** Symbols without gaps. */
  length: Range;
  /** Share of columns that are gaps, in percent. */
  gapPercent: Range;
  /** Identity to the reference record, in percent. */
  identityPercent: Range;
  /** Number of ambiguity codes. */
  ambiguous: Range;
}

export const NO_RANGE: Range = { min: null, max: null };
export const EMPTY_CRITERIA: FilterCriteria = { name: { text: '', mode: 'contains' }, length: NO_RANGE, gapPercent: NO_RANGE, identityPercent: NO_RANGE, ambiguous: NO_RANGE };

export type MeasureKey = 'length' | 'gapPercent' | 'identityPercent' | 'ambiguous';

export interface FilterRecord { id: string; header: string; symbols: number }

/** Per-record values by record id; a missing list means the measure does not exist for the case. */
export interface FilterValues {
  gapShare: ReadonlyMap<string, number> | null;
  ambiguous: ReadonlyMap<string, number> | null;
  /** Null for a record with no value. */
  identity: ReadonlyMap<string, number | null> | null;
}

const hasRange = (r: Range) => r.min !== null || r.max !== null;

export function nameTerms(text: string): string[] {
  return text.split(',').map((t) => t.trim().toLocaleLowerCase('en')).filter((t) => t.length > 0);
}

/** The measures a set of conditions needs from the application layer. */
export function neededMeasures(c: FilterCriteria): { gapShare: boolean; ambiguous: boolean; identity: boolean } {
  return { gapShare: hasRange(c.gapPercent), ambiguous: hasRange(c.ambiguous), identity: hasRange(c.identityPercent) };
}

export function isEmpty(c: FilterCriteria): boolean {
  return nameTerms(c.name.text).length === 0 && !hasRange(c.length) && !hasRange(c.gapPercent) && !hasRange(c.identityPercent) && !hasRange(c.ambiguous);
}

/** Why the conditions cannot be used as typed, in words for the dialog; null when they can. */
export function criteriaProblem(c: FilterCriteria): string | null {
  const ranges: [string, Range, number][] = [['Length', c.length, Number.MAX_SAFE_INTEGER], ['Share of gaps', c.gapPercent, 100], ['Identity', c.identityPercent, 100], ['Ambiguity codes', c.ambiguous, Number.MAX_SAFE_INTEGER]];
  for (const [label, r, top] of ranges) {
    for (const v of [r.min, r.max]) {
      if (v === null) continue;
      if (!Number.isFinite(v) || v < 0) return `${label}: use a number that is not negative.`;
      if (v > top) return `${label}: the most that can be entered is ${top}.`;
    }
    if (r.min !== null && r.max !== null && r.min > r.max) return `${label}: the lowest value is above the highest.`;
  }
  return null;
}

const EPS = 1e-9;
const within = (v: number, r: Range): boolean => (r.min === null || v >= r.min - EPS) && (r.max === null || v <= r.max + EPS);

export interface FilterOutcome {
  /** Records that meet every condition, in the order of the case. */
  shown: string[];
  /** Records that do not. */
  hidden: string[];
  /** Records left out only because a measure that was asked for has no value for them. */
  noValue: number;
  /** A condition that cannot be applied to this case, in words; the outcome is then empty. */
  unavailable: string | null;
}

export function applyFilter(records: readonly FilterRecord[], values: FilterValues, c: FilterCriteria): FilterOutcome {
  const need = neededMeasures(c);
  const missing = need.gapShare && !values.gapShare ? 'Share of gaps needs an alignment; these records are not aligned.'
    : need.ambiguous && !values.ambiguous ? 'Ambiguity codes are only known for DNA, RNA and protein.'
    : need.identity && !values.identity ? 'Identity needs an alignment and a reference record.' : null;
  if (missing) return { shown: [], hidden: records.map((r) => r.id), noValue: 0, unavailable: missing };
  const terms = nameTerms(c.name.text);
  const shown: string[] = [];
  const hidden: string[] = [];
  let noValue = 0;
  for (const r of records) {
    let ok = true;
    let lacks = false;
    if (terms.length > 0) {
      const seen = `${displayName(r.header)}\n${r.header}`.toLocaleLowerCase('en');
      const hit = terms.some((t) => seen.includes(t));
      if (c.name.mode === 'contains' ? !hit : hit) ok = false;
    }
    if (ok && hasRange(c.length) && !within(r.symbols, c.length)) ok = false;
    if (ok && need.gapShare) {
      const v = values.gapShare?.get(r.id);
      if (v === undefined) lacks = true; else if (!within(v * 100, c.gapPercent)) ok = false;
    }
    if (ok && need.ambiguous) {
      const v = values.ambiguous?.get(r.id);
      if (v === undefined) lacks = true; else if (!within(v, c.ambiguous)) ok = false;
    }
    if (ok && need.identity) {
      const v = values.identity?.get(r.id);
      if (v === undefined || v === null) lacks = true; else if (!within(v * 100, c.identityPercent)) ok = false;
    }
    if (ok && !lacks) shown.push(r.id);
    else { hidden.push(r.id); if (ok && lacks) noValue++; }
  }
  return { shown, hidden, noValue, unavailable: null };
}
