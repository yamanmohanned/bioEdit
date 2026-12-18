import { buildRowIndex, sequenceToColumn } from './coords.js';
import type { CaseState, Range } from './state.js';
import { ungap } from './state.js';

export interface SearchOptions {
  readonly caseSensitive: boolean;
  /** `headers`, or `symbols` (matched in the ungapped sequence, so a hit may span gaps). */
  readonly scope: 'headers' | 'symbols';
  readonly limit?: number;
}

export interface SearchHit {
  readonly recordId: string;
  readonly scope: 'headers' | 'symbols';
  /** Header offset range, or sequence range [start,end). */
  readonly range: Range;
  /** First and last alignment column of a symbol hit; null for a header hit. */
  readonly columns: Range | null;
  readonly spansGap: boolean;
}

export const MAX_SEARCH_HITS = 1000;

export function searchState(state: CaseState, query: string, opts: SearchOptions): { hits: SearchHit[]; truncated: boolean } {
  const limit = Math.min(opts.limit ?? MAX_SEARCH_HITS, MAX_SEARCH_HITS);
  const hits: SearchHit[] = [];
  if (query.length === 0) return { hits, truncated: false };
  const needle = opts.caseSensitive ? query : query.toLowerCase();
  for (const rec of state.records) {
    const hay0 = opts.scope === 'headers' ? rec.header : ungap(rec.row);
    const hay = opts.caseSensitive ? hay0 : hay0.toLowerCase();
    const idx = opts.scope === 'symbols' ? buildRowIndex(rec.row) : null;
    let from = 0;
    for (;;) {
      const at = hay.indexOf(needle, from);
      if (at < 0) break;
      if (hits.length >= limit) return { hits, truncated: true };
      let columns: Range | null = null;
      let spansGap = false;
      if (idx) {
        const first = sequenceToColumn(rec.row, idx, at);
        const last = sequenceToColumn(rec.row, idx, at + needle.length - 1);
        columns = { start: first, end: last + 1 };
        spansGap = last - first + 1 !== needle.length;
      }
      hits.push({ recordId: rec.id, scope: opts.scope, range: { start: at, end: at + needle.length }, columns, spansGap });
      from = at + 1;
    }
  }
  return { hits, truncated: false };
}

/** Columns where any row differs from the reference row (symbol or gap). Display only: never an edit. */
export function referenceDifferences(state: CaseState, referenceId: string, limit = 100_000): { columns: number[]; truncated: boolean } {
  const ref = state.records.find((r) => r.id === referenceId);
  if (!ref) return { columns: [], truncated: false };
  const cols: number[] = [];
  for (let c = 0; c < state.width; c++) {
    const rc = (ref.row[c] ?? '').toUpperCase();
    let differs = false;
    for (const r of state.records) {
      if (r === ref) continue;
      if ((r.row[c] ?? '').toUpperCase() !== rc) {
        differs = true;
        break;
      }
    }
    if (differs) {
      if (cols.length >= limit) return { columns: cols, truncated: true };
      cols.push(c);
    }
  }
  return { columns: cols, truncated: false };
}
