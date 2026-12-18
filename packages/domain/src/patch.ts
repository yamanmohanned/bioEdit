import { GAP, firstInvalidSymbol } from './alphabet.js';
import { buildRowIndex, columnRangeToSequenceRange } from './coords.js';
import { DomainError } from './errors.js';
import { makeState, ungap, type CaseState, type Range, type SeqRecord } from './state.js';

/** Replace columns [start, start + removed.length) of one row. At most one row patch per record per plan. */
export interface RowPatch {
  readonly t: 'row';
  readonly recordId: string;
  readonly start: number;
  readonly removed: string;
  readonly inserted: string;
}
export interface HeaderPatch {
  readonly t: 'header';
  readonly recordId: string;
  readonly before: string;
  readonly after: string;
}
export interface OrderPatch {
  readonly t: 'order';
  readonly before: readonly string[];
  readonly after: readonly string[];
}
export type Patch = RowPatch | HeaderPatch | OrderPatch;

/**
 * A change to the ungapped sequence of one record, in sequence coordinates.
 * `start` is the same before and after the edit. Alignment-only changes produce no SeqEdit.
 */
export interface SeqEdit {
  readonly recordId: string;
  readonly start: number;
  readonly before: string;
  readonly after: string;
}

export function invertPatch(p: Patch): Patch {
  switch (p.t) {
    case 'row':
      return { t: 'row', recordId: p.recordId, start: p.start, removed: p.inserted, inserted: p.removed };
    case 'header':
      return { t: 'header', recordId: p.recordId, before: p.after, after: p.before };
    case 'order':
      return { t: 'order', before: p.after, after: p.before };
  }
}

export function invertPatches(patches: readonly Patch[]): Patch[] {
  return patches.map(invertPatch);
}

export function invertSeqEdits(edits: readonly SeqEdit[]): SeqEdit[] {
  return edits.map((e) => ({ recordId: e.recordId, start: e.start, before: e.after, after: e.before })).reverse();
}

/** Apply patches, verifying that the text being replaced is exactly what was observed when the plan was made. */
export function applyPatches(state: CaseState, patches: readonly Patch[]): CaseState {
  const rows = new Map<string, RowPatch>();
  const headers = new Map<string, HeaderPatch>();
  let order: OrderPatch | null = null;
  for (const p of patches) {
    if (p.t === 'row') {
      if (rows.has(p.recordId)) throw new DomainError('INVARIANT', `Two row patches for ${p.recordId}.`);
      rows.set(p.recordId, p);
    } else if (p.t === 'header') {
      if (headers.has(p.recordId)) throw new DomainError('INVARIANT', `Two header patches for ${p.recordId}.`);
      headers.set(p.recordId, p);
    } else {
      if (order) throw new DomainError('INVARIANT', 'Two order patches.');
      order = p;
    }
  }
  const known = new Set(state.records.map((r) => r.id));
  for (const id of [...rows.keys(), ...headers.keys()]) {
    if (!known.has(id)) throw new DomainError('UNKNOWN_RECORD', `Unknown record ${id}.`, { recordId: id });
  }
  let records: SeqRecord[] = state.records.map((r) => {
    let row = r.row;
    let header = r.header;
    const rp = rows.get(r.id);
    if (rp) {
      const seen = row.slice(rp.start, rp.start + rp.removed.length);
      if (rp.start < 0 || rp.start + rp.removed.length > row.length || seen !== rp.removed) {
        throw new DomainError('STALE_CONTENT', `Row ${r.id} no longer holds the content this change was made against.`, {
          recordId: r.id,
          start: rp.start,
        });
      }
      row = row.slice(0, rp.start) + rp.inserted + row.slice(rp.start + rp.removed.length);
    }
    const hp = headers.get(r.id);
    if (hp) {
      if (hp.before !== header) {
        throw new DomainError('STALE_CONTENT', `Header of ${r.id} changed since the change was made.`, { recordId: r.id });
      }
      header = hp.after;
    }
    return rp || hp ? { id: r.id, header, row } : r;
  });
  if (order) {
    const cur = records.map((r) => r.id);
    if (cur.length !== order.before.length || cur.some((id, i) => id !== order.before[i])) {
      throw new DomainError('STALE_CONTENT', 'Record order changed since the change was made.');
    }
    const byId = new Map(records.map((r) => [r.id, r] as const));
    records = order.after.map((id) => {
      const rec = byId.get(id);
      if (!rec) throw new DomainError('UNKNOWN_RECORD', `Unknown record ${id}.`, { recordId: id });
      return rec;
    });
  }
  return makeState(state.alphabet, state.aligned, records);
}

