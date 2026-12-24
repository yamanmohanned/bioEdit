/**
 * G2: analysis runs kept with a case. Every task keeps a run with what was asked, on which rows, by which program and with which result
 * digest; the kept result is the result that was shown; a run is stale exactly when the rows it read have changed, and says which; a rerun
 * adds a run beside the old one and, for a deterministic task on unchanged rows, has the same result digest; runs survive a restart, belong
 * to their own case, and are not touched by Undo, Redo or backup and restore.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findIqtree } from '@seqstudio/adapters';
import type { AnalysisResult, AnalysisRunView, BackupResult, CaseSummary, CommitResult, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const ROWS = [
  'ATGAAATTTGGGCCCAAATAGCCA',
  'ATGAAATTCGGGCCCAAATAGCCA',
  'ATGAAGTTTGGGCCTAAA-AGCCA',
  'ATGAAATTTGGACCCAAATAACCA',
];
const fasta = (rows: string[]) => rows.map((r, i) => `>seq ${i + 1}\n${r}\n`).join('');
let n = 0;
async function edit(harness: Harness, caseId: string, baseRevision: string, operation: Record<string, unknown>): Promise<CommitResult> {
  const pv = await harness.ok<PreviewResult>('edit.preview', { caseId, baseRevision, operation });
  return harness.ok<CommitResult>('edit.commit', { caseId, baseRevision, requestId: `rq-${++n}`, previewId: pv.previewId });
}
const run = (harness: Harness, caseId: string, revision: string, request: Record<string, unknown>) => harness.ok<AnalysisResult>('analysis.run', { caseId, revision, request });
const runs = (harness: Harness, caseId: string) => harness.ok<AnalysisRunView[]>('analysis.runs', { caseId });
const byId = (list: AnalysisRunView[], id: string): AnalysisRunView => list.find((r) => r.id === id) as AnalysisRunView;

async function start(): Promise<{ harness: Harness; caseId: string; summary: CaseSummary; ids: string[] }> {
  const harness = await startHarness();
  h = harness;
  const { caseId, summary } = await importText(harness, 'runs.fasta', fasta(ROWS), { aligned: true });
  return { harness, caseId, summary, ids: summary.records.map((r) => r.id) };
}

/** Every task the program runs on a case, with the request that runs it. */
const tasks = (ids: string[]): Record<string, Record<string, unknown>> => ({
  composition: { task: 'composition' },
  identity: { task: 'identity', denominator: 'compared' },
  columns: { task: 'columns', threshold: 0.7, gapShare: 0.5 },
  tree: { task: 'tree', method: 'nj' },
  'tree with bootstrap': { task: 'tree', method: 'upgma', model: 'jc', bootstrap: { replicates: 20, seed: 5 } },
  translate: { task: 'translate', recordId: ids[0], code: 1, frame: 1, strand: '+' },
  codons: { task: 'codons', recordId: ids[0], code: 1, frame: 1 },
  orfs: { task: 'orfs', recordId: ids[0], code: 1, minAminoAcids: 3, strands: ['+', '-'], allowOpenEnd: true },
  pairwise: { task: 'pairwise', aRecordId: ids[0], bRecordId: ids[1], mode: 'global', match: 2, mismatch: -1, gapOpen: 5, gapExtend: 1 },
});

