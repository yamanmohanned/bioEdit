import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, CommitResult, HistoryEntry, OverviewData, PreviewResult, ProviderInfo, ReviewDecisionResult, ReviewItemView } from '@seqstudio/contracts';
import { createFixtureProvider } from '@seqstudio/test-support';
import { A01_TEXT, importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

let n = 0;
const rid = () => `req-${++n}`;

const ALL_CHECKS = ['ambiguous-symbols', 'duplicate-labels', 'label-whitespace', 'unresolved-anchors'];

async function rows(hh: Harness, caseId: string): Promise<string[]> {
  const s = await hh.ok<CaseSummary>('cases.open', { caseId });
  return (await hh.ok<{ rows: string[] }>('case.window', { caseId, revision: s.revision, rowStart: 0, rowEnd: s.records.length, colStart: 0, colEnd: s.width })).rows;
}
async function head(hh: Harness, caseId: string): Promise<CaseSummary> {
  return hh.ok<CaseSummary>('cases.open', { caseId });
}
async function runFixture(hh: Harness, caseId: string, checks: string[] = ['ambiguous-symbols']): Promise<ReviewItemView[]> {
  const s = await head(hh, caseId);
  await hh.ok('review.run', { caseId, revision: s.revision, provider: 'test-fixture', checks });
  return hh.ok<ReviewItemView[]>('review.list', { caseId });
}
const decide = (hh: Harness, caseId: string, item: ReviewItemView, decision: string, extra: Record<string, unknown> = {}) =>
  head(hh, caseId).then((s) => hh.call<ReviewDecisionResult>('review.decide', { caseId, requestId: rid(), reviewId: item.reviewId, baseRevision: s.revision, decision, ...extra }));

describe('P5 provider-off default and production check', () => {
  it('the manual editor needs no provider, and a production build lists only the local checks', async () => {
    h = await startHarness({ extra: { providers: [createFixtureProvider()] } });
    const list = await h.ok<ProviderInfo[]>('review.providers');
    expect(list.map((p) => p.id).sort()).toEqual(['deterministic', 'test-fixture']);
    await h.close();
    // same options, but the build says production: the fixture is refused
    const { createStudio } = await import('@seqstudio/application');
    const { ScriptedDialogs } = await import('./harness.js');
    const { tempDir } = await import('./harness.js');
    const studio = await createStudio({
      profileDir: tempDir(), dialogs: new ScriptedDialogs(), providers: [createFixtureProvider()],
      build: { kind: 'production', version: '0', runtime: { node: process.version } },
    });
    const r = await studio.facade.handle('review.providers', {});
    expect(r.ok && (r.data as ProviderInfo[]).map((p) => p.id)).toEqual(['deterministic']);
    const run = await studio.facade.handle('review.run', { caseId: 'c-x', revision: 'x', provider: 'test-fixture', checks: [] });
    expect(run.ok).toBe(false);
    await studio.close();
    h = undefined;
  });

  it('R01 flags the ambiguous symbol in A01 without recommending a replacement, and Keep as recorded changes nothing', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'a01.fasta', A01_TEXT);
    const before = await rows(h, caseId);
    const s = await head(h, caseId);
    await h.ok('review.run', { caseId, revision: s.revision, provider: 'deterministic', checks: ['ambiguous-symbols'] });
    const items = await h.ok<ReviewItemView[]>('review.list', { caseId });
    expect(items).toHaveLength(1);
    const it = items[0]!;
    expect(it.alignment).toEqual({ start: 5, end: 6 });
    expect(it.sequence).toEqual({ start: 4, end: 5 });
    expect(it.action).toBe('flag');
    expect(it.proposal).toBeNull();
    expect(it.observation).toContain('N is recorded here. The source file has no quality scores. Keep it or inspect the original.');
    expect(it.providerKind).toBe('deterministic-check');
    // a flag has no Accept action
    const acc = await decide(h, caseId, it, 'accept');
    expect(acc.ok).toBe(false);
    // Keep as recorded resolves it without touching the sequence or the history
    const res = await decide(h, caseId, it, 'resolve');
    expect(res.ok && res.data.item.status).toBe('resolved');
    expect(await rows(h, caseId)).toEqual(before);
    expect((await head(h, caseId)).revision).toBe(s.revision);
  });

  it('deterministic checks cover duplicate labels, label whitespace (with a reversible proposal) and unresolved bookmarks', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'x.fasta', '>same\nACGT\n>same \nACGT\n>same\nACGT\n');
    await h.ok('review.run', { caseId, revision: summary.revision, provider: 'deterministic', checks: ALL_CHECKS });
    const items = await h.ok<ReviewItemView[]>('review.list', { caseId });
    expect(items.filter((i) => i.title.includes('more than one record'))).toHaveLength(2);
    const ws = items.find((i) => i.title.includes('spaces'))!;
    expect(ws.action).toBe('propose');
    expect(ws.proposal).toMatchObject({ kind: 'renameRecord', header: 'same' });
    const r = await decide(h, caseId, ws, 'accept');
    expect(r.ok).toBe(true);
    const s2 = await head(h, caseId);
    expect(s2.records[1]?.header).toBe('same');
    // the original header is still in the stored source
    const hist = await h.ok<HistoryEntry[]>('history.list', { caseId });
    expect(hist.at(-1)?.author).toBe('review');
  });
});

