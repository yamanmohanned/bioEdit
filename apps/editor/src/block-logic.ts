/**
 * Pure rules of the block edits (insert a block, put gaps into the selected rows, close the gaps under them). They are kept apart
 * from the store so they can be tested without a window. A block edit is always shown first and written with one Enter, in every
 * mode; it is one revision that Undo takes back whole.
 */
import type { EditorMode } from './quick-logic';

/** The most gaps one block edit puts into a row, as the core allows. */
export const MAX_BLOCK_GAPS = 10_000;

export type BlockKind = 'gapBlock' | 'closeBlock' | 'deleteBlock' | 'fillBlock';

/** The block edits that exist only for gaps, so they need an alignment. Delete and fill also work on unaligned records. */
const NEEDS_ALIGNMENT: readonly BlockKind[] = ['gapBlock', 'closeBlock'];

const HIDDEN_ROWS: Record<BlockKind, string> = {
  gapBlock: 'Some of the selected rows are hidden, so gaps would also go into rows you cannot see. Nothing was started.',
  closeBlock: 'Some of the selected rows are hidden, so gaps would also be closed in rows you cannot see. Nothing was started.',
  deleteBlock: 'Some of the selected rows are hidden, so symbols would also be deleted in rows you cannot see. Nothing was started.',
  fillBlock: 'Some of the selected rows are hidden, so symbols would also be replaced in rows you cannot see. Nothing was started.',
};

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
  if (!i.aligned && NEEDS_ALIGNMENT.includes(i.kind)) return { message: 'Gaps exist only in aligned cases.', action: 'Open the sequences as an alignment, or align them first.' };
  if (i.hiddenInside) return { message: HIDDEN_ROWS[i.kind], action: 'Show all rows (Ctrl+Alt+U), or select rows that are all shown.' };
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

/** What is wrong with the text typed as the symbol to fill a block with, or null when it is one symbol. Empty is not an error yet. */
export function checkFillSymbol(text: string): string | null {
  if (text.length <= 1) return null;
  return `A block is filled with one symbol; ${text.length} were entered.`;
}
