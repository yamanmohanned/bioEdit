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
  {
    // Projects (Milestone 3, G5): named sets of cases kept at profile level. A member is a case id and is not tied to the table of cases,
    // so a project survives the removal of a member's case and shows it as not found.
    version: 2,
    sql: `
CREATE TABLE project(
  id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE project_member(
  project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE, case_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('input','reference','trace','derived','other')),
  associated_with TEXT, added_at TEXT NOT NULL, PRIMARY KEY(project_id, case_id));
CREATE INDEX project_member_case ON project_member(case_id);
CREATE TABLE saved_filter(
  id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, query_json TEXT NOT NULL, created_at TEXT NOT NULL);
`,
  },
];

export const PROJECT_ROLES = ['input', 'reference', 'trace', 'derived', 'other'] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];
export interface ProjectRow { id: string; name: string; createdAt: string; updatedAt: string; members: number }
export interface ProjectMemberRow { caseId: string; role: ProjectRole; associatedWith: string | null; addedAt: string }
export interface SavedFilterRow { id: string; name: string; queryJson: string; createdAt: string }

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
  // ---- projects and saved filters (G5) ----
  projects(): ProjectRow[] {
    return this.db.all<Record<string, unknown>>(
      'SELECT p.id,p.name,p.created_at,p.updated_at,(SELECT COUNT(*) FROM project_member m WHERE m.project_id=p.id) AS n FROM project p ORDER BY p.name COLLATE NOCASE',
    ).map((r) => ({ id: String(r.id), name: String(r.name), createdAt: String(r.created_at), updatedAt: String(r.updated_at), members: Number(r.n) }));
  }
  project(id: string): ProjectRow | null {
    return this.projects().find((p) => p.id === id) ?? null;
  }
  createProject(id: string, name: string, now: string): void {
    this.db.run('INSERT INTO project(id,name,created_at,updated_at) VALUES(?,?,?,?)', id, name, now, now);
  }
  renameProject(id: string, name: string, now: string): void {
    this.db.run('UPDATE project SET name=?, updated_at=? WHERE id=?', name, now, id);
  }
  /** Deleting a project removes its members from it and nothing else: the cases are not touched. */
  deleteProject(id: string): void {
    this.db.run('DELETE FROM project WHERE id=?', id);
  }
  members(projectId: string): ProjectMemberRow[] {
    return this.db.all<Record<string, unknown>>('SELECT case_id,role,associated_with,added_at FROM project_member WHERE project_id=? ORDER BY added_at, case_id', projectId).map((r) => ({
      caseId: String(r.case_id), role: String(r.role) as ProjectRole, associatedWith: r.associated_with === null ? null : String(r.associated_with), addedAt: String(r.added_at),
    }));
  }
  addMember(projectId: string, caseId: string, role: ProjectRole, now: string): void {
    this.db.tx(() => {
      this.db.run('INSERT INTO project_member(project_id,case_id,role,associated_with,added_at) VALUES(?,?,?,NULL,?)', projectId, caseId, role, now);
      this.db.run('UPDATE project SET updated_at=? WHERE id=?', now, projectId);
    });
  }
  setMember(projectId: string, caseId: string, role: ProjectRole, associatedWith: string | null, now: string): void {
    this.db.tx(() => {
      this.db.run('UPDATE project_member SET role=?, associated_with=? WHERE project_id=? AND case_id=?', role, associatedWith, projectId, caseId);
      this.db.run('UPDATE project SET updated_at=? WHERE id=?', now, projectId);
    });
  }
  /** Take a case out of a project, and take away every association that pointed at it. */
  removeMember(projectId: string, caseId: string, now: string): void {
    this.db.tx(() => {
      this.db.run('DELETE FROM project_member WHERE project_id=? AND case_id=?', projectId, caseId);
      this.db.run('UPDATE project_member SET associated_with=NULL WHERE project_id=? AND associated_with=?', projectId, caseId);
      this.db.run('UPDATE project SET updated_at=? WHERE id=?', now, projectId);
    });
  }
  /** The projects each case is in, for the Cases list. */
  memberships(): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const r of this.db.all<{ case_id: string; project_id: string }>('SELECT case_id,project_id FROM project_member ORDER BY project_id')) {
      const list = out.get(r.case_id) ?? [];
      list.push(r.project_id);
      out.set(r.case_id, list);
    }
    return out;
  }
  savedFilters(): SavedFilterRow[] {
    return this.db.all<Record<string, unknown>>('SELECT id,name,query_json,created_at FROM saved_filter ORDER BY name COLLATE NOCASE').map((r) => ({
      id: String(r.id), name: String(r.name), queryJson: String(r.query_json), createdAt: String(r.created_at),
    }));
  }
  /** Keep a filter under a name; a filter with the same name (any case) is replaced. */
  saveFilter(id: string, name: string, queryJson: string, now: string): void {
    this.db.run(
      'INSERT INTO saved_filter(id,name,query_json,created_at) VALUES(?,?,?,?) ON CONFLICT(name) DO UPDATE SET query_json=excluded.query_json, created_at=excluded.created_at',
      id, name, queryJson, now,
    );
  }
  deleteFilter(id: string): void {
    this.db.run('DELETE FROM saved_filter WHERE id=?', id);
  }
  getPref(key: string): string | null {
    const r = this.db.get<{ value: string }>('SELECT value FROM preferences WHERE key=?', key);
    return r ? r.value : null;
  }
  setPref(key: string, value: string): void {
    this.db.run('INSERT INTO preferences(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, value);
  }
}
