import { isAmbiguousSymbol } from './alphabet.js';
import { DomainError } from './errors.js';
import { findRecordIndex, type CaseState } from './state.js';

/**
 * Moving along one row from place to place: the next or previous run of gaps, or of ambiguity codes. Navigation only.
 * A run is a stretch of neighbouring columns of the same kind, so a block of NNNN is one stop, not four.
 */
export type ScanKind = 'gap' | 'ambiguous';

export interface ScanStop {
  /** First column of the run and one past its last. */
  readonly start: number;
  readonly end: number;
  /** True when the search ran past the end (or start) of the row and came round to this run. */
  readonly wrapped: boolean;
}

/** Every run of the kind in a row, in column order. */
export function runsOf(row: string, test: (ch: string) => boolean): { start: number; end: number }[] {
  const runs: { start: number; end: number }[] = [];
  let at = -1;
  for (let i = 0; i < row.length; i++) {
    if (test(row[i] as string)) {
      if (at < 0) at = i;
    } else if (at >= 0) {
      runs.push({ start: at, end: i });
      at = -1;
    }
  }
  if (at >= 0) runs.push({ start: at, end: row.length });
  return runs;
}

/**
 * The next run that starts after column `from` (or, going back, the previous run that starts before it), wrapping once round
 * the row. Null when the row has none. From inside a run, "previous" goes to the start of that same run only if `from` lies
 * beyond its first column; "next" always leaves the run.
 */
export function stepInRow(state: CaseState, recordId: string, from: number, direction: 1 | -1, kind: ScanKind): ScanStop | null {
  const rec = state.records[findRecordIndex(state, recordId)] as { row: string };
  if (kind === 'ambiguous' && state.alphabet === 'unknown') {
    throw new DomainError('UNSUPPORTED', 'Ambiguity codes are only known for DNA, RNA and protein. This case uses "any letters".', { alphabet: state.alphabet });
  }
  const test = kind === 'gap' ? (ch: string) => ch === '-' : (ch: string) => isAmbiguousSymbol(state.alphabet, ch);
  const runs = runsOf(rec.row, test);
  if (runs.length === 0) return null;
  if (direction === 1) {
    const hit = runs.find((r) => r.start > from);
    return hit ? { ...hit, wrapped: false } : { ...(runs[0] as { start: number; end: number }), wrapped: true };
  }
  for (let i = runs.length - 1; i >= 0; i--) {
    const r = runs[i] as { start: number; end: number };
    if (r.start < from) return { ...r, wrapped: false };
  }
  return { ...(runs[runs.length - 1] as { start: number; end: number }), wrapped: true };
}
