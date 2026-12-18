import { DomainError } from './errors.js';
import { firstInvalidSymbol } from './alphabet.js';
import type { CaseState } from './state.js';

/**
 * Literal search over the displayed columns of a row. A hyphen is an ordinary character: it occupies a column and
 * matches only another hyphen. Nothing is folded, stripped or converted unless `caseSensitive` is false.
 *
 * The result is a complete enumeration with exact counts. It is never capped: the 1,000 hit limit of the result list
 * is a presentation limit of the search panel, not of an edit.
 */
export type MatchScope =
  /** Matches that lie wholly inside columns [start, end) of one record. */
  | { readonly kind: 'selection'; readonly recordId: string; readonly start: number; readonly end: number }
  | { readonly kind: 'record'; readonly recordId: string }
  | { readonly kind: 'records'; readonly recordIds: readonly string[] }
  | { readonly kind: 'file' };

export interface MatchRef {
  readonly recordId: string;
  /** Start column of the match in the revision the preview was made against. */
  readonly start: number;
}

export interface RecordMatches {
  readonly recordId: string;
  readonly recordIndex: number;
  /** Start columns of the effective matches (leftmost, non-overlapping), ascending. */
  readonly starts: readonly number[];
  /** Matches in this record counting overlaps. */
  readonly raw: number;
}

export interface MatchSet {
  readonly query: string;
  readonly caseSensitive: boolean;
  /** Length of every match, in columns. */
  readonly length: number;
  readonly records: readonly RecordMatches[];
  readonly rawTotal: number;
  readonly effectiveTotal: number;
}

export const MAX_QUERY_LENGTH = 500;

/** Check a literal query against the case: not empty, and made only of symbols (and gaps in an alignment) of its alphabet. */
export function validateQuery(state: CaseState, query: string): void {
  if (query.length === 0) throw new DomainError('BLANK_QUERY', 'Enter the symbols to look for.');
  if (query.length > MAX_QUERY_LENGTH) {
    throw new DomainError('TOO_LARGE', `A search can be at most ${MAX_QUERY_LENGTH} symbols long.`, { length: query.length });
  }
  const bad = firstInvalidSymbol(state.alphabet, query, state.aligned);
  if (bad) {
    const shown = bad.symbol.length === 1 && bad.symbol.charCodeAt(0) >= 32 ? `'${bad.symbol}'` : 'a control character';
    throw new DomainError(
      'INVALID_SYMBOL',
      `${shown} at position ${bad.index + 1} of the search is not a ${state.alphabet === 'unknown' ? 'letter' : state.alphabet.toUpperCase() + ' symbol'}${state.aligned ? ' or a gap' : ''}. Nothing was searched.`,
      { index: bad.index, symbol: bad.symbol },
    );
  }
}

function inScope(state: CaseState, scope: MatchScope): { recordIndex: number; from: number; to: number | null }[] {
  const out: { recordIndex: number; from: number; to: number | null }[] = [];
  const index = new Map(state.records.map((r, i) => [r.id, i] as const));
  const need = (id: string): number => {
    const i = index.get(id);
    if (i === undefined) throw new DomainError('UNKNOWN_RECORD', `Unknown record ${id}.`, { recordId: id });
    return i;
  };
  switch (scope.kind) {
    case 'file':
      state.records.forEach((_, i) => out.push({ recordIndex: i, from: 0, to: null }));
      break;
    case 'record':
      out.push({ recordIndex: need(scope.recordId), from: 0, to: null });
      break;
    case 'records': {
      const wanted = new Set(scope.recordIds);
      for (const id of wanted) need(id);
      state.records.forEach((r, i) => { if (wanted.has(r.id)) out.push({ recordIndex: i, from: 0, to: null }); });
      break;
    }
    case 'selection':
      if (!Number.isInteger(scope.start) || !Number.isInteger(scope.end) || scope.start < 0 || scope.end < scope.start) {
        throw new DomainError('OUT_OF_RANGE', 'The selected columns are not a valid range.');
      }
      out.push({ recordIndex: need(scope.recordId), from: scope.start, to: scope.end });
      break;
  }
  return out;
}

/** Every literal occurrence in scope. Overlapping occurrences are counted, and only the leftmost ones are effective. */
export function findLiteral(state: CaseState, query: string, opts: { caseSensitive: boolean; scope: MatchScope }): MatchSet {
  validateQuery(state, query);
  const needle = opts.caseSensitive ? query : query.toLowerCase();
  const len = needle.length;
  const records: RecordMatches[] = [];
  let rawTotal = 0;
  let effectiveTotal = 0;
  for (const part of inScope(state, opts.scope)) {
    const rec = state.records[part.recordIndex];
    if (!rec) continue;
    const hay = opts.caseSensitive ? rec.row : rec.row.toLowerCase();
    const limit = part.to === null ? hay.length : Math.min(part.to, hay.length);
    const starts: number[] = [];
    let raw = 0;
    let lastEnd = -1;
    let from = part.from;
    for (;;) {
      const at = hay.indexOf(needle, from);
      if (at < 0 || at + len > limit) break;
      raw++;
      if (at >= lastEnd) {
        starts.push(at);
        lastEnd = at + len;
      }
      from = at + 1;
    }
    if (raw === 0) continue;
    records.push({ recordId: rec.id, recordIndex: part.recordIndex, starts, raw });
    rawTotal += raw;
    effectiveTotal += starts.length;
  }
  return { query, caseSensitive: opts.caseSensitive, length: len, records, rawTotal, effectiveTotal };
}

/** A page of effective matches in document order (record order, then column). Offsets are into the whole effective list. */
export function pageOfMatches(set: MatchSet, offset: number, limit: number): { recordId: string; recordIndex: number; start: number }[] {
  const out: { recordId: string; recordIndex: number; start: number }[] = [];
  let skipped = 0;
  for (const r of set.records) {
    if (out.length >= limit) break;
    if (skipped + r.starts.length <= offset) {
      skipped += r.starts.length;
      continue;
    }
    for (let i = Math.max(0, offset - skipped); i < r.starts.length && out.length < limit; i++) {
      out.push({ recordId: r.recordId, recordIndex: r.recordIndex, start: r.starts[i] as number });
    }
    skipped += r.starts.length;
  }
  return out;
}

/** Ungapped search kept as a distinct navigation option: a hit may span gaps and is never turned into an edit. */
export { searchState as searchUngapped } from './search.js';
