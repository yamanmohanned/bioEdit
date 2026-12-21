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

/**
 * One queued key press. For a symbol, `key` is what was typed; the symbol it stands for is decided when the job runs, over the
 * symbol that is there by then. The other kinds carry the place they were pressed at.
 */
type Job =
  | { kind: 'symbol'; recordId: string; col: number; key: string }
  | { kind: 'gap'; recordId: string; col: number }
  | { kind: 'slide'; recordId: string; col: number; colEnd: number; delta: number }
  | { kind: 'delete'; recordId: string; col: number; colEnd: number };
const queues = new Map<string, { jobs: Job[]; running: boolean }>();
const idleWaiters = new Map<string, Array<() => void>>();

/**
 * Resolves once every Quick edit of this case that was typed so far has been written or handed over (its preview is on screen).
 * A key that decides the outcome of such an edit (Enter, Escape, Delete, Space, ...) waits for this, so it is read against the
 * state the person was looking at when they pressed it and is never lost or misread as the start of a different edit. The wait
 * is bounded: after `limitMs` the key is released anyway, so a stuck request can never swallow the keyboard.
 */
export function quickSettled(caseId: string, limitMs = 10_000): Promise<void> {
  if (isIdle(caseId)) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const list = idleWaiters.get(caseId) ?? idleWaiters.set(caseId, []).get(caseId)!;
    const done = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => { const l = idleWaiters.get(caseId); if (l) { const i = l.indexOf(done); if (i >= 0) l.splice(i, 1); } resolve(); }, limitMs);
    list.push(done);
  });
}

function isIdle(caseId: string): boolean {
  const s = store.state.sessions[caseId];
  if (!s) return true;
  const q = queues.get(caseId);
  return s.quickBusy === 0 && !(q && (q.running || q.jobs.length > 0));
}

function releaseIdle(caseId: string): void {
  if (!isIdle(caseId)) return;
  const list = idleWaiters.get(caseId);
  if (!list || list.length === 0) return;
  idleWaiters.delete(caseId);
  for (const w of list) w();
}

/** True when the key was taken by Quick edit; false leaves it to the normal editing keys. */
export function quickKey(caseId: string, key: string): boolean {
  const s = store.state.sessions[caseId];
  if (!s || s.mode !== 'quick' || s.draft || !s.sel || s.sel.col !== s.sel.colEnd || isBlock(s)) return false;
  if (!/^[A-Za-z*-]$/.test(key)) return false;
  const row = s.summary.records.findIndex((r) => r.id === s.sel!.recordId);
  if (row < 0) return false;
  const job: Job = { kind: 'symbol', recordId: s.sel.recordId, col: s.sel.col, key };
  enqueue(caseId, job);
  // Move on to the next cell now; the write for this one follows in order.
  const next = Math.min(s.summary.width - 1, s.sel.col + 1);
  if (next !== s.sel.col) {
    select(caseId, s.sel.recordId, next);
    requestScroll(caseId, 'reveal');
  }
  void pump(caseId);
  return true;
}

function enqueue(caseId: string, job: Job): void {
  const s = store.state.sessions[caseId];
  if (!s) return;
  const q = queues.get(caseId) ?? queues.set(caseId, { jobs: [], running: false }).get(caseId)!;
  q.jobs.push(job);
  store.patchSession(caseId, { quickBusy: s.quickBusy + 1 });
}

/**
 * Space in Quick edit: put one gap before the selected symbol. When gap space follows in the row it is used and the width
 * stays, so the gap is written at once. Without gap space the alignment would need a new column in every row, which is shown
 * and confirmed first. The selection stays on the symbol it was on, which has moved one column to the right.
 */
export function quickGap(caseId: string): boolean {
  const s = store.state.sessions[caseId];
  if (!s || s.mode !== 'quick' || s.draft || !s.sel || s.sel.col !== s.sel.colEnd || isBlock(s)) return false;
  if (!s.summary.aligned) {
    store.toast('info', 'Gaps exist only in aligned cases.', 'Open the sequences as an alignment, or align them first.');
    return true;
  }
  enqueue(caseId, { kind: 'gap', recordId: s.sel.recordId, col: s.sel.col });
  const next = Math.min(s.summary.width - 1, s.sel.col + 1);
  if (next !== s.sel.col) select(caseId, s.sel.recordId, next);
  void pump(caseId);
  return true;
}

/**
 * Slide the selected symbols one column (or `delta` columns) through gap space. The sequences do not change; only the gaps
 * around them do. In Quick edit it is written at once; in Navigate it is shown first and confirmed with Enter.
 */
