/**
 * G6: where a case stands in the guided workflow. Every fact is read from the case and is compared here with what the test did to it or
 * with a count made from the text of the fixture; only a decision (done or skipped) is stored, with the revision it was made at.
 */
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AnalysisResult, BackupResult, CaseSummary, CommitResult, ImportPreview, PipelineStepView, PipelineView, PreviewResult, ReviewItemView } from '@seqstudio/contracts';
import { importText, startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

// two records with the same name, three ambiguous symbols (N, R, N), aligned
const ROWS = ['ACGTNACGTA', 'ACGTACGRTA', 'ACGTACGTAA', 'ACN-ACGTAA'];
const NAMES = ['dup', 'dup', 'solo', 'other'];
const TEXT = NAMES.map((n, i) => `>${n}\n${ROWS[i]}\n`).join('');
// the number of symbols that stand for more than one base, counted here from the text and not by the program
const AMBIGUOUS = ROWS.join('').replace(/[ACGT-]/g, '').length;

let n = 0;
async function start() {
  h = await startHarness();
  const made = await importText(h, 'start.fasta', TEXT, { aligned: true, alphabet: 'dna' });
  return { harness: h, ...made, ids: made.summary.records.map((r) => r.id) };
}
const view = (harness: Harness, caseId: string) => harness.ok<PipelineView>('pipeline.status', { caseId });
const step = (v: PipelineView, id: PipelineStepView['id']): PipelineStepView => v.steps.find((s) => s.id === id) as PipelineStepView;
const head = (harness: Harness, caseId: string) => harness.ok<CaseSummary>('cases.open', { caseId });
async function edit(harness: Harness, caseId: string, base: string, operation: Record<string, unknown>): Promise<CommitResult> {
  const pv = await harness.ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation });
  return harness.ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId: `pl-${++n}`, previewId: pv.previewId });
}

