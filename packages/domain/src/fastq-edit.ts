/**
 * Editing the bases of a sequencing read without losing what the instrument measured.
 *
 * A read is a list of cells, one per base: the base, its measured quality (or *unknown*), and which base of the original read it is.
 * The rules, each of them about quality that must not be made up:
 *  - Substitution: the base is replaced and its quality becomes unknown. The old base and its measured quality are kept on the cell,
 *    so putting the measured base back gives the measured quality back; nothing else restores it.
 *  - Insertion: the new bases have unknown quality.
 *  - Deletion and trimming: the bases leave together with their qualities. Nothing else moves, and every remaining base keeps its own quality.
 *  - A FASTQ file cannot hold an unknown quality. Writing one is refused while any base has it, unless the person names a quality
 *    to be written for those bases; that value is a declaration, is recorded in the report, and is not a measurement.
 * Edits are an ordered list of operations on the read as it stands at that point, so undo and redo are the removal and return of the
 * last operation and the result of any list is the same every time it is applied.
 */
import { DomainError } from './errors.js';

export type FastqEditOp =
  | { kind: 'substitute'; at: number; base: string }
  | { kind: 'insert'; at: number; bases: string }
  | { kind: 'delete'; at: number; count: number }
  | { kind: 'trim5'; count: number }
  | { kind: 'trim3'; count: number };

export interface ReadCell {
  base: string;
  /** The measured quality, or null when the base was changed or added by an edit. */
  quality: number | null;
  /** Position in the original read (0-based), or null for an inserted base. */
  source: number | null;
  change: 'none' | 'substituted' | 'inserted';
  /** For a substituted base: what the instrument measured there. */
  measuredBase: string | null;
  measuredQuality: number | null;
}

export interface EditableRead { sequence: string; quality: readonly number[] }

export const EDIT_BASES = 'ACGTNRYSWKMBDHV';
export const MAX_QUALITY = 93;

export class FastqEditError extends DomainError {
  constructor(message: readonly string[] | string, readonly opIndex: number | null = null) { super('INVARIANT', Array.isArray(message) ? message.join(' ') : (message as string)); this.name = 'FastqEditError'; }
}

export function cellsOf(read: EditableRead): ReadCell[] {
  if (read.sequence.length !== read.quality.length) throw new FastqEditError('The read has a different number of bases and quality values.');
  return Array.from(read.sequence, (c, i) => ({ base: c, quality: read.quality[i] as number, source: i, change: 'none' as const, measuredBase: null, measuredQuality: null }));
}

const sameBase = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();

function checkBases(s: string, op: number): void {
  if (s.length === 0) throw new FastqEditError('No bases were given.', op);
  for (const c of s) if (!EDIT_BASES.includes(c)) throw new FastqEditError(`"${c}" is not a base that can be written into a read (use a capital A, C, G, T, N or another IUPAC nucleotide code).`, op);
}
function checkRange(at: number, count: number, len: number, op: number, what: string): void {
  if (!Number.isInteger(at) || !Number.isInteger(count) || at < 0 || count < 1 || at + count > len) throw new FastqEditError(`${what}: positions ${at + 1}–${at + count} are outside the read (it has ${len} bases).`, op);
}

/** Apply one operation to cells (in place on a copy) and return the new cells. */
export function applyOp(cells: readonly ReadCell[], op: FastqEditOp, index = 0): ReadCell[] {
  const out = cells.map((c) => ({ ...c }));
  switch (op.kind) {
    case 'substitute': {
      checkBases(op.base, index);
      if (op.base.length !== 1) throw new FastqEditError('A substitution writes one base.', index);
      if (!Number.isInteger(op.at) || op.at < 0 || op.at >= out.length) throw new FastqEditError(`Substitution: position ${op.at + 1} is outside the read (it has ${out.length} bases).`, index);
      const c = out[op.at] as ReadCell;
      if (sameBase(c.base, op.base) && c.change !== 'substituted') throw new FastqEditError(`Position ${op.at + 1} is already ${c.base}.`, index);
      if (c.change === 'substituted' && (c.measuredBase as string) && sameBase(c.measuredBase as string, op.base)) {
        // the base the instrument called is put back: its measured quality comes back with it
        c.base = c.measuredBase as string; c.quality = c.measuredQuality; c.change = 'none'; c.measuredBase = null; c.measuredQuality = null;
        return out;
      }
      if (sameBase(c.base, op.base)) throw new FastqEditError(`Position ${op.at + 1} is already ${c.base}.`, index);
      if (c.change === 'none') { c.measuredBase = c.base; c.measuredQuality = c.quality; c.change = 'substituted'; }
      c.base = op.base; c.quality = null;
      return out;
    }
    case 'insert': {
      checkBases(op.bases, index);
      if (!Number.isInteger(op.at) || op.at < 0 || op.at > out.length) throw new FastqEditError(`Insertion: position ${op.at + 1} is outside the read (it has ${out.length} bases).`, index);
      const add: ReadCell[] = Array.from(op.bases, (b) => ({ base: b, quality: null, source: null, change: 'inserted' as const, measuredBase: null, measuredQuality: null }));
      out.splice(op.at, 0, ...add);
      return out;
    }
    case 'delete': {
      checkRange(op.at, op.count, out.length, index, 'Deletion');
      if (op.count === out.length) throw new FastqEditError('Deleting every base would leave an empty read. Leave the read out of the saved file instead.', index);
      out.splice(op.at, op.count);
      return out;
    }
    case 'trim5': case 'trim3': {
      if (!Number.isInteger(op.count) || op.count < 1 || op.count > out.length) throw new FastqEditError(`Trim: ${op.count} bases cannot be cut from a read of ${out.length} bases.`, index);
      if (op.count === out.length) throw new FastqEditError('Trimming every base would leave an empty read. Leave the read out of the saved file instead.', index);
      if (op.kind === 'trim5') out.splice(0, op.count); else out.splice(out.length - op.count, op.count);
      return out;
    }
  }
}

