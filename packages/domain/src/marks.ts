import { DomainError } from './errors.js';
import type { RevisionNode } from './history.js';
import { invertPatch, invertSeqEdits, mapSequencePosition, spansOf, type RowPatch, type SpanEdit, type SpanPatch } from './patch.js';
import type { Range } from './state.js';

/**
 * Evidence of committed changes, derived from the operation log and never from a comparison of current text.
 * Coordinates are zero-based and half-open. A boundary is the position between two columns: boundary b is the left
 * edge of column b (b = 0 is before the first column, b = width is after the last).
 */
export type ChangeKind = 'delete' | 'insert' | 'replace';

export interface ChangeEvent {
  readonly eventId: string;
  /** The revision that made the change, and the one it was made against. */
  readonly revisionId: string;
  readonly parentRevisionId: string;
  readonly operationKind: string;
  readonly recordId: string;
  readonly kind: ChangeKind;
  /** Columns that were removed or replaced, in the parent revision. Empty for an insertion. */
  readonly removed: Range;
  /** Columns that now hold the inserted or replacing text, in the resulting revision. Empty for a deletion. */
  readonly inserted: Range;
  readonly removedText: string;
  readonly insertedText: string;
  readonly removedSymbols: number;
  readonly removedGaps: number;
  readonly insertedSymbols: number;
  readonly insertedGaps: number;
}

/** A gap run that was taken out to make an unaligned copy. It is part of the copy's starting point, mapped like any event. */
export interface InheritedEvent {
  readonly eventId: string;
  readonly recordId: string;
  readonly boundary: number;
  readonly gaps: number;
  readonly parentCaseId: string;
  readonly parentRevisionId: string;
  readonly parentColumns: Range;
}

export type MarkStatus = 'ok' | 'collapsed' | 'unresolved';

export interface MappedEvent {
  readonly event: ChangeEvent | InheritedEventAsChange;
  /** Where the event sits in the head revision: a boundary for a deletion, a column range otherwise. */
  readonly start: number;
  readonly end: number;
  readonly status: MarkStatus;
}

/** An inherited event shaped like a change event so marks and the ledger treat both the same. */
export type InheritedEventAsChange = ChangeEvent & { readonly inherited: InheritedEvent };

export interface DeletionMark {
  readonly markId: string;
  readonly recordId: string;
  /** Boundary in the head revision: the mark sits on the left edge of this column. */
  readonly boundary: number;
  readonly removedSymbols: number;
  readonly removedGaps: number;
  /** Every source event, kept: several removals can collapse onto one boundary. */
  readonly events: readonly MappedEvent[];
}

const gaps = (s: string): number => {
  let n = 0;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 45) n++;
  return n;
};

/** The changes one committed revision made, exactly as its patches recorded them. */
export function eventsOfNode(node: RevisionNode): ChangeEvent[] {
  if (!node.parent) return [];
  const out: ChangeEvent[] = [];
  let index = 0;
  for (const p of node.patches) {
    if (p.t !== 'row' && p.t !== 'spans') continue;
    let shift = 0;
    for (const e of spansOf(p)) {
      const newAt = e.at + shift;
      shift += e.inserted.length - e.removed.length;
      if (e.removed === e.inserted) continue;
      const kind: ChangeKind = e.inserted.length === 0 ? 'delete' : e.removed.length === 0 ? 'insert' : 'replace';
      const rg = gaps(e.removed);
      const ig = gaps(e.inserted);
      out.push({
        eventId: `${node.id}:${index++}`,
        revisionId: node.id,
        parentRevisionId: node.parent,
        operationKind: node.kind,
        recordId: p.recordId,
        kind,
        removed: { start: e.at, end: e.at + e.removed.length },
        inserted: { start: newAt, end: newAt + e.inserted.length },
        removedText: e.removed,
        insertedText: e.inserted,
        removedSymbols: e.removed.length - rg,
        removedGaps: rg,
        insertedSymbols: e.inserted.length - ig,
        insertedGaps: ig,
      });
    }
  }
  return out;
}

interface SpanIndex {
  readonly at: readonly number[];
  readonly end: readonly number[];
  readonly removed: readonly number[];
  readonly inserted: readonly number[];
  /** shift[k] is the net change of columns of the first k edits. */
  readonly shift: readonly number[];
}

const indexCache = new WeakMap<object, { fwd?: SpanIndex; back?: SpanIndex }>();

function buildIndex(edits: readonly SpanEdit[]): SpanIndex {
  const at: number[] = [];
  const end: number[] = [];
  const removed: number[] = [];
  const inserted: number[] = [];
  const shift: number[] = [0];
  for (const e of edits) {
    at.push(e.at);
    end.push(e.at + e.removed.length);
    removed.push(e.removed.length);
    inserted.push(e.inserted.length);
    shift.push((shift[shift.length - 1] as number) + e.inserted.length - e.removed.length);
  }
  return { at, end, removed, inserted, shift };
}

