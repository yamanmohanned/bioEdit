/**
 * Pure rules of the block edits (insert a block, put gaps into the selected rows, close the gaps under them). They are kept apart
 * from the store so they can be tested without a window. A block edit is always shown first and written with one Enter, in every
 * mode; it is one revision that Undo takes back whole.
 */
import type { EditorMode } from './quick-logic';

/** The most gaps one block edit puts into a row, as the core allows. */
export const MAX_BLOCK_GAPS = 10_000;

export type BlockKind = 'gapBlock' | 'closeBlock' | 'clearBlock' | 'fillBlock';

export interface BlockStart {
  mode: EditorMode;
  /** An edit is already unfinished in this tab. */
  hasDraft: boolean;
  aligned: boolean;
  kind: BlockKind;
  /** True when a record inside the selected rows is hidden by a filter. */
  hiddenInside: boolean;
}

/** Why a block edit cannot start now, with the next step, or null when it can. */
export function blockRefusal(i: BlockStart): { message: string; action: string } | null {
  if (i.mode === 'review') return { message: 'Review mode does not edit.', action: 'Switch to Navigate or Quick edit to change the rows (Ctrl+Alt+E).' };
  if (i.hasDraft) return { message: 'An edit is unfinished, so nothing was started.', action: 'Press Enter to apply it or Escape to cancel it, then try again.' };
  // Filling a block with a symbol also makes sense for sequences that are not aligned; every other block edit is about gaps.
  if (!i.aligned && i.kind !== 'fillBlock') return { message: 'Gaps exist only in aligned cases.', action: 'Open the sequences as an alignment, or align them first.' };
  if (i.hiddenInside) {
    const what = i.kind === 'gapBlock' ? 'gaps would also go into' : i.kind === 'closeBlock' ? 'gaps would also be closed in' : i.kind === 'clearBlock' ? 'symbols would also be replaced by gaps in' : 'symbols would also be replaced in';
    return {
      message: `Some of the selected rows are hidden, so ${what} rows you cannot see. Nothing was started.`,
      action: 'Show all rows (Ctrl+Alt+U), or select rows that are all shown.',
    };
  }
  return null;
}

/** Gaps put in by default: as many as the block is wide, so a selected block is pushed aside by its own width. */
export function defaultGapCount(col: number, colEnd: number): number {
  return Math.max(1, Math.min(MAX_BLOCK_GAPS, colEnd - col + 1));
}

/** The words that name the rows of a block in a message: "record 3" or "records 3–5 (3 rows)". */
export function describeRows(first: number, rows: number): string {
  if (rows <= 1) return `record ${first + 1}`;
  return `records ${first + 1}–${first + rows} (${rows} rows)`;
}

/** The number of gaps a person typed, as a count the core accepts, or why it is not one. */
export function checkGapCount(count: number): string | null {
  if (!Number.isInteger(count) || count < 1 || count > MAX_BLOCK_GAPS) return `Enter a number of gaps from 1 to ${MAX_BLOCK_GAPS.toLocaleString('en-US')}.`;
  return null;
}

/**
 * The rows an overwrite of a rectangle writes: `rows` rows of `span` columns, all of the one `symbol` (a gap for "replace by
 * gaps"). The core writes them as one revision with the same checks as a paste, so the width never changes.
 */
export function uniformBlock(rows: number, span: number, symbol: string): string[] {
  return Array.from({ length: rows }, () => symbol.repeat(span));
}
