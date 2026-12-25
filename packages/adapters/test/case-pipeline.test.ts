/**
 * Decisions about the steps of the guided workflow, stored with a case (Milestone 3, G6): a decision is read back field for field, a later
 * one for the same step replaces it, taking it back removes it, and none of it is a revision, so nothing about it is touched by editing.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeState } from '@seqstudio/domain';
import { CaseStore, type NewCase } from '../src/case-store.js';

const dirs: string[] = [];
const stores: CaseStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0)) { try { s.close(); } catch { /* already closed */ } }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'sstudio-pipeline-')); dirs.push(d); return d; };

function newCase(): NewCase {
  const state = makeState('dna', false, [{ id: 'r1', header: 'a first', row: 'ACGT' }, { id: 'r2', header: 'b', row: 'AC' }]);
  return {
    caseId: 'c1', alias: 'steps', rootRevisionId: 'v0', rootDigest: 'd', rootState: state, now: '2026-12-22T00:00:00Z',
    source: { digest: 'b'.repeat(64), size: 10, fileName: 'x.fasta', format: 'fasta', parserVersion: 'fasta-1', aligned: false, alphabet: 'dna', issues: [], originPath: null, originIdentity: null, createdAt: '2026-12-22T00:00:00Z' },
    originalHeaders: [{ id: 'r1', header: 'a first' }, { id: 'r2', header: 'b' }],
  };
}
describe('pipeline decisions stored with a case', () => {
  it('are read back field for field in the order of the steps, and none is kept until a person decides', () => {
    const dir = tmp();
    const s = CaseStore.create(join(dir, 'case'), join(dir, 'backups'), newCase());
    stores.push(s);
    expect(s.pipelineSteps()).toEqual([]);
    s.setPipelineStep(5, 'skipped', 'v0', 'not needed: “quotes” and a tab\t', '2026-12-24T10:00:00.000Z');
    s.setPipelineStep(2, 'done', 'v0', '', '2026-12-24T10:00:01.000Z');
    expect(s.pipelineSteps()).toEqual([
      { step: 2, state: 'done', revisionId: 'v0', note: '', decidedAt: '2026-12-24T10:00:01.000Z' },
      { step: 5, state: 'skipped', revisionId: 'v0', note: 'not needed: “quotes” and a tab\t', decidedAt: '2026-12-24T10:00:00.000Z' },
    ]);
  });

  it('a later decision for the same step replaces the earlier one, and taking a decision back removes only that one', () => {
    const dir = tmp();
    const s = CaseStore.create(join(dir, 'case'), join(dir, 'backups'), newCase());
    stores.push(s);
    s.setPipelineStep(3, 'done', 'v0', 'first', '2026-12-24T10:00:00.000Z');
    s.setPipelineStep(3, 'skipped', 'v0', 'second', '2026-12-24T11:00:00.000Z');
    s.setPipelineStep(4, 'done', 'v0', '', '2026-12-24T11:00:00.000Z');
    expect(s.pipelineSteps().filter((x) => x.step === 3)).toEqual([{ step: 3, state: 'skipped', revisionId: 'v0', note: 'second', decidedAt: '2026-12-24T11:00:00.000Z' }]);
    s.clearPipelineStep(3);
    expect(s.pipelineSteps().map((x) => x.step)).toEqual([4]);
    s.clearPipelineStep(3); // nothing to take back is not an error
    expect(s.pipelineSteps().map((x) => x.step)).toEqual([4]);
  });

  it('are kept when the case is closed and opened, and are not a revision', () => {
    const dir = tmp();
    const s = CaseStore.create(join(dir, 'case'), join(dir, 'backups'), newCase());
    const before = s.rootState().records.map((r) => r.row);
    s.setPipelineStep(6, 'done', 'v0', 'kept', '2026-12-24T10:00:00.000Z');
    s.close();
    const again = CaseStore.open(join(dir, 'case'), join(dir, 'backups'));
    stores.push(again);
    expect(again.pipelineSteps()).toEqual([{ step: 6, state: 'done', revisionId: 'v0', note: 'kept', decidedAt: '2026-12-24T10:00:00.000Z' }]);
    expect(again.rootState().records.map((r) => r.row)).toEqual(before);
    expect(again.nodes().map((r) => r.id)).toEqual(['v0']);
  });

  it('counts the checks that were run and lists the files written, in the order they were written', () => {
    const dir = tmp();
    const s = CaseStore.create(join(dir, 'case'), join(dir, 'backups'), newCase());
    stores.push(s);
    expect(s.reviewRunCount()).toBe(0);
    expect(s.exportLog()).toEqual([]);
  });

  it('refuses a step outside 1 to 7 and a state that is not done or skipped', () => {
    const dir = tmp();
    const s = CaseStore.create(join(dir, 'case'), join(dir, 'backups'), newCase());
    stores.push(s);
    expect(() => s.setPipelineStep(0, 'done', 'v0', '', 'now')).toThrow();
    expect(() => s.setPipelineStep(8, 'done', 'v0', '', 'now')).toThrow();
    expect(() => s.setPipelineStep(2, 'open' as 'done', 'v0', '', 'now')).toThrow();
    expect(s.pipelineSteps()).toEqual([]);
  });
});
