import { GAP, firstInvalidSymbol } from './alphabet.js';
import type { AnnotationPatch } from './annotation.js';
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
/**
 * One span of a multi-span row patch. `at` is a column of the OLD row. Spans of one patch are ordered, disjoint and
 * never touch the same column twice, so the new row can be built in one pass without repeated string copies.
 */
export interface SpanEdit {
  readonly at: number;
  readonly removed: string;
  readonly inserted: string;
}
/** Several disjoint edits to one row, applied together. The only row patch of its record in a plan, like `RowPatch`. */
export interface SpanPatch {
  readonly t: 'spans';
  readonly recordId: string;
  readonly edits: readonly SpanEdit[];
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
/** One record of a `RecordsPatch`, with the place it has in the list of records. */
export interface RecordSlot {
  readonly index: number;
  readonly id: string;
  readonly header: string;
  readonly row: string;
}
/**
 * Records that leave the case or join it. `removed` holds the records that go, with the place each had in the list *before* the patch
 * (ascending), and their whole content, so that the change can be undone exactly; `inserted` holds the records that come, with the place
 * each has *after* it (ascending). Undo swaps the two lists. A records patch stands alone in its plan: it changes no row, header or
 * order of the records that stay, and the records that stay keep their order.
 */
export interface RecordsPatch {
  readonly t: 'records';
  readonly removed: readonly RecordSlot[];
  readonly inserted: readonly RecordSlot[];
}
/**
 * A change to the annotation of one record: what one feature is from this revision on (see `annotation.ts`). It changes no row,
 * header or order, so applying it leaves the content of the case as it is; the annotation of a revision is read from the patches on
 * the way to it.
 */
export type Patch = RowPatch | SpanPatch | HeaderPatch | OrderPatch | RecordsPatch | AnnotationPatch;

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
    case 'spans': {
      // In the new row every span sits after the net shift of the spans before it.
      let shift = 0;
      const edits: SpanEdit[] = p.edits.map((e) => {
        const inv = { at: e.at + shift, removed: e.inserted, inserted: e.removed };
        shift += e.inserted.length - e.removed.length;
        return inv;
      });
      return { t: 'spans', recordId: p.recordId, edits };
    }
    case 'header':
      return { t: 'header', recordId: p.recordId, before: p.after, after: p.before };
    case 'order':
      return { t: 'order', before: p.after, after: p.before };
    case 'records':
      return { t: 'records', removed: p.inserted, inserted: p.removed };
    case 'annotation':
      return { t: 'annotation', recordId: p.recordId, ref: p.ref, before: p.after, after: p.before };
  }
}

/** The records after a records patch: the ones that stay in their order, the ones that join at the places the patch gives them. */
function applyRecordsPatch(state: CaseState, p: RecordsPatch): SeqRecord[] {
  const gone = new Set<number>();
  let last = -1;
  for (const s of p.removed) {
    const r = state.records[s.index];
    if (!Number.isInteger(s.index) || s.index <= last) throw new DomainError('INVARIANT', 'The records to remove are not in ascending order.', { index: s.index });
    last = s.index;
    if (!r || r.id !== s.id || r.header !== s.header || r.row !== s.row) {
      throw new DomainError('STALE_CONTENT', `Record ${s.id} is no longer what this change was made against.`, { recordId: s.id });
    }
    gone.add(s.index);
  }
  const stay = state.records.filter((_, i) => !gone.has(i));
  const total = stay.length + p.inserted.length;
  const out: (SeqRecord | undefined)[] = new Array<SeqRecord | undefined>(total).fill(undefined);
  const known = new Set(stay.map((r) => r.id));
  last = -1;
  for (const s of p.inserted) {
    if (!Number.isInteger(s.index) || s.index <= last || s.index >= total) throw new DomainError('INVARIANT', 'The records to add are not at valid places.', { index: s.index });
    last = s.index;
    if (known.has(s.id)) throw new DomainError('INVARIANT', `Record ${s.id} is already in the case.`, { recordId: s.id });
    known.add(s.id);
    out[s.index] = { id: s.id, header: s.header, row: s.row };
  }
  let k = 0;
  for (let i = 0; i < total; i++) if (out[i] === undefined) out[i] = stay[k++] as SeqRecord;
  return out as SeqRecord[];
}

/** Apply ordered, disjoint span edits to one row after checking that each removed text is what the row holds. */
export function applySpans(recordId: string, row: string, edits: readonly SpanEdit[]): string {
  const parts: string[] = [];
  let cursor = 0;
  for (const e of edits) {
    if (!Number.isInteger(e.at) || e.at < cursor || e.at + e.removed.length > row.length) {
      throw new DomainError('INVARIANT', `Spans of ${recordId} overlap or run past the row.`, { recordId, at: e.at });
    }
    if (row.slice(e.at, e.at + e.removed.length) !== e.removed) {
      throw new DomainError('STALE_CONTENT', `Row ${recordId} no longer holds the content this change was made against.`, { recordId, start: e.at });
    }
    parts.push(row.slice(cursor, e.at), e.inserted);
    cursor = e.at + e.removed.length;
  }
  parts.push(row.slice(cursor));
  return parts.join('');
}

