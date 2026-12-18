/**
 * A01 replayed on the REAL public KAT alignment (Zenodo 15411382, CC-BY-4.0). Offline by default: the suite is skipped unless
 * SEQSTUDIO_KAT_FASTA points at a local copy of KAT-alignment.fasta (kept outside the repository, never committed).
 * Every edit is a synthetic test operation on a working copy, not a scientific correction. Expected bases are read from the bytes.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, CommitResult, ExportResult, ImportPreview, PreviewResult, Readout } from '@seqstudio/contracts';
import { startHarness, type Harness } from './harness.js';

const SRC = process.env.SEQSTUDIO_KAT_FASTA;
const ROWS = 53, COLS = 4343, T = 11, TC = 1324 /* column 1325 */;
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

function parse(text: string): { headers: string[]; rows: string[] } {
  const blocks = text.split('>').slice(1);
  return { headers: blocks.map((b) => b.split('\n')[0]!), rows: blocks.map((b) => b.split('\n').slice(1).join('')) };
}
const win = (hh: Harness, caseId: string, revision: string) =>
  hh.ok<{ rows: string[] }>('case.window', { caseId, revision, rowStart: 0, rowEnd: ROWS, colStart: 0, colEnd: COLS }).then((w) => w.rows);

describe.skipIf(!SRC)('A01 on the real KAT-alignment.fasta (SEQSTUDIO_KAT_FASTA)', () => {
  it('file facts: 53 x 4,343, row 12 is ASV05781, column 1325 is lower-case g at ungapped 1308', () => {
    const { headers, rows } = parse(readFileSync(SRC!, 'utf8'));
    expect(rows).toHaveLength(ROWS);
    expect(rows.every((r) => r.length === COLS)).toBe(true);
    expect(headers[T]).toBe('ASV05781; Kathablepharidida');
    expect(rows[T]![TC]).toBe('g');
    expect(rows[T]!.slice(0, TC + 1).replace(/-/g, '').length).toBe(1308);
  });

  it('preview, cancel, single commit, undo/redo, restart, export, independent readback, original unchanged', async () => {
    const original = readFileSync(SRC!);
    const { rows } = parse(original.toString('utf8'));
    h = await startHarness();
    const copy = join(h.work, 'kat-real-working-copy.fasta');
    copyFileSync(SRC!, copy);
    const p = await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(copy) });
    expect(p.recordCount).toBe(ROWS);
    expect(p.width).toBe(COLS);
    const { caseId } = await h.ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: true, alphabet: 'dna' });
    const summary = await h.ok<CaseSummary>('cases.open', { caseId });
    const target = summary.records[T]!;
    expect(target.header).toBe('ASV05781; Kathablepharidida');

    // what the application holds at import equals the bytes, case included
    expect(await win(h, caseId, summary.revision)).toEqual(rows);

    const rd = await h.ok<Readout>('case.readout', { caseId, revision: summary.revision, recordId: target.id, column: TC });
    expect(rd.text).toBe('Alignment 1325 · Sequence 1308 · g');

    // overwrite of a real gap cell is rejected
    const gapCol = rows[T]!.indexOf('-');
    expect(gapCol).toBeGreaterThanOrEqual(0);
    expect(await h.call('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: target.id, start: gapCol, text: 'a' } })).toMatchObject({ ok: false });

    const pv = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: target.id, start: TC, text: 'a' } });
    expect(pv.effects[0]).toMatchObject({ alignment: { start: TC, end: TC + 1 }, sequenceBefore: { start: 1307, end: 1308 }, before: 'g', after: 'a' });

    // cancel = preview never committed
    const afterCancel = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(afterCancel.revision).toBe(summary.revision);
    expect(await win(h, caseId, afterCancel.revision)).toEqual(rows);

    const commit = await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'real-1', previewId: pv.previewId });
    expect(commit.revisionNumber).toBe(1);
    expect(commit.saveStatus).toBe('saved-locally');
    expect((await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'real-1', previewId: pv.previewId })).replayed).toBe(true);
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).revisionNumber).toBe(1);

    const expected = rows.map((r, i) => (i === T ? r.slice(0, TC) + 'a' + r.slice(TC + 1) : r));
    expect(await win(h, caseId, commit.revision)).toEqual(expected);
    expect(await win(h, caseId, summary.sourceRevision)).toEqual(rows);
    expect(await h.call('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'real-2', previewId: pv.previewId })).toMatchObject({ ok: false });

    const undone = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: commit.revision });
    expect(await win(h, caseId, undone.revision)).toEqual(rows);
    const redone = await h.ok<CommitResult>('edit.redo', { caseId, baseRevision: undone.revision });
    await h.restart();
    const reopened = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(reopened.revision).toBe(redone.revision);
    expect(await win(h, caseId, reopened.revision)).toEqual(expected);

    const out = join(h.work, 'kat-real-reviewed.fasta');
    const exp = await h.ok<ExportResult>('export.run', { caseId, requestId: 'real-exp', grantId: h.saveGrant(out), kind: 'aligned-fasta' });
    expect(exp.verified).toBe(true);
    expect(parse(readFileSync(out, 'utf8')).rows).toEqual(expected);
    expect(sha(readFileSync(copy))).toBe(sha(original));
    expect(sha(readFileSync(SRC!))).toBe(sha(original));
  });

  it('typed case: lower-case target keeps neighbours lower-case; an upper-case A is stored as given', async () => {
    const { rows } = parse(readFileSync(SRC!, 'utf8'));
    h = await startHarness();
    const copy = join(h.work, 'kat-real-case.fasta');
    copyFileSync(SRC!, copy);
    const p = await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(copy) });
    const { caseId } = await h.ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: true, alphabet: 'dna' });
    const summary = await h.ok<CaseSummary>('cases.open', { caseId });
    const pv = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: summary.records[T]!.id, start: TC, text: 'A' } });
    const c = await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'real-u', previewId: pv.previewId });
    const w = await win(h, caseId, c.revision);
    expect(w[T]![TC]).toBe('A');
    expect(w[T]!.slice(TC + 1)).toBe(rows[T]!.slice(TC + 1));
    expect(w[T]!.slice(0, TC)).toBe(rows[T]!.slice(0, TC));
  });
});
