import { GAP, type AlphabetKind } from './alphabet.js';
import { DomainError } from './errors.js';

/** One record. `row` holds symbols and (for aligned cases) `-` gaps. `id` never changes and is independent of the header. */
export interface SeqRecord {
  readonly id: string;
  readonly header: string;
  readonly row: string;
}

/** Content of one revision. Immutable by convention: operations return new objects. */
export interface CaseState {
  readonly alphabet: AlphabetKind;
  /** Aligned cases keep every row the same width and permit `-`. Unaligned cases forbid gaps. */
  readonly aligned: boolean;
  /** Number of columns (aligned) or the longest row (unaligned). */
  readonly width: number;
  readonly records: readonly SeqRecord[];
}

export interface Range {
  /** Zero-based, inclusive. */
  readonly start: number;
  /** Zero-based, exclusive. */
  readonly end: number;
}

export function ungap(row: string): string {
  return row.includes(GAP) ? row.split(GAP).join('') : row;
}

export function makeState(
  alphabet: AlphabetKind,
  aligned: boolean,
  records: readonly SeqRecord[],
): CaseState {
  let width = 0;
  for (const r of records) if (r.row.length > width) width = r.row.length;
  if (aligned) {
    for (const r of records) {
      if (r.row.length !== width) {
        throw new DomainError('INVARIANT', `Row ${r.id} has ${r.row.length} columns, expected ${width}.`, {
          recordId: r.id,
        });
      }
    }
  }
  return { alphabet, aligned, width, records };
}

export function findRecordIndex(state: CaseState, recordId: string): number {
  const i = state.records.findIndex((r) => r.id === recordId);
  if (i < 0) throw new DomainError('UNKNOWN_RECORD', `Unknown record ${recordId}.`, { recordId });
  return i;
}

export function getRecord(state: CaseState, recordId: string): SeqRecord {
  return state.records[findRecordIndex(state, recordId)] as SeqRecord;
}

/** Deterministic text form of a state. Digests are computed by adapters, never by this pure package. */
export function canonicalize(state: CaseState): string {
  const parts = [`seqstudio-content/1\n${state.alphabet}\n${state.aligned ? 'aligned' : 'records'}\n${state.width}\n`];
  for (const r of state.records) {
    parts.push(`${r.id.length}:${r.id}${r.header.length}:${r.header}${r.row.length}:${r.row}\n`);
  }
  return parts.join('');
}

export function statesEqual(a: CaseState, b: CaseState): boolean {
  if (a === b) return true;
  if (a.alphabet !== b.alphabet || a.aligned !== b.aligned || a.width !== b.width) return false;
  if (a.records.length !== b.records.length) return false;
  for (let i = 0; i < a.records.length; i++) {
    const x = a.records[i] as SeqRecord;
    const y = b.records[i] as SeqRecord;
    if (x.id !== y.id || x.header !== y.header || x.row !== y.row) return false;
  }
  return true;
}
