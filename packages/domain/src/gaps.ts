import { GAP } from './alphabet.js';
import { DomainError } from './errors.js';
import type { MatchScope } from './literal.js';
import type { Plan } from './ops.js';
import type { Effect, Patch, SpanEdit } from './patch.js';
import { makeState, ungap, type CaseState, type Range } from './state.js';

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/** What a gap-column removal would do, counted separately for columns and cells (G01). */
export interface GapColumnReport {
  /** Columns the scope looks at. */
  readonly candidateColumns: number;
  /** Gap cells in those columns, over every record. */
  readonly gapCells: number;
  /** Columns that hold a gap in every record: the only ones that can be removed. */
  readonly eligibleColumns: number;
  /** Cells removed with them: eligible columns times the number of records. */
  readonly eligibleCells: number;
  /** Candidate columns with a gap in some records and a symbol in others. They stay, with the reason. */
  readonly mixedColumns: number;
  /** Gap cells that remain because they share a column with a symbol. */
  readonly remainingGapCells: number;
  readonly mixed: readonly { column: number; gapRecords: number; symbolRecords: number }[];
  readonly runs: readonly Range[];
}

export interface GapColumnPlan extends Plan {
  readonly gapReport: GapColumnReport;
}

/** Columns the scope names, as a predicate. Hidden and filtered rows still count when deciding eligibility. */
function candidateColumns(state: CaseState, scope: MatchScope): (c: number) => boolean {
  const byId = new Map(state.records.map((r) => [r.id, r] as const));
  const need = (id: string) => {
    const r = byId.get(id);
    if (!r) throw new DomainError('UNKNOWN_RECORD', `Unknown record ${id}.`, { recordId: id });
    return r;
  };
  switch (scope.kind) {
    case 'file':
      return () => true;
    case 'selection':
      need(scope.recordId);
      return (c) => c >= scope.start && c < scope.end;
    case 'record': {
      const r = need(scope.recordId);
      return (c) => r.row[c] === GAP;
    }
    case 'records': {
      const rows = scope.recordIds.map((id) => need(id));
      return (c) => rows.some((r) => r.row[c] === GAP);
    }
  }
}

/** Remove only the selected columns that hold a gap in every record. Every record keeps all of its symbols. */
export function planRemoveAllGapColumns(state: CaseState, scope: MatchScope): GapColumnPlan {
  if (!state.aligned) throw new DomainError('UNSUPPORTED', 'Columns exist only in aligned cases.');
  if (state.records.length === 0) throw new DomainError('NOOP', 'There are no records.');
  const wants = candidateColumns(state, scope);
  const n = state.records.length;
  let candidates = 0;
  let gapCells = 0;
  let eligible = 0;
  let remaining = 0;
  const mixed: { column: number; gapRecords: number; symbolRecords: number }[] = [];
  let mixedCount = 0;
  const runs: Range[] = [];
  for (let c = 0; c < state.width; c++) {
    if (!wants(c)) continue;
    candidates++;
    let gaps = 0;
    for (const r of state.records) if (r.row.charCodeAt(c) === 45) gaps++;
    gapCells += gaps;
    if (gaps === n) {
      eligible++;
      const last = runs[runs.length - 1];
      if (last && last.end === c) runs[runs.length - 1] = { start: last.start, end: c + 1 };
      else runs.push({ start: c, end: c + 1 });
    } else if (gaps > 0) {
      mixedCount++;
      remaining += gaps;
      if (mixed.length < 200) mixed.push({ column: c, gapRecords: gaps, symbolRecords: n - gaps });
    }
  }
  if (eligible === 0) {
    throw new DomainError(
      'NOOP',
      mixedCount > 0
        ? `No column is a gap in every record. ${plural(mixedCount, 'column')} with gaps also hold symbols, so removing them would delete those symbols.`
        : 'There are no gap columns to remove here.',
      { mixedColumns: mixedCount },
    );
  }
  if (eligible >= state.width) {
    throw new DomainError('EMPTY_RECORD', 'Every column is a gap in every record. Removing them would leave nothing to write.');
  }
  const patches: Patch[] = state.records.map((r) => ({
    t: 'spans',
    recordId: r.id,
    edits: runs.map((run): SpanEdit => ({ at: run.start, removed: r.row.slice(run.start, run.end), inserted: '' })),
  }));
  const first = state.records[0];
  const effects: Effect[] = first
    ? runs.slice(0, 50).map((run) => ({
        recordId: first.id,
        alignment: { start: run.start, end: run.end },
        sequenceBefore: { start: 0, end: 0 },
        sequenceAfter: { start: 0, end: 0 },
        before: first.row.slice(run.start, run.end),
        after: '',
        label: 'Remove columns',
      }))
    : [];
  const warnings = ['Gap-only change: every sequence stays exactly as it was.'];
  if (mixedCount > 0) {
    warnings.push(`${plural(mixedCount, 'column')} with ${plural(remaining, 'gap cell')} stay because another record has a symbol there.`);
  }
  return {
    kind: 'removeAllGapColumns',
    summary: `Remove ${plural(eligible, 'all-gap column')} (${plural(eligible * n, 'cell')})`,
    patches,
    seqEdits: [],
    effects,
    warnings,
    widthDelta: -eligible,
    gapReport: { candidateColumns: candidates, gapCells, eligibleColumns: eligible, eligibleCells: eligible * n, mixedColumns: mixedCount, remainingGapCells: remaining, mixed, runs },
  };
}

