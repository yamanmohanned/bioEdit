/**
 * Upgrades of an existing database (release checklist: migration). A copy is written before any upgrade, a failing step
 * leaves the database as it was, and a database from a newer program is refused without being touched.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Db, migrate, schemaVersion, type Migration } from '../src/sqlite.js';
import { arabicWord } from '@seqstudio/test-support';

const V1: Migration = { version: 1, sql: 'CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE note(id INTEGER PRIMARY KEY, body TEXT NOT NULL);' };
const V2: Migration = { version: 2, sql: "ALTER TABLE note ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0; UPDATE note SET body = body || ' (v2)';" };
const BROKEN_V2: Migration = { version: 2, sql: "ALTER TABLE note ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0; UPDATE note SET body = 'half done'; SELECT * FROM table_that_does_not_exist;" };

const dirs: string[] = [];
const dbs: Db[] = [];
afterEach(() => {
  for (const d of dbs.splice(0)) { try { d.close(); } catch { /* already closed */ } }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function scratch(): { dir: string; backups: string; open: (name?: string) => Db } {
  const dir = mkdtempSync(join(tmpdir(), 'sstudio-migrate-'));
  dirs.push(dir);
  return { dir, backups: join(dir, 'backups'), open: (name = 'case.db') => { const d = new Db(join(dir, name)); dbs.push(d); return d; } };
}

describe('migrate', () => {
  it('creates a new database at the latest version without writing a backup', () => {
    const s = scratch();
    const db = s.open();
    expect(migrate(db, [V1, V2], s.backups)).toEqual({ from: 0, to: 2 });
    expect(schemaVersion(db)).toBe(2);
    expect(existsSync(s.backups)).toBe(false);
  });

  it('upgrades an existing database, keeps its data, and first writes a readable copy of the old one', () => {
    const s = scratch();
    const db = s.open();
    migrate(db, [V1], s.backups);
    db.run('INSERT INTO note(body) VALUES (?), (?)', 'alpha', arabicWord(0));
    expect(migrate(db, [V1, V2], s.backups)).toEqual({ from: 1, to: 2 });
    expect(db.all<{ body: string; pinned: number }>('SELECT body, pinned FROM note ORDER BY id')).toEqual([
      { body: 'alpha (v2)', pinned: 0 }, { body: `${arabicWord(0)} (v2)`, pinned: 0 },
    ]);
    const copies = readdirSync(s.backups);
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatch(/^pre-upgrade-v1-to-v2-\d+\.db$/);
    const copy = s.open(join('backups', copies[0]!));
    expect(schemaVersion(copy)).toBe(1);
    expect(copy.all<{ body: string }>('SELECT body FROM note ORDER BY id').map((r) => r.body)).toEqual(['alpha', arabicWord(0)]);
    expect(copy.integrity()).toBe('ok');
  });

  it('a step that fails changes nothing: the version, the data and the schema stay as they were, and the copy exists', () => {
    const s = scratch();
    const db = s.open();
    migrate(db, [V1], s.backups);
    db.run('INSERT INTO note(body) VALUES (?)', 'keep me');
    expect(() => migrate(db, [V1, BROKEN_V2], s.backups)).toThrow();
    expect(schemaVersion(db)).toBe(1);
    expect(db.all<{ body: string }>('SELECT body FROM note').map((r) => r.body)).toEqual(['keep me']);
    expect(db.all<{ name: string }>("SELECT name FROM pragma_table_info('note')").map((c) => c.name)).toEqual(['id', 'body']);
    expect(readdirSync(s.backups)).toHaveLength(1);
    // and the same database upgrades cleanly once the step is fixed
    expect(migrate(db, [V1, V2], s.backups)).toEqual({ from: 1, to: 2 });
    expect(db.get<{ body: string }>('SELECT body FROM note')?.body).toBe('keep me (v2)');
  });

  it('refuses a database written by a newer program, without touching it', () => {
    const s = scratch();
    const db = s.open();
    migrate(db, [V1, V2], s.backups);
    db.run('INSERT INTO note(body) VALUES (?)', 'from the future');
    expect(() => migrate(db, [V1], s.backups)).toThrow(/newer than this program supports/);
    expect(schemaVersion(db)).toBe(2);
    expect(db.get<{ body: string }>('SELECT body FROM note')?.body).toBe('from the future');
    expect(existsSync(s.backups)).toBe(false);
  });

  it('opening an up-to-date database again does nothing and writes no copy', () => {
    const s = scratch();
    const db = s.open();
    migrate(db, [V1, V2], s.backups);
    expect(migrate(db, [V1, V2], s.backups)).toEqual({ from: 2, to: 2 });
    expect(existsSync(s.backups)).toBe(false);
  });
});