describe('pipeline: facts read from the case', () => {
  it('lists the seven steps in order, each with its facts and the command that does it', async () => {
    const { harness, caseId } = await start();
    const v = await view(harness, caseId);
    expect(v.steps.map((s) => s.id)).toEqual(['import', 'inspect', 'review', 'align', 'analyse', 'report', 'resume']);
    expect(v.steps.map((s) => s.step)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(v.steps.map((s) => s.command)).toEqual([null, null, 'run-checks', 'analysis', 'analysis', 'report', null]);
    expect(v.revision).toBe((await head(harness, caseId)).revision);
    expect(v.steps.every((s) => s.facts.length > 0 && s.purpose.length > 0)).toBe(true);
  });

  it('step 1 says how the file was read, how many records, and that the original still matches its fingerprint', async () => {
    const { harness, caseId } = await start();
    const s = step(await view(harness, caseId), 'import');
    expect(s.state).toBe('done');
    expect(s.facts[0]).toBe('Read as fasta from start.fasta: 4 records, DNA.');
    expect(s.facts).toContain('The original snapshot matches its fingerprint (SHA-256).');
    expect(s.warnings).toEqual([]);
    expect(s.canDecide).toBe(false);
  });

  it('step 1 needs a look when the original snapshot can no longer be read', async () => {
    const { harness, caseId, summary } = await start();
    await harness.close();
    rmSync(join(harness.profile, 'cases', caseId, 'sources', `${summary.source.digest}.src`), { force: true });
    await harness.restart();
    const s = step(await view(harness, caseId), 'import');
    expect(s.state).toBe('attention');
    expect(s.warnings).toEqual(['The original snapshot could not be verified against its fingerprint.']);
    expect(s.facts).not.toContain('The original snapshot matches its fingerprint (SHA-256).');
  });

  it('step 2 says a case with no measured quality has none, and offers no trimming; a case made from reads says where it came from', async () => {
    const { harness, caseId } = await start();
    const s = step(await view(harness, caseId), 'inspect');
    expect(s.warnings).toEqual(['This case holds no measured quality and no trace, so the quality of the bases cannot be judged here. It is not guessed.']);
    expect(s.command).toBeNull();
    expect(s.state).toBe('open');
    // reads with quality
    const fq = writeFixture(harness.work, 'reads.fastq', '@r1\nACGTACGTAA\n+\nIIII5555##\n@r2\nACGT\n+\nIIII\n');
    const p = await harness.ok<ImportPreview>('trace.fastqCase', { grantId: harness.openGrant(fq), encoding: 'phred33', params: { cut5: 0, cut3: 0, window: null, minLength: 1, maxN: null } });
    const reads = await harness.ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: false, alphabet: p.suggested.alphabet });
    const r = step(await view(harness, reads.caseId), 'inspect');
    expect(r.facts[0]).toBe('Measured quality (Phred+33) comes from reads.fastq; 2 reads in this case of 2 reads in the file.');
    expect(r.warnings).toEqual([]);
    expect(r.command).toBe('quality-trim');
  });

  it('step 3 counts repeated names and ambiguous symbols from the text, says no check was run, and follows the places a check finds', async () => {
    const { harness, caseId } = await start();
    let s = step(await view(harness, caseId), 'review');
    expect(s.facts[0]).toBe('1 record name appears more than once (2 records).');
    expect(s.facts[1]).toBe(`${AMBIGUOUS} symbols stand for more than one base or residue (counted in the head revision).`);
    expect(s.facts[2]).toBe('No check has been run on this case.');
    expect(s.state).toBe('open');
    const sum = await head(harness, caseId);
    await harness.ok('review.run', { caseId, revision: sum.revision, provider: 'deterministic', checks: ['ambiguous-symbols'] });
    const items = await harness.ok<ReviewItemView[]>('review.list', { caseId });
    expect(items.length).toBeGreaterThan(0);
    s = step(await view(harness, caseId), 'review');
    expect(s.state).toBe('attention');
    expect(s.facts[2]).toBe(`1 check run; ${items.length} ${items.length === 1 ? 'place' : 'places'} pending and 0 decided later.`);
    expect(s.warnings.join(' ')).toContain('still need a decision');
    for (const it of items) {
      const cur = await head(harness, caseId);
      await harness.ok('review.decide', { caseId, requestId: `pl-${++n}`, reviewId: it.reviewId, baseRevision: cur.revision, decision: 'resolve' });
    }
    s = step(await view(harness, caseId), 'review');
    expect(s.state).toBe('done');
  });

  it('step 4 follows the layout and the reference row, step 5 the saved runs and whether they are stale, step 6 the files written', async () => {
    const { harness, caseId, summary, ids } = await start();
    let v = await view(harness, caseId);
    expect(step(v, 'align').state).toBe('done');
    expect(step(v, 'align').facts).toEqual(['The case is one alignment of 4 records and 10 columns.', 'No reference row is chosen.']);
    expect(step(v, 'analyse').state).toBe('open');
    expect(step(v, 'analyse').facts).toEqual(['No analysis has been run on this case.']);
    expect(step(v, 'report').state).toBe('open');
    // an analysis
    await harness.ok<AnalysisResult>('analysis.run', { caseId, revision: summary.revision, request: { task: 'composition' } });
    v = await view(harness, caseId);
    expect(step(v, 'analyse')).toMatchObject({ state: 'done', facts: ['1 run kept: composition ×1.'], warnings: [] });
    // a report for this revision
    await harness.ok('report.write', { caseId, requestId: `pl-${++n}`, grantId: harness.saveGrant(join(harness.work, 'r.html')), format: 'html' });
    v = await view(harness, caseId);
    expect(step(v, 'report')).toMatchObject({ state: 'done' });
    expect(step(v, 'report').facts).toEqual(['1 file written: report-html.', '1 file written for the revision that is open (report-html).']);
    // an edit makes the run stale and the report old
    await edit(harness, caseId, summary.revision, { kind: 'overwrite', recordId: ids[2], start: 0, text: 'C' });
    v = await view(harness, caseId);
    expect(step(v, 'analyse')).toMatchObject({ state: 'attention', warnings: ['1 run read rows that have changed since and has not been run again; stale runs are marked and never replaced.'] });
    expect(step(v, 'report')).toMatchObject({ state: 'attention', warnings: ['Every file was written for an earlier revision; the case has changed since.'] });
    // a rerun adds a current run beside the stale one
    const runs = await harness.ok<{ id: string }[]>('analysis.runs', { caseId });
    await harness.ok('analysis.rerun', { caseId, runId: runs[0]?.id });
    const again = step(await view(harness, caseId), 'analyse');
    expect(again).toMatchObject({ state: 'done', warnings: [], facts: ['2 runs kept: composition ×2.'] });
    // the old run is still kept, and still marked stale in its own list
    expect((await harness.ok<{ state: string }[]>('analysis.runs', { caseId })).map((r) => r.state).sort()).toEqual(['current', 'stale']);
  });

  it('step 7 says where the place is kept and how many pending places and runs are kept with the case', async () => {
    const { harness, caseId, ids } = await start();
    expect(step(await view(harness, caseId), 'resume').state).toBe('open');
    await harness.ok('view.save', { caseId, view: { recordId: ids[1], column: 6, columnEnd: 6, scrollRow: 0, scrollColumn: 0, zoom: 1, pinnedRecordIds: [] } });
    const s = step(await view(harness, caseId), 'resume');
    expect(s.state).toBe('done');
    expect(s.facts).toEqual(['Your place is kept: record 2, column 7.', '0 pending places and 0 saved runs are kept with the case.']);
    expect(s.canDecide).toBe(false);
  });
});