/** A run of gaps that were removed to make a copy. `boundary` is the symbol count before it, so a position between symbols. */
export interface RemovedGapRun {
  readonly recordId: string;
  /** Position in the copy's row: the run sat between symbol `boundary` and `boundary + 1` (zero-based count of symbols before it). */
  readonly boundary: number;
  readonly gaps: number;
  /** Columns the run occupied in the parent revision, half-open. */
  readonly parentColumns: Range;
}

export interface UngappedCopy {
  /** Explicitly unaligned content. Equal widths after removal are not evidence of alignment. */
  readonly state: CaseState;
  readonly runs: readonly RemovedGapRun[];
  readonly gapCellsRemoved: number;
  readonly perRecord: readonly { recordId: string; symbols: number; gapsRemoved: number; runs: number }[];
}

/** The requested records without any hyphen, in original order, as a new unaligned state. The parent is not touched. */
export function planUngappedCopy(state: CaseState, scope: MatchScope): UngappedCopy {
  if (!state.aligned) throw new DomainError('UNSUPPORTED', 'This case has no gaps; it is already unaligned.');
  const byId = new Map(state.records.map((r) => [r.id, r] as const));
  let chosen: ReadonlySet<string> | null;
  switch (scope.kind) {
    case 'file':
      chosen = null;
      break;
    case 'record':
    case 'selection':
      chosen = new Set([scope.recordId]);
      break;
    case 'records':
      chosen = new Set(scope.recordIds);
      break;
  }
  if (chosen) for (const id of chosen) if (!byId.has(id)) throw new DomainError('UNKNOWN_RECORD', `Unknown record ${id}.`, { recordId: id });
  const records = state.records.filter((r) => !chosen || chosen.has(r.id));
  if (records.length === 0) throw new DomainError('NOOP', 'There are no records to copy.');
  const runs: RemovedGapRun[] = [];
  const perRecord: { recordId: string; symbols: number; gapsRemoved: number; runs: number }[] = [];
  const empty: string[] = [];
  let removed = 0;
  const out = records.map((r) => {
    const symbols = ungap(r.row);
    if (symbols.length === 0) empty.push(r.id);
    let sym = 0;
    let recRuns = 0;
    let gaps = 0;
    for (let c = 0; c < r.row.length; ) {
      if (r.row.charCodeAt(c) !== 45) {
        sym++;
        c++;
        continue;
      }
      let e = c;
      while (e < r.row.length && r.row.charCodeAt(e) === 45) e++;
      runs.push({ recordId: r.id, boundary: sym, gaps: e - c, parentColumns: { start: c, end: e } });
      recRuns++;
      gaps += e - c;
      c = e;
    }
    removed += gaps;
    perRecord.push({ recordId: r.id, symbols: symbols.length, gapsRemoved: gaps, runs: recRuns });
    return { id: r.id, header: r.header, row: symbols };
  });
  if (empty.length > 0) {
    throw new DomainError(
      'EMPTY_RECORD',
      `${plural(empty.length, 'record')} would be empty without its gaps. Leave ${empty.length === 1 ? 'it' : 'them'} out of the copy.`,
      { recordIds: empty.slice(0, 20) },
    );
  }
  if (removed === 0) throw new DomainError('NOOP', 'The requested records contain no gaps.');
  return { state: makeState(state.alphabet, false, out), runs, gapCellsRemoved: removed, perRecord };
}
