import { GAP, firstInvalidSymbol, isAmbiguousSymbol } from './alphabet.js';
import { buildRowIndex, type RowIndex } from './coords.js';
import { DomainError } from './errors.js';
import { findLiteral, type MatchRef, type MatchScope } from './literal.js';
import type { Plan } from './ops.js';
import type { Effect, Patch, SeqEdit, SpanEdit } from './patch.js';
import { ungap, type CaseState } from './state.js';

/** A user-defined region. `lock` is read-only; `caution` needs an acknowledgment. Columns are half-open. */
export interface ProtectedRange {
  readonly id: string;
  readonly recordId: string;
  readonly start: number;
  readonly end: number;
  readonly level: 'lock' | 'caution';
}

export type BulkAction = { readonly kind: 'delete' } | { readonly kind: 'replace'; readonly replacement: string };

export interface BulkRequest {
  readonly query: string;
  readonly caseSensitive: boolean;
  readonly scope: MatchScope;
  readonly action: BulkAction;
  /** Matches the person unchecked. Each is named by record and start column in the revision the preview was made against. */
  readonly excluded?: readonly MatchRef[];
  /** When set, only these matches are eligible (Replace selected, Delete selected). */
  readonly only?: readonly MatchRef[] | null;
}

export type AckCode = 'multi-record' | 'symbol-removal' | 'ambiguity' | 'caution-range' | 'large-change' | 'gap-placement' | 'coordinate-shift';
export interface Acknowledgment {
  readonly code: AckCode;
  readonly message: string;
  readonly count: number;
}

export interface BlockedMatch {
  readonly recordId: string;
  readonly start: number;
  readonly end: number;
  readonly reason: 'locked' | 'empty-record';
  readonly protectionId?: string;
}

export interface RecordSummary {
  readonly recordId: string;
  readonly matches: number;
  readonly applied: number;
  readonly blocked: number;
  readonly lengthDelta: number;
}

export interface BulkSummary {
  readonly rawMatches: number;
  readonly effectiveMatches: number;
  /** Matches that are not excluded and not left out of a "selected only" action. */
  readonly eligible: number;
  readonly excluded: number;
  readonly blocked: number;
  /** Eligible matches whose replacement equals the text already there. */
  readonly unchanged: number;
  readonly applied: number;
  readonly caution: number;
  readonly affectedRecords: number;
  readonly lengthDelta: number;
  readonly symbolsRemoved: number;
  readonly symbolsAdded: number;
  readonly gapsToSymbols: number;
  readonly symbolsToGaps: number;
  readonly perRecord: readonly RecordSummary[];
  /** First blocked matches; `blocked` is the exact total. */
  readonly blockedMatches: readonly BlockedMatch[];
}

export interface BulkPlan extends Plan {
  readonly bulk: BulkSummary;
  readonly acknowledgments: readonly Acknowledgment[];
  /** False while any eligible match is blocked: nothing is written until the blocked matches are excluded in a new preview. */
  readonly canApply: boolean;
  readonly effectsTruncated: boolean;
}

/** An upper bound on the work of one plan, so a runaway query cannot exhaust memory. */
export const MAX_BULK_EDITS = 2_000_000;
const MAX_EFFECTS = 50;
const MAX_BLOCKED_LISTED = 1000;
const LARGE_CHANGE = 1000;