/** Apply sequence edits to an ungapped sequence. Used to check that a plan did exactly what it declared. */
export function applySeqEdits(seq: string, edits: readonly SeqEdit[]): string {
  let s = seq;
  for (const e of edits) {
    if (s.slice(e.start, e.start + e.before.length) !== e.before) {
      throw new DomainError('INVARIANT', 'Declared sequence edit does not match the sequence.', { recordId: e.recordId });
    }
    s = s.slice(0, e.start) + e.after + s.slice(e.start + e.before.length);
  }
  return s;
}

/**
 * Map a zero-based sequence position through ordered edits of one record.
 * Returns null when the symbol was removed or replaced by content of another length,
 * so the mapping would be a guess. A same-length replacement keeps the position and sets `changed`.
 */
export function mapSequencePosition(
  edits: readonly SeqEdit[],
  pos: number,
): { pos: number; changed: boolean } | null {
  let p = pos;
  let changed = false;
  for (const e of edits) {
    if (p < e.start) continue;
    if (p >= e.start + e.before.length) {
      p += e.after.length - e.before.length;
      continue;
    }
    if (e.before.length === e.after.length) {
      changed = true;
      continue;
    }
    return null;
  }
  return { pos: p, changed };
}

/** Check that a result honours the alphabet, the rectangle and the declared sequence edits. */
export function verifyTransition(before: CaseState, after: CaseState, edits: readonly SeqEdit[]): void {
  for (const r of after.records) {
    const bad = firstInvalidSymbol(after.alphabet, r.row, after.aligned);
    if (bad) {
      throw new DomainError('INVALID_SYMBOL', `Invalid symbol '${bad.symbol}' at column ${bad.index + 1} of ${r.id}.`, {
        recordId: r.id,
        index: bad.index,
      });
    }
  }
  if (after.aligned) {
    for (const r of after.records) {
      if (r.row.length !== after.width) {
        throw new DomainError('INVARIANT', `Row ${r.id} is not ${after.width} columns wide.`, { recordId: r.id });
      }
    }
  }
  const byRecord = new Map<string, SeqEdit[]>();
  for (const e of edits) (byRecord.get(e.recordId) ?? byRecord.set(e.recordId, []).get(e.recordId)!).push(e);
  const prior = new Map(before.records.map((r) => [r.id, r] as const));
  for (const r of after.records) {
    const old = prior.get(r.id);
    if (!old) continue;
    const expected = applySeqEdits(ungap(old.row), byRecord.get(r.id) ?? []);
    if (expected !== ungap(r.row)) {
      throw new DomainError('INVARIANT', `Sequence of ${r.id} differs from what the change declared.`, { recordId: r.id });
    }
  }
}

export interface Effect {
  readonly recordId: string;
  /** Changed alignment columns in the old row. */
  readonly alignment: Range;
  readonly sequenceBefore: Range;
  readonly sequenceAfter: Range;
  readonly before: string;
  readonly after: string;
  readonly label: string;
}

export function rowEffect(
  recordId: string,
  oldRow: string,
  newRow: string,
  start: number,
  oldEnd: number,
  newEnd: number,
  label: string,
): Effect {
  const a = columnRangeToSequenceRange(buildRowIndex(oldRow), { start, end: oldEnd });
  const b = columnRangeToSequenceRange(buildRowIndex(newRow), { start, end: newEnd });
  return {
    recordId,
    alignment: { start, end: oldEnd },
    sequenceBefore: a,
    sequenceAfter: b,
    before: oldRow.slice(start, oldEnd),
    after: newRow.slice(start, newEnd),
    label,
  };
}

export { GAP };