function indexOfPatch(p: RowPatch | SpanPatch, dir: 'fwd' | 'back'): SpanIndex {
  let slot = indexCache.get(p);
  if (!slot) {
    slot = {};
    indexCache.set(p, slot);
  }
  const cached = slot[dir];
  if (cached) return cached;
  const made = buildIndex(dir === 'fwd' ? spansOf(p) : spansOf(invertPatch(p) as RowPatch | SpanPatch));
  slot[dir] = made;
  return made;
}

/**
 * Carry a boundary through the edits of one patch. A boundary at the edge of an edit stays outside it, so text inserted
 * exactly at a boundary lands to its right. A boundary inside removed text collapses onto the edit; inside text replaced
 * by text of the same length it stays; inside text replaced by a different length it cannot be placed.
 */
function mapBoundaryThrough(ix: SpanIndex, p: number): { boundary: number; status: MarkStatus } {
  // First edit that is not wholly before p: edits wholly before form a prefix because the edits are ordered and disjoint.
  let lo = 0;
  let hi = ix.at.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((ix.at[mid] as number) < p && (ix.end[mid] as number) <= p) lo = mid + 1;
    else hi = mid;
  }
  const shift = ix.shift[lo] as number;
  if (lo < ix.at.length && (ix.at[lo] as number) < p && p < (ix.end[lo] as number)) {
    const s = ix.at[lo] as number;
    if ((ix.inserted[lo] as number) === 0) return { boundary: s + shift, status: 'collapsed' };
    if ((ix.inserted[lo] as number) === (ix.removed[lo] as number)) return { boundary: p + shift, status: 'ok' };
    return { boundary: s + shift + Math.min(p - s, ix.inserted[lo] as number), status: 'unresolved' };
  }
  return { boundary: p + shift, status: 'ok' };
}

function rowPatchOf(node: RevisionNode, recordId: string): RowPatch | SpanPatch | null {
  for (const p of node.patches) if ((p.t === 'row' || p.t === 'spans') && p.recordId === recordId) return p;
  return null;
}

function worse(a: MarkStatus, b: MarkStatus): MarkStatus {
  if (a === 'unresolved' || b === 'unresolved') return 'unresolved';
  if (a === 'collapsed' || b === 'collapsed') return 'collapsed';
  return 'ok';
}

/** Carry a column boundary of one record through revision nodes in order. `dir` says whether each node is redone or undone. */
export function mapBoundaryAlong(
  steps: readonly { node: RevisionNode; dir: 'fwd' | 'back' }[], recordId: string, boundary: number,
): { boundary: number; status: MarkStatus } {
  let b = boundary;
  let status: MarkStatus = 'ok';
  for (const s of steps) {
    const p = rowPatchOf(s.node, recordId);
    if (!p) continue;
    const r = mapBoundaryThrough(indexOfPatch(p, s.dir), b);
    b = r.boundary;
    status = worse(status, r.status);
  }
  return { boundary: b, status };
}

/** Carry a sequence position of one record through revision nodes, using the declared sequence edits. */
export function mapSequenceAlong(
  steps: readonly { node: RevisionNode; dir: 'fwd' | 'back' }[], recordId: string, pos: number,
): { pos: number; changed: boolean } | null {
  let p = pos;
  let changed = false;
  for (const s of steps) {
    const mine = (s.dir === 'fwd' ? s.node.seqEdits : invertSeqEdits(s.node.seqEdits)).filter((e) => e.recordId === recordId);
    if (mine.length === 0) continue;
    const m = mapSequencePosition(mine, p);
    if (!m) return null;
    p = m.pos;
    changed = changed || m.changed;
  }
  return { pos: p, changed };
}

export type IntervalStatus = 'unchanged' | 'moved' | 'edited';

/**
 * Carry an interval of sequence positions of one record (first and last symbol, zero-based, inclusive) through revision nodes.
 * `unchanged`: same place, nothing inside touched. `moved`: same symbols, a different place. `edited`: both end symbols survive,
 * but symbols inside were replaced, inserted or removed (the returned interval is where the end symbols now are). Returns null
 * when an end symbol was removed or replaced by text of another length: the interval cannot be placed without a guess.
 */