export function matchKey(m: MatchRef): string {
  return `${m.recordId}\u0000${m.start}`;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

interface SpanBuilder {
  at: number;
  removed: string[];
  inserted: string[];
  end: number;
}

/** Plan one atomic change from a literal query: delete or replace every eligible match in scope. */
export function planBulk(state: CaseState, req: BulkRequest, protections: readonly ProtectedRange[] = []): BulkPlan {
  const steps = planBulkSteps(state, req, protections);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** What a long plan needs from its caller: a way to report progress and be stopped, and a moment for the event loop to run. */
export interface PlanHooks {
  /** `done` of `total` records planned. Throws when the job was stopped. */
  progress(done: number, total: number): void;
  check(): void;
  yieldNow(): Promise<void>;
}

/**
 * The same plan, built so that a stop can reach it: the event loop gets a turn between groups of records, and the caller's `progress`
 * and `check` throw when the job was stopped. A stopped plan returns nothing and has changed nothing (a plan only describes a change).
 */
export async function planBulkAsync(state: CaseState, req: BulkRequest, protections: readonly ProtectedRange[], hooks: PlanHooks): Promise<BulkPlan> {
  const steps = planBulkSteps(state, req, protections);
  let n = 0;
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
    hooks.progress(r.value.done, r.value.total);
    if ((++n & 15) === 0) {
      await hooks.yieldNow();
      hooks.check();
    }
  }
}

function* planBulkSteps(state: CaseState, req: BulkRequest, protections: readonly ProtectedRange[]): Generator<{ done: number; total: number }, BulkPlan, void> {
  const set = findLiteral(state, req.query, { caseSensitive: req.caseSensitive, scope: req.scope });
  const isDelete = req.action.kind === 'delete';
  const replacement = req.action.kind === 'replace' ? req.action.replacement : '';
  const gapOnlyQuery = req.query.split('').every((c) => c === GAP);
  if (req.action.kind === 'replace') {
    if (replacement.length === 0) {
      throw new DomainError('BLANK_REPLACEMENT', 'The replacement is empty. Choose Delete to remove matches, or enter the symbols to put in their place.');
    }
    const bad = firstInvalidSymbol(state.alphabet, replacement, state.aligned);
    if (bad) {
      const shown = bad.symbol.length === 1 && bad.symbol.charCodeAt(0) >= 32 ? `'${bad.symbol}'` : 'a control character';
      throw new DomainError(
        'INVALID_SYMBOL',
        `${shown} at position ${bad.index + 1} of the replacement is not a valid ${state.alphabet.toUpperCase()} symbol${state.aligned ? ' or gap' : ''}. Nothing was changed.`,
        { index: bad.index, symbol: bad.symbol },
      );
    }
    if (state.aligned && replacement.length !== req.query.length) {
      throw new DomainError(
        'LENGTH_POLICY',
        `The replacement has ${replacement.length} symbols and the search ${req.query.length}. In an alignment a replacement keeps its columns, so both must be the same length. Make an unaligned copy to change lengths.`,
        { query: req.query.length, replacement: replacement.length },
      );
    }
  } else if (state.aligned && gapOnlyQuery) {
    throw new DomainError(
      'UNSUPPORTED',
      'Gaps occupy alignment columns, so they cannot be deleted one by one. Use Remove All-Gap Columns, or Remove All Gaps in a Copy.',
    );
  }

  const excluded = new Set((req.excluded ?? []).map(matchKey));
  const only = req.only ? new Set(req.only.map(matchKey)) : null;
  const locks = new Map<string, ProtectedRange[]>();
  const cautions = new Map<string, ProtectedRange[]>();
  for (const p of protections) {
    const m = p.level === 'lock' ? locks : cautions;
    (m.get(p.recordId) ?? m.set(p.recordId, []).get(p.recordId)!).push(p);
  }
  const hit = (list: ProtectedRange[] | undefined, a: number, b: number): ProtectedRange | undefined => list?.find((p) => a < p.end && b > p.start);

  const patches: Patch[] = [];
  const seqEdits: SeqEdit[] = [];
  const effects: Effect[] = [];
  const perRecord: RecordSummary[] = [];
  const blockedMatches: BlockedMatch[] = [];
  let shiftWarned = 0;
  let excludedCount = 0;
  let eligible = 0;
  let blocked = 0;
  let unchanged = 0;
  let applied = 0;
  let caution = 0;
  let lengthDelta = 0;
  let symbolsRemoved = 0;
  let symbolsAdded = 0;
  let gapsToSymbols = 0;
  let symbolsToGaps = 0;
  let ambiguous = 0;
  let totalEdits = 0;
  const newLengths = new Map<string, number>();

  let recordsDone = 0;
  for (const rm of set.records) {
    yield { done: recordsDone++, total: set.records.length };
    const rec = state.records[rm.recordIndex];
    if (!rec) continue;
    const len = set.length;
    const spans: SpanBuilder[] = [];
    let recApplied = 0;
    let recBlocked = 0;
    let recDelta = 0;
    const pending: { at: number }[] = [];
    for (const at of rm.starts) {
      const ref = { recordId: rec.id, start: at };
      if (excluded.has(matchKey(ref)) || (only && !only.has(matchKey(ref)))) {
        excludedCount++;
        continue;
      }
      eligible++;
      const lock = hit(locks.get(rec.id), at, at + len);
      if (lock) {
        blocked++;
        recBlocked++;
        if (blockedMatches.length < MAX_BLOCKED_LISTED) blockedMatches.push({ recordId: rec.id, start: at, end: at + len, reason: 'locked', protectionId: lock.id });
        continue;
      }
      pending.push({ at });
    }
    // The text each match turns into. A replacement equal to the text already there is unchanged, not an edit.
    for (const p of pending) {
      const old = rec.row.slice(p.at, p.at + len);
      let next: string;
      if (isDelete) next = state.aligned ? old.replace(/[^-]/g, GAP) : '';
      else next = replacement;
      if (next === old) {
        unchanged++;
        continue;
      }
      if (hit(cautions.get(rec.id), p.at, p.at + len)) caution++;
      for (let i = 0; i < old.length; i++) if (isAmbiguousSymbol(state.alphabet, old[i] as string)) { ambiguous++; break; }
      if (!isDelete) for (let i = 0; i < next.length; i++) if (isAmbiguousSymbol(state.alphabet, next[i] as string)) { ambiguous++; break; }
      const last = spans[spans.length - 1];
      if (last && last.end === p.at) {
        last.removed.push(old);
        last.inserted.push(next);
        last.end = p.at + len;
      } else {
        spans.push({ at: p.at, removed: [old], inserted: [next], end: p.at + len });
      }
      recApplied++;
    }
    if (spans.length === 0) {
      perRecord.push({ recordId: rec.id, matches: rm.starts.length, applied: 0, blocked: recBlocked, lengthDelta: 0 });
      continue;
    }
    const edits: SpanEdit[] = spans.map((s) => ({ at: s.at, removed: s.removed.join(''), inserted: s.inserted.join('') }));
    for (const e of edits) recDelta += e.inserted.length - e.removed.length;
    // An empty record cannot be written as FASTA with a sequence, so a plan that empties one is refused for that record.
    if (ungap(applyToRow(rec.row, edits)).length === 0) {
      for (const p of pending) {
        blocked++;
        recBlocked++;
        if (blockedMatches.length < MAX_BLOCKED_LISTED) blockedMatches.push({ recordId: rec.id, start: p.at, end: p.at + len, reason: 'empty-record' });
      }
      perRecord.push({ recordId: rec.id, matches: rm.starts.length, applied: 0, blocked: recBlocked, lengthDelta: 0 });
      continue;
    }
    totalEdits += edits.length;
    if (totalEdits > MAX_BULK_EDITS) {
      throw new DomainError('TOO_LARGE', `This change would make more than ${MAX_BULK_EDITS.toLocaleString('en-US')} separate edits. Narrow the scope.`, { edits: totalEdits });
    }
    const idx: RowIndex = buildRowIndex(rec.row);
    const seqAsc: SeqEdit[] = [];
    let seqShift = 0;
    for (const e of edits) {
      const before = ungap(e.removed);
      const after = ungap(e.inserted);
      for (let i = 0; i < e.removed.length; i++) {
        const a = e.removed[i] as string;
        const b = e.inserted[i] as string;
        if (a === GAP && b !== GAP) gapsToSymbols++;
        else if (a !== GAP && b === GAP) symbolsToGaps++;
      }
      if (before !== after) {
        const start = idx.before[e.at] as number;
        seqAsc.push({ recordId: rec.id, start, before, after });
        if (effects.length < MAX_EFFECTS) {
          effects.push({
            recordId: rec.id,
            alignment: { start: e.at, end: e.at + e.removed.length },
            sequenceBefore: { start, end: start + before.length },
            sequenceAfter: { start: start + seqShift, end: start + seqShift + after.length },
            before: e.removed,
            after: e.inserted,
            label: isDelete ? 'Delete' : 'Replace',
          });
        }
        seqShift += after.length - before.length;
        if (after.length < before.length) symbolsRemoved += before.length - after.length;
        else if (after.length > before.length) symbolsAdded += after.length - before.length;
      } else if (effects.length < MAX_EFFECTS) {
        effects.push({
          recordId: rec.id,
          alignment: { start: e.at, end: e.at + e.removed.length },
          sequenceBefore: { start: idx.before[e.at] as number, end: idx.before[e.at] as number },
          sequenceAfter: { start: idx.before[e.at] as number, end: idx.before[e.at] as number },
          before: e.removed,
          after: e.inserted,
          label: 'Gap placement',
        });
      }
    }
    // Highest position first, in the coordinates of the unedited sequence: this is what the one-pass check expects.
    for (let i = seqAsc.length - 1; i >= 0; i--) seqEdits.push(seqAsc[i] as SeqEdit);
    patches.push({ t: 'spans', recordId: rec.id, edits });
    if (!state.aligned && recDelta !== 0) {
      const after = (edits[0] as SpanEdit).at + (edits[0] as SpanEdit).removed.length;
      for (const p of protections) if (p.recordId === rec.id && p.start >= after) shiftWarned++;
    }
    applied += recApplied;
    lengthDelta += recDelta;
    newLengths.set(rec.id, rec.row.length + recDelta);
    perRecord.push({ recordId: rec.id, matches: rm.starts.length, applied: recApplied, blocked: recBlocked, lengthDelta: recDelta });
  }

  let width = state.width;
  if (!state.aligned && patches.length > 0) {
    width = 0;
    for (const r of state.records) width = Math.max(width, newLengths.get(r.id) ?? r.row.length);
  }
  const affected = patches.length;
  const acknowledgments: Acknowledgment[] = [];
  if (affected > 1 && (req.scope.kind === 'file' || req.scope.kind === 'records')) {
    acknowledgments.push({ code: 'multi-record', message: `This changes ${plural(affected, 'record')} at once.`, count: affected });
  }
  if (symbolsRemoved > 0 || symbolsToGaps > 0) {
    acknowledgments.push({ code: 'symbol-removal', message: `${plural(symbolsRemoved + symbolsToGaps, 'symbol')} will be removed${symbolsToGaps > 0 ? ' or turned into gaps' : ''}.`, count: symbolsRemoved + symbolsToGaps });
  }
  if (ambiguous > 0) acknowledgments.push({ code: 'ambiguity', message: `${plural(ambiguous, 'change')} involve ambiguity symbols.`, count: ambiguous });
  if (caution > 0) acknowledgments.push({ code: 'caution-range', message: `${plural(caution, 'match', 'matches')} ${caution === 1 ? 'lies' : 'lie'} in ${caution === 1 ? 'a range' : 'ranges'} you marked for caution.`, count: caution });
  if (shiftWarned > 0) acknowledgments.push({ code: 'coordinate-shift', message: `${plural(shiftWarned, 'protected range')} will move to new coordinates because earlier symbols change length.`, count: shiftWarned });
  if (Math.abs(lengthDelta) >= LARGE_CHANGE) acknowledgments.push({ code: 'large-change', message: `The total length changes by ${lengthDelta.toLocaleString('en-US')} symbols.`, count: Math.abs(lengthDelta) });
  if (gapsToSymbols + symbolsToGaps > 0) acknowledgments.push({ code: 'gap-placement', message: `${plural(symbolsToGaps, 'symbol')} become gaps and ${plural(gapsToSymbols, 'gap')} become symbols.`, count: gapsToSymbols + symbolsToGaps });

  const canApply = blocked === 0 && patches.length > 0;
  const verb = isDelete ? 'Delete' : 'Replace';
  const summary =
    patches.length === 0
      ? `${verb} ${plural(0, 'match', 'matches')}`
      : `${verb} ${plural(applied, 'match', 'matches')} in ${plural(affected, 'record')}`;
  const warnings: string[] = [];
  if (state.aligned && isDelete) warnings.push('Alignment columns stay in place: deleted symbols become gaps, so every row keeps its width.');
  if (set.rawTotal > set.effectiveTotal) {
    warnings.push(`${plural(set.rawTotal, 'overlapping occurrence')} found; ${plural(set.effectiveTotal, 'non-overlapping match', 'non-overlapping matches')} are used, leftmost first.`);
  }
  if (!state.aligned && lengthDelta !== 0) warnings.push(`Total sequence length changes by ${lengthDelta.toLocaleString('en-US')}; the longest record becomes ${width.toLocaleString('en-US')}.`);

  return {
    kind: isDelete ? 'bulkDelete' : 'bulkReplace',
    summary,
    patches: canApply ? patches : [],
    seqEdits: canApply ? seqEdits : [],
    effects: canApply ? effects : [],
    warnings,
    widthDelta: canApply && !state.aligned ? width - state.width : 0,
    bulk: {
      rawMatches: set.rawTotal,
      effectiveMatches: set.effectiveTotal,
      eligible,
      excluded: excludedCount,
      blocked,
      unchanged,
      applied: canApply ? applied : 0,
      caution,
      affectedRecords: canApply ? affected : 0,
      lengthDelta: canApply ? lengthDelta : 0,
      symbolsRemoved,
      symbolsAdded,
      gapsToSymbols,
      symbolsToGaps,
      perRecord,
      blockedMatches,
    },
    acknowledgments,
    canApply,
    effectsTruncated: canApply && totalEdits > effects.length,
  };
}

function applyToRow(row: string, edits: readonly SpanEdit[]): string {
  const parts: string[] = [];
  let cursor = 0;
  for (const e of edits) {
    parts.push(row.slice(cursor, e.at), e.inserted);
    cursor = e.at + e.removed.length;
  }
  parts.push(row.slice(cursor));
  return parts.join('');
}

/** The first locked range that a plan would write into, or null. Only the columns a patch really changes count. */
export interface LockViolation {
  readonly recordId: string;
  /** The columns of the old row that the plan removes or replaces; a pure insertion is the one column it is put at. */
  readonly start: number;
  readonly end: number;
  readonly protectionId: string;
}

/**
 * A lock is read-only: a patch that removes or replaces a column inside it, or inserts inside it, is a violation. An insertion at its
 * left edge counts as inside, because a range keeps its left boundary and text inserted exactly there lands to the right of it (inside the range);
 * an insertion at its right edge lands outside and is allowed. A patch that replaces text by text of the same length changes only the columns that differ.
 * Header, order and annotation patches change no column and are never refused here.
 */
export function findLockViolation(plan: Pick<Plan, 'patches'>, locks: readonly ProtectedRange[]): LockViolation | null {
  const byRecord = new Map<string, ProtectedRange[]>();
  for (const p of locks) {
    if (p.level !== 'lock') continue;
    (byRecord.get(p.recordId) ?? byRecord.set(p.recordId, []).get(p.recordId)!).push(p);
  }
  if (byRecord.size === 0) return null;
  const check = (recordId: string, at: number, removed: string, inserted: string): LockViolation | null => {
    const list = byRecord.get(recordId);
    if (!list) return null;
    let a = at;
    let b = at + removed.length;
    let pure = removed.length === 0;
    if (removed.length === inserted.length && removed.length > 0) {
      let lo = 0;
      while (lo < removed.length && removed[lo] === inserted[lo]) lo++;
      if (lo === removed.length) return null;
      let hi = removed.length;
      while (hi > lo && removed[hi - 1] === inserted[hi - 1]) hi--;
      a = at + lo;
      b = at + hi;
      pure = false;
    }
    if (pure && inserted.length === 0) return null;
    for (const p of list) {
      const inside = pure ? p.start <= a && a < p.end : a < p.end && b > p.start;
      if (inside) return { recordId, start: a, end: pure ? a : b, protectionId: p.id };
    }
    return null;
  };
  for (const patch of plan.patches) {
    if (patch.t === 'row') {
      const v = check(patch.recordId, patch.start, patch.removed, patch.inserted);
      if (v) return v;
    } else if (patch.t === 'spans') {
      for (const e of patch.edits) {
        const v = check(patch.recordId, e.at, e.removed, e.inserted);
        if (v) return v;
      }
    } else if (patch.t === 'records') {
      // taking a record out removes everything in it, so a lock anywhere in it is violated
      for (const r of patch.removed) {
        const list = byRecord.get(r.id);
        if (list && list.length > 0) {
          const p0 = list[0] as ProtectedRange;
          return { recordId: r.id, start: p0.start, end: p0.end, protectionId: p0.id };
        }
      }
    }
  }
  return null;
}
