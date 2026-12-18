/**
 * A02: bookmarks are revision-aware anchors. A bookmark's place in any revision is computed from the revision it was placed on,
 * so undo and redo bring it back and no stored position is rewritten. The randomized test tracks symbol identity in an
 * independent model (arrays of symbol ids per revision) and never reads the code under test to decide what is right.
 */
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import type { BookmarkView, CaseSummary, CommitResult, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

let rid = 0;
async function commit(harness: Harness, caseId: string, base: string, operation: Record<string, unknown>): Promise<CommitResult> {
  const p = await harness.ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation });
  return harness.ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId: `a02-${++rid}`, previewId: p.previewId });
}
const list = (harness: Harness, caseId: string) => harness.ok<BookmarkView[]>('bookmarks.list', { caseId });

describe('A02 sticky bookmark anchors', () => {
  it('a bookmark whose symbol is deleted returns when the deletion is undone, and is lost again on redo', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'a02.fasta', '>a\nACGTTTGACCA\n>b\nACGTTTGACCA\n');
    const a = summary.records[0]!.id;
    await h.ok('bookmarks.add', { caseId, revision: summary.revision, recordId: a, column: 6, note: 'the G' });
    const del = await commit(h, caseId, summary.revision, { kind: 'deleteSymbols', recordId: a, start: 6, end: 7, strategy: 'leave-gaps' });
    expect((await list(h, caseId))[0]).toMatchObject({ status: 'unresolved', sequence: null, note: 'the G' });
    const undone = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: del.revision });
    expect((await list(h, caseId))[0]).toMatchObject({ status: 'ok', column: 6, sequence: 7 });
    const redone = await h.ok<CommitResult>('edit.redo', { caseId, baseRevision: undone.revision });
    expect((await list(h, caseId))[0]).toMatchObject({ status: 'unresolved', sequence: null });
    // the lost state survives a restart and is not guessed back
    await h.restart();
    expect((await list(h, caseId))[0]).toMatchObject({ status: 'unresolved' });
    await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: redone.revision });
    expect((await list(h, caseId))[0]).toMatchObject({ status: 'ok', sequence: 7 });
  });

  it('restoring an older revision does not pretend the re-created symbol is the same one; relocating places it again', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'a02b.fasta', '>a\nACGTTTGACCA\n>b\nACGTTTGACCA\n');
    const a = summary.records[0]!.id;
    const bm = await h.ok<BookmarkView>('bookmarks.add', { caseId, revision: summary.revision, recordId: a, column: 6, note: 'n' });
    const del = await commit(h, caseId, summary.revision, { kind: 'deleteSymbols', recordId: a, start: 6, end: 7, strategy: 'leave-gaps' });
    const rest = await h.ok<CommitResult>('history.restore', { caseId, baseRevision: del.revision, requestId: 'a02-rest', toRevision: summary.revision });
    // same text as the start, but the symbol was removed in between, so identity cannot be shown
    expect((await list(h, caseId))[0]).toMatchObject({ status: 'unresolved' });
    const placed = await h.ok<BookmarkView>('bookmarks.relocate', { caseId, revision: rest.revision, bookmarkId: bm.bookmarkId, recordId: a, column: 6 });
    expect(placed).toMatchObject({ status: 'ok', column: 6, sequence: 7 });
    // after relocation it follows later edits and their undo normally
    const ins = await commit(h, caseId, rest.revision, { kind: 'insertSymbols', recordId: a, at: 0, text: 'TT', strategy: 'add-columns' });
    expect((await list(h, caseId))[0]).toMatchObject({ status: 'ok', column: 8, sequence: 9 });
    await h.ok('edit.undo', { caseId, baseRevision: ins.revision });
    expect((await list(h, caseId))[0]).toMatchObject({ status: 'ok', column: 6, sequence: 7 });
  });

  it('a same-length substitution keeps the place and says the content changed; undo clears that', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'a02c.fasta', '>a\nACGTTTGACCA\n>b\nACGTTTGACCA\n');
    const a = summary.records[0]!.id;
    await h.ok('bookmarks.add', { caseId, revision: summary.revision, recordId: a, column: 6, note: '' });
    const sub = await commit(h, caseId, summary.revision, { kind: 'overwrite', recordId: a, start: 6, text: 'C' });
    expect((await list(h, caseId))[0]).toMatchObject({ status: 'content-changed', sequence: 7 });
    await h.ok('edit.undo', { caseId, baseRevision: sub.revision });
    expect((await list(h, caseId))[0]).toMatchObject({ status: 'ok', sequence: 7 });
  });

  it('randomized edit, undo, redo sequences agree with an independent symbol-identity model', async () => {
    const seen = { lost: 0, back: 0, placed: 0 };
    for (const seed of [1, 7, 42, 2024, 99, 314, 5150, 8675]) {
      h = await startHarness();
      let s = seed;
      const rnd = (n: number) => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n); };
      const text = 'ACGTACGTACGTACGTACGT';
      const { caseId, summary } = await importText(h, `a02r-${seed}.fasta`, `>a\n${text}\n>b\n${text}\n`);
      const a = summary.records[0]!.id;
      let next = 0;
      const fresh = () => next++;
      // model: one array of symbol ids per revision on the path; index = position in the revision list
      let models: number[][] = [Array.from({ length: text.length }, fresh)];
      let at = 0; // index into models of the head revision
      let cur: CaseSummary = summary;
      const marks: { id: string; sym: number }[] = [];
      const bmId = new Map<string, number>();
      const colsOf = async () => {
        const w = await h!.ok<{ rows: string[] }>('case.window', { caseId, revision: cur.revision, rowStart: 0, rowEnd: 1, colStart: 0, colEnd: cur.width });
        return w.rows[0]!;
      };
      const wasLost = new Set<string>();
      const check = async (where: string) => {
        const got = await list(h!, caseId);
        for (const m of marks) {
          const b = got.find((x) => x.bookmarkId === m.id)!;
          const idx = (models[at] as number[]).indexOf(m.sym);
          if (idx < 0) { expect(b.status, `${where}: bookmark ${m.id} must be lost`).toBe('unresolved'); seen.lost++; wasLost.add(m.id); }
          else { seen.placed++; if (wasLost.delete(m.id)) seen.back++; expect(b.status, `${where}: bookmark ${m.id}`).not.toBe('unresolved'); expect(b.sequence, `${where}: position`).toBe(idx + 1); }
        }
      };
      for (let step = 0; step < 40; step++) {
        const row = await colsOf();
        const op = rnd(10);
        const model = models[at] as number[];
        if (op < 2 && marks.length < 5 && model.length > 0) {
          const k = rnd(model.length);
          let col = -1; let seen = -1;
          for (let c = 0; c < row.length; c++) if (row[c] !== '-') { seen++; if (seen === k) { col = c; break; } }
          const b = await h.ok<BookmarkView>('bookmarks.add', { caseId, revision: cur.revision, recordId: a, column: col, note: `m${marks.length}` });
          marks.push({ id: b.bookmarkId, sym: model[k] as number });
          bmId.set(b.bookmarkId, model[k] as number);
        } else if (op < 4 && model.length > 4) {
          const k = rnd(model.length); const n = 1 + rnd(Math.min(3, model.length - k)); if (n >= model.length) continue;
          const cols: number[] = []; let seen = -1;
          for (let c = 0; c < row.length; c++) if (row[c] !== '-') { seen++; if (seen >= k && seen < k + n) cols.push(c); }
          const r = await commit(h, caseId, cur.revision, { kind: 'deleteSymbols', recordId: a, start: cols[0], end: (cols.at(-1) as number) + 1, strategy: 'leave-gaps' });
          cur = await h.ok<CaseSummary>('cases.open', { caseId });
          expect(cur.revision).toBe(r.revision);
          const m2 = model.slice(); m2.splice(k, n);
          models = models.slice(0, at + 1); models.push(m2); at++;
        } else if (op < 5) {
          const k = rnd(model.length + 1); const txt = 'ACGT'.slice(0, 1 + rnd(3));
          let col = row.length; let seen = 0;
          for (let c = 0; c < row.length; c++) { if (seen === k && row[c] !== '-') { col = c; break; } if (row[c] !== '-') seen++; }
          if (seen === k && col === row.length) col = row.length;
          await commit(h, caseId, cur.revision, { kind: 'insertSymbols', recordId: a, at: col, text: txt, strategy: 'add-columns' });
          cur = await h.ok<CaseSummary>('cases.open', { caseId });
          const m2 = model.slice(); m2.splice(k, 0, ...Array.from({ length: txt.length }, fresh));
          models = models.slice(0, at + 1); models.push(m2); at++;
        } else if (op < 8 && at > 0) {
          await h.ok('edit.undo', { caseId, baseRevision: cur.revision });
          cur = await h.ok<CaseSummary>('cases.open', { caseId }); at--;
        } else if (op >= 8 && at < models.length - 1) {
          await h.ok('edit.redo', { caseId, baseRevision: cur.revision });
          cur = await h.ok<CaseSummary>('cases.open', { caseId }); at++;
        }
        await check(`seed ${seed} step ${step}`);
      }
      if (seed === 42) { await h.restart(); await check(`seed ${seed} after restart`); }
      await h.close(); h = undefined;
    }
    // the sequences really exercised loss and recovery
    expect(seen.lost).toBeGreaterThan(10);
    expect(seen.back).toBeGreaterThan(3);
    expect(seen.placed).toBeGreaterThan(50);
  }, 240_000);
});

