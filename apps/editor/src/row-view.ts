/**
 * Which records of a case the grid shows. Hiding a record is a view setting: the record stays in the case, in every export and
 * in every operation that works on the whole case; only the grid, the record list and the keys that move between rows skip it.
 *
 * Everything outside the grid keeps using a record's place in the case ("row"). The grid and the keyboard use the place among the
 * shown records ("display row"). This module converts between the two and nothing else.
 */
export interface RowView {
  /** Records in the case. */
  readonly total: number;
  /** Records shown. */
  readonly count: number;
  readonly filtered: boolean;
  /** The record row shown at a display row, or -1 outside the shown rows. */
  record(display: number): number;
  /** The display row of a record row, or -1 when the record is hidden. */
  display(row: number): number;
  isShown(row: number): boolean;
  /** The shown record rows from `a` to `b` inclusive, in order, whichever is larger. */
  between(a: number, b: number): number[];
  /** The shown record row `by` display rows from a record row, stopping at the first or last shown row. -1 when nothing is shown. */
  step(row: number, by: number): number;
  /** The shown record row nearest to a record row (the row itself when it is shown, else the next shown one, else the previous). */
  nearest(row: number): number;
}

/** Every record shown: a place on screen is the record's own row. */
export function identityRowView(total: number): RowView {
  return {
    total, count: total, filtered: false,
    record: (d) => (d >= 0 && d < total ? d : -1),
    display: (r) => (r >= 0 && r < total ? r : -1),
    isShown: (r) => r >= 0 && r < total,
    between: (a, b) => {
      const lo = Math.max(0, Math.min(a, b)), hi = Math.min(total - 1, Math.max(a, b));
      const out: number[] = [];
      for (let r = lo; r <= hi; r++) out.push(r);
      return out;
    },
    step: (r, by) => (total === 0 ? -1 : Math.max(0, Math.min(total - 1, r + by))),
    nearest: (r) => (total === 0 ? -1 : Math.max(0, Math.min(total - 1, r))),
  };
}

export function buildRowView(ids: readonly string[], hidden: readonly string[]): RowView {
  const total = ids.length;
  const hide = new Set(hidden);
  let any = false;
  for (const id of ids) if (hide.has(id)) { any = true; break; }
  if (!any) return identityRowView(total);
  const rows: number[] = [];
  const place = new Int32Array(total).fill(-1);
  ids.forEach((id, r) => { if (!hide.has(id)) { place[r] = rows.length; rows.push(r); } });
  const count = rows.length;
  const view: RowView = {
    total, count, filtered: true,
    record: (d) => (d >= 0 && d < count ? (rows[d] as number) : -1),
    display: (r) => (r >= 0 && r < total ? (place[r] as number) : -1),
    isShown: (r) => r >= 0 && r < total && place[r] !== -1,
    between: (a, b) => {
      const lo = Math.max(0, Math.min(a, b)), hi = Math.min(total - 1, Math.max(a, b));
      const out: number[] = [];
      for (let r = lo; r <= hi; r++) if (place[r] !== -1) out.push(r);
      return out;
    },
    step: (r, by) => {
      if (count === 0) return -1;
      const here = view.display(r);
      const from = here >= 0 ? here : view.display(view.nearest(r));
      return rows[Math.max(0, Math.min(count - 1, from + by))] as number;
    },
    nearest: (r) => {
      if (count === 0) return -1;
      if (r >= 0 && r < total && place[r] !== -1) return r;
      for (let k = Math.max(0, r); k < total; k++) if (place[k] !== -1) return k;
      for (let k = Math.min(total - 1, r); k >= 0; k--) if (place[k] !== -1) return k;
      return -1;
    },
  };
  return view;
}

/** The hidden records that still exist, without repeats, in the order they were hidden. */
export function liveHidden(hidden: readonly string[], present: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of hidden) if (present.has(id) && !seen.has(id)) { seen.add(id); out.push(id); }
  return out;
}

/** The most records one case remembers as hidden between visits; a larger filter still works until the case is closed. */
export const MAX_STORED_HIDDEN = 50_000;
