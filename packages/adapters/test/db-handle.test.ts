/**
 * A database that cannot be opened must not leave its file open. On Windows an open handle blocks deleting the file, so a damaged
 * backup was reported as an internal error instead of "not a valid backup" (found by the first real Windows run). Linux lets a
 * file be deleted while open, so the handle is counted through /proc instead.
 */
import { mkdtempSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Db } from '../src/sqlite.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function openHandlesTo(path: string): number {
  let n = 0;
  for (const fd of readdirSync('/proc/self/fd')) {
    try { if (readlinkSync(`/proc/self/fd/${fd}`) === path) n++; } catch { /* the descriptor closed meanwhile */ }
  }
  return n;
}

describe.skipIf(process.platform !== 'linux')('Db on a file that is not a database', () => {
  it('throws and leaves no handle open, for garbage and for a truncated header', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dbh-'));
    dirs.push(dir);
    const cases: [string, Buffer][] = [
      ['garbage', Buffer.from('this is not a database\n'.repeat(200))],
      ['truncated', Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(100, 7)])],
    ];
    for (const [label, data] of cases) {
      const p = join(dir, `${label}.db`);
      writeFileSync(p, data);
      expect(() => new Db(p), label).toThrow();
      expect(openHandlesTo(p), label).toBe(0);
    }
  });
});
