/**
 * Analysis runs stored with a case (Milestone 3, G2): every field is read back unchanged, runs are only ever added, an older case is
 * upgraded with a copy of the old file written first and keeps everything it had, and a case from a newer program is refused.
 */
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readlinkSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeState } from '@seqstudio/domain';
import { CASE_SCHEMA_VERSION, CaseStore, type NewCase, type StoredRun } from '../src/case-store.js';
import { Db, schemaVersion } from '../src/sqlite.js';

const dirs: string[] = [];
const stores: CaseStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0)) { try { s.close(); } catch { /* already closed */ } }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
/** The number of file handles this process holds on a file or its journal (Linux only; elsewhere the answer is 0 and the test cannot tell). */
function handlesOn(file: string): number {
  if (process.platform !== 'linux') return 0;
  const real = realpathSync(file);
  return readdirSync('/proc/self/fd').filter((fd) => { try { return readlinkSync(`/proc/self/fd/${fd}`).startsWith(real); } catch { return false; } }).length;
}
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'sstudio-runs-')); dirs.push(d); return d; };

function newCase(): NewCase {
  const state = makeState('dna', false, [{ id: 'r1', header: 'a first', row: 'ACGT' }, { id: 'r2', header: 'b', row: 'AC' }]);
  return {
    caseId: 'c1', alias: 'runs', rootRevisionId: 'v0', rootDigest: 'd', rootState: state, now: '2026-12-22T00:00:00Z',
    source: { digest: 'b'.repeat(64), size: 10, fileName: 'x.fasta', format: 'fasta', parserVersion: 'fasta-1', aligned: false, alphabet: 'dna', issues: [], originPath: null, originIdentity: null, createdAt: '2026-12-22T00:00:00Z' },
    originalHeaders: [{ id: 'r1', header: 'a first' }, { id: 'r2', header: 'b' }],
  };
}
const run = (id: string, over: Partial<StoredRun> = {}): StoredRun => ({
  id, task: 'composition', revisionId: 'v0', requestJson: '{"channel":"analysis.run","request":{"task":"composition"}}', inputDigest: 'e'.repeat(64),
  inputs: [{ id: 'r1', digest: '1'.repeat(64) }, { id: 'r2', digest: '2'.repeat(64) }], algorithm: 'symbol counts', engine: 'Sequence Studio (built-in code)', engineVersion: '1.2.3',
  programVersion: '1.2.3', parametersJson: '{"records":2}', warnings: ['a warning with “quotes” and a tab\t'], elapsedMs: 7, resultDigest: 'f'.repeat(64),
  resultJson: '{"task":"composition"}', resultKept: true, resultBytes: 22, rerunOf: null, createdAt: '2026-12-22T10:00:00.000Z', ...over,
});

