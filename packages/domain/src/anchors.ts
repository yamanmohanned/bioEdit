import { mapSequencePosition, type SeqEdit } from './patch.js';

/** A bookmark or note position in sequence space. `pos` is the zero-based index of a symbol. */
export interface Anchor {
  readonly id: string;
  readonly recordId: string;
  readonly pos: number;
}

export type AnchorStatus = 'ok' | 'content-changed' | 'unresolved';

export interface MappedAnchor extends Anchor {
  readonly status: AnchorStatus;
}

/** Move anchors through ordered sequence edits. When the mapping would be a guess the anchor is marked unresolved and keeps its last position. */
export function mapAnchors(anchors: readonly Anchor[], edits: readonly SeqEdit[]): MappedAnchor[] {
  return anchors.map((a) => {
    const mine = edits.filter((e) => e.recordId === a.recordId);
    if (mine.length === 0) return { ...a, status: 'ok' as const };
    const m = mapSequencePosition(mine, a.pos);
    if (!m) return { ...a, status: 'unresolved' as const };
    return { ...a, pos: m.pos, status: m.changed ? ('content-changed' as const) : ('ok' as const) };
  });
}
