/**
 * Files named on the command line reach the editor as ordinary grants: the page asks for them once, they are removed
 * when taken, and a name that is not a readable file is skipped instead of failing the start.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ImportPreview, LaunchFiles } from '@seqstudio/contracts';
import { A01_TEXT, importText, startHarness, writeFixture, type Harness } from './harness.js';
import { arabicWord } from '@seqstudio/test-support';

let h: Harness | null = null;
afterEach(async () => { await h?.close(); h = null; });

describe('files the program was started with', () => {
  it('are granted once, open through the normal preview, and are not offered twice', async () => {
    h = await startHarness();
    const dir = join(h.work, `${arabicWord(2)} ${arabicWord(3)} with spaces`);
    mkdirSync(dir, { recursive: true });
    const path = writeFixture(dir, `${arabicWord(0)} 1.fasta`, A01_TEXT);
    expect(h.studio.facade.grants.queueLaunchPaths([path])).toBe(1);
    const first = await h.ok<LaunchFiles>('files.takeLaunch');
    expect(first.grants).toHaveLength(1);
    expect(first.grants[0]!.name).toBe(`${arabicWord(0)} 1.fasta`);
    const p = await h.ok<ImportPreview>('import.preview', { grantId: first.grants[0]!.grantId });
    expect(p.canOpen).toBe(true);
    const second = await h.ok<LaunchFiles>('files.takeLaunch');
    expect(second.grants).toEqual([]);
  });

  it('skips a name that is not a readable file and keeps the others', async () => {
    h = await startHarness();
    const good = writeFixture(h.work, 'good.fasta', A01_TEXT);
    expect(h.studio.facade.grants.queueLaunchPaths([join(h.work, 'missing.fasta'), good])).toBe(1);
    const r = await h.ok<LaunchFiles>('files.takeLaunch');
    expect(r.grants.map((g) => g.name)).toEqual(['good.fasta']);
  });

  it('cannot be used to ask for a path: extra request fields are dropped', async () => {
    h = await startHarness();
    const r = await h.ok<LaunchFiles>('files.takeLaunch', { path: '/etc/passwd' });
    expect(r.grants).toEqual([]);
  });
});

describe('an unfinished edit is stored beside the view, never as a revision', () => {
  const view = { recordId: null as string | null, column: 1, scrollRow: 0, scrollColumn: 0, zoom: 1, pinnedRecordIds: [] as string[] };
  const draft = { mode: 'overwrite', text: 'GT', strategy: '', count: 1, header: 'row-a', delta: 1 };

  it('survives a restart and leaves the history alone', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'a.fasta', A01_TEXT);
    await h.ok('view.save', { caseId, view: { ...view, recordId: summary.records[0]!.id, draft } });
    await h.restart();
    const again = await h.ok<{ view: { draft: unknown } | null; revision: string }>('cases.open', { caseId });
    expect(again.view?.draft).toEqual(draft);
    expect(again.revision).toBe(summary.revision);
    expect(await h.ok<unknown[]>('history.list', { caseId })).toHaveLength(1);
  });

  it('an invalid draft is dropped and the rest of the view is still saved', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'b.fasta', A01_TEXT);
    const r = await h.call('view.save', { caseId, view: { ...view, column: 3, recordId: summary.records[0]!.id, draft: { ...draft, mode: 'launch-missiles', text: 5 } } });
    expect(r.ok).toBe(true);
    const again = await h.ok<{ view: { column: number; draft?: unknown } | null }>('cases.open', { caseId });
    expect(again.view?.column).toBe(3);
    expect(again.view?.draft ?? null).toBeNull();
  });
});