describe('saved analysis runs', () => {
  it('every task keeps a run: what was asked, the revision, the digest of the rows, the program and its version, the warnings, the time and the result digest', async () => {
    const { harness, caseId, summary, ids } = await start();
    for (const [name, request] of Object.entries(tasks(ids))) {
      const shown = await run(harness, caseId, summary.revision, request);
      expect(shown.runId, name).toMatch(/^t[0-9a-z]+$/);
      const kept = byId(await runs(harness, caseId), shown.runId as string);
      expect(kept, name).toMatchObject({
        task: shown.task, algorithm: shown.algorithm, parameters: shown.parameters, revision: summary.revision, inputDigest: shown.inputDigest,
        engine: 'Sequence Studio (built-in code)', engineVersion: '0.0.0-test', programVersion: '0.0.0-test', warnings: shown.warnings, elapsedMs: shown.elapsedMs,
        resultKept: true, rerunOf: null, state: 'current', changedRecords: [], removedRecords: [], addedRecords: [], reordered: false,
      });
      expect(kept.resultDigest, name).toMatch(/^[0-9a-f]{64}$/);
      expect(kept.inputDigest, name).toMatch(/^[0-9a-f]{64}$/);
      expect(Date.parse(kept.createdAt), name).not.toBeNaN();
      expect(kept.resultBytes, name).toBeGreaterThan(50);
    }
    expect((await runs(harness, caseId))).toHaveLength(Object.keys(tasks(ids)).length);
  });

  it('the result read back is the result that was shown, field for field', async () => {
    const { harness, caseId, summary, ids } = await start();
    for (const [name, request] of Object.entries(tasks(ids))) {
      const shown = await run(harness, caseId, summary.revision, request);
      const back = await harness.ok<AnalysisResult>('analysis.runResult', { caseId, runId: shown.runId });
      expect(back, name).toEqual(shown);
    }
    await harness.restart();
    await harness.ok('cases.open', { caseId });
    const one = (await runs(harness, caseId))[0] as AnalysisRunView;
    const back = await harness.ok<AnalysisResult>('analysis.runResult', { caseId, runId: one.id });
    expect(back.runId).toBe(one.id);
    expect(back.inputDigest).toBe(one.inputDigest);
  });

  it('a rerun on unchanged rows adds a run beside the old one, never replaces it, and has the same result digest for every deterministic task', async () => {
    const { harness, caseId, summary, ids } = await start();
    for (const [name, request] of Object.entries(tasks(ids))) {
      const first = await run(harness, caseId, summary.revision, request);
      const before = await runs(harness, caseId);
      const again = await harness.ok<AnalysisResult>('analysis.rerun', { caseId, runId: first.runId });
      const after = await runs(harness, caseId);
      expect(after.length, name).toBe(before.length + 1);
      expect(again.runId, name).not.toBe(first.runId);
      // the old run is as it was
      expect(byId(after, first.runId as string), name).toEqual(byId(before, first.runId as string));
      const a = byId(after, first.runId as string), b = byId(after, again.runId as string);
      expect(b.rerunOf, name).toBe(first.runId);
      expect(b.resultDigest, name).toBe(a.resultDigest);
      expect(b.inputDigest, name).toBe(a.inputDigest);
      expect(b.parameters, name).toEqual(a.parameters);
      expect((await harness.ok<AnalysisResult>('analysis.runResult', { caseId, runId: again.runId })).table, name).toEqual(first.table);
    }
  });

  it('a rerun after an edit reads the head of the case: the new run is current, the old one stays stale and unchanged, and a record that was removed cannot be rerun', async () => {
    const { harness, caseId, summary, ids } = await start();
    const old = await run(harness, caseId, summary.revision, { task: 'composition' });
    const gone = await run(harness, caseId, summary.revision, { task: 'translate', recordId: ids[3], code: 1, frame: 1, strand: '+' });
    const c = await edit(harness, caseId, summary.revision, { kind: 'overwrite', recordId: ids[3], start: 0, text: 'C' });
    const before = byId(await runs(harness, caseId), old.runId as string);
    expect(before.state).toBe('stale');
    const fresh = await harness.ok<AnalysisResult>('analysis.rerun', { caseId, runId: old.runId });
    const v = await runs(harness, caseId);
    expect(byId(v, fresh.runId as string)).toMatchObject({ state: 'current', revision: c.revision, rerunOf: old.runId });
    expect(byId(v, fresh.runId as string).inputDigest).not.toBe(before.inputDigest);
    expect(byId(v, fresh.runId as string).resultDigest).not.toBe(before.resultDigest);
    expect(byId(v, old.runId as string)).toEqual(before);
    // the record of the second run is removed: it cannot be run again, nothing is added, and it says why
    const rm = await edit(harness, caseId, c.revision, { kind: 'removeRecords', recordIds: [ids[3]] });
    const count = (await runs(harness, caseId)).length;
    expect(await harness.call('analysis.rerun', { caseId, runId: gone.runId })).toMatchObject({ ok: false, error: { code: 'UNKNOWN_RECORD' } });
    expect((await runs(harness, caseId)).length).toBe(count);
    expect(byId(await runs(harness, caseId), gone.runId as string)).toMatchObject({ state: 'stale', removedRecords: [ids[3]] });
    expect(rm.revisionNumber).toBe(2);
  });

  it('the result digest is the digest of what the result says: it follows the rows and the settings, and not the time or the revision', async () => {
    const { harness, caseId, summary, ids } = await start();
    const a = await run(harness, caseId, summary.revision, { task: 'composition' });
    const c = await edit(harness, caseId, summary.revision, { kind: 'overwrite', recordId: ids[3], start: 0, text: 'C' });
    const b = await run(harness, caseId, c.revision, { task: 'composition' });
    const v = await runs(harness, caseId);
    expect(byId(v, b.runId as string).resultDigest).not.toBe(byId(v, a.runId as string).resultDigest);
    expect(byId(v, b.runId as string).inputDigest).not.toBe(byId(v, a.runId as string).inputDigest);
    // going back to the first text, the same request on the first revision is the same digest as it was
    const u = await harness.ok<CommitResult>('edit.undo', { caseId, baseRevision: c.revision });
    const again = await run(harness, caseId, u.revision, { task: 'composition' });
    expect(byId(await runs(harness, caseId), again.runId as string).resultDigest).toBe(byId(v, a.runId as string).resultDigest);
    // other settings, another digest
    const i1 = await run(harness, caseId, u.revision, { task: 'identity', denominator: 'compared' });
    const i2 = await run(harness, caseId, u.revision, { task: 'identity', denominator: 'alignment' });
    const v2 = await runs(harness, caseId);
    expect(byId(v2, i1.runId as string).resultDigest).not.toBe(byId(v2, i2.runId as string).resultDigest);
  });

  it('a run is stale when a row it read has changed and says which; Undo makes it current again; an edit to a record it did not read leaves it current', async () => {
    const { harness, caseId, summary, ids } = await start();
    const whole = await run(harness, caseId, summary.revision, { task: 'composition' });
    const one = await run(harness, caseId, summary.revision, tasks(ids)['translate'] as Record<string, unknown>);
    const two = await run(harness, caseId, summary.revision, { task: 'identity', denominator: 'compared', recordIds: [ids[0], ids[1]] });
    const pair = await run(harness, caseId, summary.revision, tasks(ids)['pairwise'] as Record<string, unknown>);
    const state = async () => Object.fromEntries((await runs(harness, caseId)).map((r) => [r.id, r]));

    // an edit to the fourth record: only the run that read every record is stale
    const c1 = await edit(harness, caseId, summary.revision, { kind: 'overwrite', recordId: ids[3], start: 0, text: 'C' });
    let s = await state();
    expect(s[whole.runId as string]).toMatchObject({ state: 'stale', changedRecords: [ids[3]], removedRecords: [], addedRecords: [] });
    expect(s[one.runId as string]).toMatchObject({ state: 'current', changedRecords: [] });
    expect(s[two.runId as string]).toMatchObject({ state: 'current' });
    expect(s[pair.runId as string]).toMatchObject({ state: 'current' });

    // an edit to the second record: the run of two records and the pair are stale, the single record is not
    const c2 = await edit(harness, caseId, c1.revision, { kind: 'overwrite', recordId: ids[1], start: 3, text: 'T' });
    s = await state();
    expect(s[two.runId as string]).toMatchObject({ state: 'stale', changedRecords: [ids[1]] });
    expect(s[pair.runId as string]).toMatchObject({ state: 'stale', changedRecords: [ids[1]] });
    expect(s[one.runId as string]).toMatchObject({ state: 'current' });
    expect(s[whole.runId as string]).toMatchObject({ state: 'stale', changedRecords: [ids[1], ids[3]] });

    // an edit to the first record: the single-record run is stale too
    const c3 = await edit(harness, caseId, c2.revision, { kind: 'overwrite', recordId: ids[0], start: 12, text: 'A' });
    s = await state();
    expect(s[one.runId as string]).toMatchObject({ state: 'stale', changedRecords: [ids[0]] });

    // Undo three times: every run is current again, Redo makes them stale again; the runs themselves are untouched
    const listBefore = (await runs(harness, caseId)).map((r) => ({ ...r, state: 'x', changedRecords: [] as string[] }));
    let u = await harness.ok<CommitResult>('edit.undo', { caseId, baseRevision: c3.revision });
    u = await harness.ok<CommitResult>('edit.undo', { caseId, baseRevision: u.revision });
    u = await harness.ok<CommitResult>('edit.undo', { caseId, baseRevision: u.revision });
    s = await state();
    for (const id of [whole, one, two, pair]) expect(s[id.runId as string], id.task).toMatchObject({ state: 'current', changedRecords: [] });
    let r = await harness.ok<CommitResult>('edit.redo', { caseId, baseRevision: u.revision });
    s = await state();
    expect(s[whole.runId as string]).toMatchObject({ state: 'stale' });
    expect(s[two.runId as string]).toMatchObject({ state: 'current' });
    r = await harness.ok<CommitResult>('edit.redo', { caseId, baseRevision: r.revision });
    await harness.ok<CommitResult>('edit.redo', { caseId, baseRevision: r.revision });
    expect((await runs(harness, caseId)).map((x) => ({ ...x, state: 'x', changedRecords: [] as string[] }))).toEqual(listBefore);
  });

  it('removing, adding the order of and renaming records are read by a whole-case run as they are: removed, reordered, and a renamed record is a changed one', async () => {
    const { harness, caseId, summary, ids } = await start();
    const whole = await run(harness, caseId, summary.revision, { task: 'composition' });
    const named = await run(harness, caseId, summary.revision, { task: 'composition', recordIds: [ids[2], ids[3]] });
    const state = async () => Object.fromEntries((await runs(harness, caseId)).map((r) => [r.id, r]));
    // a name is part of the input rows: a rename changes the digest of that record
    const c1 = await edit(harness, caseId, summary.revision, { kind: 'renameRecord', recordId: ids[2], header: 'renamed' });
    let s = await state();
    expect(s[whole.runId as string]).toMatchObject({ state: 'stale', changedRecords: [ids[2]] });
    expect(s[named.runId as string]).toMatchObject({ state: 'stale', changedRecords: [ids[2]] });
    await harness.ok<CommitResult>('edit.undo', { caseId, baseRevision: c1.revision });
    expect(Object.values(await state()).every((r) => r.state === 'current')).toBe(true);
    // another order of the same records
    const c2 = await edit(harness, caseId, c1.revision === summary.revision ? summary.revision : (await harness.ok<CaseSummary>('cases.open', { caseId })).revision, { kind: 'moveRecord', recordId: ids[3], toIndex: 0 });
    s = await state();
    expect(s[whole.runId as string]).toMatchObject({ state: 'stale', reordered: true, changedRecords: [] });
    // the run that named two records reads them in the order it named them: the move does not change that
    expect(s[named.runId as string]).toMatchObject({ state: 'current', reordered: false });
    // a record removed
    await harness.ok<CommitResult>('edit.undo', { caseId, baseRevision: c2.revision });
    const rev = (await harness.ok<CaseSummary>('cases.open', { caseId })).revision;
    await edit(harness, caseId, rev, { kind: 'removeRecords', recordIds: [ids[3]] });
    s = await state();
    expect(s[whole.runId as string]).toMatchObject({ state: 'stale', removedRecords: [ids[3]] });
    expect(s[named.runId as string]).toMatchObject({ state: 'stale', removedRecords: [ids[3]] });
  });

  it('runs stay after closing and opening the program, and the edits that make them stale do too', async () => {
    const { harness, caseId, summary, ids } = await start();
    const a = await run(harness, caseId, summary.revision, { task: 'composition' });
    const b = await run(harness, caseId, summary.revision, tasks(ids)['orfs'] as Record<string, unknown>);
    const before = await runs(harness, caseId);
    await harness.restart();
    expect(await runs(harness, caseId)).toEqual(before);
    const c = await edit(harness, caseId, summary.revision, { kind: 'overwrite', recordId: ids[1], start: 0, text: 'C' });
    await harness.restart();
    const after = await runs(harness, caseId);
    expect(byId(after, a.runId as string).state).toBe('stale');
    expect(byId(after, b.runId as string).state).toBe('current');
    expect(byId(after, a.runId as string).resultDigest).toBe(byId(before, a.runId as string).resultDigest);
    // the first read of a run after the restart still gives the result that was shown
    expect(await harness.ok<AnalysisResult>('analysis.runResult', { caseId, runId: a.runId })).toEqual(a);
    expect(c.revisionNumber).toBe(1);
  });

  it('a case never shows the runs of another case', async () => {
    const { harness, caseId, summary } = await start();
    const other = await importText(harness, 'other.fasta', fasta(ROWS.slice(0, 3)), { aligned: true });
    const mine = await run(harness, caseId, summary.revision, { task: 'composition' });
    expect(await runs(harness, other.caseId)).toEqual([]);
    const theirs = await run(harness, other.caseId, other.summary.revision, { task: 'composition' });
    expect((await runs(harness, caseId)).map((r) => r.id)).toEqual([mine.runId]);
    expect((await runs(harness, other.caseId)).map((r) => r.id)).toEqual([theirs.runId]);
    expect(await harness.call('analysis.runResult', { caseId: other.caseId, runId: mine.runId })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await harness.call('analysis.rerun', { caseId: other.caseId, runId: mine.runId })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await harness.call('analysis.runs', { caseId: 'no-such-case' })).toMatchObject({ ok: false });
  });

  it('a failed analysis keeps no run, and an edit keeps none', async () => {
    const { harness, caseId, summary, ids } = await start();
    expect(await harness.call('analysis.run', { caseId, revision: summary.revision, request: { task: 'translate', recordId: 'no-such', code: 1, frame: 1, strand: '+' } })).toMatchObject({ ok: false });
    await edit(harness, caseId, summary.revision, { kind: 'overwrite', recordId: ids[0], start: 0, text: 'C' });
    expect(await runs(harness, caseId)).toEqual([]);
  });

  it('a result that is larger than the limit is shown, kept as a run that says it was not kept, and a rerun gives it again', async () => {
    const harness = await startHarness();
    h = harness;
    // one record whose translation alone is more than the limit for keeping a result
    const big = 'ATG'.repeat(4_500_000);
    const { caseId, summary } = await importText(harness, 'big.fasta', `>big\n${big}\n`, { aligned: false });
    const rec = summary.records[0]?.id as string;
    const shown = await run(harness, caseId, summary.revision, { task: 'translate', recordId: rec, code: 1, frame: 1, strand: '+' });
    expect(shown.runId).toBeDefined();
    const kept = byId(await runs(harness, caseId), shown.runId as string);
    expect(kept.resultKept).toBe(false);
    expect(kept.resultBytes).toBeGreaterThan(4 * 1024 * 1024);
    expect(kept.resultDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(kept.state).toBe('current');
    const gone = await harness.call('analysis.runResult', { caseId, runId: shown.runId });
    expect(gone).toMatchObject({ ok: false, error: { code: 'TOO_LARGE' } });
    // the rerun has the same digest although neither result is kept
    const again = await harness.ok<AnalysisResult>('analysis.rerun', { caseId, runId: shown.runId });
    const v = await runs(harness, caseId);
    expect(byId(v, again.runId as string).resultDigest).toBe(kept.resultDigest);
    expect(again.blocks[0]?.text).toBe(shown.blocks[0]?.text);
  }, 120_000);

  it('a backup carries the runs and a restored case has them, current; a backup of a case from before this version is restored without them', async () => {
    const { harness, caseId, summary, ids } = await start();
    const a = await run(harness, caseId, summary.revision, { task: 'composition' });
    await edit(harness, caseId, summary.revision, { kind: 'overwrite', recordId: ids[1], start: 0, text: 'C' });
    const file = join(harness.work, 'with-runs.ssbackup');
    const made = await harness.ok<BackupResult>('backup.create', { caseId, grantId: harness.saveGrant(file) });
    expect(made.verified).toBe(true);
    const restored = await harness.ok<{ caseId: string }>('backup.restore', { grantId: harness.openGrant(file) });
    expect(restored.caseId).not.toBe(caseId);
    const mine = await runs(harness, caseId);
    const theirs = await runs(harness, restored.caseId);
    expect(theirs).toEqual(mine);
    expect(byId(theirs, a.runId as string)).toMatchObject({ state: 'stale', changedRecords: [ids[1]] });
    expect(await harness.ok<AnalysisResult>('analysis.runResult', { caseId: restored.caseId, runId: a.runId })).toEqual(a);
    // the original file is unchanged by restoring it
    expect(readFileSync(file).length).toBe(made.bytes);
  });
});

const iq = findIqtree();
const haveIq = iq.path !== null && iq.problems.length === 0;
describe.skipIf(!haveIq)('a maximum-likelihood run', () => {
  it('is kept with IQ-TREE as the program and its version, and a rerun repeats the request and adds a run', async () => {
    const harness = await startHarness();
    h = harness;
    let seed = 11;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 12; };
    const base = Array.from({ length: 120 }, () => 'ACGT'[rnd() % 4]).join('');
    const rows = Array.from({ length: 5 }, () => [...base].map((c) => (rnd() % 12 === 0 ? 'ACGT'[rnd() % 4] : c)).join(''));
    const { caseId, summary } = await importText(harness, 'ml.fasta', fasta(rows), { aligned: true });
    const shown = await harness.ok<AnalysisResult>('analysis.mlTree', { caseId, revision: summary.revision, model: { kind: 'fixed', name: 'HKY', gamma: false, invariant: false }, seed: 7 });
    expect(shown.runId).toBeDefined();
    const kept = byId(await runs(harness, caseId), shown.runId as string);
    expect(kept).toMatchObject({ task: 'mltree', engine: 'IQ-TREE', engineVersion: String(shown.parameters['programVersion']), state: 'current', resultKept: true });
    expect(await harness.ok<AnalysisResult>('analysis.runResult', { caseId, runId: shown.runId })).toEqual(shown);
    const again = await harness.ok<AnalysisResult>('analysis.rerun', { caseId, runId: shown.runId });
    const v = await runs(harness, caseId);
    expect(v).toHaveLength(2);
    expect(byId(v, again.runId as string)).toMatchObject({ rerunOf: shown.runId, engine: 'IQ-TREE' });
    expect(byId(v, shown.runId as string)).toEqual(kept);
  }, 120_000);
});
