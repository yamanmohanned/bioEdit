import { DomainError } from './errors.js';
import { ambiguousCount, gapShare, identityTo } from './sort.js';
import { findRecordIndex, ungap, type CaseState } from './state.js';

/**
 * What can be measured on each record of a case, so that rows can be filtered on it. The definitions are the ones Sort uses
 * (`gapShare`, `ambiguousCount`, `identityTo`), so a record filtered as "at most 5% gaps" is the same record that sorting by
 * the share of gaps would place at the end. Values come in the order of `state.records`.
 *
 *  - symbols: symbols without gaps.
 *  - gapShare: share of columns that are gaps (aligned cases only; null for the whole column otherwise).
 *  - ambiguous: symbols that are ambiguity codes (DNA, RNA and protein only).
 *  - identity: share of the columns where the record and the reference both hold a symbol in which the symbols are equal, case
 *    ignored; null for a record that shares no such column with the reference (aligned cases with a reference only).
 */
export interface RecordMeasures {
  readonly symbols: readonly number[];
  readonly gapShare: readonly number[] | null;
  readonly ambiguous: readonly number[] | null;
  readonly identity: readonly (number | null)[] | null;
}

export function recordMeasures(state: CaseState, referenceId?: string): RecordMeasures {
  let ref: string | null = null;
  if (referenceId !== undefined) {
    if (!state.aligned) throw new DomainError('UNSUPPORTED', 'Identity needs an alignment. These records are not aligned.', {});
    ref = (state.records[findRecordIndex(state, referenceId)] as { row: string }).row;
  }
  return {
    symbols: state.records.map((r) => ungap(r.row).length),
    gapShare: state.aligned ? state.records.map((r) => gapShare(r.row)) : null,
    ambiguous: state.alphabet === 'unknown' ? null : state.records.map((r) => ambiguousCount(state.alphabet, r.row)),
    identity: ref === null ? null : state.records.map((r) => identityTo(ref as string, r.row)),
  };
}
