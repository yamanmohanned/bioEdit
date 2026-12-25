import { expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, it } from 'vitest';
import type { Session } from '../launch.js';
import { cleanup, fixture, invoke, launch, makeWork, openAligned, parseFastaForTest, writeText } from '../launch.js';
import { record, stats, workingSetMiB } from './measure.js';

const CASE = fixture('synthetic-24x600.fasta');
const truth = parseFastaForTest(CASE);
const work = makeWork('sstudio-bench-');
const profile = join(work, 'p');
const source = writeText(join(work, 'in', 'cycle.fasta'), CASE);
const digest = createHash('sha256').update(readFileSync(source)).digest('hex');
let s: Session | undefined;
afterAll(async () => { await s?.close(); cleanup(work); });

type Edit = { kind: 'overwrite'; recordId: string; start: number; text: string } | { kind: 'insertSymbols'; recordId: string; at: number; text: string; strategy: 'add-columns' };

async function commit(caseId: string, base: string, operation: Edit, id: string): Promise<void> {
  const p = await invoke<{ previewId: string }>(s!, 'edit.preview', { caseId, baseRevision: base, operation });
  await invoke(s!, 'edit.commit', { caseId, baseRevision: base, requestId: id, previewId: p.previewId });
}
const mainRss = () => s!.app.evaluate(() => Math.round(process.memoryUsage().rss / 1048576));

