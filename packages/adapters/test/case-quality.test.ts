/**
 * The measured quality of a case made from sequencing reads: written once with the case, read back byte for byte, left alone by an upgrade
 * of an older case, and refused when it does not fit the sequence it belongs to.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeState } from '@seqstudio/domain';
import { CASE_SCHEMA_VERSION, CaseStore, type NewCase, type QualityOrigin } from '../src/case-store.js';
import { schemaVersion } from '../src/sqlite.js';

const dirs: string[] = [];
const stores: CaseStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0)) { try { s.close(); } catch { /* already closed */ } }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'sstudio-quality-')); dirs.push(d); return d; };

const ORIGIN: QualityOrigin = { encoding: 'phred33', fileName: 'reads.fastq', digest: 'a'.repeat(64), path: '/data/reads.fastq', readsInFile: 3, readsInCase: 2, trimming: 'end trimmed below Q20' };
function newCase(withQuality: boolean, phred: Uint8Array[] = [Uint8Array.from([0, 1, 2, 93]), Uint8Array.from([40, 40])]): NewCase {
  const state = makeState('dna', false, [{ id: 'r1', header: 'a first', row: 'ACGT' }, { id: 'r2', header: 'b', row: 'AC' }]);
  return {
    caseId: 'c1', alias: 'reads', rootRevisionId: 'v0', rootDigest: 'd', rootState: state, now: '2026-12-22T00:00:00Z',
    source: { digest: 'b'.repeat(64), size: 10, fileName: 'reads.fasta', format: 'fasta', parserVersion: 'fasta-1', aligned: false, alphabet: 'dna', issues: [], originPath: null, originIdentity: null, createdAt: 't' },
    originalHeaders: [{ id: 'r1', header: 'a first' }, { id: 'r2', header: 'b' }],
    ...(withQuality ? { quality: { origin: ORIGIN, records: phred.map((p, i) => ({ recordId: `r${i + 1}`, phred: p })) } } : {}),
  };
}

describe('quality stored with a case', () => {
  it('is written with the case and read back unchanged, every value from 0 to 93 and the bytes that look like text terminators', () => {
    const dir = tmp();
    const all = Uint8Array.from({ length: 94 }, (_, i) => i);
    const root = newCase(true, [all, Uint8Array.from([0, 0])]);
    root.rootState = makeState('dna', false, [{ id: 'r1', header: 'a first', row: 'A'.repeat(94) }, { id: 'r2', header: 'b', row: 'AC' }]);
    const made = CaseStore.create(join(dir, 'case'), join(dir, 'backups'), root);
    stores.push(made);
    expect(schemaVersion(made.db)).toBe(CASE_SCHEMA_VERSION);
    made.close();
    const again = CaseStore.open(join(dir, 'case'), join(dir, 'backups'));
    stores.push(again);
    expect(again.qualityOrigin()).toEqual(ORIGIN);
    expect([...(again.rootQuality('r1') as Uint8Array)]).toEqual([...all]);
    expect([...(again.rootQuality('r2') as Uint8Array)]).toEqual([0, 0]);
    expect(again.rootQuality('r9')).toBeNull();
    expect(existsSync(join(dir, 'backups')) ? readdirSync(join(dir, 'backups')) : []).toEqual([]); // a new case is not an upgrade: no copy is written
  });

  it('a case made without quality has none, and says so', () => {
    const dir = tmp();
    const s = CaseStore.create(join(dir, 'case'), join(dir, 'backups'), newCase(false));
    stores.push(s);
    expect(s.qualityOrigin()).toBeNull();
    expect(s.rootQuality('r1')).toBeNull();
  });

  it('an older case is upgraded without touching it: a copy of the old file is written first and the case has no quality', () => {
    const dir = tmp();
    const made = CaseStore.create(join(dir, 'case'), join(dir, 'backups'), newCase(false));
    // make the file what version 4 wrote: no quality table, schema version 4
    made.db.exec('DROP TABLE quality; DROP TABLE analysis_run; DROP TABLE pipeline_step');
    made.db.run("UPDATE meta SET value='4' WHERE key='schema_version'");
    made.close();
    const old = CaseStore.open(join(dir, 'case'), join(dir, 'backups'));
    stores.push(old);
    expect(schemaVersion(old.db)).toBe(CASE_SCHEMA_VERSION);
    expect(readdirSync(join(dir, 'backups')).filter((f) => f.startsWith('pre-upgrade-v4-to-v7-'))).toHaveLength(1);
    expect(old.meta()).toMatchObject({ caseId: 'c1', alias: 'reads' });
    expect(old.rootState().records.map((r) => r.row)).toEqual(['ACGT', 'AC']);
    expect(old.qualityOrigin()).toBeNull();
    expect(old.rootQuality('r1')).toBeNull();
  });

  it('a stored quality that does not match its record is reported, not used', () => {
    const dir = tmp();
    const s = CaseStore.create(join(dir, 'case'), join(dir, 'backups'), newCase(true));
    stores.push(s);
    s.db.run("UPDATE quality SET bases = 9 WHERE record_id = 'r1'");
    expect(() => s.rootQuality('r1')).toThrow(/damaged/);
  });

  it('refuses to store quality that does not fit the case, and creates nothing', () => {
    const dir = tmp();
    const one = (phred: Uint8Array[]) => () => CaseStore.create(join(dir, 'case'), join(dir, 'backups'), newCase(true, phred));
    expect(one([Uint8Array.from([1, 2, 3]), Uint8Array.from([40, 40])])).toThrow(/does not have one value for each base/);
    expect(one([Uint8Array.from([1, 2, 3, 94]), Uint8Array.from([40, 40])])).toThrow(/outside 0 to 93/);
    expect(one([Uint8Array.from([1, 2, 3, 4])])).toThrow(/exactly the records/);
    expect(existsSync(join(dir, 'case'))).toBe(false);
  });
});
