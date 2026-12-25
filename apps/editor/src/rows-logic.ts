/**
 * Row tools that need no screen: which pinned rows are shown and how pinning is toggled, and what the Sort dialog offers for a
 * case. Sorting itself is done by the domain (one revision, one order patch); pinning changes only what is shown and is stored
 * with the view of the case, never in the content.
 */
import type { OperationInput } from '@seqstudio/contracts';

export type SortOperation = Extract<OperationInput, { kind: 'sortRecords' }>;
export type SortKey = SortOperation['by'];
export type SortDirection = SortOperation['direction'];

/** More pinned rows would leave too little room for the sequences themselves. */
export const MAX_PINNED_ROWS = 6;

/** The pinned records that exist in the case now, in the order they were pinned, at most `max`. */
export function livePins(pinned: readonly string[], present: ReadonlySet<string>, max = MAX_PINNED_ROWS): string[] {
  const out: string[] = [];
  for (const id of pinned) if (present.has(id) && !out.includes(id)) out.push(id);
  return out.slice(0, max);
}

export type PinResult = 'pinned' | 'unpinned' | 'full' | 'unknown';

/** Pin the record, or unpin it when it is pinned. Pins of records that no longer exist are dropped. */
export function togglePin(pinned: readonly string[], present: ReadonlySet<string>, id: string, max = MAX_PINNED_ROWS): { next: string[]; result: PinResult } {
  const live = livePins(pinned, present, Number.MAX_SAFE_INTEGER);
  if (!present.has(id)) return { next: live, result: 'unknown' };
  if (live.includes(id)) return { next: live.filter((x) => x !== id), result: 'unpinned' };
  if (live.length >= max) return { next: live, result: 'full' };
  return { next: [...live, id], result: 'pinned' };
}

export interface SortChoice {
  key: SortKey;
  label: string;
  /** Why this key cannot be used for this case; undefined when it can. */
  unavailable?: string;
}

export interface SortCase {
  aligned: boolean;
  alphabet: string;
  records: number;
}

export function sortChoices(c: SortCase): SortChoice[] {
  const needsAlignment = 'Needs an alignment; these records are not aligned.';
  const choice = (key: SortKey, label: string, unavailable?: string): SortChoice => (unavailable ? { key, label, unavailable } : { key, label });
  return [
    choice('name', 'Name (s2 before s10)'),
    choice('file', 'Order in the file'),
    choice('length', 'Length without gaps'),
    choice('gaps', 'Share of gaps', c.aligned ? undefined : needsAlignment),
    choice('ambiguous', 'Number of ambiguity codes', c.alphabet === 'unknown' ? 'Ambiguity codes are only known for DNA, RNA and protein.' : undefined),
    choice('identity', 'Identity to a reference record', c.aligned ? undefined : needsAlignment),
  ];
}

/** The two directions in words that fit the key. */
export function directionLabels(key: SortKey): { asc: string; desc: string } {
  if (key === 'name') return { asc: 'A to Z', desc: 'Z to A' };
  if (key === 'file') return { asc: 'As in the file', desc: 'Last to first' };
  return { asc: 'Lowest first', desc: 'Highest first' };
}

/** The key the dialog starts on: the first one that can be used and is not just the order the rows already have. */
export function defaultSortKey(c: SortCase): SortKey {
  return (sortChoices(c).find((x) => !x.unavailable)?.key ?? 'name');
}

// ---------------------------------------------------------------- when records leave the case or come back

/** What the screen remembers about records by their ID. */
export interface RecordRefs {
  hidden: readonly string[];
  pinned: readonly string[];
  referenceId: string | null;
  /** The record the selection is on. */
  selectedId: string | null;
  scopeRecords: readonly string[];
}

export interface RecordRefsAfter {
  hidden: string[];
  pinned: string[];
  referenceId: string | null;
  /** The record the selection should be on now, or null for none. */
  selectedId: string | null;
  scopeRecords: string[];
  /** True when the selection had to move to another record. */
  selectionMoved: boolean;
}

/** Same records, whatever their order. */
export function sameRecordSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
}

/**
 * After a change that took records out of the case or brought them back (a removal, its Undo or Redo, restoring a revision): the
 * rows hidden, pinned, used as reference or chosen for a search must all be records that exist. A selection on a record that is gone
 * moves to the record now at its place (or the last one), so a following key press never acts on a record that is not there.
 */
export function afterRecordsChanged(before: readonly string[], after: readonly string[], refs: RecordRefs): RecordRefsAfter {
  const present = new Set(after);
  let selectedId = refs.selectedId;
  let selectionMoved = false;
  if (selectedId !== null && !present.has(selectedId)) {
    const was = before.indexOf(selectedId);
    selectedId = after.length === 0 ? null : (after[Math.min(Math.max(was, 0), after.length - 1)] as string);
    selectionMoved = true;
  }
  return {
    hidden: refs.hidden.filter((id) => present.has(id)),
    pinned: livePins(refs.pinned, present),
    referenceId: refs.referenceId !== null && present.has(refs.referenceId) ? refs.referenceId : null,
    selectedId,
    scopeRecords: refs.scopeRecords.filter((id) => present.has(id)),
    selectionMoved,
  };
}

/** The words that name the records a removal would take out: the first few by name, then how many more. */
export function removalNames(names: readonly string[], show = 6): { listed: string[]; more: number } {
  return { listed: names.slice(0, show), more: Math.max(0, names.length - show) };
}
