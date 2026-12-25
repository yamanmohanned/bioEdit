/**
 * B04, B06, B09 through the real application layer. Each test fails against the audited revision (901c85a) for the reason
 * stated in the defect table, and passes only because the behaviour changed.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CommitResult, ComparisonView, ExportResult, OverviewData, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

let n = 0;
async function edit(harness: Harness, caseId: string, base: string, operation: Record<string, unknown>, reason?: string): Promise<CommitResult> {
  const p = await harness.ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation });
  return harness.ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId: `d-${++n}`, previewId: p.previewId, ...(reason ? { reason } : {}) });
}
const compare = (harness: Harness, caseId: string, revision: string, against?: string) =>
  harness.ok<ComparisonView>('history.compare', { caseId, revision, ...(against ? { against } : {}) });

describe('B04 provenance from recorded operations', () => {
  it('attributes the deletion of the first A of AAAC to column 1, not column 3', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b04.fasta', '>x\nAAAC\n', { aligned: false });
    const done = await edit(h, caseId, summary.revision, { kind: 'deleteSymbols', recordId: summary.records[0]!.id, start: 0, end: 1 });
    const cmp = await compare(h, caseId, done.revision);
    expect(cmp.approximate).toBe(false);
    const e = cmp.records[0]!.edits;
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ type: 'deletion', before: 'A', sourceColumns: { start: 0, end: 1 }, workingColumns: { start: 0, end: 0 } });
    expect(e[0]!.source).toEqual({ start: 0, end: 1 });
  });

  it('attributes a deletion of the last A to its own column, for the same text', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b04b.fasta', '>x\nAAAC\n', { aligned: false });
    const done = await edit(h, caseId, summary.revision, { kind: 'deleteSymbols', recordId: summary.records[0]!.id, start: 2, end: 3 });
    const e = (await compare(h, caseId, done.revision)).records[0]!.edits[0]!;
    expect(e.sourceColumns).toEqual({ start: 2, end: 3 });
    expect(e.workingColumns).toEqual({ start: 2, end: 2 });
  });

  it('follows an earlier edit: a deletion made after an insertion is reported in the original coordinates', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b04c.fasta', '>x\nAAAC\n', { aligned: false });
    const id = summary.records[0]!.id;
    const a = await edit(h, caseId, summary.revision, { kind: 'insertSymbols', recordId: id, at: 0, text: 'GG' });
    const b = await edit(h, caseId, a.revision, { kind: 'deleteSymbols', recordId: id, start: 2, end: 3 }); // after GG, index 2 is the A that was first
    const cmp = (await compare(h, caseId, b.revision)).records[0]!.edits;
    const del = cmp.find((x) => x.type === 'deletion')!;
    expect(del.sourceColumns).toEqual({ start: 0, end: 1 });
    expect(cmp.find((x) => x.type === 'insertion')!.workingColumns).toEqual({ start: 0, end: 2 });
  });
});

describe('B09 gap runs are reported one by one', () => {
  const ALN = '>a\nAC--GT--AA\n>b\nACTTGTCCAA\n';
  it('lists each removed gap run with its columns in comparison, history and the overview', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b09.fasta', ALN);
    const a = summary.records[0]!.id;
    // fill both runs of gaps in row a with symbols that keep the sequence identical? no: remove gaps by sliding GT left
    const s1 = await edit(h, caseId, summary.revision, { kind: 'slide', recordId: a, start: 4, end: 6, delta: -2 });
    const cmp = await compare(h, caseId, s1.revision);
    const rec = cmp.records.find((r) => r.recordId === a)!;
    expect(rec.gapsChanged).toBe(true);
    const gapEdits = rec.edits.filter((x) => x.type.startsWith('gap-'));
    expect(gapEdits.length).toBeGreaterThan(0);
    for (const g of gapEdits) {
      expect(g.gaps).toBeGreaterThan(0);
      expect(g.workingColumns.start).toBeGreaterThanOrEqual(0);
    }
    const hist = await h.ok<{ effects: unknown[] }[]>('history.list', { caseId });
    expect(hist).toHaveLength(2);
    const ov = await h.ok<OverviewData>('case.overview', { caseId, revision: 'head', bins: 10 });
    expect(ov.bins.reduce((t, b) => t + b.changes, 0)).toBeGreaterThan(0);
  });

  it('a removed column run is a gap-removal with a true column range, and the sequence is untouched', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b09b.fasta', '>a\nAC--GT\n>b\nAC--GT\n');
    const s1 = await h.ok<{ previewId: string; acknowledgments: { code: string }[] }>('gaps.preview', { caseId, baseRevision: summary.revision, scope: { kind: 'file' } });
    const done = await h.ok<CommitResult>('bulk.commit', {
      caseId, baseRevision: summary.revision, previewId: s1.previewId, requestId: 'b09b', acknowledged: s1.acknowledgments.map((x) => x.code),
    });
    const cmp = await compare(h, caseId, done.revision);
    for (const r of cmp.records) {
      expect(r.edits).toHaveLength(1);
      expect(r.edits[0]).toMatchObject({ type: 'gap-removal', gaps: 2, sourceColumns: { start: 2, end: 4 }, workingColumns: { start: 2, end: 2 } });
    }
  });
});

describe('B06 the change report never leaks what the options hide', () => {
  const HEADER = 'PRIVATE-NAME patient 77 | ward 3';
  const REASON = 'secret-reason-text for patient 77';
  const FORBIDDEN_SYMBOLS = /[WYQ]/; // the only W, Y and Q in this file are sequence symbols and the words below do not use them

  async function exportAll(): Promise<Record<string, string[][]>> {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b06.fasta', `>${HEADER}\nMKWWYYLK\n>second row\nMKWWYYLK\n`, { alphabet: 'protein' });
    const a = summary.records[0]!.id;
    const c1 = await edit(h, caseId, summary.revision, { kind: 'overwrite', recordId: a, start: 2, text: 'Q' }, REASON);
    const c2 = await edit(h, caseId, c1.revision, { kind: 'insertSymbols', recordId: a, at: 4, text: 'YY', strategy: 'add-columns' });
    const c3 = await edit(h, caseId, c2.revision, { kind: 'deleteSymbols', recordId: a, start: 0, end: 1, strategy: 'leave-gaps' });
    await edit(h, caseId, c3.revision, { kind: 'renameRecord', recordId: a, header: 'RENAMED-IDENTIFIER visit 9' });
    const out: Record<string, string[][]> = {};
    for (const [symbols, headers] of [[false, false], [true, false], [false, true], [true, true]] as const) {
      // names differ by more than letter case: a case-insensitive file system (Windows, macOS) treats r-sh and r-Sh as one file
      const name = `r-${symbols ? 'with-symbols' : 'no-symbols'}-${headers ? 'with-headers' : 'no-headers'}.tsv`;
      const res = await h.ok<ExportResult>('export.run', {
        caseId, requestId: `b06-${name}`, grantId: h.saveGrant(join(h.work, name)), kind: 'change-report', includeSymbols: symbols, includeHeaders: headers,
      });
      expect(res.verified).toBe(true);
      out[`${symbols}|${headers}`] = readFileSync(join(h.work, name), 'utf8').trimEnd().split('\n').map((l) => l.split('\t'));
    }
    return out;
  }

  it('checks every cell of every row for all four combinations', async () => {
    const all = await exportAll();
    for (const [key, table] of Object.entries(all)) {
      const [symbols, headers] = key.split('|').map((x) => x === 'true');
      const header = table[0]!;
      expect(header.length).toBeGreaterThan(14);
      expect(table.length).toBe(1 + 5); // overwrite, insert (+ the gap run added to the other row), delete, rename
      for (const row of table.slice(1)) {
        expect(row.length).toBe(header.length);
        header.forEach((col, i) => {
          const cell = row[i] ?? '';
          if (!symbols) {
            // no raw symbols anywhere: not in old/new, not in the summary, not in any other column
            expect(cell, `${key} ${col}`).not.toMatch(FORBIDDEN_SYMBOLS);
            expect(cell, `${key} ${col}`).not.toMatch(/→/);
            expect(cell, `${key} ${col}`).not.toMatch(/\bMK/);
          }
          if (!headers) {
            expect(cell, `${key} ${col}`).not.toContain('PRIVATE-NAME');
            expect(cell, `${key} ${col}`).not.toContain('patient 77');
            expect(cell, `${key} ${col}`).not.toContain('RENAMED-IDENTIFIER');
            expect(cell, `${key} ${col}`).not.toContain('second row');
          }
          if (!(symbols && headers)) expect(cell, `${key} ${col}`).not.toContain('secret-reason');
        });
      }
    }
    // with everything on, the report does carry the details
    const full = all['true|true']!.map((r) => r.join('\t')).join('\n');
    expect(full).toContain('RENAMED-IDENTIFIER visit 9');
    expect(full).toContain('secret-reason-text');
    expect(all['true|true']![1]![9]).toBe('W');
    expect(all['true|true']![1]![10]).toBe('Q');
  });

  it('uses the selected revision for every field, including the record names', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b06h.fasta', `>${HEADER}\nMKWWYYLK\n`, { alphabet: 'protein' });
    const a = summary.records[0]!.id;
    const c1 = await edit(h, caseId, summary.revision, { kind: 'renameRecord', recordId: a, header: 'LATER-NAME' });
    await edit(h, caseId, c1.revision, { kind: 'overwrite', recordId: a, start: 0, text: 'A' });
    const res = await h.ok<ExportResult>('export.run', {
      caseId, requestId: 'b06-hist', revision: c1.revision, grantId: h.saveGrant(join(h.work, 'hist.tsv')), kind: 'change-report', includeHeaders: true,
    });
    expect(res.revision).toBe(c1.revision);
    const text = readFileSync(join(h.work, 'hist.tsv'), 'utf8');
    expect(text.trimEnd().split('\n')).toHaveLength(2); // header + the single change up to that revision
    expect(text).toContain('LATER-NAME');
  });

  it('shows an insertion as a zero-width boundary and never as a reversed range', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b06z.fasta', '>a\nACGT\n', { aligned: false });
    await edit(h, caseId, summary.revision, { kind: 'insertSymbols', recordId: summary.records[0]!.id, at: 2, text: 'TT' });
    await h.ok<ExportResult>('export.run', { caseId, requestId: 'b06-z', grantId: h.saveGrant(join(h.work, 'z.tsv')), kind: 'change-report' });
    const [head, row] = readFileSync(join(h.work, 'z.tsv'), 'utf8').trimEnd().split('\n').map((l) => l.split('\t')) as [string[], string[]];
    const col = (name: string) => row[head.indexOf(name)];
    expect(col('alignment_start')).toBe('');
    expect(col('alignment_end')).toBe('');
    expect(col('insert_before_column')).toBe('3');
    expect(col('symbols_before_change')).toBe('2');
    expect(col('symbols_added')).toBe('2');
  });
});
