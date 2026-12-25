import { GAP } from './alphabet.js';
import { DomainError } from './errors.js';
import type { Range } from './state.js';

/**
 * Index of one row. `before[c]` is the number of symbols in columns [0, c), so
 * a symbol at column c has sequence index `before[c]` (zero-based).
 */
export interface RowIndex {
  readonly width: number;
  readonly symbols: number;
  readonly before: Uint32Array;
}

export function buildRowIndex(row: string): RowIndex {
  const before = new Uint32Array(row.length + 1);
  let n = 0;
  for (let i = 0; i < row.length; i++) {
    before[i] = n;
    if (row.charCodeAt(i) !== 45) n++;
  }
  before[row.length] = n;
  return { width: row.length, symbols: n, before };
}

export type ColumnInfo =
  | { readonly kind: 'symbol'; readonly column: number; readonly seq: number; readonly symbol: string }
  | {
      readonly kind: 'gap';
      readonly column: number;
      /** Number of symbols before this column; the gap sits between sequence `before` and `before + 1` (one-based). */
      readonly before: number;
      readonly total: number;
    };

export function describeColumn(row: string, index: RowIndex, column: number): ColumnInfo {
  if (!Number.isInteger(column) || column < 0 || column >= row.length) {
    throw new DomainError('OUT_OF_RANGE', `Column ${column + 1} is outside 1..${row.length}.`, { column });
  }
  const ch = row[column] as string;
  if (ch === GAP) return { kind: 'gap', column, before: index.before[column] as number, total: index.symbols };
  return { kind: 'symbol', column, seq: index.before[column] as number, symbol: ch };
}

/** Column holding zero-based sequence symbol `seq`, or -1. Binary search over the prefix counts. */
export function sequenceToColumn(row: string, index: RowIndex, seq: number): number {
  if (!Number.isInteger(seq) || seq < 0 || seq >= index.symbols) return -1;
  let lo = 0;
  let hi = row.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    // first column whose cumulative symbol count including itself exceeds seq
    const count = (index.before[mid + 1] as number);
    if (count > seq) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * Readout in the exact words used by the acceptance case.
 * Gap: "Alignment 3 · Gap · between sequence 2 and 3". Symbol: "Alignment 6 · Sequence 5 · N".
 * No sequence position is ever invented for a gap.
 */
export function readoutText(info: ColumnInfo): string {
  const aln = `Alignment ${info.column + 1}`;
  if (info.kind === 'symbol') return `${aln} · Sequence ${info.seq + 1} · ${info.symbol}`;
  if (info.total === 0) return `${aln} · Gap · row has no sequence`;
  if (info.before === 0) return `${aln} · Gap · before sequence 1`;
  if (info.before >= info.total) return `${aln} · Gap · after sequence ${info.total}`;
  return `${aln} · Gap · between sequence ${info.before} and ${info.before + 1}`;
}

/** Sequence range [start,end) covered by alignment columns [colStart,colEnd). Empty ranges mark a boundary. */
export function columnRangeToSequenceRange(index: RowIndex, cols: Range): Range {
  const s = index.before[Math.min(cols.start, index.width)] as number;
  const e = index.before[Math.min(cols.end, index.width)] as number;
  return { start: s, end: e };
}
