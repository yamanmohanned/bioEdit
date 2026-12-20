import { GAP, isAmbiguousSymbol } from './alphabet.js';
import { DomainError } from './errors.js';
import { findRecordIndex, ungap, type CaseState } from './state.js';

/**
 * Sorting the records of a case. The result is only a new order of the same records: no symbol, gap or header changes.
 *
 *  - name: natural order of the header, so "s2" comes before "s10"; letters compare without regard to case.
 *  - file: the order the records had in the file they were read from (their ids are numbered in file order).
 *  - length: symbols without gaps.
 *  - gaps: the share of columns that are gaps (aligned cases only).
 *  - ambiguous: how many symbols are ambiguity codes (DNA, RNA and protein only).
 *  - identity: the share of the columns where the record and the reference record both hold a symbol (not a gap) in which the
 *    two symbols are equal, case ignored (aligned cases only). A record with no such column has no identity and is placed last
 *    whichever way the list is sorted, and the reference record itself is 100%.
 *
 * Records that compare equal keep the order they have now, in both directions, so sorting twice by one key changes nothing.
 */
export type SortKey = 'name' | 'file' | 'length' | 'gaps' | 'ambiguous' | 'identity';
export const SORT_KEYS: readonly SortKey[] = ['name', 'file', 'length', 'gaps', 'ambiguous', 'identity'];

export interface SortSpec {
  readonly by: SortKey;
  readonly direction: 'asc' | 'desc';
  /** Required for identity. */
  readonly referenceId?: string | undefined;
}

export const SORT_LABELS: Record<SortKey, string> = {
  name: 'name', file: 'order in the file', length: 'length', gaps: 'share of gaps', ambiguous: 'ambiguity codes', identity: 'identity to the reference record',
};

/** Compares two names the way a person would sort them: runs of digits count as numbers, letters ignore case. */
export function naturalCompare(a: string, b: string): number {
  const chunk = (s: string) => s.match(/\d+|\D+/g) ?? [];
  const x = chunk(a), y = chunk(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const p = x[i] as string, q = y[i] as string;
    const pn = /^\d/.test(p), qn = /^\d/.test(q);
    if (pn && qn) {
      const ps = p.replace(/^0+(?=\d)/, ''), qs = q.replace(/^0+(?=\d)/, '');
      if (ps.length !== qs.length) return ps.length < qs.length ? -1 : 1;
      if (ps !== qs) return ps < qs ? -1 : 1;
      if (p.length !== q.length) return p.length < q.length ? -1 : 1; // 7 before 07
    } else if (pn !== qn) {
      return pn ? -1 : 1; // numbers before letters
    } else {
      const pl = p.toLowerCase(), ql = q.toLowerCase();
      if (pl !== ql) return pl < ql ? -1 : 1;
    }
  }
  if (x.length !== y.length) return x.length < y.length ? -1 : 1;
  return a === b ? 0 : a < b ? -1 : 1;
}

/** The share of a row's columns that are gaps (0 for an empty row). */
export function gapShare(row: string): number {
  if (row.length === 0) return 0;
  let g = 0;
  for (let i = 0; i < row.length; i++) if (row[i] === GAP) g++;
  return g / row.length;
}

/** How many symbols of a row are ambiguity codes of the alphabet. */
export function ambiguousCount(alphabet: CaseState['alphabet'], row: string): number {
  let n = 0;
  for (let i = 0; i < row.length; i++) if (isAmbiguousSymbol(alphabet, row[i] as string)) n++;
  return n;
}

/** The identity of a row to the reference row, or null when no column has a symbol in both. */
export function identityTo(reference: string, row: string): number | null {
  let both = 0, same = 0;
  for (let i = 0; i < reference.length; i++) {
    const a = reference[i] as string, b = row[i] as string;
    if (a === GAP || b === GAP) continue;
    both++;
    if (a.toUpperCase() === b.toUpperCase()) same++;
  }
  return both === 0 ? null : same / both;
}

export interface SortResult {
  readonly order: readonly string[];
  /** Records placed last because the key has no value for them. */
  readonly withoutValue: number;
}

export function sortedOrder(state: CaseState, spec: SortSpec): SortResult {
  if (state.records.length < 2) throw new DomainError('NOOP', 'There is nothing to sort: the case has fewer than two records.');
  if ((spec.by === 'gaps' || spec.by === 'identity') && !state.aligned) {
    throw new DomainError('UNSUPPORTED', `Sorting by ${SORT_LABELS[spec.by]} needs an alignment. These records are not aligned.`, { by: spec.by });
  }
  if (spec.by === 'ambiguous' && state.alphabet === 'unknown') {
    throw new DomainError('UNSUPPORTED', 'Ambiguity codes are only known for DNA, RNA and protein. This case uses "any letters".', { alphabet: state.alphabet });
  }
  let refRow = '';
  if (spec.by === 'identity') {
    if (!spec.referenceId) throw new DomainError('STRATEGY_REQUIRED', 'Choose the reference record to sort by identity.');
    refRow = (state.records[findRecordIndex(state, spec.referenceId)] as { row: string }).row;
  }
  const keyed = state.records.map((r, index) => {
    let value: number | string | null;
    switch (spec.by) {
      case 'name': value = r.header; break;
      case 'file': { const n = /^r(\d+)$/.exec(r.id); value = n ? Number(n[1]) : Number.MAX_SAFE_INTEGER; break; }
      case 'length': value = ungap(r.row).length; break;
      case 'gaps': value = gapShare(r.row); break;
      case 'ambiguous': value = ambiguousCount(state.alphabet, r.row); break;
      case 'identity': value = identityTo(refRow, r.row); break;
    }
    return { id: r.id, index, value };
  });
  const sign = spec.direction === 'asc' ? 1 : -1;
  const sorted = [...keyed].sort((a, b) => {
    if (a.value === null || b.value === null) return a.value === b.value ? a.index - b.index : a.value === null ? 1 : -1;
    const c = typeof a.value === 'string' ? naturalCompare(a.value, b.value as string) : a.value === b.value ? 0 : a.value < (b.value as number) ? -1 : 1;
    return c !== 0 ? c * sign : a.index - b.index;
  });
  return { order: sorted.map((k) => k.id), withoutValue: keyed.filter((k) => k.value === null).length };
}
