/**
 * Quick edit. A typed symbol is turned into the same scoped overwrite the unfinished-edit box would build, checked by the
 * application layer, and written at once only when `quickDecision` finds nothing that needs a decision. Otherwise the edit is
 * handed over, with its preview, to the normal confirmation. The selection moves ahead on the key press, so typing a run of
 * symbols along a row is fast; each symbol is its own revision and is written in order.
 */
import type { CommitResult, PreviewResult } from '@seqstudio/contracts';
import { api } from './api';
import { applyResult, errorOf, isBlock, operationFromDraft, ownWrite, rangeSelection, requestId, requestScroll, schedulePersist, select, store, type Draft } from './store';
import { quickDecision, symbolFor } from './quick-logic';

/** `key` is what was typed; the symbol it stands for is decided when the job runs, over the symbol that is there by then. */
interface Job { recordId: string; col: number; key: string }
const queues = new Map<string, { jobs: Job[]; running: boolean }>();

/** True when the key was taken by Quick edit; false leaves it to the normal editing keys. */
export function quickKey(caseId: string, key: string): boolean {
  const s = store.state.sessions[caseId];
  if (!s || s.mode !== 'quick' || s.draft || !s.sel || s.sel.col !== s.sel.colEnd || isBlock(s)) return false;
  if (!/^[A-Za-z*-]$/.test(key)) return false;
  const row = s.summary.records.findIndex((r) => r.id === s.sel!.recordId);
  if (row < 0) return false;
  const job: Job = { recordId: s.sel.recordId, col: s.sel.col, key };
  const q = queues.get(caseId) ?? queues.set(caseId, { jobs: [], running: false }).get(caseId)!;
  q.jobs.push(job);
  store.patchSession(caseId, { quickBusy: s.quickBusy + 1 });
  // Move on to the next cell now; the write for this one follows in order.
  const next = Math.min(s.summary.width - 1, s.sel.col + 1);
  if (next !== s.sel.col) {
    select(caseId, s.sel.recordId, next);
    requestScroll(caseId, 'reveal');
  }
  void pump(caseId);
  return true;
}

async function pump(caseId: string): Promise<void> {
  const q = queues.get(caseId);
  if (!q || q.running) return;
  q.running = true;
  try {
    while (q.jobs.length > 0) {
      const job = q.jobs.shift() as Job;
      const ok = await run(caseId, job);
      const s = store.state.sessions[caseId];
      if (s) store.patchSession(caseId, { quickBusy: Math.max(0, s.quickBusy - 1) });
      if (!ok) {
        // Stop at the first edit that needs the person, so later symbols never land on cells they were not typed for.
        const dropped = q.jobs.length;
        q.jobs.length = 0;
        const t = store.state.sessions[caseId];
        if (t) store.patchSession(caseId, { quickBusy: 0 });
        if (dropped > 0) store.toast('info', `${dropped} later ${dropped === 1 ? 'symbol was' : 'symbols were'} not applied.`, 'Decide this edit, then type them again.');
        break;
      }
    }
  } finally {
    q.running = false;
  }
}

/** The symbol now at a cell, read from the cache when it is loaded and from the core when it is not. Undefined when it cannot be read. */
async function symbolAt(caseId: string, recordId: string, col: number): Promise<string | null | undefined> {
  const s = store.state.sessions[caseId];
  if (!s) return undefined;
  const row = s.summary.records.findIndex((r) => r.id === recordId);
  if (row < 0 || col >= s.summary.width) return undefined;
  const cached = s.tiles.charAt(row, col);
  if (cached !== null) return cached;
  try {
    const w = await api<{ rows: string[] }>('case.window', { caseId, revision: s.summary.revision, rowStart: row, rowEnd: row + 1, colStart: col, colEnd: col + 1 });
    return w.rows[0]?.[0] ?? null;
  } catch (e) {
    const err = errorOf(e);
    store.toast('error', err.message, err.action);
    return undefined;
  }
}

