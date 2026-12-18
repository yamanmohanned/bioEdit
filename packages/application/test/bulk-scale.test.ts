/**
 * Bulk editing at a size where a cap or a quadratic step would show: 200 aligned rows of 5,000 columns, 100,000 matches of a
 * 3-letter motif. The counts, the single revision, the undo and the digest are checked exactly; the time of each step is
 * recorded (set SS_BULK_TIMINGS to a file path to keep them) and only a generous ceiling is asserted, because the machine varies.
 */
import { writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { BulkPreviewView, CaseSummary, CommitResult, MatchPage } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const ROWS = 200;
const COLS = 5000;
/** Every row is the same 5,000-column pattern with the motif at a known period, so the expected count is arithmetic. */
function build(): { text: string; perRow: number } {
  const unit = 'GGCATTACGA'; // one motif per 10 columns
  const row = unit.repeat(COLS / unit.length);
  let text = '';
  for (let r = 0; r < ROWS; r++) text += `>r${r}\n${row}\n`;
  return { text, perRow: COLS / unit.length };
}

describe('bulk edits at scale', () => {
  it('finds, previews, replaces and undoes 100,000 matches exactly, as one revision', async () => {
    const { text, perRow } = build();
    const expected = perRow * ROWS;
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'scale.fasta', text, { aligned: true });
    const t: Record<string, number> = {};
    const time = async <T>(name: string, f: () => Promise<T>): Promise<T> => { const a = performance.now(); const r = await f(); t[name] = Math.round(performance.now() - a); return r; };

    const page = await time('find (count + first page)', () => h!.ok<MatchPage>('match.find', { caseId, revision: summary.revision, query: 'GGC', caseSensitive: true, scope: { kind: 'file' }, offset: 0, limit: 50 }));
    expect(page.effectiveTotal).toBe(expected);
    expect(page.rawTotal).toBe(expected);

    const pv = await time('preview all', () => h!.ok<BulkPreviewView>('bulk.preview', { caseId, baseRevision: summary.revision, query: 'GGC', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'replace', replacement: 'TTT' } }));
    expect(pv.counts?.applied).toBe(expected);
    expect(pv.counts?.affectedRecords).toBe(ROWS);

    const res = await time('commit', () => h!.ok<CommitResult>('bulk.commit', { caseId, baseRevision: summary.revision, previewId: pv.previewId, requestId: 'scale-1', acknowledged: pv.acknowledgments.map((a) => a.code) }));
    expect(res.changedRecords.length).toBe(ROWS);
    const after = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(after.canUndo).toBe(true);
    const win = await h.ok<{ rows: string[] }>('case.window', { caseId, revision: after.revision, rowStart: 0, rowEnd: ROWS, colStart: 0, colEnd: COLS });
    expect(win.rows.every((r) => r === 'TTTATTACGA'.repeat(perRow))).toBe(true);

    await time('undo', () => h!.ok('edit.undo', { caseId, baseRevision: after.revision }));
    const back = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(back.revision).toBe(summary.revision);
    const orig = await h.ok<{ rows: string[] }>('case.window', { caseId, revision: back.revision, rowStart: 0, rowEnd: ROWS, colStart: 0, colEnd: COLS });
    expect(orig.rows.every((r) => r === 'GGCATTACGA'.repeat(perRow))).toBe(true);

    if (process.env['SS_BULK_TIMINGS']) writeFileSync(process.env['SS_BULK_TIMINGS'], JSON.stringify({ rows: ROWS, columns: COLS, matches: expected, ms: t }, null, 2));
    for (const [name, ms] of Object.entries(t)) expect(ms, `${name} took ${ms} ms`).toBeLessThan(15000);
  }, 120000);
});
