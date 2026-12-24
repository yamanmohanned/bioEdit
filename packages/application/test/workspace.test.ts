/**
 * G4: the tabs of the last session. The saved session is checked against the cases that exist now; a case that is gone is left out and
 * named, a session that cannot be read is no session, another profile never sees it, and the view of a tab keeps the question of a search and the Review mode
 * and nothing else of either.
 */
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { IndexStore, ProfilePaths } from '@seqstudio/adapters';
import type { AppInfo, CaseSummary, WorkspaceView } from '@seqstudio/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { importText, startHarness, type Harness } from './harness.js';

const hs: Harness[] = [];
afterEach(async () => { for (const h of hs.splice(0)) await h.close().catch(() => undefined); });
const start = async (opts: Parameters<typeof startHarness>[0] = {}) => { const h = await startHarness(opts); hs.push(h); return h; };
const FASTA = (n: number) => `>a${n}\nACGTACGTAC\n>b${n}\nACGTACGTAA\n`;

describe('workspace: the tabs of the last session', () => {
  it('keeps the tabs in order, which are pinned, which is active and which side panel is open, over a restart', async () => {
    const h = await start();
    const a = await importText(h, 'a.fasta', FASTA(1), { aligned: true });
    const b = await importText(h, 'b.fasta', FASTA(2), { aligned: true });
    const c = await importText(h, 'c.fasta', FASTA(3), { aligned: true });
    expect((await h.ok<WorkspaceView>('workspace.load')).tabs).toEqual([]);
    await h.ok('workspace.save', { tabs: [c.caseId, a.caseId, b.caseId], pinned: [c.caseId], active: a.caseId, panel: 'search' });
    await h.restart();
    const w = await h.ok<WorkspaceView>('workspace.load');
    expect(w.tabs.map((t) => t.caseId)).toEqual([c.caseId, a.caseId, b.caseId]);
    expect(w).toMatchObject({ pinned: [c.caseId], active: a.caseId, panel: 'search', dropped: [] });
    expect(w.tabs[0]?.alias).toBeTruthy();
    await h.restart();
    expect(await h.ok<WorkspaceView>('workspace.load')).toEqual(w);
  });

  it('leaves out a case that is gone and names it, and chooses another tab when the active one is gone', async () => {
    const h = await start();
    const a = await importText(h, 'gone.fasta', FASTA(1), { aligned: true });
    const b = await importText(h, 'stays.fasta', FASTA(2), { aligned: true });
    await h.ok('workspace.save', { tabs: [a.caseId, b.caseId, 'no-such-case'], pinned: [a.caseId, b.caseId], active: a.caseId, panel: 'review' });
    await h.close();
    rmSync(join(new ProfilePaths(h.profile).casesDir, a.caseId), { recursive: true, force: true });
    await h.restart();
    const w = await h.ok<WorkspaceView>('workspace.load');
    expect(w.tabs.map((t) => t.caseId)).toEqual([b.caseId]);
    expect(w.active).toBe(b.caseId);
    expect(w.pinned).toEqual([b.caseId]);
    expect(w.dropped.map((d) => d.caseId).sort()).toEqual(['no-such-case', a.caseId].sort());
    expect(w.dropped.find((d) => d.caseId === a.caseId)?.reason).toContain('the case data was not found');
    // the case that stays still opens
    await h.ok('cases.open', { caseId: b.caseId });
  });

  it('treats a session that cannot be read as none, and does not touch the cases', async () => {
    const h = await start();
    const a = await importText(h, 'x.fasta', FASTA(1), { aligned: true });
    await h.close();
    const paths = new ProfilePaths(h.profile);
    for (const junk of ['{ not json', '[1,2,3]', '"text"', 'null', JSON.stringify({ tabs: 'x', pinned: 4, active: {}, panel: 'goto' }), JSON.stringify({ tabs: [a.caseId, 7, null], pinned: [9], active: 9, panel: 'goto' })]) {
      const idx = IndexStore.open(paths.indexDb, paths.backupsDir);
      idx.setPref('workspace.session', junk);
      idx.close();
      await h.restart();
      const w = await h.ok<WorkspaceView>('workspace.load');
      // a damaged value is never an error, and a value with some good parts keeps only those
      expect(w.panel, junk).toBeNull();
      expect(w.tabs.length, junk).toBeLessThanOrEqual(1);
      await h.close();
    }
    await h.restart();
    expect((await h.ok<CaseSummary>('cases.open', { caseId: a.caseId })).caseId).toBe(a.caseId);
  });

  it('is not shared with another profile, and no dialog panel is ever in it', async () => {
    const one = await start();
    const two = await start();
    const a = await importText(one, 'x.fasta', FASTA(1), { aligned: true });
    await one.ok('workspace.save', { tabs: [a.caseId], pinned: [], active: a.caseId, panel: null });
    expect((await two.ok<WorkspaceView>('workspace.load')).tabs).toEqual([]);
    expect(await one.call('workspace.save', { tabs: [a.caseId], pinned: [], active: a.caseId, panel: 'goto' })).toMatchObject({ ok: false });
    expect(await one.call('workspace.save', { tabs: Array.from({ length: 61 }, (_, i) => `c${i}`), pinned: [], active: null, panel: null })).toMatchObject({ ok: false });
  });

  it('says whether the program reopens the tabs: always in a production build, and in a test build unless it was told not to', async () => {
    const on = await start();
    expect((await on.ok<AppInfo>('app.info')).resumeOnStart).toBe(true);
    const off = await start({ extra: { build: { kind: 'test', resume: false, version: '0', runtime: { node: process.versions.node } } } });
    expect((await off.ok<AppInfo>('app.info')).resumeOnStart).toBe(false);
    const prod = await start({ extra: { build: { kind: 'production', resume: false, version: '0', runtime: { node: process.versions.node } } } });
    expect((await prod.ok<AppInfo>('app.info')).resumeOnStart).toBe(true);
  });
});