export function slideSelection(caseId: string, delta: number): boolean {
  const s = store.state.sessions[caseId];
  if (!s || s.draft || !s.sel || isBlock(s)) return false;
  if (s.mode === 'review') {
    store.toast('info', 'Review mode does not edit.', 'Switch to Navigate or Quick edit to slide symbols (Ctrl+Alt+E).');
    return true;
  }
  const { recordId, col, colEnd } = s.sel;
  if (s.mode === 'quick') {
    enqueue(caseId, { kind: 'slide', recordId, col, colEnd, delta });
    // The selection follows the symbols so a held key keeps sliding them. A refused slide puts it back on the block.
    const width = s.summary.width;
    if (col + delta >= 0 && colEnd + delta < width) store.patchSession(caseId, { sel: rangeSelection(recordId, col + delta, colEnd + delta) });
    requestScroll(caseId, 'reveal');
    void pump(caseId);
    return true;
  }
  const draft = slideDraft(recordId, col, colEnd, delta);
  void stage(caseId, draft);
  return true;
}

/** Delete in Quick edit: the selected symbols are removed after one look at the effect. Enter applies it, Escape drops it. */
export function quickDelete(caseId: string): boolean {
  const s = store.state.sessions[caseId];
  if (!s || s.mode !== 'quick' || s.draft || !s.sel || isBlock(s)) return false;
  enqueue(caseId, { kind: 'delete', recordId: s.sel.recordId, col: s.sel.col, colEnd: s.sel.colEnd });
  void pump(caseId);
  return true;
}

function slideDraft(recordId: string, col: number, colEnd: number, delta: number): Draft {
  return { mode: 'slide', target: { recordId, col, colEnd }, text: '', strategy: '', count: 1, delta, header: '' };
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
    releaseIdle(caseId);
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
  switch (job.kind) {
    case 'symbol': {
      const here = await symbolAt(caseId, job.recordId, job.col);
      if (here === undefined) return false;
      return attempt(caseId, { mode: 'overwrite', target: { recordId: job.recordId, col: job.col, colEnd: job.col }, text: symbolFor(job.key, here), strategy: '', count: 1, delta: 1, header: '' }, 'apply');
    }
    case 'gap': {
      const draft: Draft = { mode: 'gaps', target: { recordId: job.recordId, col: job.col, colEnd: job.col }, text: '', strategy: 'consume-gaps', count: 1, delta: 1, header: '' };
      const r = await attempt(caseId, draft, 'apply', 'NO_GAP_SPACE');
      if (r !== 'no-gap-space') return r;
      // No gap space to its right: offer the new column instead, with its effect on every row.
      store.toast('info', 'No gap space follows in this row, so a gap would add a column to every row.', 'Press Enter to add it or Escape to cancel.');
      return attempt(caseId, { ...draft, strategy: 'add-columns' }, 'stage');
    }
    case 'slide':
      return attempt(caseId, slideDraft(job.recordId, job.col, job.colEnd, job.delta), 'apply');
    case 'delete':
      return attempt(caseId, { mode: 'delete', target: { recordId: job.recordId, col: job.col, colEnd: job.colEnd }, text: '', strategy: s.summary.aligned ? 'leave-gaps' : '', count: 1, delta: 1, header: '' }, 'stage');
  }
}

async function stage(caseId: string, draft: Draft): Promise<boolean> {
  return attempt(caseId, draft, 'stage');
}

/**
 * Check an edit on the server. 'apply' writes it when nothing in the check needs a decision and otherwise hands it over;
 * 'stage' always hands it over, with its preview, so one Enter confirms it. `softCode` names a refusal that the caller deals
 * with itself: it is then returned as 'no-gap-space' and nothing is shown.
 */
async function attempt(caseId: string, draft: Draft, how: 'apply' | 'stage'): Promise<boolean>;
async function attempt(caseId: string, draft: Draft, how: 'apply' | 'stage', softCode: 'NO_GAP_SPACE'): Promise<boolean | 'no-gap-space'>;
async function attempt(caseId: string, draft: Draft, how: 'apply' | 'stage', softCode?: 'NO_GAP_SPACE'): Promise<boolean | 'no-gap-space'> {
  const s = store.state.sessions[caseId];
  if (!s) return false;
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
    if (softCode && err.code === softCode) return 'no-gap-space';
    // A refused edit (a locked range, a gap, a symbol that is not allowed) is explained and left as an unfinished edit.
    hand(caseId, draft, null, err);
    return false;
  }
  const decision = how === 'apply' ? quickDecision(preview) : { apply: false as const, reason: '' };
  if (!decision.apply) {
    hand(caseId, draft, preview, null);
    if (how === 'apply') store.toast('info', `Needs your confirmation: ${decision.reason}`, 'Press Enter to apply it or Escape to cancel.');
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
  store.patchSession(caseId, { draft, preview, error, sel: rangeSelection(t.recordId, t.col, t.colEnd) });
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
    releaseIdle(caseId);
  }
}