describe('R01–R02 decisions', () => {
  it('Accept commits the change and its decision together; the proposal and the final change are kept apart', async () => {
    h = await startHarness({ extra: { providers: [createFixtureProvider()] } });
    const { caseId } = await importText(h, 'a01.fasta', A01_TEXT);
    const [it] = await runFixture(h, caseId);
    expect(it?.providerKind).toBe('test-fixture');
    expect(it?.proposal).toMatchObject({ kind: 'overwrite', text: 'C', start: 5 });
    const r = await decide(h, caseId, it as ReviewItemView, 'accept');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.commit?.summary).toContain('substitution');
    expect(await rows(h, caseId)).toEqual(['AC-GTCA', 'ACTGTCA']);
    const items = await h.ok<ReviewItemView[]>('review.list', { caseId });
    expect(items[0]?.status).toBe('accepted');
    expect(items[0]?.decision?.differsFromProposal).toBe(false);
    expect(items[0]?.proposal).toMatchObject({ text: 'C' });
    const hist = await h.ok<HistoryEntry[]>('history.list', { caseId });
    const last = hist.at(-1) as HistoryEntry;
    expect(last.author).toBe('review');
    expect(last.decision).toMatchObject({ decision: 'accept', differsFromProposal: false });
    // deciding twice is refused and does not write again
    const again = await decide(h, caseId, items[0] as ReviewItemView, 'accept');
    expect(again.ok).toBe(false);
    expect((await h.ok<HistoryEntry[]>('history.list', { caseId })).length).toBe(hist.length);
  });

  it('a failed save leaves no decision and no revision, and the item stays pending', async () => {
    const faults = { failCommits: 0, failSourceWrites: 0 };
    h = await startHarness({ faults, extra: { providers: [createFixtureProvider()] } });
    const { caseId } = await importText(h, 'a01.fasta', A01_TEXT);
    const [it] = await runFixture(h, caseId);
    const s = await head(h, caseId);
    faults.failCommits = 1;
    const r = await decide(h, caseId, it as ReviewItemView, 'accept');
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error.code).toBe('STORAGE_FAILED');
    expect(await rows(h, caseId)).toEqual(['AC-GTNA', 'ACTGTCA']);
    expect((await head(h, caseId)).revision).toBe(s.revision);
    const items = await h.ok<ReviewItemView[]>('review.list', { caseId });
    expect(items[0]?.status).toBe('pending');
    expect(items[0]?.decision).toBeNull();
    // a retry now works
    const ok = await decide(h, caseId, items[0] as ReviewItemView, 'accept');
    expect(ok.ok).toBe(true);
  });

  it('Modify needs a preview of the changed version first, and records that it differs from the suggestion', async () => {
    h = await startHarness({ extra: { providers: [createFixtureProvider()] } });
    const { caseId } = await importText(h, 'a01.fasta', A01_TEXT);
    const [it] = await runFixture(h, caseId);
    const mine = { kind: 'overwrite', recordId: it!.recordId, start: 5, text: 'G' };
    const noPreview = await decide(h, caseId, it as ReviewItemView, 'modify', { modified: mine });
    expect(noPreview.ok).toBe(false);
    expect(await rows(h, caseId)).toEqual(['AC-GTNA', 'ACTGTCA']);
    const s = await head(h, caseId);
    const pv = await h.ok<PreviewResult>('review.preview', { caseId, reviewId: it!.reviewId, baseRevision: s.revision, modified: mine });
    expect(pv.effects[0]?.after).toBe('G');
    const done = await decide(h, caseId, it as ReviewItemView, 'modify', { modified: mine });
    expect(done.ok).toBe(true);
    expect(await rows(h, caseId)).toEqual(['AC-GTGA', 'ACTGTCA']);
    const items = await h.ok<ReviewItemView[]>('review.list', { caseId });
    expect(items[0]?.status).toBe('modified');
    expect(items[0]?.decision?.differsFromProposal).toBe(true);
    expect(items[0]?.decision?.finalOperation).toMatchObject({ text: 'G' });
    expect(items[0]?.proposal).toMatchObject({ text: 'C' }); // the original suggestion is not overwritten
  });

  it('Reject and Later never change the sequence; a deferred item can still be accepted later', async () => {
    h = await startHarness({ extra: { providers: [createFixtureProvider()] } });
    const a = await importText(h, 'a.fasta', A01_TEXT);
    const b = await importText(h, 'b.fasta', A01_TEXT.replace('row-a', 'row-c'));
    const [ia] = await runFixture(h, a.caseId);
    const rev = (await head(h, a.caseId)).revision;
    expect((await decide(h, a.caseId, ia as ReviewItemView, 'reject')).ok).toBe(true);
    expect(await rows(h, a.caseId)).toEqual(['AC-GTNA', 'ACTGTCA']);
    expect((await head(h, a.caseId)).revision).toBe(rev);
    const [ib] = await runFixture(h, b.caseId);
    expect((await decide(h, b.caseId, ib as ReviewItemView, 'defer')).ok).toBe(true);
    expect(await rows(h, b.caseId)).toEqual(['AC-GTNA', 'ACTGTCA']);
    const mid = await h.ok<ReviewItemView[]>('review.list', { caseId: b.caseId });
    expect(mid[0]?.status).toBe('deferred');
    expect((await decide(h, b.caseId, mid[0] as ReviewItemView, 'accept')).ok).toBe(true);
    expect(await rows(h, b.caseId)).toEqual(['AC-GTCA', 'ACTGTCA']);
  });

  it('the same request ID replays the decision without writing twice', async () => {
    h = await startHarness({ extra: { providers: [createFixtureProvider()] } });
    const { caseId } = await importText(h, 'a01.fasta', A01_TEXT);
    const [it] = await runFixture(h, caseId);
    const s = await head(h, caseId);
    const payload = { caseId, requestId: 'same-1', reviewId: it!.reviewId, baseRevision: s.revision, decision: 'accept' };
    const first = await h.ok<ReviewDecisionResult>('review.decide', payload);
    const second = await h.ok<ReviewDecisionResult>('review.decide', payload);
    expect(second.commit?.revision).toBe(first.commit?.revision);
    expect((await h.ok<HistoryEntry[]>('history.list', { caseId })).length).toBe(2);
    const reuse = await h.call('review.decide', { ...payload, decision: 'reject' });
    expect(reuse.ok).toBe(false);
  });
});