/** The single span list a row-like patch stands for. */
export function spansOf(p: RowPatch | SpanPatch): readonly SpanEdit[] {
  return p.t === 'spans' ? p.edits : [{ at: p.start, removed: p.removed, inserted: p.inserted }];
}

export function invertPatches(patches: readonly Patch[]): Patch[] {
  return patches.map(invertPatch);
}

export function invertSeqEdits(edits: readonly SeqEdit[]): SeqEdit[] {
  return edits.map((e) => ({ recordId: e.recordId, start: e.start, before: e.after, after: e.before })).reverse();
}

/** Apply patches, verifying that the text being replaced is exactly what was observed when the plan was made. */
export function applyPatches(state: CaseState, patches: readonly Patch[]): CaseState {
  const rows = new Map<string, RowPatch | SpanPatch>();
  const headers = new Map<string, HeaderPatch>();
  let order: OrderPatch | null = null;
  const recordsPatch = patches.find((x): x is RecordsPatch => x.t === 'records');
  if (recordsPatch) {
    if (patches.some((x) => x.t !== 'records')) throw new DomainError('INVARIANT', 'A change of the set of records stands alone: it changes no row, name or order.');
    if (patches.length > 1) throw new DomainError('INVARIANT', 'Two changes of the set of records.');
    return makeState(state.alphabet, state.aligned, applyRecordsPatch(state, recordsPatch));
  }
  for (const p of patches) {
    if (p.t === 'row' || p.t === 'spans') {
      if (rows.has(p.recordId)) throw new DomainError('INVARIANT', `Two row patches for ${p.recordId}.`);
      rows.set(p.recordId, p);
    } else if (p.t === 'header') {
      if (headers.has(p.recordId)) throw new DomainError('INVARIANT', `Two header patches for ${p.recordId}.`);
      headers.set(p.recordId, p);
    } else if (p.t === 'annotation') {
      // The annotation is not part of the state; the record must still exist.
      if (!state.records.some((r) => r.id === p.recordId)) throw new DomainError('UNKNOWN_RECORD', `Unknown record ${p.recordId}.`, { recordId: p.recordId });
    } else if (p.t === 'order') {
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
    if (rp && rp.t === 'spans') {
      row = applySpans(r.id, row, rp.edits);
    } else if (rp) {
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

function mismatch(e: SeqEdit): DomainError {
  return new DomainError('INVARIANT', 'Declared sequence edit does not match the sequence.', { recordId: e.recordId });
}

/**
 * Many ordered edits in one pass, for the two orders a bulk plan produces: highest position first in the coordinates of the
 * unedited sequence (the plan), or lowest first in the coordinates where the earlier edits are already applied (its undo).
 * Returns null when the list is neither, and the caller applies the edits one at a time.
 */
function applyDisjoint(seq: string, edits: readonly SeqEdit[]): string | null {
  let descending = true;
  let ascending = true;
  let delta = 0;
  let cursor = 0;
  for (let i = 0; i < edits.length; i++) {
    const e = edits[i] as SeqEdit;
    if (i > 0) {
      const a = edits[i - 1] as SeqEdit;
      if (e.start + e.before.length > a.start) descending = false;
    }
    const pos = e.start - delta;
    if (pos < cursor) ascending = false;
    cursor = pos + e.before.length;
    delta += e.after.length - e.before.length;
  }
  if (descending) {
    const parts: string[] = [];
    let end = seq.length;
    for (const e of edits) {
      if (e.start + e.before.length > seq.length || seq.slice(e.start, e.start + e.before.length) !== e.before) throw mismatch(e);
      parts.push(seq.slice(e.start + e.before.length, end), e.after);
      end = e.start;
    }
    parts.push(seq.slice(0, end));
    return parts.reverse().join('');
  }
  if (ascending) {
    const parts: string[] = [];
    let from = 0;
    let shift = 0;
    for (const e of edits) {
      const pos = e.start - shift;
      if (pos + e.before.length > seq.length || seq.slice(pos, pos + e.before.length) !== e.before) throw mismatch(e);
      parts.push(seq.slice(from, pos), e.after);
      from = pos + e.before.length;
      shift += e.after.length - e.before.length;
    }
    parts.push(seq.slice(from));
    return parts.join('');
  }
  return null;
}

/** Apply sequence edits to an ungapped sequence. Used to check that a plan did exactly what it declared. */
export function applySeqEdits(seq: string, edits: readonly SeqEdit[]): string {
  if (edits.length > 1) {
    const once = applyDisjoint(seq, edits);
    if (once !== null) return once;
  }
  let s = seq;
  for (const e of edits) {
    if (s.slice(e.start, e.start + e.before.length) !== e.before) throw mismatch(e);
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
