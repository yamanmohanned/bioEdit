/**
 * The two views of the grid keep their columns together. Each view registers its scroll element; a horizontal scroll in one
 * is copied to the other at once (not a frame later), so the columns of the two views are never seen apart.
 * Setting an equal value fires no scroll event, so the copy stops after one step.
 */
export type PaneId = 'main' | 'split';

const panes = new Map<PaneId, HTMLElement>();

export function registerPane(id: PaneId, el: HTMLElement): () => void {
  panes.set(id, el);
  return () => {
    if (panes.get(id) === el) panes.delete(id);
  };
}

export function paneElement(id: PaneId): HTMLElement | undefined {
  return panes.get(id);
}

/** Copy the horizontal position of `from` to the other view. Returns whether the other view moved. */
export function syncColumns(from: PaneId, enabled: boolean): boolean {
  if (!enabled) return false;
  const me = panes.get(from);
  const other = panes.get(from === 'main' ? 'split' : 'main');
  if (!me || !other || other.scrollLeft === me.scrollLeft) return false;
  other.scrollLeft = me.scrollLeft;
  return true;
}
