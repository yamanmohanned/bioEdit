/**
 * The projects and saved filters kept in the profile's index (Milestone 3, G5): every field is read back, a project and its members go
 * together, a member does not need a case in the list, an older index is upgraded with a copy of the old file written first, and an index
 * from a newer program is refused.
 */
import { mkdtempSync, readdirSync, readlinkSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { IndexStore } from '../src/index-store.js';
import { Db, schemaVersion } from '../src/sqlite.js';

/** The number of file handles this process holds on a file or its journal (Linux only; elsewhere the answer is 0 and the test cannot tell). */
function handlesOn(file: string): number {
  if (process.platform !== 'linux') return 0;
  const real = realpathSync(file);
  return readdirSync('/proc/self/fd').filter((fd) => { try { return readlinkSync(`/proc/self/fd/${fd}`).startsWith(real); } catch { return false; } }).length;
}
const dirs: string[] = [];
const stores: IndexStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0)) { try { s.close(); } catch { /* already closed */ } }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function fresh(): { dir: string; file: string; backups: string; store: IndexStore } {
  const dir = mkdtempSync(join(tmpdir(), 'sstudio-index-'));
  dirs.push(dir);
  const file = join(dir, 'index.db');
  const backups = join(dir, 'backups');
  const store = IndexStore.open(file, backups);
  stores.push(store);
  return { dir, file, backups, store };
}
const row = (id: string) => ({ caseId: id, alias: id, summaryJson: '{}', createdAt: 't0', updatedAt: 't0' });

describe('projects kept in the index', () => {
  it('are read back field for field, by name, with the number of members', () => {
    const { store } = fresh();
    expect(store.projects()).toEqual([]);
    store.createProject('p2', 'beta', '2026-12-24T10:00:00Z');
    store.createProject('p1', 'Alpha', '2026-12-24T10:00:01Z');
    store.addMember('p1', 'c1', 'input', '2026-12-24T11:00:00Z');
    expect(store.projects()).toEqual([
      { id: 'p1', name: 'Alpha', createdAt: '2026-12-24T10:00:01Z', updatedAt: '2026-12-24T11:00:00Z', members: 1 },
      { id: 'p2', name: 'beta', createdAt: '2026-12-24T10:00:00Z', updatedAt: '2026-12-24T10:00:00Z', members: 0 },
    ]);
    expect(store.project('p1')?.name).toBe('Alpha');
    expect(store.project('none')).toBeNull();
    expect(() => store.createProject('p3', 'ALPHA', 't')).toThrow(); // the name is unique whatever its case
  });

  it('keep a member by its case id whether or not the case is in the list, refuse a role outside the five, and a second row for the same case', () => {
    const { store } = fresh();
    store.createProject('p', 'P', 't');
    store.addMember('p', 'no-such-case', 'trace', 't1');
    expect(store.members('p')).toEqual([{ caseId: 'no-such-case', role: 'trace', associatedWith: null, addedAt: 't1' }]);
    expect(() => store.addMember('p', 'no-such-case', 'input', 't2')).toThrow();
    expect(() => store.addMember('p', 'c2', 'friend' as 'input', 't2')).toThrow();
    expect(() => store.addMember('missing', 'c2', 'input', 't2')).toThrow(); // a project that does not exist
    expect(store.members('p')).toHaveLength(1);
  });

  it('change a role and an association together, and taking a member out clears only the associations that pointed at it', () => {
    const { store } = fresh();
    store.createProject('p', 'P', 't');
    for (const c of ['a', 'b', 'c']) store.addMember('p', c, 'other', `t-${c}`);
    store.setMember('p', 'a', 'input', 'b', 't9');
    store.setMember('p', 'c', 'other', 'a', 't9');
    expect(store.members('p').map((m) => [m.caseId, m.role, m.associatedWith])).toEqual([['a', 'input', 'b'], ['b', 'other', null], ['c', 'other', 'a']]);
    store.removeMember('p', 'b', 't10');
    expect(store.members('p').map((m) => [m.caseId, m.associatedWith])).toEqual([['a', null], ['c', 'a']]);
    expect(store.project('p')?.updatedAt).toBe('t10');
  });

  it('are deleted with their members and nothing else: the cases and the other projects stay', () => {
    const { store } = fresh();
    store.upsert(row('c1'));
    store.createProject('p', 'P', 't');
    store.createProject('q', 'Q', 't');
    store.addMember('p', 'c1', 'input', 't');
    store.addMember('q', 'c1', 'input', 't');
    store.deleteProject('p');
    expect(store.projects().map((p) => p.id)).toEqual(['q']);
    expect(store.members('p')).toEqual([]);
    expect(store.members('q').map((m) => m.caseId)).toEqual(['c1']);
    expect(store.list().map((r) => r.caseId)).toEqual(['c1']);
    expect([...store.memberships()]).toEqual([['c1', ['q']]]);
  });

  it('survive removing a case from the list of cases: the member row is not tied to it', () => {
    const { store } = fresh();
    store.upsert(row('c1'));
    store.createProject('p', 'P', 't');
    store.addMember('p', 'c1', 'input', 't');
    store.remove('c1');
    expect(store.list()).toEqual([]);
    expect(store.members('p').map((m) => m.caseId)).toEqual(['c1']);
  });
});