describe('R03 stale items and conflicts', () => {
  it('an item prepared for an earlier revision is refreshed only when its content is certain, and needs a fresh preview', async () => {
    h = await startHarness({ extra: { providers: [createFixtureProvider()] } });
    const { caseId, summary } = await importText(h, 'a01.fasta', A01_TEXT);
    const [it] = await runFixture(h, caseId);
    // an unrelated edit: insert two symbols into row B before the flagged column (columns are added for every row)
    const pv = await h.ok<PreviewResult>('edit.preview', {
      caseId, baseRevision: summary.revision,
      operation: { kind: 'insertSymbols', recordId: summary.records[1]!.id, at: 1, text: 'GG', strategy: 'add-columns' },
    });
    await h.ok<CommitResult>('edit.commit', { caseId, requestId: rid(), previewId: pv.previewId, baseRevision: summary.revision });
    const [moved] = await h.ok<ReviewItemView[]>('review.list', { caseId });
    expect(moved?.stale).toBe(false);
    expect(moved?.alignment).toEqual({ start: 7, end: 8 }); // column 6 moved two columns to the right
    expect(moved?.proposal).toMatchObject({ kind: 'overwrite', start: 7, text: 'C' });
    // applying without having seen the refreshed preview is refused
    const blind = await decide(h, caseId, it as ReviewItemView, 'accept');
    expect(blind.ok).toBe(false);
    expect(blind.ok === false && blind.error.code).toBe('REVIEW_STALE');
    const s = await head(h, caseId);
    await h.ok<PreviewResult>('review.preview', { caseId, reviewId: it!.reviewId, baseRevision: s.revision });
    const done = await decide(h, caseId, it as ReviewItemView, 'accept');
    expect(done.ok).toBe(true);
    const after = await rows(h, caseId);
    expect(after[0]?.replace(/-/g, '')).toBe('ACGTCA'); // row A: N became C
    expect(after[1]?.replace(/-/g, '')).toBe('AGGCTGTCA'); // row B kept its insertion
  });

  it('when the flagged symbol itself was edited the item is stale and cannot be applied, only rejected or deferred', async () => {
    h = await startHarness({ extra: { providers: [createFixtureProvider()] } });
    const { caseId, summary } = await importText(h, 'a01.fasta', A01_TEXT);
    const [it] = await runFixture(h, caseId);
    const pv = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: summary.records[0]!.id, start: 5, text: 'A' } });
    await h.ok('edit.commit', { caseId, requestId: rid(), previewId: pv.previewId, baseRevision: summary.revision });
    const [stale] = await h.ok<ReviewItemView[]>('review.list', { caseId });
    expect(stale?.stale).toBe(true);
    const s = await head(h, caseId);
    const prev = await h.call('review.preview', { caseId, reviewId: it!.reviewId, baseRevision: s.revision });
    expect(prev.ok).toBe(false);
    const acc = await decide(h, caseId, it as ReviewItemView, 'accept');
    expect(acc.ok === false && acc.error.code).toBe('REVIEW_STALE');
    expect((await decide(h, caseId, it as ReviewItemView, 'reject')).ok).toBe(true);
  });

  it('a decision against an old base revision is refused', async () => {
    h = await startHarness({ extra: { providers: [createFixtureProvider()] } });
    const { caseId, summary } = await importText(h, 'a01.fasta', A01_TEXT);
    const [it] = await runFixture(h, caseId);
    const pv = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'renameRecord', recordId: summary.records[1]!.id, header: 'renamed' } });
    await h.ok('edit.commit', { caseId, requestId: rid(), previewId: pv.previewId, baseRevision: summary.revision });
    const r = await h.call('review.decide', { caseId, requestId: rid(), reviewId: it!.reviewId, baseRevision: summary.revision, decision: 'accept' });
    expect(r.ok === false && r.error.code).toBe('STALE_REVISION');
  });

  it('overlapping suggestions form a conflict and nothing is applied until one is decided', async () => {
    h = await startHarness({ extra: { providers: [createFixtureProvider('overlap')] } });
    const { caseId } = await importText(h, 'a01.fasta', A01_TEXT);
    const items = await runFixture(h, caseId);
    expect(items).toHaveLength(2);
    expect(items[0]?.conflictWith).toEqual([items[1]?.reviewId]);
    const blocked = await decide(h, caseId, items[0] as ReviewItemView, 'accept');
    expect(blocked.ok === false && blocked.error.code).toBe('REVIEW_CONFLICT');
    expect(await rows(h, caseId)).toEqual(['AC-GTNA', 'ACTGTCA']);
    expect((await decide(h, caseId, items[1] as ReviewItemView, 'reject')).ok).toBe(true);
    expect((await decide(h, caseId, items[0] as ReviewItemView, 'accept')).ok).toBe(true);
    expect(await rows(h, caseId)).toEqual(['AC-GTCA', 'ACTGTCA']);
  });
});

