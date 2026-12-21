import { describe, expect, it } from 'vitest';
import { TILE_COLS, TILE_ROWS, TileCache } from '../src/tiles';

// F04: answers arrive out of order and after the document or revision has changed. They must never be painted.
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}

describe('TileCache (F04 out-of-order answers)', () => {
  it('drops an answer that arrives after reset, and keeps the answer for the new request', async () => {
    const calls: { d: ReturnType<typeof deferred<string[]>>; tag: string }[] = [];
    let tag = 'old-document';
    let changed = 0;
    const cache = new TileCache(() => { const d = deferred<string[]>(); calls.push({ d, tag }); return d.promise; }, () => { changed++; }, () => 10, () => 100);
    cache.ensure(0, 10, 0, 100);
    expect(calls).toHaveLength(1);
    // the person switches to another case: the cache is reset and asks again
    tag = 'new-document';
    cache.reset();
    cache.ensure(0, 10, 0, 100);
    expect(calls).toHaveLength(2);
    // the NEW answer arrives first, then the OLD one
    calls[1]!.d.resolve(Array.from({ length: 10 }, () => 'N'.repeat(100)));
    await Promise.resolve(); await Promise.resolve();
    calls[0]!.d.resolve(Array.from({ length: 10 }, () => 'O'.repeat(100)));
    await Promise.resolve(); await Promise.resolve();
    expect(cache.slice(0, 0, 5)).toBe('NNNNN');
    expect(changed).toBe(1);
  });

  it('never stores the old answer when it arrives last, and a failed fetch only counts as a failure', async () => {
    const d1 = deferred<string[]>();
    const d2 = deferred<string[]>();
    const queue = [d1, d2];
    const cache = new TileCache(() => queue.shift()!.promise, () => undefined, () => TILE_ROWS, () => TILE_COLS);
    cache.ensure(0, 1, 0, 1);
    cache.invalidate(0, 1, 0, 1); // a revision changed the symbols under it
    cache.ensure(0, 1, 0, 1);
    d2.resolve(['B'.repeat(TILE_COLS), ...Array.from({ length: TILE_ROWS - 1 }, () => '')]);
    await Promise.resolve(); await Promise.resolve();
    d1.resolve(['A'.repeat(TILE_COLS), ...Array.from({ length: TILE_ROWS - 1 }, () => '')]);
    await Promise.resolve(); await Promise.resolve();
    expect(cache.charAt(0, 0)).toBe('B');
    const failing = new TileCache(() => Promise.reject(new Error('worker died')), () => undefined, () => 5, () => 5);
    failing.ensure(0, 5, 0, 5);
    await Promise.resolve(); await Promise.resolve();
    expect(failing.failures).toBe(1);
    expect(failing.charAt(0, 0)).toBeNull(); // nothing is drawn from a failed answer
  });
});

// Windows display report (Update 2.1 A03): a change that was written but not shown. The structural guarantee: a tile is shown only
// at the revision it was read at, so a path that moves the revision and forgets to invalidate cannot show older text.
describe('TileCache revision guard', () => {
  const full = (ch: string) => [ch.repeat(TILE_COLS), ...Array.from({ length: TILE_ROWS - 1 }, () => '')];
  async function tick(): Promise<void> { for (let i = 0; i < 4; i++) await Promise.resolve(); }

  it('never shows a tile read at an older revision, even when nothing invalidated it, and reads it again', async () => {
    let revision = 'r1';
    const reads: string[] = [];
    const cache = new TileCache((): Promise<string[]> => { reads.push(revision); return Promise.resolve(full(revision === 'r1' ? 'A' : 'B')); }, () => undefined, () => TILE_ROWS, () => TILE_COLS, 400, () => revision);
    cache.ensure(0, 1, 0, 1);
    await tick();
    expect(cache.charAt(0, 0)).toBe('A');
    revision = 'r2'; // the case changed and no code told the cache
    expect(cache.charAt(0, 0)).toBeNull(); // the old text is not shown
    cache.ensure(0, 1, 0, 1);
    await tick();
    expect(reads).toEqual(['r1', 'r2']);
    expect(cache.charAt(0, 0)).toBe('B');
  });

  it('drops an answer for a revision that is no longer current, whichever order the answers come in', async () => {
    let revision = 'r1';
    const d = [deferred<string[]>(), deferred<string[]>()];
    const cache = new TileCache(() => d.shift()!.promise, () => undefined, () => TILE_ROWS, () => TILE_COLS, 400, () => revision);
    const first = d[0]!;
    const second = d[1]!;
    cache.ensure(0, 1, 0, 1);
    revision = 'r2';
    cache.ensure(0, 1, 0, 1); // still waiting on the r1 request: no second request for the same tile yet
    first.resolve(full('A'));
    await tick();
    expect(cache.charAt(0, 0)).toBeNull(); // the r1 answer is dropped
    cache.ensure(0, 1, 0, 1);
    second.resolve(full('B'));
    await tick();
    expect(cache.charAt(0, 0)).toBe('B');
  });

  it('carry() keeps the tiles a change did not touch and the guard still drops the touched one', async () => {
    let revision = 'r1';
    const cache = new TileCache((_rs, _re, cs): Promise<string[]> => Promise.resolve(full(cs === 0 ? 'A' : 'C')), () => undefined, () => TILE_ROWS, () => TILE_COLS * 2, 400, () => revision);
    cache.ensure(0, 1, 0, TILE_COLS * 2);
    await tick();
    expect(cache.charAt(0, 0)).toBe('A');
    expect(cache.charAt(0, TILE_COLS)).toBe('C');
    revision = 'r2';
    cache.invalidate(0, 1, 0, 1); // the change touched the first tile only
    cache.carry();
    expect(cache.charAt(0, TILE_COLS)).toBe('C'); // untouched tile survives the new revision
    expect(cache.charAt(0, 0)).toBeNull();
  });
});
