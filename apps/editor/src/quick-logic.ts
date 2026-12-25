/**
 * Pure rules of the editing modes. They are kept apart from the store so they can be tested without a window.
 *
 * Navigation  – moving and selecting. Typing a symbol only stages an unfinished edit that is previewed and confirmed.
 * Quick Edit  – a typed symbol that replaces one symbol with another is checked on the server and, when nothing in the check
 *               needs a decision, written at once as its own revision, so Undo takes back exactly that one key press.
 * Review      – no editing at all; the places to review are visited and decided in the review list.
 */
export type EditorMode = 'navigation' | 'quick' | 'review';

export const MODE_LABEL: Record<EditorMode, string> = { navigation: 'Navigate', quick: 'Quick edit', review: 'Review' };

/**
 * The symbol a key press stands for over the symbol it replaces. A letter typed over a lower-case letter stays lower case, so a
 * soft-masked run is never silently changed to upper case; anything else is upper case. `current` is null when it is not known.
 */
export function symbolFor(key: string, current: string | null): string {
  if (current && /^[a-z]$/.test(current) && /^[A-Za-z]$/.test(key)) return key.toLowerCase();
  return key.toUpperCase();
}

export interface QuickPreview {
  kind: string;
  /** The operation that was checked; only its strategy is read. */
  operation?: { kind?: string; strategy?: string };
  warnings: readonly string[];
  widthDelta: number;
  effects: readonly unknown[];
  anchors: { unresolved: number };
}

/**
 * The only notes a gap-only change may carry and still be written at once. Both say that no symbol is touched; any other note
 * (a caution range, a locked neighbour, a changed width) is a reason to ask first.
 */
export const GAP_ONLY_NOTES: readonly string[] = [
  'Gap-only change: every sequence stays exactly as it was.',
  'Uses existing gap space to the right; no symbol is discarded.',
];

/**
 * Whether a checked change may be written without asking. Anything that changes the length of a sequence or the width of the
 * alignment, produces a warning, touches more than one place or would leave a bookmark without a place needs a decision first.
 * Two gap-only changes are written at once because they never change a symbol, a length or the width: sliding a block through
 * gap space, and inserting a gap that uses the gap space to its right. Both are one revision, so Undo takes back one key press.
 */
export function quickDecision(p: QuickPreview): { apply: true } | { apply: false; reason: string } {
  const gapOnly = p.kind === 'slide' || (p.kind === 'insertGaps' && p.operation?.strategy === 'consume-gaps');
  if (p.kind !== 'overwrite' && p.kind !== 'moveRecord' && p.kind !== 'sortRecords' && !gapOnly) return { apply: false, reason: 'This kind of change always needs a preview and a confirmation.' };
  // Moving a record changes no symbol and its only note ("Changes row order only.") is not a warning; it is reversible.
  if (p.kind === 'moveRecord' || p.kind === 'sortRecords') return { apply: true };
  const other = p.warnings.find((w) => !(gapOnly && GAP_ONLY_NOTES.includes(w)));
  if (other !== undefined) return { apply: false, reason: other };
  if (p.widthDelta !== 0) return { apply: false, reason: 'The alignment width would change.' };
  if (p.effects.length !== 1) return { apply: false, reason: 'More than one place would change.' };
  if (p.anchors.unresolved > 0) return { apply: false, reason: `${p.anchors.unresolved === 1 ? 'A bookmark' : `${p.anchors.unresolved} bookmarks`} would lose ${p.anchors.unresolved === 1 ? 'its' : 'their'} place.` };
  return { apply: true };
}

export type EditChip = 'ready' | 'pending' | 'confirming' | 'applying' | 'saved' | 'failed';

export interface ChipInput {
  hasDraft: boolean;
  hasPreview: boolean;
  /** Quick edits written or waiting to be written. */
  quickBusy: number;
  /** The words under the save icon: Saving…, Saved locally, Save failed, Not saved, … */
  status: string;
  /** True once a change was written in this tab. */
  changed: boolean;
}

/** The one visible state of the edit in progress: Pending → Confirming → Applying → Saved, or Failed. */
export function editChip(i: ChipInput): { chip: EditChip; label: string } {
  if (i.status === 'Save failed' || i.status === 'Not saved') return { chip: 'failed', label: i.status === 'Save failed' ? 'Failed · not saved' : 'Failed · nothing changed' };
  if (i.quickBusy > 0 || i.status === 'Saving…') return { chip: 'applying', label: 'Applying…' };
  if (i.hasDraft && i.hasPreview) return { chip: 'confirming', label: 'Confirming · press Enter to apply' };
  if (i.hasDraft) return { chip: 'pending', label: 'Pending · not applied yet' };
  if (i.changed) return { chip: 'saved', label: 'Applied · saved locally' };
  return { chip: 'ready', label: 'Ready' };
}