describe('analysis runs stored with a case', () => {
  it('are read back field for field, newest first, and the list leaves the result text out but still says whether it was kept', () => {
    const dir = tmp();
    const s = CaseStore.create(join(dir, 'case'), join(dir, 'backups'), newCase());
    stores.push(s);
    expect(schemaVersion(s.db)).toBe(CASE_SCHEMA_VERSION);
    expect(s.listRuns()).toEqual([]);
    const a = run('a1'), b = run('b2', { task: 'orfs', rerunOf: 'a1', resultJson: null, resultKept: false, resultBytes: 9_000_000, warnings: [] });
    s.addRun(a); s.addRun(b);
    expect(s.getRun('a1')).toEqual(a);
    expect(s.getRun('b2')).toEqual(b);
    expect(s.listRuns().map((r) => r.id)).toEqual(['b2', 'a1']);
    expect(s.listRuns()[1]).toEqual({ ...a, resultJson: null });
    expect(s.listRuns()[0]).toMatchObject({ resultKept: false, resultBytes: 9_000_000, rerunOf: 'a1' });
    expect(s.getRun('nope')).toBeNull();
  });

  it('are only ever added: a second run with the same id is refused and the first is unchanged', () => {
    const dir = tmp();
    const s = CaseStore.create(join(dir, 'case'), join(dir, 'backups'), newCase());
    stores.push(s);
    s.addRun(run('a1'));
    expect(() => s.addRun(run('a1', { task: 'identity' }))).toThrow();
    expect(s.getRun('a1')).toMatchObject({ task: 'composition' });
    expect(s.listRuns()).toHaveLength(1);
  });

  it('stay when the case is closed and opened again', () => {
    const dir = tmp();
    const s = CaseStore.create(join(dir, 'case'), join(dir, 'backups'), newCase());
    s.addRun(run('a1'));
    s.close();
    const again = CaseStore.open(join(dir, 'case'), join(dir, 'backups'));
    stores.push(again);
    expect(again.getRun('a1')).toEqual(run('a1'));
    expect(existsSync(join(dir, 'backups'))).toBe(false);
  });

  it('an older case is upgraded with a copy of the old file first, keeps its records and history, and has no runs', () => {
    const dir = tmp();
    const made = CaseStore.create(join(dir, 'case'), join(dir, 'backups'), newCase());
    // make the file what version 5 wrote: no run table, schema version 5
    made.db.exec('DROP TABLE analysis_run; DROP TABLE pipeline_step');
    made.db.run("UPDATE meta SET value='5' WHERE key='schema_version'");
    made.close();
    const old = CaseStore.open(join(dir, 'case'), join(dir, 'backups'));
    stores.push(old);
    expect(schemaVersion(old.db)).toBe(CASE_SCHEMA_VERSION);
    const copies = readdirSync(join(dir, 'backups')).filter((f) => f.startsWith('pre-upgrade-v5-to-v7-'));
    expect(copies).toHaveLength(1);
    // the copy is the old file: schema 5 and no run table
    const copy = new Db(join(dir, 'backups', copies[0] as string));
    try {
      expect(schemaVersion(copy)).toBe(5);
      expect(copy.get("SELECT name FROM sqlite_master WHERE name='analysis_run'")).toBeUndefined();
    } finally { copy.close(); }
    expect(old.meta()).toMatchObject({ caseId: 'c1', alias: 'runs' });
    expect(old.rootState().records.map((r) => r.row)).toEqual(['ACGT', 'AC']);
    expect(old.listRuns()).toEqual([]);
    old.addRun(run('a1'));
    expect(old.getRun('a1')).toEqual(run('a1'));
  });

  it('a case that cannot be written is not left open', () => {
    const dir = tmp();
    const bad = newCase();
    bad.originalHeaders = [{ id: 'r1', header: 'a' }, { id: 'r1', header: 'b' }]; // the same record twice: the second row is refused
    expect(() => CaseStore.create(join(dir, 'case'), join(dir, 'backups'), bad)).toThrow();
    expect(handlesOn(join(dir, 'case', 'case.db'))).toBe(0);
  });

  it('a case from a program that is newer than this one is refused and is not changed', () => {
    const dir = tmp();
    const made = CaseStore.create(join(dir, 'case'), join(dir, 'backups'), newCase());
    made.db.run("UPDATE meta SET value=? WHERE key='schema_version'", String(CASE_SCHEMA_VERSION + 1));
    made.close();
    const before = join(dir, 'before.db');
    copyFileSync(join(dir, 'case', 'case.db'), before);
    expect(() => CaseStore.open(join(dir, 'case'), join(dir, 'backups'))).toThrow(/newer than this program supports/);
    // the refused case is not left open: on Windows an open handle keeps the file from being moved or removed
    expect(handlesOn(join(dir, 'case', 'case.db'))).toBe(0);
    const check = new Db(join(dir, 'case', 'case.db'));
    try { expect(schemaVersion(check)).toBe(CASE_SCHEMA_VERSION + 1); } finally { check.close(); }
  });
});