describe('view: what a tab keeps beside the selection', () => {
  const base = { recordId: null, column: null, scrollRow: 0, scrollColumn: 0, zoom: 1, pinnedRecordIds: [] };
  const question = { target: 'motif', query: 'GAATTC', replacement: '', caseSensitive: false, scope: 'file', scopeSelection: null, scopeRecords: [], action: 'replace', bothStrands: true, ambiguity: 'possible', current: 2 };

  it('keeps Review and the question of a search over a restart, and not Quick edit', async () => {
    const h = await start();
    const a = await importText(h, 'x.fasta', FASTA(1), { aligned: true });
    await h.ok('view.save', { caseId: a.caseId, view: { ...base, mode: 'review', search: question } });
    await h.restart();
    expect((await h.ok<CaseSummary>('cases.open', { caseId: a.caseId })).view).toMatchObject({ mode: 'review', search: question });
    // a mode the program never brings back is dropped instead of failing the save
    await h.ok('view.save', { caseId: a.caseId, view: { ...base, mode: 'quick', search: { ...question, target: 'nonsense' } } });
    const v = (await h.ok<CaseSummary>('cases.open', { caseId: a.caseId })).view;
    expect(v?.mode).toBeUndefined();
    expect(v?.search ?? null).toBeNull();
    expect(v).toMatchObject({ zoom: 1 });
  });

  it('a view saved before this change still opens, and no hit list or revision is in what is kept', async () => {
    const h = await start();
    const a = await importText(h, 'x.fasta', FASTA(1), { aligned: true });
    await h.ok('view.save', { caseId: a.caseId, view: base });
    const v = (await h.ok<CaseSummary>('cases.open', { caseId: a.caseId })).view;
    expect(v?.mode).toBeUndefined();
    await h.ok('view.save', { caseId: a.caseId, view: { ...base, search: { ...question, target: 'exact', hits: [1, 2], revision: 'r9' } } });
    const kept = (await h.ok<CaseSummary>('cases.open', { caseId: a.caseId })).view?.search as Record<string, unknown>;
    expect(Object.keys(kept).sort()).toEqual(['action', 'ambiguity', 'bothStrands', 'caseSensitive', 'current', 'query', 'replacement', 'scope', 'scopeRecords', 'scopeSelection', 'target']);
  });
});
