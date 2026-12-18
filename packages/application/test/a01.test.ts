import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, CommitResult, ExportResult, ImportPreview, PreviewResult, Readout } from '@seqstudio/contracts';
import { A01_TEXT, startHarness, writeFixture, type Harness } from './harness.js';

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
let h: Harness | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

async function openA01(harness: Harness): Promise<{ caseId: string; summary: CaseSummary; path: string }> {
  const path = writeFixture(harness.work, 'a01.fasta', A01_TEXT);
  const grant = harness.openGrant(path);
  const preview = await harness.ok<ImportPreview>('import.preview', { grantId: grant });
  expect(preview.recordCount).toBe(2);
  expect(preview.width).toBe(7);
  expect(preview.detection.unambiguous).toBe(false); // ACGTN is valid DNA and protein: the person chooses
  const { caseId } = await harness.ok<{ caseId: string }>('import.commit', { previewId: preview.previewId, aligned: true, alphabet: 'dna' });
  const summary = await harness.ok<CaseSummary>('cases.open', { caseId });
  return { caseId, summary, path };
}

describe('A01 end to end through the NestJS application', () => {
  it('opens as an alignment: two distinct records, seven columns, order and headers preserved, digest captured', async () => {
    h = await startHarness();
    const { summary } = await openA01(h);
    expect(summary.records.map((r) => r.header)).toEqual(['row-a', 'row-b']);
    expect(summary.records.map((r) => r.symbols)).toEqual([6, 7]);
    expect(summary.width).toBe(7);
    expect(summary.aligned).toBe(true);
    expect(summary.source.digest).toBe(sha(A01_TEXT));
    expect(summary.source.verified).toBe(true);
  });

  it('reads gap and symbol positions in the specified words', async () => {
    h = await startHarness();
    const { caseId, summary } = await openA01(h);
    const a = summary.records[0]!.id;
    const b = summary.records[1]!.id;
    const g = await h.ok<Readout>('case.readout', { caseId, revision: summary.revision, recordId: a, column: 2 });
    expect(g.text).toBe('Alignment 3 · Gap · between sequence 2 and 3');
    expect(g.sequence).toBeNull();
    const n = await h.ok<Readout>('case.readout', { caseId, revision: summary.revision, recordId: a, column: 5 });
    expect(n.text).toBe('Alignment 6 · Sequence 5 · N');
    expect(n.ambiguous).toBe(true);
    const rb = await h.ok<Readout>('case.readout', { caseId, revision: summary.revision, recordId: b, column: 5 });
    expect(rb.text).toBe('Alignment 6 · Sequence 6 · C');
  });

  it('previews, confirms, undoes, redoes, restarts, exports a verified copy, and leaves the original untouched', async () => {
    h = await startHarness();
    const { caseId, summary, path } = await openA01(h);
    const a = summary.records[0]!.id;
    const originalBytes = readFileSync(path);

    const pv = await h.ok<PreviewResult>('edit.preview', {
      caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: a, start: 5, text: 'C' },
    });
    expect(pv.summary).toBe('1 substitution, N → C, at r1 sequence position 5');
    expect(pv.effects[0]).toMatchObject({ alignment: { start: 5, end: 6 }, sequenceBefore: { start: 4, end: 5 }, before: 'N', after: 'C' });

    const commit = await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'req-1', previewId: pv.previewId });
    expect(commit.revisionNumber).toBe(1);
    expect(commit.canUndo).toBe(true);
    let rows = await h.ok<{ rows: string[] }>('case.window', { caseId, revision: commit.revision, rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 7 });
    expect(rows.rows).toEqual(['AC-GTCA', 'ACTGTCA']);

    // the same request again returns the same result and creates no second revision
    const replay = await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'req-1', previewId: pv.previewId });
    expect(replay.replayed).toBe(true);
    expect(replay.revision).toBe(commit.revision);
    // the same request id with a different payload fails
    const reused = await h.call('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'req-1', previewId: 'pv-other', reason: 'x' });
    expect(reused).toMatchObject({ ok: false, error: { code: 'REQUEST_REUSED' } });

    const undone = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: commit.revision });
    rows = await h.ok('case.window', { caseId, revision: undone.revision, rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 7 });
    expect(rows.rows).toEqual(['AC-GTNA', 'ACTGTCA']);
    const redone = await h.ok<CommitResult>('edit.redo', { caseId, baseRevision: undone.revision });
    expect(redone.revision).toBe(commit.revision);

    // restart: a fresh NestJS context over the same profile
    await h.restart();
    const reopened = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(reopened.revision).toBe(commit.revision);
    expect(reopened.canUndo).toBe(true);
    rows = await h.ok('case.window', { caseId, revision: reopened.revision, rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 7 });
    expect(rows.rows).toEqual(['AC-GTCA', 'ACTGTCA']);

    // export a verified copy to a new path
    const out = join(h.work, 'a01-reviewed.fasta');
    const exp = await h.ok<ExportResult>('export.run', { caseId, requestId: 'exp-1', grantId: h.saveGrant(out), kind: 'aligned-fasta' });
    expect(exp.verified).toBe(true);
    expect(exp.checks.every((c) => c.passed)).toBe(true);
    // independent expectation, not produced by the code under test
    expect(readFileSync(out, 'utf8')).toBe('>row-a\nAC-GTCA\n>row-b\nACTGTCA\n');
    // the original is byte-identical, and so is the stored snapshot
    expect(readFileSync(path).equals(originalBytes)).toBe(true);
    expect(sha(readFileSync(path))).toBe(summary.source.digest);
    const check = await h.ok<{ ok: boolean; originalFile: string }>('cases.verifySource', { caseId });
    expect(check).toMatchObject({ ok: true, originalFile: 'unchanged' });

    // restoring the original revision adds a revision and keeps the exported one in history
    const restored = await h.ok<CommitResult>('history.restore', { caseId, baseRevision: reopened.revision, requestId: 'rest-1', toRevision: summary.sourceRevision });
    rows = await h.ok('case.window', { caseId, revision: restored.revision, rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 7 });
    expect(rows.rows).toEqual(['AC-GTNA', 'ACTGTCA']);
    const hist = await h.ok<{ number: number; summary: string; label: string | null; onHeadPath: boolean }[]>('history.list', { caseId });
    expect(hist.map((x) => x.number)).toEqual([0, 1, 2]);
    expect(hist[1]!.label).toBe('Exported');
    expect(hist[2]!.summary).toMatch(/Restore revision 0/);
  });

  it('refuses a stale writer from a second window and keeps the draft usable', async () => {
    h = await startHarness();
    const { caseId, summary } = await openA01(h);
    const a = summary.records[0]!.id;
    const second = await startHarness({ profile: h.profile, work: h.work });
    try {
      const op = { kind: 'overwrite', recordId: a, start: 5, text: 'C' };
      const p1 = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: op });
      const p2 = await second.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: op });
      await h.ok('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'w1', previewId: p1.previewId });
      const late = await second.call('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'w2', previewId: p2.previewId });
      expect(late).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
      // the second window sees the first window's revision once it reloads
      const fresh = await second.ok<CaseSummary>('cases.open', { caseId });
      expect(fresh.revisionNumber).toBe(1);
    } finally {
      await second.close();
    }
  });

  it('rejects an invalid pasted block without creating a partial edit', async () => {
    h = await startHarness();
    const { caseId, summary } = await openA01(h);
    const r = await h.call('edit.preview', {
      caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: summary.records[0]!.id, start: 0, text: 'AC!G' },
    });
    expect(r).toMatchObject({ ok: false, error: { code: 'INVALID_SYMBOL' } });
    const after = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(after.revisionNumber).toBe(0);
  });

  it('rejects unknown channels and malformed requests', async () => {
    h = await startHarness();
    expect(await h.studio.facade.handle('fs.readFile', { path: '/etc/passwd' })).toMatchObject({ ok: false, error: { code: 'UNKNOWN_CHANNEL' } });
    expect(await h.call('case.window', { caseId: 'x' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await h.call('cases.open', { caseId: '../../etc' })).toMatchObject({ ok: false });
  });

  it('refuses to export over the original or its stored snapshot', async () => {
    h = await startHarness();
    const { caseId, path } = await openA01(h);
    const r = await h.call('export.run', { caseId, requestId: 'x1', grantId: h.saveGrant(path), kind: 'aligned-fasta', overwrite: true });
    expect(r).toMatchObject({ ok: false });
    expect(readFileSync(path, 'utf8')).toBe(A01_TEXT);
    expect(existsSync(path)).toBe(true);
    void statSync;
    void writeFileSync;
  });
});
