import { GAP, firstInvalidSymbol } from './alphabet.js';
import { planSetFeature, type SetFeatureOp } from './annotation.js';
import { buildRowIndex } from './coords.js';
import { DomainError } from './errors.js';
import {
  applyPatches,
  rowEffect,
  verifyTransition,
  type Effect,
  type Patch,
  type SeqEdit,
  type SpanEdit,
} from './patch.js';
import { SORT_LABELS, sortedOrder, type SortKey } from './sort.js';
import { findRecordIndex, getRecord, ungap, type CaseState, type SeqRecord } from './state.js';

export type Operation =
  | { kind: 'overwrite'; recordId: string; start: number; text: string; policy?: 'symbols-only' | 'allow-gaps' }
  | { kind: 'overwriteBlock'; recordId: string; start: number; rows: readonly string[]; policy?: 'symbols-only' | 'allow-gaps' }
  | { kind: 'insertSymbols'; recordId: string; at: number; text: string; strategy?: 'consume-gaps' | 'add-columns' }
  | { kind: 'insertBlock'; recordId: string; at: number; rows: readonly string[]; strategy?: 'consume-gaps' | 'add-columns' }
  | { kind: 'insertBlockGaps'; recordId: string; rowCount: number; at: number; count: number; strategy?: 'consume-gaps' | 'widen' }
  | { kind: 'removeBlockGaps'; recordId: string; rowCount: number; start: number; end: number }
  | { kind: 'deleteSymbols'; recordId: string; start: number; end: number; strategy?: 'leave-gaps' | 'remove-columns' }
  | { kind: 'deleteBlock'; recordId: string; rowCount: number; start: number; end: number; strategy?: 'leave-gaps' | 'close-up' | 'remove-columns' }
  | { kind: 'fillBlock'; recordId: string; rowCount: number; start: number; end: number; symbol: string; gaps?: 'keep' | 'fill' }
  | { kind: 'insertGaps'; recordId: string; at: number; count: number; strategy?: 'consume-gaps' | 'add-columns' }
  | { kind: 'slide'; recordId: string; start: number; end: number; delta: number }
  | { kind: 'removeGapColumns'; start: number; end: number }
  | { kind: 'renameRecord'; recordId: string; header: string }
  | { kind: 'moveRecord'; recordId: string; toIndex: number }
  | { kind: 'sortRecords'; by: SortKey; direction: 'asc' | 'desc'; referenceId?: string }
  | ({ kind: 'setFeature' } & SetFeatureOp);

export type OperationKind = Operation['kind'] | 'restore' | 'bulkDelete' | 'bulkReplace' | 'removeAllGapColumns';

/** A validated, previewable change. Applying it is deterministic and reversible. */
export interface Plan {
  readonly kind: OperationKind;
  readonly summary: string;
  readonly patches: readonly Patch[];
  readonly seqEdits: readonly SeqEdit[];
  readonly effects: readonly Effect[];
  readonly warnings: readonly string[];
  readonly widthDelta: number;
}

/** Hard limit on text supplied by a user for one operation. */
export const MAX_OPERATION_TEXT = 1_000_000;

function intIn(name: string, v: number, lo: number, hi: number): void {
  if (!Number.isInteger(v) || v < lo || v > hi) {
    throw new DomainError('OUT_OF_RANGE', `${name} ${v} is outside ${lo}..${hi}.`, { name, value: v });
  }
}

function seqEdit(recordId: string, oldRow: string, startCol: number, removed: string, inserted: string): SeqEdit | null {
  const before = ungap(removed);
  const after = ungap(inserted);
  if (before === after) return null;
  return { recordId, start: buildRowIndex(oldRow).before[startCol] as number, before, after };
}

function textChecks(state: CaseState, text: string, allowGap: boolean): void {
  if (text.length === 0) throw new DomainError('NOOP', 'Nothing to enter.');
  if (text.length > MAX_OPERATION_TEXT) {
    throw new DomainError('TOO_LARGE', `Text is longer than ${MAX_OPERATION_TEXT} symbols.`, { length: text.length });
  }
  const bad = firstInvalidSymbol(state.alphabet, text, allowGap && state.aligned);
  if (bad) {
    const shown = bad.symbol.length === 1 && bad.symbol.charCodeAt(0) >= 32 ? `'${bad.symbol}'` : 'a control character';
    throw new DomainError(
      'INVALID_SYMBOL',
      `${shown} at position ${bad.index + 1} of the text is not a valid ${state.alphabet.toUpperCase()} symbol. Nothing was changed.`,
      { index: bad.index, symbol: bad.symbol },
    );
  }
}

function newRowOf(row: string, start: number, text: string): string {
  return row.slice(0, start) + text + row.slice(start + text.length);
}

/** Width of an unaligned case once one record has `newLen` symbols: the longest record sets it. */
function unalignedWidthAfter(state: CaseState, recordId: string, newLen: number): number {
  let m = newLen;
  for (const r of state.records) if (r.id !== recordId && r.row.length > m) m = r.row.length;
  return m;
}

/** "column 4" for one column, "columns 3–6" for a range; `start` is zero-based, `end` exclusive. */
function columnsText(start: number, end: number): string {
  return end - start === 1 ? `column ${start + 1}` : `columns ${start + 1}–${end}`;
}

