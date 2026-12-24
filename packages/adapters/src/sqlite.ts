import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

export type Param = SQLInputValue;
export type Row = Record<string, unknown>;

/** Thin synchronous wrapper. Every write path goes through `tx` so a commit is all-or-nothing. */
export class Db {
  readonly raw: DatabaseSync;
  private depth = 0;
  constructor(readonly path: string) {
    this.raw = new DatabaseSync(path);
    try {
      this.raw.exec('PRAGMA busy_timeout = 5000');
      this.raw.exec('PRAGMA journal_mode = WAL');
      this.raw.exec('PRAGMA synchronous = FULL');
      this.raw.exec('PRAGMA foreign_keys = ON');
    } catch (e) {
      // A file that is not a database fails at the first pragma. The handle must not outlive the failure: on Windows an open
      // handle stops the file from being deleted, and the caller's clean-up would then fail with a different error.
      try { this.raw.close(); } catch { /* the first error is the useful one */ }
      throw e;
    }
  }
  exec(sql: string): void {
    this.raw.exec(sql);
  }
  run(sql: string, ...params: Param[]): void {
    this.raw.prepare(sql).run(...params);
  }
  get<T extends Row = Row>(sql: string, ...params: Param[]): T | undefined {
    return this.raw.prepare(sql).get(...params) as T | undefined;
  }
  all<T extends Row = Row>(sql: string, ...params: Param[]): T[] {
    return this.raw.prepare(sql).all(...params) as T[];
  }
  /** Run `fn` in an immediate transaction. Nested calls join the outer one. */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.raw.exec('BEGIN IMMEDIATE');
    this.depth++;
    try {
      const v = fn();
      this.raw.exec('COMMIT');
      return v;
    } catch (e) {
      try {
        this.raw.exec('ROLLBACK');
      } catch {
        /* the original error is the useful one */
      }
      throw e;
    } finally {
      this.depth--;
    }
  }
  integrity(): string {
    const r = this.get<{ integrity_check: string }>('PRAGMA integrity_check');
    return String(r?.integrity_check ?? 'unknown');
  }
  /** Consistent copy of the live database, including uncommitted WAL content that has been committed. */
  backupTo(dest: string): void {
    mkdirSync(dirname(dest), { recursive: true });
    this.raw.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
  }
  close(): void {
    this.raw.close();
  }
}

export interface Migration {
  version: number;
  sql: string;
}

export function schemaVersion(db: Db): number {
  const t = db.get("SELECT name FROM sqlite_master WHERE type='table' AND name='meta'");
  if (!t) return 0;
  const r = db.get<{ value: string }>("SELECT value FROM meta WHERE key='schema_version'");
  return r ? Number(r.value) : 0;
}

/**
 * Apply pending migrations in order, each in its own transaction. A copy of the database is written
 * to `<backupDir>` before any upgrade of an existing database.
 */
export function migrate(db: Db, migrations: readonly Migration[], backupDir: string): { from: number; to: number } {
  const from = schemaVersion(db);
  const latest = migrations.reduce((m, x) => Math.max(m, x.version), 0);
  if (from > latest) {
    throw new Error(`Database schema ${from} is newer than this program supports (${latest}). Update the program.`);
  }
  if (from > 0 && from < latest) {
    mkdirSync(backupDir, { recursive: true });
    const dest = join(backupDir, `pre-upgrade-v${from}-to-v${latest}-${Date.now()}.db`);
    if (!existsSync(dest)) db.backupTo(dest);
  }
  for (const m of [...migrations].sort((a, b) => a.version - b.version)) {
    if (m.version <= from) continue;
    db.tx(() => {
      db.exec(m.sql);
      db.run("INSERT INTO meta(key,value) VALUES('schema_version',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", String(m.version));
    });
  }
  return { from, to: latest };
}

export function copyDbFile(src: string, dest: string): void {
  copyFileSync(src, dest);
}

/**
 * Open a database and bring it to the latest version. When that fails (a file from a newer program is refused, a step fails and is rolled
 * back) the handle is closed before the error goes on: a handle left open keeps the file from being moved or deleted on Windows.
 */
export function openMigrated(path: string, migrations: Migration[], backupsDir: string): Db {
  const db = new Db(path);
  try {
    migrate(db, migrations, backupsDir);
  } catch (e) {
    try { db.close(); } catch { /* the first error is the useful one */ }
    throw e;
  }
  return db;
}
