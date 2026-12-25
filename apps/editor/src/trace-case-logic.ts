import type { OperationInput } from '@seqstudio/contracts';

/** The letters a base call can be changed to or added as in a trace case. N is "no base could be called here". */
export const TRACE_LETTERS = ['A', 'C', 'G', 'T', 'N'] as const;
export type TraceLetter = (typeof TRACE_LETTERS)[number];

export type TraceEdit =
  | { kind: 'change'; letter: TraceLetter }
  | { kind: 'insert'; letter: TraceLetter; where: 'before' | 'after' }
  | { kind: 'delete' };

export interface TraceEditPlan {
  operation: OperationInput;
  /** Which base is selected once the edit is written (zero-based), or null for none. */
  selectAfter: number | null;
  /** What was done, in a few words, for the live status line. */
  done: string;
}

/**
 * The operation for one edit of the base calls, or the reason there is none. `bases` is the text of the record on screen and `sel`
 * the selected base (zero-based). The operations are the ordinary text operations of the case: the trace file itself has no
 * operation, and nothing here can reach it.
 */
export function planTraceEdit(recordId: string, bases: string, sel: number | null, edit: TraceEdit): TraceEditPlan | { problem: string } {
  if (sel === null || sel < 0 || sel >= bases.length) return { problem: 'Select a base first.' };
  const at = sel + 1;
  if (edit.kind === 'change') {
    if (bases[sel]!.toUpperCase() === edit.letter) return { problem: `Base ${at} is already ${edit.letter}.` };
    return { operation: { kind: 'overwrite', recordId, start: sel, text: edit.letter } as OperationInput, selectAfter: sel, done: `Base ${at} changed from ${bases[sel]} to ${edit.letter}.` };
  }
  if (edit.kind === 'insert') {
    const position = edit.where === 'before' ? sel : sel + 1;
    return {
      operation: { kind: 'insertSymbols', recordId, at: position, text: edit.letter } as OperationInput,
      selectAfter: position,
      done: `${edit.letter} added ${edit.where} base ${at}.`,
    };
  }
  if (bases.length <= 1) return { problem: 'A read keeps at least one base. Remove the whole record from the case instead.' };
  return {
    operation: { kind: 'deleteSymbols', recordId, start: sel, end: sel + 1 } as OperationInput,
    selectAfter: Math.min(sel, bases.length - 2),
    done: `Base ${at} (${bases[sel]}) deleted.`,
  };
}

/** The edit a key stands for in the trace view, or null when the key means something else. */
export function editForKey(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }): TraceEdit | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.key === 'Delete' || e.key === 'Backspace') return { kind: 'delete' };
  const up = e.key.length === 1 ? e.key.toUpperCase() : '';
  return (TRACE_LETTERS as readonly string[]).includes(up) ? { kind: 'change', letter: up as TraceLetter } : null;
}

/** The summary line under the trace: what became of the calls of the file in this revision. */
export function traceCountsLine(c: { unchanged: number; changed: number; inserted: number; deleted: number; callsInFile: number }, length: number): string {
  const n = (k: number, one: string, many: string) => `${k.toLocaleString('en-US')} ${k === 1 ? one : many}`;
  const parts = [`${n(c.unchanged, 'base', 'bases')} as called`];
  if (c.changed > 0) parts.push(`${c.changed.toLocaleString('en-US')} changed`);
  if (c.inserted > 0) parts.push(`${c.inserted.toLocaleString('en-US')} added`);
  if (c.deleted > 0) parts.push(`${n(c.deleted, 'call', 'calls')} deleted`);
  return `${length.toLocaleString('en-US')} bases in the text, from ${n(c.callsInFile, 'call', 'calls')} in the file: ${parts.join(', ')}.`;
}
