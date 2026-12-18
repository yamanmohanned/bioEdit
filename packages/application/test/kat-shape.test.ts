/**
 * A01 owner report, reproduced on a synthetic equivalent of the public KAT alignment (53 rows x 4,343 columns). The real bytes
 * are not used here. Row 12 carries a lower-case g at alignment column 1325 (ungapped position 1308) and real gaps elsewhere (column 1321 is a base `c`, as in the real file).
 * Every base outside the edited cell is generated, not measured. The edit below is a synthetic test operation on a working copy,
 * never a scientific correction.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, CommitResult, ExportResult, ImportPreview, PreviewResult, Readout } from '@seqstudio/contracts';
import { startHarness, writeFixture, type Harness } from './harness.js';

const ROWS = 53, COLS = 4343, TARGET_ROW = 11, TARGET_COL = 1324 /* zero-based; column 1325 */, GAP_COL = 1300 /* column 1301: a real gap of row 12; column 1321 is a base (c) in the real file */;
const REAL_GAPS = [78, 121, 201, 202, 776, 777, 817, 1105, 1106, 1107, 1108, 1109, 1110, 1111, 1112, 1113, 1300];
const WINDOW = 'gtcttcgccgatgggacggg'; // real columns 1316-1335
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

function build(): { text: string; rows: string[] } {
  let seed = 4343;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 16; };
  const rows: string[] = [];
  for (let r = 0; r < ROWS; r++) {
    const cells: string[] = [];
    for (let c = 0; c < COLS; c++) {
      const gap = c > 4000 || rnd() % 11 === 0;
      cells.push(gap ? '-' : 'acgt'[rnd() % 4] as string);
    }
    rows.push(cells.join(''));
  }
  // Row 12: exactly 17 gaps before column 1325 (so ungapped position 1308), none at column 1321, then a lower-case g.
  const t = Array.from({ length: COLS }, (_, c) => (c < TARGET_COL ? 'acgt'[(c * 7 + 3) % 4] as string : '-'));
  for (const g of REAL_GAPS) t[g] = '-'; // 0-based gap columns of row 12 in the real file (17 before column 1325)
  t[TARGET_COL] = 'g';
  for (let c = TARGET_COL + 1; c < COLS; c++) t[c] = c % 5 === 0 ? '-' : 'acgt'[c % 4] as string;
  for (let i = 0; i < WINDOW.length; i++) t[1315 + i] = WINDOW[i] as string;
  rows[TARGET_ROW] = t.join('');
  return { text: rows.map((s, i) => `>ASV${String(i + 1).padStart(5, '0')}; row ${i + 1}\n${s}\n`).join(''), rows };
}

async function open(harness: Harness, text: string): Promise<{ caseId: string; summary: CaseSummary; path: string }> {
  const path = writeFixture(harness.work, 'kat-shape.fasta', text);
  const p = await harness.ok<ImportPreview>('import.preview', { grantId: harness.openGrant(path) });
  expect(p.recordCount).toBe(ROWS);
  expect(p.width).toBe(COLS);
  const { caseId } = await harness.ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: true, alphabet: 'dna' });
  return { caseId, summary: await harness.ok<CaseSummary>('cases.open', { caseId }), path };
}
const win = (hh: Harness, caseId: string, revision: string) =>
  hh.ok<{ rows: string[] }>('case.window', { caseId, revision, rowStart: 0, rowEnd: ROWS, colStart: 0, colEnd: COLS }).then((w) => w.rows);