async function run(caseId: string, job: Job): Promise<boolean> {
  const s = store.state.sessions[caseId];
  if (!s) return false;
  const here = await symbolAt(caseId, job.recordId, job.col);
  if (here === undefined) return false;
  const draft: Draft = { mode: 'overwrite', target: { recordId: job.recordId, col: job.col, colEnd: job.col }, text: symbolFor(job.key, here), strategy: '', count: 1, delta: 1, header: '' };
  const { op, error } = operationFromDraft({ draft, summary: s.summary });
  if (!op) {
    store.toast('error', error ?? 'That edit cannot be made.');
    return false;
  }
  let preview: PreviewResult;
  try {
    preview = await api<PreviewResult>('edit.preview', { caseId, baseRevision: s.summary.revision, operation: op });
  } catch (e) {
    const err = errorOf(e);
    // A refused edit (a locked range, a gap, a symbol that is not allowed) is explained and left as an unfinished edit.
    hand(caseId, draft, null, err);
    return false;
  }
  const decision = quickDecision(preview);
  if (!decision.apply) {
    hand(caseId, draft, preview, null);
    store.toast('info', `Needs your confirmation: ${decision.reason}`, 'Press Enter to apply it or Escape to cancel.');
    return false;
  }
  try {
    await ownWrite(caseId, async () => {
      const r = await api<CommitResult>('edit.commit', { caseId, requestId: requestId(), previewId: preview.previewId, baseRevision: s.summary.revision });
      await applyResult(caseId, r, false);
      store.patchSession(caseId, { changed: true });
    });
    return true;
  } catch (e) {
    const err = errorOf(e);
    store.patchSession(caseId, { error: err, status: err.code === 'STORAGE_FAILED' ? 'Save failed' : 'Not saved' });
    hand(caseId, draft, null, err);
    return false;
  }
}

function hand(caseId: string, draft: Draft, preview: PreviewResult | null, error: ReturnType<typeof errorOf> | null): void {
  const s = store.state.sessions[caseId];
  if (!s) return;
  const t = draft.target;
  store.patchSession(caseId, { draft, preview, error, sel: rangeSelection(t.recordId, t.col, t.col) });
  requestScroll(caseId, 'reveal');
  schedulePersist(caseId);
}

/**
 * Drag and drop of a record to another row. Only offered in Quick edit; the order of rows is the only thing that changes and
 * Undo puts the record back. A refused move is explained and nothing is written.
 */
export async function moveRowTo(caseId: string, recordId: string, toIndex: number): Promise<boolean> {
  const s = store.state.sessions[caseId];
  if (!s || s.mode !== 'quick') return false;
  const from = s.summary.records.findIndex((r) => r.id === recordId);
  const to = Math.max(0, Math.min(s.summary.records.length - 1, toIndex));
  if (from < 0 || from === to) return false;
  store.patchSession(caseId, { quickBusy: s.quickBusy + 1 });
  try {
    const preview = await api<PreviewResult>('edit.preview', { caseId, baseRevision: s.summary.revision, operation: { kind: 'moveRecord', recordId, toIndex: to } });
    const decision = quickDecision(preview);
    if (!decision.apply) {
      store.toast('info', `Not moved: ${decision.reason}`);
      return false;
    }
    await ownWrite(caseId, async () => {
      const r = await api<CommitResult>('edit.commit', { caseId, requestId: requestId(), previewId: preview.previewId, baseRevision: s.summary.revision });
      await applyResult(caseId, r, false);
      store.patchSession(caseId, { changed: true });
    });
    return true;
  } catch (e) {
    const err = errorOf(e);
    store.toast('error', err.message, err.action);
    return false;
  } finally {
    const t = store.state.sessions[caseId];
    if (t) store.patchSession(caseId, { quickBusy: Math.max(0, t.quickBusy - 1) });
  }
}