/** A real storage error in the middle of a transaction: the head pointer is written after the revision row, and it is made to fail. */
function breakHeadWrites(profile: string, caseId: string, on: boolean): void {
  const db = new DatabaseSync(join(profile, 'cases', caseId, 'case.db'));
  try {
    db.exec('DROP TRIGGER IF EXISTS a02_no_head');
    if (on) db.exec("CREATE TRIGGER a02_no_head BEFORE UPDATE ON case_head BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
  } finally { db.close(); }
}
const revisionCount = (profile: string, caseId: string): number => {
  const db = new DatabaseSync(join(profile, 'cases', caseId, 'case.db'), { readOnly: true });
  try { return (db.prepare('SELECT COUNT(*) AS n FROM revision').get() as { n: number }).n; } finally { db.close(); }
};

describe('A02 a storage error inside a commit, undo or redo leaves nothing half done', () => {
  it('rolls back the revision row, memory, the request log and bookmarks, and the same request succeeds once storage works', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'a02f.fasta', '>a\nACGTTTGACCA\n>b\nACGTTTGACCA\n');
    const a = summary.records[0]!.id;
    await h.ok('bookmarks.add', { caseId, revision: summary.revision, recordId: a, column: 6, note: 'g' });
    const before = await h.ok<{ rows: string[] }>('case.window', { caseId, revision: summary.revision, rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 11 });
    const n0 = revisionCount(h.profile, caseId);

    const p = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'deleteSymbols', recordId: a, start: 6, end: 7, strategy: 'leave-gaps' } });
    breakHeadWrites(h.profile, caseId, true);
    const failed = await h.call('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'a02-f1', previewId: p.previewId });
    expect(failed).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(revisionCount(h.profile, caseId)).toBe(n0);
    let now = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(now.revision).toBe(summary.revision);
    expect((await h.ok<{ rows: string[] }>('case.window', { caseId, revision: now.revision, rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 11 })).rows).toEqual(before.rows);
    expect((await list(h, caseId))[0]).toMatchObject({ status: 'ok', sequence: 7 });

    breakHeadWrites(h.profile, caseId, false);
    const ok = await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'a02-f1', previewId: p.previewId });
    expect(ok.replayed).toBeFalsy(); // the failed attempt was not remembered as done
    expect((await list(h, caseId))[0]).toMatchObject({ status: 'unresolved' });

    // undo fails the same way: memory and storage stay on the edited revision, and the bookmark stays lost
    breakHeadWrites(h.profile, caseId, true);
    const u = await h.call('edit.undo', { caseId, baseRevision: ok.revision });
    expect(u).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    now = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(now.revision).toBe(ok.revision);
    expect((await list(h, caseId))[0]).toMatchObject({ status: 'unresolved' });
    breakHeadWrites(h.profile, caseId, false);
    await h.restart();
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).revision).toBe(ok.revision);
    const un = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: ok.revision });
    expect(un.revision).toBe(summary.revision);
    expect((await list(h, caseId))[0]).toMatchObject({ status: 'ok', sequence: 7 });
  });
});