describe('20 edit, close, reopen cycles', () => {
  it('after every reopen the content, history, bookmark mapping and source digest are exactly what an independent model says', async () => {
    const model = truth.rows.map((r) => r);
    let inserts = 0;
    let caseId = '';
    let ids: string[] = [];
    const reopen: number[] = [];
    const series: { cycle: number; totalWorkingSetMiB: number; mainRssMiB: number; reopenMs: number }[] = [];

    for (let cycle = 0; cycle <= 20; cycle++) {
      const t0 = performance.now();
      s = await launch({ profile, work });
      if (cycle === 0) {
        await openAligned(s, source);
      } else {
        await s.page.getByTestId('recent-list').getByRole('button').first().click();
        await s.page.getByTestId('sequence-grid').waitFor();
      }
      const reopenMs = performance.now() - t0;
      const list = await invoke<{ caseId: string }[]>(s, 'cases.list');
      expect(list).toHaveLength(1);
      caseId = list[0]!.caseId;
      const sum = await invoke<{ revision: string; revisionNumber: number; records: { id: string }[]; source: { digest: string; verified: boolean }; width: number }>(s, 'cases.open', { caseId });
      ids = sum.records.map((r) => r.id);

      // verify against the model
      expect(sum.revisionNumber).toBe(cycle);
      expect(sum.source.digest).toBe(digest);
      expect(sum.source.verified).toBe(true);
      const rows = (await invoke<{ rows: string[] }>(s, 'case.window', { caseId, revision: sum.revision, rowStart: 0, rowEnd: 24, colStart: 0, colEnd: sum.width })).rows;
      expect(rows).toEqual(model);
      const hist = await invoke<unknown[]>(s, 'history.list', { caseId });
      expect(hist).toHaveLength(cycle + 1);
      if (cycle >= 1) {
        const marks = await invoke<{ status: string; column: number; note: string }[]>(s, 'bookmarks.list', { caseId });
        expect(marks).toHaveLength(1);
        expect(marks[0]!.status).toBe('ok');
        expect(marks[0]!.column).toBe(100 + 2 * inserts);
        expect(marks[0]!.note).toBe('kept across restarts');
      }
      reopen.push(reopenMs);
      series.push({ cycle, totalWorkingSetMiB: await workingSetMiB(s), mainRssMiB: await mainRss(), reopenMs: Math.round(reopenMs) });
      if (cycle === 20) break;

      // one edit per cycle: odd cycles overwrite one symbol, even cycles insert two symbols and keep the rectangle
      const k = cycle + 1;
      if (k === 1) await invoke(s, 'bookmarks.add', { caseId, revision: sum.revision, recordId: ids[0], column: 100, note: 'kept across restarts' });
      const row = (k * 5) % 24;
      if (k % 2 === 1) {
        const col = 200 + k;
        const cur = model[row]![col]!;
        const text = cur === 'A' ? 'G' : 'A';
        if (cur === '-') throw new Error('fixture has a gap where the edit was planned');
        await commit(caseId, sum.revision, { kind: 'overwrite', recordId: ids[row]!, start: col, text }, `cy-${k}`);
        model[row] = model[row]!.slice(0, col) + text + model[row]!.slice(col + 1);
      } else {
        const at = 10 + k;
        await commit(caseId, sum.revision, { kind: 'insertSymbols', recordId: ids[row]!, at, text: 'AC', strategy: 'add-columns' }, `cy-${k}`);
        for (let r = 0; r < model.length; r++) model[r] = model[r]!.slice(0, at) + (r === row ? 'AC' : '--') + model[r]!.slice(at);
        inserts++;
      }
      await s.close(); // the shell flushes and closes the store on quit
      s = undefined;
    }

    const ws = series.map((x) => x.totalWorkingSetMiB);
    record('cycles-20', {
      cycles: 20, verifiedEachCycle: ['content equals independent model', 'revision number', 'history length', 'bookmark column', 'source digest and verification'],
      reopenMs: { ...stats(reopen.slice(1)) }, series,
      workingSetFirstLastMiB: [ws[0], ws[ws.length - 1]],
      note: 'Each cycle is a new process, so growth inside one process is measured separately (session-memory).',
    });
  });

  it('memory inside one session over 800 commits and undos', async () => {
    s = await launch({ profile, work, extraArgs: ['--js-flags=--expose-gc'] });
    await s.page.getByTestId('recent-list').getByRole('button').first().click();
    await s.page.getByTestId('sequence-grid').waitFor();
    const caseId = (await invoke<{ caseId: string }[]>(s, 'cases.list'))[0]!.caseId;
    const cdp = await s.page.context().newCDPSession(s.page);
    // heap in use after a forced collection: separates memory that is still referenced from memory not yet collected
    const live = async () => {
      await cdp.send('HeapProfiler.collectGarbage');
      const r = (await cdp.send('Runtime.getHeapUsage')) as { usedSize: number };
      const main = await s!.app.evaluate(() => { const g = globalThis as unknown as { gc?: () => void }; g.gc?.(); return Math.round(process.memoryUsage().heapUsed / 1048576 * 10) / 10; });
      return { rendererHeapAfterGcMiB: Math.round(r.usedSize / 1048576 * 10) / 10, mainHeapAfterGcMiB: main };
    };
    const samples: Record<string, number>[] = [];
    samples.push({ ops: 0, totalWorkingSetMiB: await workingSetMiB(s), mainRssMiB: await mainRss(), ...(await live()) });
    for (let i = 1; i <= 400; i++) {
      const sum = await invoke<{ revision: string; records: { id: string }[] }>(s, 'cases.open', { caseId });
      const row = i % 24;
      const p = await invoke<{ previewId: string }>(s, 'edit.preview', { caseId, baseRevision: sum.revision, operation: { kind: 'overwrite', recordId: sum.records[row]!.id, start: 300 + (i % 50), text: i % 2 ? 'A' : 'G' } }).catch(() => null);
      if (p) await invoke(s, 'edit.commit', { caseId, baseRevision: sum.revision, requestId: `sm-${i}`, previewId: p.previewId }).catch(() => undefined);
      const now = await invoke<{ revision: string }>(s, 'cases.open', { caseId });
      await invoke(s, 'edit.undo', { caseId, baseRevision: now.revision }).catch(() => undefined);
      if (i % 50 === 0) samples.push({ ops: i * 2, totalWorkingSetMiB: await workingSetMiB(s), mainRssMiB: await mainRss(), ...(await live()) });
    }
    record('session-memory', { operations: 800, samples, note: 'Working set summed over all processes; sampled, not a peak. Growth is reported, not judged; see docs/benchmarks.md.' });
  });
});