describe('A01 KAT-shaped substitution: trace of preview, commit, row, source, undo, restart and export', () => {
  it('fixture itself is what the report describes (independent check)', () => {
    const { rows } = build();
    const t = rows[TARGET_ROW]!;
    expect(rows.every((r) => r.length === COLS)).toBe(true);
    expect(t[TARGET_COL]).toBe('g');
    expect(t[GAP_COL]).toBe('-');
    expect(t[1320]).toBe('c'); // column 1321 is a base in the real file
    expect(t.slice(1315, 1335)).toBe(WINDOW);
    expect(t.slice(0, TARGET_COL + 1).replace(/-/g, '').length).toBe(1308);
  });

  it('cancel changes nothing; confirm applies exactly once to the intended record; original stays g', async () => {
    const { text, rows } = build();
    h = await startHarness();
    const { caseId, summary, path } = await open(h, text);
    const target = summary.records[TARGET_ROW]!;
    expect(target.header).toMatch(/^ASV00012/);
    const originalBytes = readFileSync(path);

    const rd = await h.ok<Readout>('case.readout', { caseId, revision: summary.revision, recordId: target.id, column: TARGET_COL });
    expect(rd.text).toBe('Alignment 1325 · Sequence 1308 · g');

    // gap replacement is rejected with a suggestion to insert symbols
    const bad = await h.call('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: target.id, start: GAP_COL, text: 'a' } });
    expect(bad).toMatchObject({ ok: false });

    const pv = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: target.id, start: TARGET_COL, text: 'a' } });
    expect(pv.effects[0]).toMatchObject({ alignment: { start: TARGET_COL, end: TARGET_COL + 1 }, sequenceBefore: { start: 1307, end: 1308 }, before: 'g', after: 'a' });

    // cancel = a preview that is never committed: head and bytes unchanged
    const afterCancel = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(afterCancel.revision).toBe(summary.revision);
    expect(await win(h, caseId, afterCancel.revision)).toEqual(rows);

    const commit = await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'kat-1', previewId: pv.previewId });
    expect(commit.revisionNumber).toBe(1);
    expect(commit.saveStatus).toBe('saved-locally');
    const dupe = await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'kat-1', previewId: pv.previewId });
    expect(dupe.replayed).toBe(true);
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).revisionNumber).toBe(1);

    const expected = rows.map((r, i) => (i === TARGET_ROW ? r.slice(0, TARGET_COL) + 'a' + r.slice(TARGET_COL + 1) : r));
    expect(await win(h, caseId, commit.revision)).toEqual(expected);
    // the original revision still shows g, in the same row and column
    expect((await win(h, caseId, summary.sourceRevision))[TARGET_ROW]![TARGET_COL]).toBe('g');
    expect(await win(h, caseId, summary.sourceRevision)).toEqual(rows);

    // stale preview after a revision change is refused
    const stale = await h.call('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'kat-2', previewId: pv.previewId });
    expect(stale).toMatchObject({ ok: false });
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).revisionNumber).toBe(1);

    // undo, redo, restart
    const undone = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: commit.revision });
    expect(await win(h, caseId, undone.revision)).toEqual(rows);
    const redone = await h.ok<CommitResult>('edit.redo', { caseId, baseRevision: undone.revision });
    await h.restart();
    const reopened = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(reopened.revision).toBe(redone.revision);
    expect(await win(h, caseId, reopened.revision)).toEqual(expected);

    // export and independent readback (parsed here, not by the application)
    const out = join(h.work, 'kat-shape-reviewed.fasta');
    const exp = await h.ok<ExportResult>('export.run', { caseId, requestId: 'kat-exp', grantId: h.saveGrant(out), kind: 'aligned-fasta' });
    expect(exp.verified).toBe(true);
    const parsed = readFileSync(out, 'utf8').split('>').slice(1).map((b) => b.split('\n').slice(1).join(''));
    expect(parsed).toEqual(expected);
    expect(sha(readFileSync(path))).toBe(sha(originalBytes));
  });

  it('an explicitly typed upper-case A is stored as given and the lower-case neighbours are untouched', async () => {
    const { text, rows } = build();
    h = await startHarness();
    const { caseId, summary } = await open(h, text);
    const target = summary.records[TARGET_ROW]!;
    const pv = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: target.id, start: TARGET_COL, text: 'A' } });
    const c = await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'kat-u', previewId: pv.previewId });
    const w = await win(h, caseId, c.revision);
    expect(w[TARGET_ROW]![TARGET_COL]).toBe('A');
    expect(w[TARGET_ROW]!.slice(TARGET_COL + 1)).toBe(rows[TARGET_ROW]!.slice(TARGET_COL + 1));
  });
});