describe('pipeline: decisions', () => {
  it('a person can mark a step done or skipped, with a note, and take it back; the state follows', async () => {
    const { harness, caseId } = await start();
    const done = await harness.ok<PipelineView>('pipeline.set', { caseId, step: 2, state: 'done', note: ' looked at the grid ' });
    expect(step(done, 'inspect')).toMatchObject({ state: 'done', decision: { state: 'done', note: 'looked at the grid', current: true } });
    expect(step(done, 'inspect').decision?.revisionNumber).toBe(0);
    const skipped = await harness.ok<PipelineView>('pipeline.set', { caseId, step: 2, state: 'skipped', note: 'no quality in this file' });
    expect(step(skipped, 'inspect')).toMatchObject({ state: 'skipped', decision: { state: 'skipped', note: 'no quality in this file' } });
    // a derived step can be skipped too, and the decision wins while it is current
    expect(step(await harness.ok<PipelineView>('pipeline.set', { caseId, step: 5, state: 'skipped' }), 'analyse').state).toBe('skipped');
    const back = await harness.ok<PipelineView>('pipeline.set', { caseId, step: 2, state: 'open' });
    expect(step(back, 'inspect')).toMatchObject({ state: 'open', decision: null });
  });

  it('a decision made at one revision says "changed" after an edit, and is current again after Undo', async () => {
    const { harness, caseId, summary, ids } = await start();
    await harness.ok('pipeline.set', { caseId, step: 3, state: 'skipped', note: 'later' });
    const c = await edit(harness, caseId, summary.revision, { kind: 'overwrite', recordId: ids[0], start: 0, text: 'C' });
    let s = step(await view(harness, caseId), 'review');
    expect(s.state).toBe('changed');
    expect(s.decision).toMatchObject({ state: 'skipped', current: false, revisionNumber: 0 });
    await harness.ok('edit.undo', { caseId, baseRevision: c.revision });
    s = step(await view(harness, caseId), 'review');
    expect(s).toMatchObject({ state: 'skipped' });
    expect(s.decision?.current).toBe(true);
  });

  it('refuses to mark step 1 or step 7, and a step that does not exist; nothing is stored', async () => {
    const { harness, caseId } = await start();
    for (const stepNo of [1, 7]) expect(await harness.call('pipeline.set', { caseId, step: stepNo, state: 'done' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    for (const stepNo of [0, 8]) expect(await harness.call('pipeline.set', { caseId, step: stepNo, state: 'done' })).toMatchObject({ ok: false });
    expect((await view(harness, caseId)).steps.every((s) => s.decision === null)).toBe(true);
  });

  it('survives closing and opening the program, is not a revision, and does not leak into another case', async () => {
    const { harness, caseId, summary } = await start();
    const other = await importText(harness, 'other.fasta', TEXT, { aligned: true, alphabet: 'dna' });
    await harness.ok('pipeline.set', { caseId, step: 4, state: 'done', note: 'checked by eye' });
    await harness.restart();
    expect(step(await view(harness, caseId), 'align').decision).toMatchObject({ state: 'done', note: 'checked by eye', current: true });
    expect(step(await view(harness, other.caseId), 'align').decision).toBeNull();
    // no revision was made and Undo has nothing to take back
    const now = await head(harness, caseId);
    expect(now.revision).toBe(summary.revision);
    expect(now.canUndo).toBe(false);
  });

  it('a backup carries the decisions and the restored case has them', async () => {
    const { harness, caseId } = await start();
    await harness.ok('pipeline.set', { caseId, step: 6, state: 'skipped', note: 'not needed' });
    const file = join(harness.work, 'p.ssbackup');
    const made = await harness.ok<BackupResult>('backup.create', { caseId, grantId: harness.saveGrant(file) });
    expect(made.verified).toBe(true);
    const restored = await harness.ok<{ caseId: string }>('backup.restore', { grantId: harness.openGrant(file) });
    expect(step(await view(harness, restored.caseId), 'report').decision).toMatchObject({ state: 'skipped', note: 'not needed' });
  });
});