export function applyOps(read: EditableRead, ops: readonly FastqEditOp[]): ReadCell[] {
  let cells = cellsOf(read);
  ops.forEach((op, i) => { cells = applyOp(cells, op, i); });
  return cells;
}

export interface EditCounts {
  length: number;
  originalLength: number;
  substituted: number;
  inserted: number;
  /** Bases of the original read that are no longer in it (deleted or trimmed). */
  removed: number;
  unknownQuality: number;
}
export function countEdits(cells: readonly ReadCell[], originalLength: number): EditCounts {
  let substituted = 0, inserted = 0, unknown = 0, kept = 0;
  for (const c of cells) {
    if (c.change === 'substituted') substituted++;
    if (c.change === 'inserted') inserted++;
    if (c.quality === null) unknown++;
    if (c.source !== null) kept++;
  }
  return { length: cells.length, originalLength, substituted, inserted, removed: originalLength - kept, unknownQuality: unknown };
}

/** The positions (1-based) of the first bases with unknown quality, for a message. */
export function unknownPositions(cells: readonly ReadCell[], limit = 8): number[] {
  const out: number[] = [];
  for (let i = 0; i < cells.length && out.length < limit; i++) if ((cells[i] as ReadCell).quality === null) out.push(i + 1);
  return out;
}

/**
 * The read as FASTQ can hold it. With unknown qualities it is refused, naming how many and where, unless `declared` (0 to 93) says
 * what to write for them.
 */
export function toRead(cells: readonly ReadCell[], declared: number | null): { sequence: string; quality: number[]; filled: number } {
  let filled = 0;
  const quality = cells.map((c) => {
    if (c.quality !== null) return c.quality;
    if (declared === null) throw new FastqEditError(`${cells.filter((x) => x.quality === null).length} bases have no measured quality (first at position ${unknownPositions(cells, 1)[0]}); FASTQ cannot hold an unknown quality.`);
    filled++;
    return declared;
  });
  if (declared !== null && (!Number.isInteger(declared) || declared < 0 || declared > MAX_QUALITY)) throw new FastqEditError(`A declared quality must be a whole number from 0 to ${MAX_QUALITY}.`);
  return { sequence: cells.map((c) => c.base).join(''), quality, filled };
}

/**
 * An independent check of the result: every base that was not changed is where it was, in order, with the quality it was measured
 * with, and no base that was removed or changed has a measured quality it did not have. Returns what is wrong; empty means correct.
 */
export function correspondenceProblems(original: EditableRead, cells: readonly ReadCell[], written: { sequence: string; quality: readonly number[] } | null): string[] {
  const bad: string[] = [];
  let last = -1;
  cells.forEach((c, i) => {
    if (c.source !== null) {
      if (c.source <= last) bad.push(`Base ${i + 1} is out of order.`);
      last = c.source;
      const orig = original.sequence[c.source] as string;
      if (c.change === 'none') {
        if (c.base !== orig) bad.push(`Base ${i + 1} is ${c.base} but the read had ${orig}.`);
        if (c.quality !== original.quality[c.source]) bad.push(`Base ${i + 1} has quality ${String(c.quality)} but was measured ${String(original.quality[c.source])}.`);
      } else if (c.quality !== null) bad.push(`Base ${i + 1} was changed and still has a quality.`);
    } else if (c.quality !== null) bad.push(`Base ${i + 1} was inserted and has a quality.`);
  });
  if (written) {
    if (written.sequence.length !== cells.length || written.quality.length !== cells.length) bad.push('The written read has another length than the edited read.');
    else cells.forEach((c, i) => { if (written.sequence[i] !== c.base) bad.push(`Written base ${i + 1} differs.`); if (c.quality !== null && written.quality[i] !== c.quality) bad.push(`Written quality ${i + 1} differs.`); });
  }
  return bad.slice(0, 10);
}

export interface EditRow { op: number; kind: FastqEditOp['kind']; position: number; length: number; before: string; after: string; qualityBefore: string; qualityAfter: string }

/** One row per operation, for the report: what stood there before and after, with the quality as measured or "unknown". */
export function describeOps(read: EditableRead, ops: readonly FastqEditOp[]): EditRow[] {
  let cells = cellsOf(read);
  const q = (c: readonly ReadCell[]) => c.map((x) => (x.quality === null ? 'unknown' : String(x.quality))).join(',');
  const rows: EditRow[] = [];
  ops.forEach((op, i) => {
    const before = cells;
    const after = applyOp(cells, op, i);
    let position: number, removed: readonly ReadCell[], added: readonly ReadCell[];
    switch (op.kind) {
      case 'substitute': position = op.at; removed = [before[op.at] as ReadCell]; added = [after[op.at] as ReadCell]; break;
      case 'insert': position = op.at; removed = []; added = after.slice(op.at, op.at + op.bases.length); break;
      case 'delete': position = op.at; removed = before.slice(op.at, op.at + op.count); added = []; break;
      case 'trim5': position = 0; removed = before.slice(0, op.count); added = []; break;
      case 'trim3': position = before.length - op.count; removed = before.slice(before.length - op.count); added = []; break;
    }
    rows.push({ op: i + 1, kind: op.kind, position: position + 1, length: Math.max(removed.length, added.length), before: removed.map((c) => c.base).join(''), after: added.map((c) => c.base).join(''), qualityBefore: q(removed), qualityAfter: q(added) });
    cells = after;
  });
  return rows;
}