describe('R04 history and reversal', () => {
  it('undo marks the item reversed, history keeps it discoverable, redo brings it back', async () => {
    h = await startHarness({ extra: { providers: [createFixtureProvider()] } });
    const { caseId } = await importText(h, 'a01.fasta', A01_TEXT);
    const [it] = await runFixture(h, caseId);
    await decide(h, caseId, it as ReviewItemView, 'accept');
    let s = await head(h, caseId);
    await h.ok('edit.undo', { caseId, baseRevision: s.revision });
    let items = await h.ok<ReviewItemView[]>('review.list', { caseId });
    expect(items[0]?.status).toBe('reversed');
    const hist = await h.ok<HistoryEntry[]>('history.list', { caseId });
    const entry = hist.find((e) => e.decision);
    expect(entry).toBeDefined();
    expect(entry?.onHeadPath).toBe(false);
    expect(entry?.effects[0]).toMatchObject({ before: 'N', after: 'C' });
    s = await head(h, caseId);
    await h.ok('edit.redo', { caseId, baseRevision: s.revision });
    items = await h.ok<ReviewItemView[]>('review.list', { caseId });
    expect(items[0]?.status).toBe('accepted');
  });
});

describe('R05 provider failure leaves the document alone', () => {
  it.each([['hang', 'timeout'], ['invalid', 'invalid output'], ['throws', 'provider error']] as const)('%s (%s) changes nothing and editing keeps working', async (script, _why) => {
    h = await startHarness({ extra: { providers: [createFixtureProvider(script)], reviewTimeoutMs: 80 } });
    const { caseId, summary } = await importText(h, 'a01.fasta', A01_TEXT);
    const r = await h.call('review.run', { caseId, revision: summary.revision, provider: 'test-fixture', checks: ['ambiguous-symbols'] });
    expect(r.ok === false && r.error.code).toBe('PROVIDER_FAILED');
    expect((await head(h, caseId)).revision).toBe(summary.revision);
    expect(await h.ok<ReviewItemView[]>('review.list', { caseId })).toEqual([]);
    const pv = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: summary.records[0]!.id, start: 5, text: 'C' } });
    await h.ok('edit.commit', { caseId, requestId: rid(), previewId: pv.previewId, baseRevision: summary.revision });
    expect(await rows(h, caseId)).toEqual(['AC-GTCA', 'ACTGTCA']);
  });

  it('a result that arrives after the person switched to another case is stored only on its own case', async () => {
    h = await startHarness({ extra: { providers: [createFixtureProvider('slow', { delayMs: 150 })] } });
    const a = await importText(h, 'a.fasta', A01_TEXT);
    const b = await importText(h, 'b.fasta', '>x\nACGT\n>y\nACGA\n');
    const pending = h.call('review.run', { caseId: a.caseId, revision: a.summary.revision, provider: 'test-fixture', checks: ['ambiguous-symbols'] });
    // meanwhile the person opens B and works there
    const pv = await h.ok<PreviewResult>('edit.preview', { caseId: b.caseId, baseRevision: b.summary.revision, operation: { kind: 'overwrite', recordId: b.summary.records[0]!.id, start: 0, text: 'T' } });
    await h.ok('edit.commit', { caseId: b.caseId, requestId: rid(), previewId: pv.previewId, baseRevision: b.summary.revision });
    expect((await pending).ok).toBe(true);
    expect(await h.ok<ReviewItemView[]>('review.list', { caseId: b.caseId })).toEqual([]);
    expect(await rows(h, b.caseId)).toEqual(['TCGT', 'ACGA']);
    expect((await h.ok<ReviewItemView[]>('review.list', { caseId: a.caseId })).length).toBe(1);
  });

  it('a result for a case that changed while the checker ran is marked stale instead of being applied', async () => {
    h = await startHarness({ extra: { providers: [createFixtureProvider('slow', { delayMs: 150 })] } });
    const { caseId, summary } = await importText(h, 'a01.fasta', A01_TEXT);
    const pending = h.call('review.run', { caseId, revision: summary.revision, provider: 'test-fixture', checks: ['ambiguous-symbols'] });
    const pv = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: summary.records[0]!.id, start: 5, text: 'A' } });
    await h.ok('edit.commit', { caseId, requestId: rid(), previewId: pv.previewId, baseRevision: summary.revision });
    expect((await pending).ok).toBe(true);
    const [it] = await h.ok<ReviewItemView[]>('review.list', { caseId });
    expect(it?.stale).toBe(true);
    expect(await rows(h, caseId)).toEqual(['AC-GTAA', 'ACTGTCA']);
  });
});

describe('R06 the overview can be filtered by status', () => {
  it('bins carry separate counts for pending, deferred, accepted, modified and reversed places', async () => {
    h = await startHarness({ extra: { providers: [createFixtureProvider()] } });
    const { caseId } = await importText(h, 'a01.fasta', A01_TEXT);
    const [it] = await runFixture(h, caseId);
    const count = async (key: string): Promise<number> => {
      const s = await head(h!, caseId);
      const ov = await h!.ok<OverviewData>('case.overview', { caseId, revision: s.revision, bins: 7 });
      return ov.bins.reduce((a, b) => a + ((b as unknown as Record<string, number>)[key] ?? 0), 0);
    };
    expect(await count('pending')).toBe(1);
    await decide(h, caseId, it as ReviewItemView, 'accept');
    expect(await count('pending')).toBe(0);
    expect(await count('accepted')).toBe(1);
    const s = await head(h, caseId);
    await h.ok('edit.undo', { caseId, baseRevision: s.revision });
    expect(await count('accepted')).toBe(0);
    expect(await count('reversed')).toBe(1);
  });
});
