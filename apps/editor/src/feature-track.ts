/**
 * The feature track: the annotated features of one record laid out along the alignment columns, above the grid. Everything here is
 * pure. A feature is shown only where the application layer could place it in this revision (a part with a first and last column);
 * features that are not placed are counted, never drawn at a guessed place. Nothing here edits.
 */
import type { FeatureEntry, FeatureList, FeatureOrigin, FeatureStatus } from '@seqstudio/contracts';

/** The annotation id the application gives to the features made in Sequence Studio (its `USER_SET`; the tests keep the two equal). */
export const USER_FEATURES = 'user';

/** How many rows of features the track draws at most. Features beyond that are counted and named, not silently dropped. */
export const MAX_TRACK_LANES = 6;

export const FEATURE_STATUS_WORDS: Record<FeatureStatus, string> = {
  unchanged: 'in place', moved: 'moved, intact', edited: 'edited inside', unplaced: 'cannot be placed', unreadable: 'location unreadable',
};

export function featureLabel(f: Pick<FeatureEntry, 'qualifiers'>): string {
  const q = (n: string) => f.qualifiers.find((x) => x.name === n)?.value;
  return q('gene') ?? q('locus_tag') ?? q('product') ?? q('label') ?? q('note') ?? '';
}

export interface TrackPart {
  /** First alignment column and one past the last (half-open, zero-based). */
  c0: number;
  c1: number;
}

export interface TrackItem {
  id: string;
  /** Names the feature for the edit (see the domain's `parseFeatureRef`). */
  ref: string;
  origin: FeatureOrigin;
  key: string;
  label: string;
  source: string | null;
  location: string;
  status: FeatureStatus;
  /** 1, -1, or 0 when the parts disagree. */
  strand: 1 | -1 | 0;
  operator: 'join' | 'order' | 'bond' | null;
  /** The parts that have a place in this revision, in column order. */
  parts: TrackPart[];
  /** First column and one past the last of all parts. */
  c0: number;
  c1: number;
  /** The row of the track it is drawn in, or -1 when there was no room for it. */
  lane: number;
}

export interface TrackLayout {
  items: TrackItem[];
  /** Rows used. */
  lanes: number;
  /** Features that have a place but no room in the track. */
  hidden: number;
  /** Features that could not be placed in this revision (they are listed in the Annotated features panel). */
  notPlaced: number;
  /** Features of this record, before hiding "source". */
  total: number;
}

const EMPTY: TrackLayout = { items: [], lanes: 0, hidden: 0, notPlaced: 0, total: 0 };

/** The features of one record as items on rows. Rows are filled greedily from the left, longer features first at one start. */
export function buildTrack(list: FeatureList | null, recordId: string | null, o: { hideSource: boolean; maxLanes?: number } = { hideSource: true }): TrackLayout {
  if (!list || !list.available || recordId === null) return EMPTY;
  const maxLanes = o.maxLanes ?? MAX_TRACK_LANES;
  const items: TrackItem[] = [];
  let notPlaced = 0;
  let total = 0;
  for (const r of list.records) {
    if (r.recordId !== recordId) continue;
    for (const f of r.features) {
      if (o.hideSource && f.key === 'source') continue;
      total++;
      const parts: TrackPart[] = [];
      for (const p of f.parts) {
        if (p.remote !== null || p.columnStart === null || p.columnEnd === null) continue;
        parts.push({ c0: Math.min(p.columnStart, p.columnEnd), c1: Math.max(p.columnStart, p.columnEnd) + 1 });
      }
      if (f.status === 'unplaced' || f.status === 'unreadable' || parts.length === 0) { notPlaced++; continue; }
      parts.sort((a, b) => a.c0 - b.c0 || a.c1 - b.c1);
      const strands = new Set(f.parts.map((p) => p.strand));
      items.push({
        id: `${r.annotationId ?? 'file'}:${f.ref}`, ref: f.ref, origin: f.origin, key: f.key, label: featureLabel(f), source: r.annotationId !== null ? r.sourceName : null, location: f.location,
        status: f.status, strand: strands.size === 1 ? ([...strands][0] as 1 | -1) : 0, operator: f.operator, parts,
        c0: (parts[0] as TrackPart).c0, c1: Math.max(...parts.map((p) => p.c1)), lane: -1,
      });
    }
  }
  items.sort((a, b) => a.c0 - b.c0 || (b.c1 - b.c0) - (a.c1 - a.c0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const laneEnd: number[] = [];
  let hidden = 0;
  for (const it of items) {
    let lane = laneEnd.findIndex((end) => end <= it.c0);
    if (lane < 0) lane = laneEnd.length;
    if (lane >= maxLanes) { hidden++; continue; }
    laneEnd[lane] = it.c1;
    it.lane = lane;
  }
  return { items, lanes: laneEnd.length, hidden, notPlaced, total };
}

export interface TrackHit {
  item: TrackItem;
  /** The part under the point, or -1 when the point is between the parts of one feature. */
  part: number;
}

/** The feature drawn in row `lane` at alignment column `col`. */
export function itemAt(layout: TrackLayout, col: number, lane: number): TrackHit | null {
  for (const item of layout.items) {
    if (item.lane !== lane || col < item.c0 || col >= item.c1) continue;
    const part = item.parts.findIndex((p) => col >= p.c0 && col < p.c1);
    return { item, part };
  }
  return null;
}

/** Every feature with a part over this column, drawn or not: what a person using a screen reader hears for the active cell. */
export function coveringAt(layout: TrackLayout, col: number): TrackItem[] {
  return layout.items.filter((it) => it.parts.some((p) => col >= p.c0 && col < p.c1));
}

/** One short sentence for a feature, for tooltips and screen readers. */
export function describeItem(it: TrackItem): string {
  const where = it.parts.length === 1 ? `columns ${it.c0 + 1} to ${it.c1}` : `${it.parts.length} parts from column ${it.c0 + 1} to ${it.c1}`;
  const strand = it.strand === -1 ? ', reverse strand' : it.strand === 1 ? ', forward strand' : '';
  return `${it.key}${it.label ? ` ${it.label}` : ''}: ${where}${strand}, ${FEATURE_STATUS_WORDS[it.status]}${it.source ? `, from ${it.source}` : ''}`;
}
