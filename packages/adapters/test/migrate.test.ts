/**
 * Upgrades of an existing database (release checklist: migration). A copy is written before any upgrade, a failing step
 * leaves the database as it was, and a database from a newer program is refused without being touched.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Db, migrate, schemaVersion, type Migration } from '../src/sqlite.js';
import { CASE_MIGRATIONS } from '../src/case-store.js';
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

describe('case schema 2 → 3 (bookmark anchors)', () => {
  it('anchors existing bookmarks at the head they were last mapped to and keeps an unresolved one unplaced', () => {
    const s = scratch();
    const db = s.open();
    migrate(db, CASE_MIGRATIONS.filter((m) => m.version <= 2), s.backups);
    db.run("INSERT INTO revision(id,seq,parent_id,kind,summary,patches_json,seq_edits_json,effects_json,author,content_digest,created_at) VALUES('r0',0,NULL,'import','x','[]','[]','[]','system','d','t')");
    db.run("INSERT INTO case_head(id,revision_id,updated_at) VALUES(1,'r0','t')");
    db.run("INSERT INTO bookmark(id,record_id,seq_pos,last_column,status,note,created_revision,created_at) VALUES('ok1','a',4,4,'ok','n','r0','t1'),('cc1','a',5,5,'content-changed','n','r0','t2'),('lost','a',2,2,'unresolved','n','r0','t3')");
    expect(migrate(db, CASE_MIGRATIONS, s.backups)).toEqual({ from: 2, to: CASE_MIGRATIONS.length });
    const rows = db.all<{ id: string; anchor_revision: string | null; seq_pos: number }>('SELECT id,anchor_revision,seq_pos FROM bookmark ORDER BY id');
    expect(rows).toEqual([
      { id: 'cc1', anchor_revision: 'r0', seq_pos: 5 },
      { id: 'lost', anchor_revision: null, seq_pos: 2 },
      { id: 'ok1', anchor_revision: 'r0', seq_pos: 4 },
    ]);
    expect(readdirSync(s.backups).length).toBe(1); // a copy was written before the upgrade
  });

  it('adds the annotation table to a version-3 case without touching its data', () => {
    const s = scratch();
    const db = s.open();
    migrate(db, CASE_MIGRATIONS.filter((m) => m.version <= 3), s.backups);
    db.run("INSERT INTO meta(key,value) VALUES('alias','kept')");
    expect(migrate(db, CASE_MIGRATIONS, s.backups)).toEqual({ from: 3, to: CASE_MIGRATIONS.length });
    expect(db.get<{ value: string }>("SELECT value FROM meta WHERE key='alias'")?.value).toBe('kept');
    db.run("INSERT INTO annotation(id,digest,size,file_name,format,parser_version,mapping_json,issues_json,attached_at,removed_at) VALUES('a1','d',1,'f.gff3','gff3','gff3-1','[]','[]','t',NULL)");
    expect(db.all('SELECT id FROM annotation')).toEqual([{ id: 'a1' }]);
    expect(readdirSync(s.backups).length).toBe(1);
  });
});

describe('case schema 4 → 5 (measured quality)', () => {
  it('adds an empty quality table to a version-4 case, keeps its data and writes a copy of the old file first', () => {
    const s = scratch();
    const db = s.open();
    migrate(db, CASE_MIGRATIONS.filter((m) => m.version <= 4), s.backups);
    db.run("INSERT INTO meta(key,value) VALUES('alias','kept')");
    expect(db.get("SELECT name FROM sqlite_master WHERE name='quality'")).toBeUndefined();
    expect(migrate(db, CASE_MIGRATIONS.filter((m) => m.version <= 5), s.backups)).toEqual({ from: 4, to: 5 });
    expect(db.get<{ value: string }>("SELECT value FROM meta WHERE key='alias'")?.value).toBe('kept');
    expect(db.all('SELECT * FROM quality')).toEqual([]);
    expect(db.get("SELECT value FROM meta WHERE key='quality_origin'")).toBeUndefined();
    expect(readdirSync(s.backups).length).toBe(1);
  });
});

describe('case schema 5 → 6 (analysis runs)', () => {
  it('adds an empty run table to a version-5 case, keeps its data and writes a copy of the old file first', () => {
    const s = scratch();
    const db = s.open();
    migrate(db, CASE_MIGRATIONS.filter((m) => m.version <= 5), s.backups);
    db.run("INSERT INTO meta(key,value) VALUES('alias','kept')");
    expect(db.get("SELECT name FROM sqlite_master WHERE name='analysis_run'")).toBeUndefined();
    expect(migrate(db, CASE_MIGRATIONS.filter((m) => m.version <= 6), s.backups)).toEqual({ from: 5, to: 6 });
    expect(db.get<{ value: string }>("SELECT value FROM meta WHERE key='alias'")?.value).toBe('kept');
    expect(db.all('SELECT * FROM analysis_run')).toEqual([]);
    const copies = readdirSync(s.backups);
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatch(/^pre-upgrade-v5-to-v6-\d+\.db$/);
  });
});

describe('case schema 6 → 7 (decisions about the guided workflow)', () => {
  it('adds an empty step table to a version-6 case, keeps its data and writes a copy of the old file first', () => {
    const s = scratch();
    const db = s.open();
    migrate(db, CASE_MIGRATIONS.filter((m) => m.version <= 6), s.backups);
    db.run("INSERT INTO meta(key,value) VALUES('alias','kept')");
    expect(db.get("SELECT name FROM sqlite_master WHERE name='pipeline_step'")).toBeUndefined();
    expect(migrate(db, CASE_MIGRATIONS, s.backups)).toEqual({ from: 6, to: 7 });
    expect(db.get<{ value: string }>("SELECT value FROM meta WHERE key='alias'")?.value).toBe('kept');
    expect(db.all('SELECT * FROM pipeline_step')).toEqual([]);
    const copies = readdirSync(s.backups);
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatch(/^pre-upgrade-v6-to-v7-\d+\.db$/);
  });

  it('refuses a step outside 1 to 7 and a state that is not done or skipped', () => {
    const s = scratch();
    const db = s.open();
    migrate(db, CASE_MIGRATIONS, s.backups);
    expect(() => db.run("INSERT INTO pipeline_step(step,state,revision_id,note,decided_at) VALUES(8,'done','r','','t')")).toThrow();
    expect(() => db.run("INSERT INTO pipeline_step(step,state,revision_id,note,decided_at) VALUES(2,'open','r','','t')")).toThrow();
    db.run("INSERT INTO pipeline_step(step,state,revision_id,note,decided_at) VALUES(2,'done','r','','t')");
  });
});
