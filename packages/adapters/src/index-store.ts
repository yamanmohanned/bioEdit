import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Db, migrate, type Migration } from './sqlite.js';

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE cases(
  case_id TEXT PRIMARY KEY, alias TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0,
  summary_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE preferences(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`,
  },
];

export interface IndexRow {
  caseId: string;
  alias: string;
  pinned: boolean;
  summaryJson: string;
  createdAt: string;
  updatedAt: string;
}

/** Index of cases and UI preferences. Kept apart from case content so preferences never enter case history. */
export class IndexStore {
  private constructor(private readonly db: Db) {}
  static open(path: string, backupsDir: string): IndexStore {
    mkdirSync(dirname(path), { recursive: true });
    const db = new Db(path);
    migrate(db, MIGRATIONS, backupsDir);
    return new IndexStore(db);
  }
  close(): void {
    this.db.close();
  }
  upsert(row: Omit<IndexRow, 'pinned'> & { pinned?: boolean }): void {
    this.db.run(
      `INSERT INTO cases(case_id,alias,pinned,summary_json,created_at,updated_at) VALUES(?,?,?,?,?,?)
       ON CONFLICT(case_id) DO UPDATE SET alias=excluded.alias, summary_json=excluded.summary_json, updated_at=excluded.updated_at`,
      row.caseId, row.alias, row.pinned ? 1 : 0, row.summaryJson, row.createdAt, row.updatedAt,
    );
  }
  setPinned(caseId: string, pinned: boolean): void {
    this.db.run('UPDATE cases SET pinned=? WHERE case_id=?', pinned ? 1 : 0, caseId);
  }
  setAlias(caseId: string, alias: string): void {
    this.db.run('UPDATE cases SET alias=? WHERE case_id=?', alias, caseId);
  }
  list(): IndexRow[] {
    return this.db
      .all<Record<string, unknown>>('SELECT * FROM cases ORDER BY pinned DESC, updated_at DESC')
      .map((r) => ({
        caseId: String(r.case_id), alias: String(r.alias), pinned: r.pinned === 1,
        summaryJson: String(r.summary_json), createdAt: String(r.created_at), updatedAt: String(r.updated_at),
      }));
  }
  remove(caseId: string): void {
    this.db.run('DELETE FROM cases WHERE case_id=?', caseId);
  }
  getPref(key: string): string | null {
    const r = this.db.get<{ value: string }>('SELECT value FROM preferences WHERE key=?', key);
    return r ? r.value : null;
  }
  setPref(key: string, value: string): void {
    this.db.run('INSERT INTO preferences(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, value);
  }
}
