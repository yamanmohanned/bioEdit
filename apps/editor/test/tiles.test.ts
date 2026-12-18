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