function describeSeq(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** Build a plan from an operation. Throws DomainError and changes nothing when the operation is invalid. */
export function planOperation(state: CaseState, op: Operation): Plan {
  switch (op.kind) {
    case 'overwrite':
      return planOverwrite(state, op);
    case 'overwriteBlock':
      return planOverwriteBlock(state, op);
    case 'insertSymbols':
      return planInsertSymbols(state, op);
    case 'insertBlock':
      return planInsertBlock(state, op);
    case 'insertBlockGaps':
      return planInsertBlockGaps(state, op);
    case 'removeBlockGaps':
      return planRemoveBlockGaps(state, op);
    case 'deleteSymbols':
      return planDeleteSymbols(state, op);
    case 'deleteBlock':
      return planDeleteBlock(state, op);
    case 'fillBlock':
      return planFillBlock(state, op);
    case 'insertGaps':
      return planInsertGaps(state, op);
    case 'slide':
      return planSlide(state, op);
    case 'removeGapColumns':
      return planRemoveGapColumns(state, op);
    case 'renameRecord':
      return planRename(state, op);
    case 'moveRecord':
      return planMove(state, op);
    case 'sortRecords':
      return planSort(state, op);
    case 'setFeature':
      return planSetFeature(state, op);
  }
}

function planOverwrite(state: CaseState, op: Extract<Operation, { kind: 'overwrite' }>): Plan {
  const rec = getRecord(state, op.recordId);
  const policy = op.policy ?? 'symbols-only';
  textChecks(state, op.text, policy === 'allow-gaps');
  intIn('Start column', op.start, 0, rec.row.length);
  if (op.start + op.text.length > rec.row.length) {
    throw new DomainError('OUT_OF_RANGE', `Text runs past the last column (${rec.row.length}). Nothing was changed.`, {
      start: op.start,
    });
  }
  const removed = rec.row.slice(op.start, op.start + op.text.length);
  if (removed === op.text) throw new DomainError('NOOP', 'The entered text equals the current content.');
  if (policy === 'symbols-only') {
    const g = removed.indexOf(GAP);
    if (g >= 0) {
      throw new DomainError(
        'GAP_TARGET',
        `Column ${op.start + g + 1} is a gap. Replacing a gap changes the sequence length; insert symbols instead.`,
        { column: op.start + g },
      );
    }
  }
  const patch: Patch = { t: 'row', recordId: rec.id, start: op.start, removed, inserted: op.text };
  const se = seqEdit(rec.id, rec.row, op.start, removed, op.text);
  const newRow = rec.row.slice(0, op.start) + op.text + rec.row.slice(op.start + op.text.length);
  const eff = rowEffect(rec.id, rec.row, newRow, op.start, op.start + op.text.length, op.start + op.text.length, 'Replace');
  // Classify each changed cell by what it really is: a symbol replaced by another symbol, a symbol taken out (it becomes a
  // gap), or a gap that now holds a symbol. A symbol that becomes a gap is a removal, not a substitution.
  let subs = 0;
  let toGap = 0;
  let fromGap = 0;
  for (let i = 0; i < removed.length; i++) {
    const was = removed[i];
    const now = op.text[i];
    if (was === now) continue;
    if (now === GAP) toGap++;
    else if (was === GAP) fromGap++;
    else subs++;
  }
  const warnings: string[] = [];
  if (ungap(newRowOf(rec.row, op.start, op.text)).length === 0) {
    throw new DomainError(
      'EMPTY_RECORD',
      `This would turn every symbol of ${rec.id} into a gap and leave it with no sequence. Nothing was changed.`,
      { recordId: rec.id },
    );
  }
  if (se && se.before.length !== se.after.length) {
    const d = se.after.length - se.before.length;
    warnings.push(
      `Sequence length changes by ${d > 0 ? '+' : ''}${d}; alignment width stays ${state.width}. Later symbols keep their columns.`,
    );
  }
  const parts: string[] = [];
  if (subs > 0) parts.push(describeSeq(subs, 'substitution'));
  if (toGap > 0) parts.push(`${describeSeq(toGap, 'symbol')} removed`);
  if (fromGap > 0) parts.push(`${describeSeq(fromGap, 'gap')} filled with ${fromGap === 1 ? 'a symbol' : 'symbols'}`);
  const where = removed.length === 1 && se ? `at ${rec.id} sequence position ${eff.sequenceBefore.start + 1}` : `in ${rec.id}, columns ${op.start + 1}–${op.start + op.text.length}`;
  const detail = removed.length === 1 && se ? `, ${toGap === 1 ? `${removed} → gap` : fromGap === 1 ? `gap → ${op.text}` : `${removed} → ${op.text}`},` : '';
  const summary = parts.length === 0 ? 'Gap placement changed' : `${parts.join(', ')}${detail} ${where}`;
  return { kind: 'overwrite', summary, patches: [patch], seqEdits: se ? [se] : [], effects: [eff], warnings, widthDelta: 0 };
}

/** The most rows one pasted block may cover. */
export const MAX_BLOCK_ROWS = 1000;

/**
 * Replace the symbols under a rectangular block: `rows[i]` goes into the i-th record from `recordId` on, starting at column
 * `start`. Every row is planned exactly as a single overwrite would be, so a row that cannot be written (an invalid symbol,
 * running past the last column) refuses the whole block and names the row. Rows whose text already equals the content are left
 * out; if every row does, nothing changes and the block is refused as a no-op.
 */
function planOverwriteBlock(state: CaseState, op: Extract<Operation, { kind: 'overwriteBlock' }>): Plan {
  const first = findRecordIndex(state, op.recordId);
  if (op.rows.length === 0) throw new DomainError('NOOP', 'Nothing to enter.');
  if (op.rows.length > MAX_BLOCK_ROWS) throw new DomainError('TOO_LARGE', `A block can cover at most ${MAX_BLOCK_ROWS} rows; this one has ${op.rows.length}.`, { rows: op.rows.length });
  if (first + op.rows.length > state.records.length) {
    throw new DomainError('OUT_OF_RANGE', `The block has ${op.rows.length} rows but only ${state.records.length - first} ${state.records.length - first === 1 ? 'record follows' : 'records follow'} from here. Nothing was changed.`, { rows: op.rows.length, available: state.records.length - first });
  }
  const total = op.rows.reduce((n, r) => n + r.length, 0);
  if (total > MAX_OPERATION_TEXT) throw new DomainError('TOO_LARGE', `Text is longer than ${MAX_OPERATION_TEXT} symbols.`, { length: total });
  const patches: Patch[] = [];
  const seqEdits: SeqEdit[] = [];
  const effects: Effect[] = [];
  const warnings: string[] = [];
  let changedRows = 0;
  let cells = 0;
  op.rows.forEach((text, i) => {
    const rec = state.records[first + i] as { id: string; row: string };
    if (text.length > 0 && rec.row.slice(op.start, op.start + text.length) === text) return;
    let p: Plan;
    try {
      p = planOverwrite(state, { kind: 'overwrite', recordId: rec.id, start: op.start, text, ...(op.policy ? { policy: op.policy } : {}) });
    } catch (e) {
      if (e instanceof DomainError) throw new DomainError(e.code, `Row ${i + 1} of the block: ${e.message}`, { ...e.detail, blockRow: i + 1 });
      throw e;
    }
    patches.push(...p.patches);
    seqEdits.push(...p.seqEdits);
    effects.push(...p.effects);
    for (const w of p.warnings) warnings.push(op.rows.length > 1 ? `Row ${i + 1}: ${w}` : w);
    changedRows++;
    cells += text.length;
  });
  if (changedRows === 0) throw new DomainError('NOOP', 'The pasted block equals the current content.');
  const width = Math.max(...op.rows.map((r) => r.length));
  return {
    kind: 'overwriteBlock',
    summary: `Paste ${describeSeq(op.rows.length, 'row')} × ${describeSeq(width, 'column')} over columns ${op.start + 1}–${op.start + width} (${changedRows === op.rows.length ? 'every row changes' : `${changedRows} of ${op.rows.length} rows change`})`,
    patches,
    seqEdits,
    effects,
    warnings,
    widthDelta: 0,
  };
}

/** Insert `text` at column boundary `at`, consuming the same number of gaps found at or after `at` in the same row. */
function shiftInsert(rec: { id: string; row: string }, at: number, text: string): { removed: string; inserted: string } {
  const n = text.length;
  let seen = 0;
  let end = at;
  while (end < rec.row.length && seen < n) {
    if (rec.row[end] === GAP) seen++;
    end++;
  }
  if (seen < n) {
    throw new DomainError(
      'NO_GAP_SPACE',
      `Only ${seen} gap${seen === 1 ? ' follows' : 's follow'} column ${at}; ${n} needed. Add columns instead, or make room first.`,
      { available: seen, needed: n },
    );
  }
  const seg = rec.row.slice(at, end);
  return { removed: seg, inserted: text + seg.split(GAP).join('') };
}

function planInsertSymbols(state: CaseState, op: Extract<Operation, { kind: 'insertSymbols' }>): Plan {
  const rec = getRecord(state, op.recordId);
  textChecks(state, op.text, false);
  intIn('Insertion boundary', op.at, 0, rec.row.length);
  const n = op.text.length;
  const warnings: string[] = [];
  const patches: Patch[] = [];
  let widthDelta = 0;
  let effect: Effect;
  if (!state.aligned) {
    patches.push({ t: 'row', recordId: rec.id, start: op.at, removed: '', inserted: op.text });
    effect = rowEffect(rec.id, rec.row, rec.row.slice(0, op.at) + op.text + rec.row.slice(op.at), op.at, op.at, op.at + n, 'Insert');
    widthDelta = Math.max(0, rec.row.length + n - state.width);
  } else if (op.strategy === 'add-columns') {
    for (const r of state.records) {
      patches.push({ t: 'row', recordId: r.id, start: op.at, removed: '', inserted: r.id === rec.id ? op.text : GAP.repeat(n) });
    }
    widthDelta = n;
    effect = rowEffect(rec.id, rec.row, rec.row.slice(0, op.at) + op.text + rec.row.slice(op.at), op.at, op.at, op.at + n, 'Insert');
    warnings.push(`Adds ${describeSeq(n, 'column')}; every other row receives gaps there. No other sequence changes.`);
  } else if (op.strategy === 'consume-gaps') {
    const { removed, inserted } = shiftInsert(rec, op.at, op.text);
    patches.push({ t: 'row', recordId: rec.id, start: op.at, removed, inserted });
    effect = rowEffect(rec.id, rec.row, rec.row.slice(0, op.at) + inserted + rec.row.slice(op.at + removed.length), op.at, op.at + removed.length, op.at + inserted.length, 'Insert');
    warnings.push(`Uses ${describeSeq(n, 'gap')} to the right in this row; later symbols move ${n} column${n === 1 ? '' : 's'}. Width unchanged.`);
  } else {
    throw new DomainError(
      'STRATEGY_REQUIRED',
      'This row is part of an alignment. Choose how to keep it aligned: use gaps to the right, or add columns.',
      { options: ['consume-gaps', 'add-columns'] },
    );
  }
  const se = seqEdit(rec.id, rec.row, op.at, '', op.text) as SeqEdit;
  return {
    kind: 'insertSymbols',
    summary: `Insert ${describeSeq(n, 'symbol')} ${op.text.length <= 12 ? op.text : op.text.slice(0, 12) + '…'} into ${rec.id} at sequence position ${effect.sequenceBefore.start + 1}`,
    patches,
    seqEdits: [se],
    effects: [effect],
    warnings,
    widthDelta,
  };
}

/**
 * The records a block of `count` rows covers, from `recordId` on. A block that runs past the last record, has no row or has too
 * many rows is refused before anything else is looked at.
 */
function blockOf(state: CaseState, recordId: string, count: number): { first: number; recs: readonly SeqRecord[] } {
  const first = findRecordIndex(state, recordId);
  if (!Number.isInteger(count) || count < 1) throw new DomainError('OUT_OF_RANGE', `A block needs at least one row; this one has ${count}.`, { rows: count });
  if (count > MAX_BLOCK_ROWS) throw new DomainError('TOO_LARGE', `A block can cover at most ${MAX_BLOCK_ROWS} rows; this one has ${count}.`, { rows: count });
  const available = state.records.length - first;
  if (count > available) {
    throw new DomainError('OUT_OF_RANGE', `The block has ${count} rows but only ${available} ${available === 1 ? 'record follows' : 'records follow'} from here. Nothing was changed.`, { rows: count, available });
  }
  return { first, recs: state.records.slice(first, first + count) };
}

/** Run one row's step; a refusal is reported with the row of the block it came from, and nothing is changed. */
function inBlockRow<T>(i: number, step: () => T): T {
  try {
    return step();
  } catch (e) {
    if (e instanceof DomainError) throw new DomainError(e.code, `Row ${i + 1} of the block: ${e.message}`, { ...e.detail, blockRow: i + 1 });
    throw e;
  }
}

/**
 * Insert rows of symbols into consecutive records at one column boundary: `rows[i]` goes into the i-th record from `recordId`
 * on. Every row is placed exactly as `insertSymbols` places one row, and any row that cannot be placed refuses the whole block
 * and names the row. In an aligned case a row may also hold gaps (so a block copied from another alignment keeps its shape), and
 * the choice is the same as for one row: each row uses gaps to its right (width stays) or the alignment gets new columns, where
 * the records outside the block receive gaps and a shorter row is filled with gaps to the width of the longest.
 */
function planInsertBlock(state: CaseState, op: Extract<Operation, { kind: 'insertBlock' }>): Plan {
  if (op.rows.length === 0) throw new DomainError('NOOP', 'Nothing to enter.');
  const { first, recs } = blockOf(state, op.recordId, op.rows.length);
  const total = op.rows.reduce((n, r) => n + r.length, 0);
  if (total > MAX_OPERATION_TEXT) throw new DomainError('TOO_LARGE', `Text is longer than ${MAX_OPERATION_TEXT} symbols.`, { length: total });
  op.rows.forEach((text, i) => inBlockRow(i, () => textChecks(state, text, true)));
  const aligned = state.aligned;
  if (aligned) {
    intIn('Insertion boundary', op.at, 0, state.width);
    if (op.strategy !== 'consume-gaps' && op.strategy !== 'add-columns') {
      throw new DomainError('STRATEGY_REQUIRED', 'These rows are part of an alignment. Choose how to keep it aligned: use gaps to the right, or add columns.', { options: ['consume-gaps', 'add-columns'] });
    }
  } else {
    recs.forEach((rec, i) => inBlockRow(i, () => intIn('Insertion boundary', op.at, 0, rec.row.length)));
  }
  const add = aligned && op.strategy === 'add-columns';
  const widest = Math.max(...op.rows.map((r) => r.length));
  const patches: Patch[] = [];
  const effects: Effect[] = [];
  const seqEdits: SeqEdit[] = [];
  const warnings: string[] = [];
  state.records.forEach((rec, idx) => {
    const i = idx - first;
    if (i < 0 || i >= recs.length) {
      // A record outside the block only takes part when columns are added: it receives gaps there.
      if (add) patches.push({ t: 'row', recordId: rec.id, start: op.at, removed: '', inserted: GAP.repeat(widest) });
      return;
    }
    const text = op.rows[i] as string;
    let removed = '';
    let inserted = text;
    if (aligned && !add) ({ removed, inserted } = inBlockRow(i, () => shiftInsert(rec, op.at, text)));
    else if (add) inserted = text + GAP.repeat(widest - text.length);
    patches.push({ t: 'row', recordId: rec.id, start: op.at, removed, inserted });
    const label = ungap(text).length > 0 ? 'Insert' : 'Gap';
    effects.push(rowEffect(rec.id, rec.row, rec.row.slice(0, op.at) + inserted + rec.row.slice(op.at + removed.length), op.at, op.at + removed.length, op.at + inserted.length, label));
    const se = seqEdit(rec.id, rec.row, op.at, '', text);
    if (se) seqEdits.push(se);
  });
  let widthDelta = 0;
  if (add) {
    widthDelta = widest;
    const others = state.records.length - recs.length;
    if (others > 0) warnings.push(`Adds ${describeSeq(widest, 'column')}; the ${others} other ${others === 1 ? 'row receives' : 'rows receive'} gaps there. No other sequence changes.`);
    else warnings.push(`Adds ${describeSeq(widest, 'column')} to every row.`);
    const shorter = op.rows.filter((r) => r.length < widest).length;
    if (shorter > 0) warnings.push(`${describeSeq(shorter, 'row')} ${shorter === 1 ? 'is' : 'are'} shorter than the longest and ${shorter === 1 ? 'is' : 'are'} filled with gaps on the right.`);
  } else if (aligned) {
    warnings.push(`Each row uses gaps to its right for what it receives; later symbols move right and the width stays ${state.width}.`);
  } else {
    let width = 0;
    state.records.forEach((rec, idx) => {
      const i = idx - first;
      width = Math.max(width, rec.row.length + (i >= 0 && i < recs.length ? (op.rows[i] as string).length : 0));
    });
    widthDelta = width - state.width;
    if (widthDelta !== 0) warnings.push(`The longest sequence gets longer, so the case width changes by +${widthDelta}.`);
  }
  const widthText = op.rows.every((r) => r.length === widest) ? describeSeq(widest, 'column') : `up to ${describeSeq(widest, 'column')}`;
  return {
    kind: 'insertBlock',
    summary: `Insert ${describeSeq(op.rows.length, 'row')} × ${widthText} ${aligned ? `before column ${op.at + 1}` : `at position ${op.at + 1}`}`,
    patches,
    seqEdits,
    effects,
    warnings,
    widthDelta,
  };
}

/**
 * Put `count` gaps in front of column `at` in each of `rowCount` consecutive records, so that the symbols from there on move to
 * the right in those rows only. 'consume-gaps' uses gap space to the right in each row (the width stays; a row without enough
 * refuses the block); 'widen' adds `count` columns, where the block's rows get the gaps at `at` and every other row gets gaps at
 * its right end. No symbol changes in either case.
 */
function planInsertBlockGaps(state: CaseState, op: Extract<Operation, { kind: 'insertBlockGaps' }>): Plan {
  if (!state.aligned) throw new DomainError('UNSUPPORTED', 'Gaps exist only in aligned cases.');
  const { first, recs } = blockOf(state, op.recordId, op.rowCount);
  intIn('Insertion boundary', op.at, 0, state.width);
  intIn('Gap count', op.count, 1, 10_000);
  if (op.strategy !== 'consume-gaps' && op.strategy !== 'widen') {
    throw new DomainError('STRATEGY_REQUIRED', 'Choose: use gap space to the right in each row, or widen the alignment.', { options: ['consume-gaps', 'widen'] });
  }
  const gaps = GAP.repeat(op.count);
  const patches: Patch[] = [];
  const effects: Effect[] = [];
  const warnings: string[] = ['Gap-only change: every sequence stays exactly as it was.'];
  let unchanged = 0;
  let widthDelta = 0;
  if (op.strategy === 'consume-gaps') {
    recs.forEach((rec, i) => {
      const { removed, inserted } = inBlockRow(i, () => shiftInsert(rec, op.at, gaps));
      // Gaps already sit where the new ones would go and are used up by them, so the row would not change at all.
      if (removed === inserted) { unchanged++; return; }
      patches.push({ t: 'row', recordId: rec.id, start: op.at, removed, inserted });
      effects.push(rowEffect(rec.id, rec.row, rec.row.slice(0, op.at) + inserted + rec.row.slice(op.at + removed.length), op.at, op.at + removed.length, op.at + inserted.length, 'Gap'));
    });
    if (patches.length === 0) {
      throw new DomainError('NOOP', 'Every row of the block already has gaps there, so inserting gaps would change nothing.');
    }
    warnings.push(`Uses gaps to the right in each row; no symbol is discarded and the width stays ${state.width}.`);
    if (unchanged > 0) warnings.push(`${describeSeq(unchanged, 'row')} already ${unchanged === 1 ? 'has' : 'have'} gaps there and ${unchanged === 1 ? 'is' : 'are'} left as ${unchanged === 1 ? 'it is' : 'they are'}.`);
  } else {
    widthDelta = op.count;
    let allGap = true;
    state.records.forEach((rec, idx) => {
      const i = idx - first;
      if (i < 0 || i >= recs.length) {
        patches.push({ t: 'row', recordId: rec.id, start: state.width, removed: '', inserted: gaps });
        return;
      }
      const next = rec.row.slice(0, op.at) + gaps + rec.row.slice(op.at);
      if (ungap(next.slice(next.length - op.count)).length > 0) allGap = false;
      patches.push({ t: 'row', recordId: rec.id, start: op.at, removed: '', inserted: gaps });
      effects.push(rowEffect(rec.id, rec.row, next, op.at, op.at, op.at + op.count, 'Gap'));
    });
    const others = state.records.length - recs.length;
    warnings.push(others > 0
      ? `Adds ${describeSeq(op.count, 'column')}: these rows get the gaps at column ${op.at + 1}; the ${others} other ${others === 1 ? 'row gets' : 'rows get'} gaps at the right end.`
      : `Adds ${describeSeq(op.count, 'gap column')} to every row.`);
    if (allGap) warnings.push(`The last ${describeSeq(op.count, 'column')} will be gaps in every row. Remove All-Gap Columns takes them out again.`);
  }
  return {
    kind: 'insertBlockGaps',
    summary: `Insert ${describeSeq(op.count, 'gap')} into ${describeSeq(op.rowCount, 'row')} before column ${op.at + 1}`,
    patches,
    seqEdits: [],
    effects,
    warnings,
    widthDelta,
  };
}

/**
 * Close up the gaps under a block: in each of `rowCount` consecutive records the gaps in columns [start, end) are taken out, the
 * rest of the row moves left over them and as many gaps are added at the row's right end, so the width stays. Rows without a gap
 * there stay as they are. No symbol changes, so Undo and every sequence are exact.
 */
function planRemoveBlockGaps(state: CaseState, op: Extract<Operation, { kind: 'removeBlockGaps' }>): Plan {
  if (!state.aligned) throw new DomainError('UNSUPPORTED', 'Gaps exist only in aligned cases.');
  const { recs } = blockOf(state, op.recordId, op.rowCount);
  intIn('Start column', op.start, 0, state.width);
  intIn('End column', op.end, op.start + 1, state.width);
  const patches: Patch[] = [];
  const effects: Effect[] = [];
  let totalGaps = 0;
  let mostGaps = 0;
  let rowsWithGaps = 0;
  for (const rec of recs) {
    const row = rec.row;
    const edits: SpanEdit[] = [];
    let k = 0;
    for (let i = op.start; i < op.end; ) {
      if (row[i] !== GAP) { i++; continue; }
      let j = i;
      while (j < op.end && row[j] === GAP) j++;
      edits.push({ at: i, removed: row.slice(i, j), inserted: '' });
      k += j - i;
      i = j;
    }
    if (k === 0) continue;
    edits.push({ at: row.length, removed: '', inserted: GAP.repeat(k) });
    patches.push({ t: 'spans', recordId: rec.id, edits });
    const kept = row.slice(op.start, op.end).split(GAP).join('');
    const next = row.slice(0, op.start) + kept + row.slice(op.end) + GAP.repeat(k);
    effects.push(rowEffect(rec.id, row, next, op.start, op.end, op.end - k, 'Remove gaps'));
    totalGaps += k;
    mostGaps = Math.max(mostGaps, k);
    rowsWithGaps++;
  }
  if (rowsWithGaps === 0) throw new DomainError('NOOP', 'The block holds no gaps, so there is nothing to close up.');
  const warnings = ['Gap-only change: every sequence stays exactly as it was.'];
  warnings.push(`The rest of ${rowsWithGaps === 1 ? 'this row moves' : 'each of these rows moves'} left by the number of gaps taken out (up to ${mostGaps}), and the same number of gaps is added at its right end. The width stays ${state.width}.`);
  const without = recs.length - rowsWithGaps;
  if (without > 0) warnings.push(`${describeSeq(without, 'row')} ${without === 1 ? 'has' : 'have'} no gap in these columns and ${without === 1 ? 'stays' : 'stay'} as ${without === 1 ? 'it is' : 'they are'}.`);
  return {
    kind: 'removeBlockGaps',
    summary: `Close ${describeSeq(totalGaps, 'gap')} in ${describeSeq(rowsWithGaps, 'row')}, columns ${op.start + 1}–${op.end}`,
    patches,
    seqEdits: [],
    effects,
    warnings,
    widthDelta: 0,
  };
}

/**
 * Delete the symbols under a rectangle: columns [start, end) of `rowCount` consecutive records. In an aligned case the way the
 * alignment adapts must be chosen, as for one row:
 * - 'leave-gaps': the deleted symbols become gaps; every column stays where it is and so does the width.
 * - 'close-up': the cells of the rectangle are cut out of each of these rows, the rest of the row moves left over them and as many
 *   gaps are added at its right end, so the width stays. Rows outside the block keep their columns.
 * - 'remove-columns': the columns are taken out of every row and the width shrinks; allowed only if every row outside the block
 *   holds nothing but gaps there, so no symbol outside the block is lost.
 * In an unaligned case each row simply loses the symbols in the columns it has. A row that would be left without a symbol, or that
 * holds no symbol there under 'leave-gaps', is handled as for one row (refused, or left as it is). If no row holds a symbol under
 * the block there is nothing to delete and the operation is refused.
 */
function planDeleteBlock(state: CaseState, op: Extract<Operation, { kind: 'deleteBlock' }>): Plan {
  const { first, recs } = blockOf(state, op.recordId, op.rowCount);
  intIn('Start column', op.start, 0, state.width);
  intIn('End column', op.end, op.start + 1, state.width);
  const aligned = state.aligned;
  const span = op.end - op.start;
  const strategy = op.strategy;
  if (aligned && strategy !== 'leave-gaps' && strategy !== 'close-up' && strategy !== 'remove-columns') {
    throw new DomainError('STRATEGY_REQUIRED', 'These rows are part of an alignment. Choose: leave gaps in place, close up the rows, or remove the columns.', { options: ['leave-gaps', 'close-up', 'remove-columns'] });
  }
  if (aligned && strategy === 'remove-columns') {
    state.records.forEach((r, idx) => {
      if (idx >= first && idx < first + recs.length) return;
      if (ungap(r.row.slice(op.start, op.end)).length > 0) {
        throw new DomainError('COLUMN_NOT_EMPTY', `Row ${r.id} has symbols in these columns. Removing the columns would delete them too. Nothing was changed.`, { recordId: r.id });
      }
    });
  }
  const patches: Patch[] = [];
  const seqEdits: SeqEdit[] = [];
  const effects: Effect[] = [];
  const warnings: string[] = [];
  const gone = new Map<string, number>();
  let total = 0;
  let rowsHit = 0;
  let rowsWithout = 0;
  recs.forEach((rec, i) => {
    const row = rec.row;
    const lo = op.start;
    const hi = Math.min(op.end, row.length);
    const removed = lo < hi ? row.slice(lo, hi) : '';
    const n = ungap(removed).length;
    if (n > 0 && ungap(row).length - n === 0) {
      inBlockRow(i, () => {
        throw new DomainError('EMPTY_RECORD', `This would delete every symbol of ${rec.id}. A record cannot be left without a sequence, so nothing was changed.`, { recordId: rec.id });
      });
    }
    if (n === 0) rowsWithout++;
    else { total += n; rowsHit++; }
    gone.set(rec.id, n);
    let next: string | null = null;
    if (!aligned) {
      if (n === 0) return;
      patches.push({ t: 'row', recordId: rec.id, start: lo, removed, inserted: '' });
      next = row.slice(0, lo) + row.slice(hi);
      effects.push(rowEffect(rec.id, row, next, lo, hi, lo, 'Delete'));
    } else if (strategy === 'leave-gaps') {
      if (n === 0) return;
      const gaps = GAP.repeat(span);
      patches.push({ t: 'row', recordId: rec.id, start: lo, removed, inserted: gaps });
      next = row.slice(0, lo) + gaps + row.slice(hi);
      effects.push(rowEffect(rec.id, row, next, lo, hi, hi, 'Delete'));
    } else if (strategy === 'close-up') {
      next = row.slice(0, lo) + row.slice(hi) + GAP.repeat(span);
      if (next === row) return;
      patches.push({ t: 'spans', recordId: rec.id, edits: [{ at: lo, removed, inserted: '' }, { at: row.length, removed: '', inserted: GAP.repeat(span) }] });
      effects.push(rowEffect(rec.id, row, next, lo, hi, lo, 'Delete'));
    } else {
      // The columns leave every row of the block, one that holds only gaps there included.
      patches.push({ t: 'row', recordId: rec.id, start: lo, removed, inserted: '' });
      next = row.slice(0, lo) + row.slice(hi);
      if (n > 0) effects.push(rowEffect(rec.id, row, next, lo, hi, lo, 'Delete'));
    }
    const se = n > 0 ? seqEdit(rec.id, row, lo, removed, '') : null;
    if (se) seqEdits.push(se);
  });
  if (total === 0) {
    throw new DomainError('NOOP', 'The block holds no symbols, only gaps, so there is nothing to delete. To close gaps use Close gaps; to drop columns that are gaps in every record use Remove All-Gap Columns.', { gapOnly: true });
  }
  let widthDelta = 0;
  if (aligned && strategy === 'remove-columns') {
    // The columns leave every row, the rows outside the block included (they hold gaps only there).
    state.records.forEach((r, idx) => {
      if (idx >= first && idx < first + recs.length) return;
      patches.push({ t: 'row', recordId: r.id, start: op.start, removed: r.row.slice(op.start, op.end), inserted: '' });
    });
    widthDelta = -span;
    warnings.push(`Removes ${describeSeq(span, 'column')} from every row; the ${state.records.length - recs.length === 0 ? 'rows' : 'rows outside the block'} hold only gaps there.`);
  } else if (aligned && strategy === 'close-up') {
    warnings.push(`The rest of each of these rows moves left by ${describeSeq(span, 'column')}, and ${span === 1 ? 'a gap is' : `${span} gaps are`} added at its right end. The width stays ${state.width}.`);
    if (state.records.length > recs.length) warnings.push('Rows outside the block keep their columns, so they no longer line up with these rows to the right of the block.');
  } else if (aligned) {
    warnings.push('Columns stay in place; the deleted symbols become gaps.');
  } else {
    let widest = 0;
    for (const r of state.records) widest = Math.max(widest, r.row.length - (gone.get(r.id) ?? 0));
    widthDelta = widest - state.width;
    if (widthDelta !== 0) warnings.push(`The longest sequence gets shorter, so the case width changes by ${widthDelta}.`);
  }
  if (rowsWithout > 0 && strategy !== 'close-up' && strategy !== 'remove-columns') {
    warnings.push(`${describeSeq(rowsWithout, 'row')} hold${rowsWithout === 1 ? 's' : ''} no symbol in these columns and ${rowsWithout === 1 ? 'stays' : 'stay'} as ${rowsWithout === 1 ? 'it is' : 'they are'}.`);
  } else if (rowsWithout > 0) {
    warnings.push(`${describeSeq(rowsWithout, 'row')} hold${rowsWithout === 1 ? 's' : ''} only gaps in these columns; ${rowsWithout === 1 ? 'it' : 'they'} still ${rowsWithout === 1 ? 'moves' : 'move'} with the rest of the block.`);
  }
  const how = !aligned ? '' : strategy === 'leave-gaps' ? ', leaving gaps' : strategy === 'close-up' ? ', closing up the rows' : ', removing the columns';
  return {
    kind: 'deleteBlock',
    summary: `Delete ${describeSeq(total, 'symbol')} in ${describeSeq(rowsHit, 'row')}, ${columnsText(op.start, op.end)}${how}`,
    patches,
    seqEdits,
    effects,
    warnings,
    widthDelta,
  };
}

/**
 * Put one symbol into every cell of a rectangle: columns [start, end) of `rowCount` consecutive records (to mask a stretch with
 * N or X, or to correct it). In an alignment a gap in the rectangle must be dealt with on purpose: 'keep' leaves gaps as they are
 * and replaces only the symbols, so no sequence changes length and no column moves; 'fill' puts the symbol into the gaps too, so
 * those sequences get longer. Unaligned rows are filled where they have symbols (a row shorter than the block is not extended).
 * The symbol is used exactly as given: it does not follow the case of the symbol it replaces.
 */
function planFillBlock(state: CaseState, op: Extract<Operation, { kind: 'fillBlock' }>): Plan {
  const { recs } = blockOf(state, op.recordId, op.rowCount);
  intIn('Start column', op.start, 0, state.width);
  intIn('End column', op.end, op.start + 1, state.width);
  const shown = (t: string): string => (t.length === 1 && t.charCodeAt(0) >= 32 ? `'${t}'` : 'that');
  if (op.symbol.length !== 1) {
    throw new DomainError('INVALID_SYMBOL', op.symbol.length === 0 ? 'Enter the one symbol to fill the block with.' : `A block is filled with one symbol; ${op.symbol.length} were entered.`, { length: op.symbol.length });
  }
  if (op.symbol === GAP) {
    throw new DomainError('INVALID_SYMBOL', "A block cannot be filled with a gap here. To turn the symbols under it into gaps, delete them and choose 'leave gaps'.", { symbol: op.symbol });
  }
  if (firstInvalidSymbol(state.alphabet, op.symbol, false)) {
    throw new DomainError('INVALID_SYMBOL', `${shown(op.symbol)} is not a valid ${state.alphabet.toUpperCase()} symbol. Nothing was changed.`, { symbol: op.symbol });
  }
  const aligned = state.aligned;
  let anyGap = false;
  if (aligned) for (const rec of recs) if (rec.row.slice(op.start, op.end).includes(GAP)) { anyGap = true; break; }
  if (anyGap && op.gaps !== 'keep' && op.gaps !== 'fill') {
    throw new DomainError('STRATEGY_REQUIRED', 'The block holds gaps. Choose: leave the gaps as they are, or fill them with the symbol too.', { options: ['keep', 'fill'] });
  }
  const fillGaps = anyGap && op.gaps === 'fill';
  const patches: Patch[] = [];
  const seqEdits: SeqEdit[] = [];
  const effects: Effect[] = [];
  const warnings: string[] = [];
  let replaced = 0;
  let filled = 0;
  let lower = 0;
  let changedRows = 0;
  let shortRows = 0;
  recs.forEach((rec, i) => {
    const lo = op.start;
    const hi = Math.min(op.end, rec.row.length);
    if (lo >= hi) { shortRows++; return; }
    if (hi < op.end) shortRows++;
    const cur = rec.row.slice(lo, hi);
    let text = '';
    let r = 0;
    let f = 0;
    let lc = 0;
    for (const c of cur) {
      if (c === GAP) {
        if (fillGaps) { text += op.symbol; f++; } else text += c;
      } else {
        text += op.symbol;
        if (c !== op.symbol) { r++; if (c !== c.toUpperCase()) lc++; }
      }
    }
    if (text === cur) return;
    const p = inBlockRow(i, () => planOverwrite(state, { kind: 'overwrite', recordId: rec.id, start: lo, text, policy: 'allow-gaps' }));
    patches.push(...p.patches);
    seqEdits.push(...p.seqEdits);
    effects.push(...p.effects);
    replaced += r;
    filled += f;
    lower += lc;
    changedRows++;
  });
  if (changedRows === 0) {
    throw new DomainError('NOOP', anyGap && !fillGaps ? `Every symbol under the block is already ${shown(op.symbol)}; the gaps are left as they are.` : `Every cell of the block already holds ${shown(op.symbol)}.`);
  }
  const cells = replaced + filled;
  if (anyGap && !fillGaps) warnings.push('Gaps in the block stay gaps, so no sequence changes length and no column moves.');
  if (filled > 0) warnings.push(`${describeSeq(filled, 'gap')} become${filled === 1 ? 's' : ''} ${shown(op.symbol)}, so these sequences get longer by that many; the alignment width stays ${state.width}.`);
  if (lower > 0 && op.symbol !== op.symbol.toLowerCase()) warnings.push(`${describeSeq(lower, 'lower-case symbol')} (for example a masked region) ${lower === 1 ? 'is' : 'are'} replaced by an upper-case symbol.`);
  if (shortRows > 0) warnings.push(`${describeSeq(shortRows, 'row')} ${shortRows === 1 ? 'is' : 'are'} shorter than the block; only the symbols they have are replaced, and no row is made longer.`);
  return {
    kind: 'fillBlock',
    summary: `Fill ${describeSeq(cells, 'cell')} with ${shown(op.symbol)} in ${describeSeq(changedRows, 'row')}, ${columnsText(op.start, op.end)}${filled > 0 ? ` (${describeSeq(filled, 'gap')} included)` : ''}`,
    patches,
    seqEdits,
    effects,
    warnings,
    widthDelta: 0,
  };
}

function planDeleteSymbols(state: CaseState, op: Extract<Operation, { kind: 'deleteSymbols' }>): Plan {
  const rec = getRecord(state, op.recordId);
  intIn('Start column', op.start, 0, rec.row.length);
  intIn('End column', op.end, op.start, rec.row.length);
  const removed = rec.row.slice(op.start, op.end);
  const n = ungap(removed).length;
  if (n === 0) {
    throw new DomainError(
      'NOOP',
      removed.length > 0
        ? 'The selection holds only gaps, so there is no symbol to delete. To remove columns that are gaps in every record use Remove All-Gap Columns; to drop gaps from a sequence make an unaligned copy.'
        : 'The selection holds no symbols to delete.',
      { gapOnly: removed.length > 0 },
    );
  }
  const warnings: string[] = [];
  const patches: Patch[] = [];
  let widthDelta = 0;
  const remaining = ungap(rec.row.slice(0, op.start)).length + ungap(rec.row.slice(op.end)).length;
  if (remaining === 0) {
    throw new DomainError(
      'EMPTY_RECORD',
      `This would delete every symbol of ${rec.id}. A record cannot be left without a sequence, so nothing was changed.`,
      { recordId: rec.id },
    );
  }
  if (ungap(rec.row.slice(op.end)).length === 0) {
    warnings.push(`This removes the last ${n === 1 ? 'symbol' : `${n} symbols`} of ${rec.id}; its sequence will end at position ${remaining}.`);
  }
  if (!state.aligned) {
    patches.push({ t: 'row', recordId: rec.id, start: op.start, removed, inserted: '' });
    widthDelta = unalignedWidthAfter(state, rec.id, rec.row.length - removed.length) - state.width;
    if (widthDelta !== 0) warnings.push(`The longest sequence gets shorter, so the case width changes by ${widthDelta}.`);
  } else if (op.strategy === 'leave-gaps') {
    patches.push({ t: 'row', recordId: rec.id, start: op.start, removed, inserted: GAP.repeat(removed.length) });
    warnings.push('Columns stay in place; the deleted symbols become gaps.');
  } else if (op.strategy === 'remove-columns') {
    for (const r of state.records) {
      if (r.id === rec.id) continue;
      const other = r.row.slice(op.start, op.end);
      if (ungap(other).length > 0) {
        throw new DomainError(
          'COLUMN_NOT_EMPTY',
          `Row ${r.id} has symbols in these columns. Removing the columns would delete them too. Nothing was changed.`,
          { recordId: r.id },
        );
      }
    }
    for (const r of state.records) patches.push({ t: 'row', recordId: r.id, start: op.start, removed: r.row.slice(op.start, op.end), inserted: '' });
    widthDelta = -(op.end - op.start);
    warnings.push(`Removes ${describeSeq(op.end - op.start, 'column')} from every row (all other rows are gaps there).`);
  } else {
    throw new DomainError(
      'STRATEGY_REQUIRED',
      'This row is part of an alignment. Choose: leave gaps in place, or remove the columns.',
      { options: ['leave-gaps', 'remove-columns'] },
    );
  }
  const se = seqEdit(rec.id, rec.row, op.start, removed, '') as SeqEdit;
  const first = patches.find((p) => p.t === 'row' && p.recordId === rec.id) as Extract<Patch, { t: 'row' }>;
  const newRow = rec.row.slice(0, op.start) + first.inserted + rec.row.slice(op.end);
  const effect = rowEffect(rec.id, rec.row, newRow, op.start, op.end, op.start + first.inserted.length, 'Delete');
  return {
    kind: 'deleteSymbols',
    summary: `Delete ${describeSeq(n, 'symbol')} from ${rec.id}, sequence positions ${effect.sequenceBefore.start + 1}–${effect.sequenceBefore.end}`,
    patches,
    seqEdits: [se],
    effects: [effect],
    warnings,
    widthDelta,
  };
}

function planInsertGaps(state: CaseState, op: Extract<Operation, { kind: 'insertGaps' }>): Plan {
  if (!state.aligned) throw new DomainError('UNSUPPORTED', 'Gaps exist only in aligned cases.');
  const rec = getRecord(state, op.recordId);
  intIn('Insertion boundary', op.at, 0, rec.row.length);
  intIn('Gap count', op.count, 1, 10_000);
  const gaps = GAP.repeat(op.count);
  const patches: Patch[] = [];
  let widthDelta = 0;
  const warnings: string[] = [];
  let effect: Effect;
  if (op.strategy === 'add-columns') {
    for (const r of state.records) patches.push({ t: 'row', recordId: r.id, start: op.at, removed: '', inserted: gaps });
    widthDelta = op.count;
    effect = rowEffect(rec.id, rec.row, rec.row.slice(0, op.at) + gaps + rec.row.slice(op.at), op.at, op.at, op.at + op.count, 'Gap');
    warnings.push(`Adds ${describeSeq(op.count, 'gap column')} to every row.`);
  } else if (op.strategy === 'consume-gaps') {
    const { removed, inserted } = shiftInsert(rec, op.at, gaps);
    patches.push({ t: 'row', recordId: rec.id, start: op.at, removed, inserted });
    effect = rowEffect(rec.id, rec.row, rec.row.slice(0, op.at) + inserted + rec.row.slice(op.at + removed.length), op.at, op.at + removed.length, op.at + inserted.length, 'Gap');
    warnings.push('Uses existing gap space to the right; no symbol is discarded.');
  } else {
    throw new DomainError('STRATEGY_REQUIRED', 'Choose: use gap space to the right, or add gap columns.', {
      options: ['consume-gaps', 'add-columns'],
    });
  }
  return {
    kind: 'insertGaps',
    summary: `Insert ${describeSeq(op.count, 'gap')} into ${rec.id} before column ${op.at + 1}`,
    patches,
    seqEdits: [],
    effects: [effect],
    warnings,
    widthDelta,
  };
}

function planSlide(state: CaseState, op: Extract<Operation, { kind: 'slide' }>): Plan {
  if (!state.aligned) throw new DomainError('UNSUPPORTED', 'Sliding applies to aligned cases.');
  const rec = getRecord(state, op.recordId);
  intIn('Start column', op.start, 0, rec.row.length);
  intIn('End column', op.end, op.start + 1, rec.row.length);
  intIn('Distance', op.delta, -rec.row.length, rec.row.length);
  if (op.delta === 0) throw new DomainError('NOOP', 'Distance is zero.');
  const d = Math.abs(op.delta);
  const lo = op.delta > 0 ? op.start : op.start + op.delta;
  const hi = op.delta > 0 ? op.end + op.delta : op.end;
  if (lo < 0 || hi > rec.row.length) throw new DomainError('OUT_OF_RANGE', 'The block would leave the alignment.', { lo, hi });
  const block = rec.row.slice(op.start, op.end);
  const target = op.delta > 0 ? rec.row.slice(op.end, op.end + d) : rec.row.slice(op.start - d, op.start);
  if (ungap(target).length > 0) {
    throw new DomainError(
      'NO_GAP_SPACE',
      `Moving ${d} column${d === 1 ? '' : 's'} would pass over a symbol. Only gap space can be used; nothing is discarded.`,
      { requested: op.delta },
    );
  }
  const removed = rec.row.slice(lo, hi);
  const inserted = op.delta > 0 ? target + block : block + target;
  if (removed === inserted) throw new DomainError('NOOP', 'Moving this block changes nothing.');
  const newRow = rec.row.slice(0, lo) + inserted + rec.row.slice(hi);
  return {
    kind: 'slide',
    summary: `Move columns ${op.start + 1}–${op.end} of ${rec.id} ${op.delta > 0 ? 'right' : 'left'} by ${d}`,
    patches: [{ t: 'row', recordId: rec.id, start: lo, removed, inserted }],
    seqEdits: [],
    effects: [rowEffect(rec.id, rec.row, newRow, lo, hi, hi, 'Move')],
    warnings: ['Gap-only change: every sequence stays exactly as it was.'],
    widthDelta: 0,
  };
}

function planRemoveGapColumns(state: CaseState, op: Extract<Operation, { kind: 'removeGapColumns' }>): Plan {
  if (!state.aligned) throw new DomainError('UNSUPPORTED', 'Columns exist only in aligned cases.');
  intIn('Start column', op.start, 0, state.width);
  intIn('End column', op.end, op.start + 1, state.width);
  for (const r of state.records) {
    if (ungap(r.row.slice(op.start, op.end)).length > 0) {
      throw new DomainError('COLUMN_NOT_EMPTY', `Row ${r.id} has symbols in these columns. Nothing was changed.`, { recordId: r.id });
    }
  }
  const n = op.end - op.start;
  const first = state.records[0];
  if (!first) throw new DomainError('NOOP', 'No records.');
  return {
    kind: 'removeGapColumns',
    summary: `Remove ${describeSeq(n, 'all-gap column')} (${op.start + 1}–${op.end})`,
    patches: state.records.map((r) => ({ t: 'row', recordId: r.id, start: op.start, removed: r.row.slice(op.start, op.end), inserted: '' }) as Patch),
    seqEdits: [],
    effects: [rowEffect(first.id, first.row, first.row.slice(0, op.start) + first.row.slice(op.end), op.start, op.end, op.start, 'Remove columns')],
    warnings: ['Gap-only change: every sequence stays exactly as it was.'],
    widthDelta: -n,
  };
}

function planRename(state: CaseState, op: Extract<Operation, { kind: 'renameRecord' }>): Plan {
  const rec = getRecord(state, op.recordId);
  if (/[\r\n]/.test(op.header)) throw new DomainError('INVALID_SYMBOL', 'A header cannot contain line breaks.');
  if (op.header === rec.header) throw new DomainError('NOOP', 'The header is unchanged.');
  const warnings: string[] = [];
  if (state.records.some((r) => r.id !== rec.id && r.header === op.header)) {
    warnings.push('Another record already has this header. Records keep distinct internal IDs.');
  }
  return {
    kind: 'renameRecord',
    summary: `Change header of ${rec.id}`,
    patches: [{ t: 'header', recordId: rec.id, before: rec.header, after: op.header }],
    seqEdits: [],
    effects: [],
    warnings,
    widthDelta: 0,
  };
}

function planMove(state: CaseState, op: Extract<Operation, { kind: 'moveRecord' }>): Plan {
  const from = findRecordIndex(state, op.recordId);
  intIn('Target position', op.toIndex, 0, state.records.length - 1);
  if (from === op.toIndex) throw new DomainError('NOOP', 'The record is already there.');
  const ids = state.records.map((r) => r.id);
  const after = [...ids];
  after.splice(from, 1);
  after.splice(op.toIndex, 0, op.recordId);
  return {
    kind: 'moveRecord',
    summary: `Move ${op.recordId} to position ${op.toIndex + 1}`,
    patches: [{ t: 'order', before: ids, after }],
    seqEdits: [],
    effects: [],
    warnings: ['Changes row order only.'],
    widthDelta: 0,
  };
}

function planSort(state: CaseState, op: Extract<Operation, { kind: 'sortRecords' }>): Plan {
  const { order, withoutValue } = sortedOrder(state, { by: op.by, direction: op.direction, referenceId: op.referenceId });
  const ids = state.records.map((r) => r.id);
  if (order.every((id, i) => id === ids[i])) throw new DomainError('NOOP', 'The records are already in this order.');
  const way = op.by === 'name' ? (op.direction === 'asc' ? 'A to Z' : 'Z to A')
    : op.by === 'file' ? (op.direction === 'asc' ? 'as in the file' : 'last to first')
    : op.direction === 'asc' ? 'lowest first' : 'highest first';
  const warnings = ['Changes row order only.'];
  if (withoutValue > 0) warnings.push(`${withoutValue} record${withoutValue === 1 ? ' has' : 's have'} no value to sort by and ${withoutValue === 1 ? 'is' : 'are'} placed last.`);
  return {
    kind: 'sortRecords',
    summary: `Sort records by ${SORT_LABELS[op.by]} (${way})`,
    patches: [{ t: 'order', before: ids, after: [...order] }],
    seqEdits: [],
    effects: [],
    warnings,
    widthDelta: 0,
  };
}

/** Apply a plan and verify alphabet, rectangle and the declared sequence edits. */
export function applyPlan(state: CaseState, plan: Pick<Plan, 'patches' | 'seqEdits'>): CaseState {
  const next = applyPatches(state, plan.patches);
  verifyTransition(state, next, plan.seqEdits);
  return next;
}