describe('saved filters kept in the index', () => {
  it('are read back by name, replaced when the name is used again whatever its case (keeping the first spelling), and deleted by id', () => {
    const { store } = fresh();
    store.saveFilter('f1', 'Mine', '{"text":"a"}', 't1');
    store.saveFilter('f2', 'Other', '{}', 't2');
    store.saveFilter('f3', 'MINE', '{"text":"b"}', 't3');
    expect(store.savedFilters()).toEqual([
      { id: 'f1', name: 'Mine', queryJson: '{"text":"b"}', createdAt: 't3' },
      { id: 'f2', name: 'Other', queryJson: '{}', createdAt: 't2' },
    ]);
    store.deleteFilter('f1');
    expect(store.savedFilters().map((f) => f.id)).toEqual(['f2']);
    store.deleteFilter('f1'); // nothing to delete is not an error
  });
});

describe('the index from before projects', () => {
  it('is upgraded with a copy of the old file written first, keeps its cases and preferences, and has no projects', () => {
    const { dir, file, backups, store } = fresh();
    store.upsert(row('c1'));
    store.setPref('k', 'v');
    store.close();
    // make the file what version 1 wrote: no project tables, schema version 1
    const db = new Db(file);
    db.exec('DROP TABLE project_member; DROP TABLE project; DROP TABLE saved_filter');
    db.run("UPDATE meta SET value='1' WHERE key='schema_version'");
    db.close();
    const old = IndexStore.open(file, backups);
    stores.push(old);
    expect(old.list().map((r) => r.caseId)).toEqual(['c1']);
    expect(old.getPref('k')).toBe('v');
    expect(old.projects()).toEqual([]);
    expect(old.savedFilters()).toEqual([]);
    const copies = readdirSync(backups).filter((f) => f.startsWith('pre-upgrade-v1-to-v2-'));
    expect(copies).toHaveLength(1);
    const copy = new Db(join(backups, copies[0] as string));
    try {
      expect(schemaVersion(copy)).toBe(1);
      expect(copy.get("SELECT name FROM sqlite_master WHERE name='project'")).toBeUndefined();
    } finally { copy.close(); }
    expect(dir).toBeTruthy();
  });

  it('is refused, and not changed, when a newer program wrote it', () => {
    const { file, backups, store } = fresh();
    store.close();
    const db = new Db(file);
    db.run("UPDATE meta SET value='99' WHERE key='schema_version'");
    db.close();
    expect(() => IndexStore.open(file, backups)).toThrow();
    expect(handlesOn(file)).toBe(0); // the refused index is not left open
    const again = new Db(file);
    try { expect(schemaVersion(again)).toBe(99); } finally { again.close(); }
  });
});
