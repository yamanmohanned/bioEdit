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