export function mapInterval(
  steps: readonly { node: RevisionNode; dir: 'fwd' | 'back' }[], recordId: string, first: number, last: number,
): { first: number; last: number; status: IntervalStatus } | null {
  let a = first;
  let b = last;
  let touched = false;
  for (const s of steps) {
    const mine = (s.dir === 'fwd' ? s.node.seqEdits : invertSeqEdits(s.node.seqEdits)).filter((e) => e.recordId === recordId);
    for (const e of mine) {
      const bl = e.before.length;
      const d = e.after.length - bl;
      if (e.start + bl <= a) { a += d; b += d; continue; } // wholly before the first symbol (an insertion at its edge lands before it)
      if (e.start > b) continue; // wholly after the last symbol
      if (bl === 0) { b += d; touched = true; continue; } // inserted between the end symbols
      const hitsA = e.start <= a && a < e.start + bl;
      const hitsB = e.start <= b && b < e.start + bl;
      if (d !== 0 && (hitsA || hitsB)) return null;
      if (d !== 0) b += d;
      touched = true;
    }
  }
  return { first: a, last: b, status: touched ? 'edited' : a === first ? 'unchanged' : 'moved' };
}

/** The nodes crossed when moving from one revision to another through their common ancestor. */
export function pathBetween(
  chainOf: (id: string) => readonly RevisionNode[], from: string, to: string,
): { node: RevisionNode; dir: 'fwd' | 'back' }[] {
  const up = chainOf(from);
  const down = chainOf(to);
  let common = 0;
  while (common < up.length && common < down.length && (up[common] as RevisionNode).id === (down[common] as RevisionNode).id) common++;
  if (common === 0) throw new DomainError('HISTORY', 'These revisions do not share a root.');
  const out: { node: RevisionNode; dir: 'fwd' | 'back' }[] = [];
  for (let i = up.length - 1; i >= common; i--) out.push({ node: up[i] as RevisionNode, dir: 'back' });
  for (let i = common; i < down.length; i++) out.push({ node: down[i] as RevisionNode, dir: 'fwd' });
  return out;
}

function asChange(ev: InheritedEvent, rootId: string): InheritedEventAsChange {
  return {
    eventId: ev.eventId,
    revisionId: rootId,
    parentRevisionId: ev.parentRevisionId,
    operationKind: 'removeAllGaps',
    recordId: ev.recordId,
    kind: 'delete',
    removed: { start: ev.parentColumns.start, end: ev.parentColumns.end },
    inserted: { start: ev.boundary, end: ev.boundary },
    removedText: '-'.repeat(Math.min(ev.gaps, 200)),
    insertedText: '',
    removedSymbols: 0,
    removedGaps: ev.gaps,
    insertedSymbols: 0,
    insertedGaps: 0,
    inherited: ev,
  };
}

/**
 * Every committed change on the path from the root to the head, each carried to where it sits in the head revision.
 * Undone changes are not on the path, so they disappear; redoing returns them. Changes on an abandoned branch are never on it.
 * `chain` is root first.
 */
export function ledgerOf(chain: readonly RevisionNode[], inherited: readonly InheritedEvent[] = []): MappedEvent[] {
  const out: MappedEvent[] = [];
  const root = chain[0];
  if (root) {
    for (const ev of inherited) {
      const c = asChange(ev, root.id);
      const m = mapBoundaryAlong(chain.slice(1).map((node) => ({ node, dir: 'fwd' as const })), ev.recordId, ev.boundary);
      out.push({ event: c, start: m.boundary, end: m.boundary, status: m.status });
    }
  }
  for (let k = 1; k < chain.length; k++) {
    for (const ev of eventsOfNode(chain[k] as RevisionNode)) {
      const later = chain.slice(k + 1).map((node) => ({ node, dir: 'fwd' as const }));
      const a = mapBoundaryAlong(later, ev.recordId, ev.inserted.start);
      const b = ev.kind === 'delete' ? a : mapBoundaryAlong(later, ev.recordId, ev.inserted.end);
      out.push({ event: ev, start: a.boundary, end: Math.max(a.boundary, b.boundary), status: worse(a.status, b.status) });
    }
  }
  return out;
}

/** Group deletion events that now sit on one boundary into one mark, keeping each source event. */
export function marksOf(ledger: readonly MappedEvent[]): DeletionMark[] {
  const groups = new Map<string, MappedEvent[]>();
  for (const m of ledger) {
    if (m.event.kind !== 'delete' || m.status === 'unresolved') continue;
    const key = `${m.event.recordId}\u0000${m.start}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(m);
  }
  const marks: DeletionMark[] = [];
  for (const [key, events] of groups) {
    const first = events[0] as MappedEvent;
    let symbols = 0;
    let gapCount = 0;
    for (const e of events) {
      symbols += e.event.removedSymbols;
      gapCount += e.event.removedGaps;
    }
    marks.push({ markId: key.replace('\u0000', ':'), recordId: first.event.recordId, boundary: first.start, removedSymbols: symbols, removedGaps: gapCount, events });
  }
  return marks.sort((a, b) => a.boundary - b.boundary || a.recordId.localeCompare(b.recordId));
}

