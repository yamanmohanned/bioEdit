import { buildRowIndex, columnRangeToSequenceRange, sequenceToColumn } from './coords.js';
import { ungap, type CaseState, type Range } from './state.js';

export interface DiffEdit {
  readonly type: 'substitution' | 'insertion' | 'deletion';
  /** Positions in the source (old) sequence. Empty range for an insertion. */
  readonly source: Range;
  /** Positions in the working (new) sequence. Empty range for a deletion. */
  readonly working: Range;
  readonly before: string;
  readonly after: string;
}

/** Maximum edit distance explored. Beyond it one coarse change is reported rather than spending unbounded time. */
export const MAX_DIFF_COST = 20_000;

/**
 * Sequence-aware difference (Myers O(ND)). A symbol inserted early shifts later positions,
 * which this reports as one insertion, not as a changed suffix.
 */
export function diffSequences(a: string, b: string): DiffEdit[] {
  let p = 0;
  const minLen = Math.min(a.length, b.length);
  while (p < minLen && a.charCodeAt(p) === b.charCodeAt(p)) p++;
  let s = 0;
  while (s < minLen - p && a.charCodeAt(a.length - 1 - s) === b.charCodeAt(b.length - 1 - s)) s++;
  const x = a.slice(p, a.length - s);
  const y = b.slice(p, b.length - s);
  if (x.length === 0 && y.length === 0) return [];
  const ops = myers(x, y);
  const edits: DiffEdit[] = [];
  let ia = 0;
  let ib = 0;
  let cur: { aStart: number; bStart: number } | null = null;
  const flush = (aEnd: number, bEnd: number) => {
    if (!cur) return;
    const before = x.slice(cur.aStart, aEnd);
    const after = y.slice(cur.bStart, bEnd);
    const type = before.length === 0 ? 'insertion' : after.length === 0 ? 'deletion' : 'substitution';
    edits.push({
      type,
      source: { start: p + cur.aStart, end: p + aEnd },
      working: { start: p + cur.bStart, end: p + bEnd },
      before,
      after,
    });
    cur = null;
  };
  for (const op of ops) {
    if (op === 'm') {
      flush(ia, ib);
      ia++;
      ib++;
    } else {
      cur ??= { aStart: ia, bStart: ib };
      if (op === 'd') ia++;
      else ib++;
    }
  }
  flush(ia, ib);
  return edits;
}

function myers(a: string, b: string): ('m' | 'd' | 'i')[] {
  const n = a.length;
  const m = b.length;
  if (n === 0) return Array<'i'>(m).fill('i');
  if (m === 0) return Array<'d'>(n).fill('d');
  const max = Math.min(n + m, MAX_DIFF_COST);
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && (v[offset + k - 1] as number) < (v[offset + k + 1] as number))) x = v[offset + k + 1] as number;
      else x = (v[offset + k - 1] as number) + 1;
      let y = x - k;
      while (x < n && y < m && a.charCodeAt(x) === b.charCodeAt(y)) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
    if (found >= 0) break;
  }
  if (found < 0) {
    // Cost bound exceeded: report the whole middle as replaced. Honest, bounded, never wrong about what is unchanged.
    return [...Array<'d'>(n).fill('d'), ...Array<'i'>(m).fill('i')];
  }
  const out: ('m' | 'd' | 'i')[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const vv = trace[d] as Int32Array;
    const k = x - y;
    let prevK: number;
    if (k === -d || (k !== d && (vv[offset + k - 1] as number) < (vv[offset + k + 1] as number))) prevK = k + 1;
    else prevK = k - 1;
    const prevX = vv[offset + prevK] as number;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      out.push('m');
      x--;
      y--;
    }
    out.push(x === prevX ? 'i' : 'd');
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    out.push('m');
    x--;
    y--;
  }
  return out.reverse();
}

export interface RecordComparison {
  readonly recordId: string;
  readonly headerChanged: boolean;
  readonly sequenceEdits: readonly (DiffEdit & { sourceColumns: Range; workingColumns: Range })[];
  /** Alignment layout differs although the ungapped sequence is the same. */
  readonly gapsChanged: boolean;
}

/** Compare a source state with a working state record by record, in sequence space. */
export function compareStates(source: CaseState, working: CaseState): RecordComparison[] {
  const srcById = new Map(source.records.map((r) => [r.id, r] as const));
  const out: RecordComparison[] = [];
  for (const w of working.records) {
    const s = srcById.get(w.id);
    if (!s) continue;
    const sa = ungap(s.row);
    const wa = ungap(w.row);
    const edits = diffSequences(sa, wa);
    const si = buildRowIndex(s.row);
    const wi = buildRowIndex(w.row);
    const colRange = (row: string, idx: ReturnType<typeof buildRowIndex>, r: Range): Range => {
      const first = r.start < idx.symbols ? sequenceToColumn(row, idx, r.start) : row.length;
      const last = r.end > r.start && r.end - 1 < idx.symbols ? sequenceToColumn(row, idx, r.end - 1) + 1 : first;
      return { start: first, end: Math.max(first, last) };
    };
    out.push({
      recordId: w.id,
      headerChanged: s.header !== w.header,
      sequenceEdits: edits.map((e) => ({
        ...e,
        sourceColumns: colRange(s.row, si, e.source),
        workingColumns: colRange(w.row, wi, e.working),
      })),
      gapsChanged: sa === wa && s.row !== w.row,
    });
  }
  return out;
}

export { columnRangeToSequenceRange };
