/**
 * Tile cache for sequence text. The renderer asks for tiles that intersect the viewport; results are tagged with
 * the epoch and revision they were requested for and are dropped if either has moved on, so a late answer can
 * never paint onto a newer revision or another document.
 *
 * Every cached tile also carries the revision it was read at. A tile whose revision is not the current one is never
 * shown: it is dropped and read again. The one way to keep a tile across a revision is `carry()`, which the commit path
 * calls after dropping the tiles the change touched. A path that changes the revision and forgets to invalidate therefore
 * shows a blank tile for a moment, never the text of an older revision.
 */
export const TILE_ROWS = 48;
export const TILE_COLS = 256;

export type Fetcher = (rowStart: number, rowEnd: number, colStart: number, colEnd: number) => Promise<string[]>;

export class TileCache {
  private tiles = new Map<string, { data: string[]; rev: string }>();
  private pending = new Set<string>();
  private epoch = 0;
  private readonly maxTiles: number;
  failures = 0;

  constructor(
    private readonly fetcher: Fetcher,
    private readonly onChange: () => void,
    private readonly rows: () => number,
    private readonly cols: () => number,
    maxTiles = 400,
    private readonly revision: () => string = () => '',
  ) {
    this.maxTiles = maxTiles;
  }

  private key(tr: number, tc: number): string {
    return `${tr}:${tc}`;
  }

  /** Characters for [col0, col1) of a row, or null if any needed tile is not loaded yet. */
  slice(row: number, col0: number, col1: number): string | null {
    let out = '';
    let c = col0;
    while (c < col1) {
      const tc = Math.floor(c / TILE_COLS);
      const t = this.tiles.get(this.key(Math.floor(row / TILE_ROWS), tc));
      if (!t || t.rev !== this.revision()) return null;
      const line = t.data[row % TILE_ROWS] ?? '';
      const from = c - tc * TILE_COLS;
      const to = Math.min(col1 - tc * TILE_COLS, TILE_COLS);
      out += line.slice(from, to);
      c = (tc + 1) * TILE_COLS;
    }
    return out;
  }

  charAt(row: number, col: number): string | null {
    const s = this.slice(row, col, col + 1);
    return s && s.length ? s : null;
  }

  /** Request every tile that intersects the window (half-open) and is neither loaded nor loading. */
  ensure(r0: number, r1: number, c0: number, c1: number): void {
    if (r1 <= r0 || c1 <= c0) return;
    for (let tr = Math.floor(r0 / TILE_ROWS); tr <= Math.floor((r1 - 1) / TILE_ROWS); tr++) {
      for (let tc = Math.floor(c0 / TILE_COLS); tc <= Math.floor((c1 - 1) / TILE_COLS); tc++) {
        const k = this.key(tr, tc);
        const have = this.tiles.get(k);
        if (have && have.rev !== this.revision()) this.tiles.delete(k);
        else if (have) continue;
        if (this.pending.has(k)) continue;
        this.pending.add(k);
        const epoch = this.epoch;
        const rev = this.revision();
        const rs = tr * TILE_ROWS;
        const re = Math.min(this.rows(), rs + TILE_ROWS);
        const cs = tc * TILE_COLS;
        const ce = Math.min(this.cols(), cs + TILE_COLS);
        void this.fetcher(rs, re, cs, ce).then(
          (data) => {
            this.pending.delete(k);
            if (epoch !== this.epoch || rev !== this.revision()) return;
            if (this.tiles.size >= this.maxTiles) this.tiles.delete(this.tiles.keys().next().value as string);
            this.tiles.set(k, { data, rev });
            this.onChange();
          },
          () => {
            this.pending.delete(k);
            this.failures++;
          },
        );
      }
    }
  }

  /** Drop everything (new revision with shifted columns, reordered rows). In-flight answers are ignored. */
  reset(): void {
    this.epoch++;
    this.tiles.clear();
    this.pending.clear();
  }

  /** Drop only the tiles that intersect an alignment range of given rows, keeping the rest. */
  invalidate(rowStart: number, rowEnd: number, colStart: number, colEnd: number): void {
    this.epoch++;
    this.pending.clear();
    for (let tr = Math.floor(rowStart / TILE_ROWS); tr <= Math.floor(Math.max(rowStart, rowEnd - 1) / TILE_ROWS); tr++) {
      for (let tc = Math.floor(colStart / TILE_COLS); tc <= Math.floor(Math.max(colStart, colEnd - 1) / TILE_COLS); tc++) {
        this.tiles.delete(this.key(tr, tc));
      }
    }
  }

  /** The tiles that are still loaded were not touched by the change that made the revision current: they stay valid. */
  carry(): void {
    const rev = this.revision();
    for (const t of this.tiles.values()) t.rev = rev;
  }

  get size(): number {
    return this.tiles.size;
  }
}
