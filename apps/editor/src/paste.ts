/**
 * Paste with preview. The clipboard text is turned into rows of symbols (`parsePaste`) and staged as an unfinished edit at the
 * top-left cell of the selection; its effect is checked and shown at once, and one Enter writes it as one revision that Undo
 * takes back whole. Nothing is written by the paste itself, in any mode. Ctrl+V replaces the symbols under the pasted block;
 * Ctrl+Shift+V inserts the rows of the block into as many records, from the selected one on, before the selected column.
 */
import { requestPreview, rowViewOf, schedulePersist, selectionRows, store } from './store';
import { describeBlock, parsePaste } from './paste-logic';

/** Stage the pasted text. Returns true when the key press was taken (even when it was refused with an explanation). */
export function pasteText(caseId: string, raw: string, insert: boolean): boolean {
  const s = store.state.sessions[caseId];
  if (!s) return false;
  if (s.mode === 'review') {
    store.toast('info', 'Review mode does not edit.', 'Switch to Navigate or Quick edit to paste (Ctrl+Alt+E).');
    return true;
  }
  if (s.draft) {
    store.toast('info', 'An edit is unfinished, so nothing was pasted.', 'Press Enter to apply it or Escape to cancel it, then paste again.');
    return true;
  }
  const rows = s.sel ? selectionRows(s) : null;
  if (!s.sel || !rows) {
    store.toast('info', 'Select the cell where the pasted block should start.', 'Click a cell, then paste.');
    return true;
  }
  const parsed = parsePaste(raw);
  if (!parsed.ok) {
    store.toast('error', parsed.message, parsed.action);
    return true;
  }
  const top = s.summary.records[rows.first];
  if (!top) return true;
  if (parsed.rows.length > 1) {
    // The pasted rows go into the records that follow the first one in the case. A hidden record among them would be changed
    // without being seen, so the paste is refused until those rows are shown.
    const view = rowViewOf(s);
    const last = Math.min(s.summary.records.length, rows.first + parsed.rows.length);
    for (let r = rows.first; r < last; r++) {
      if (view.isShown(r)) continue;
      store.toast('info', `The ${parsed.rows.length} pasted rows would also be written into hidden records, so nothing was pasted.`, 'Show all rows (Ctrl+Alt+U), or paste one row at a time.');
      return true;
    }
  }
  const col = s.sel.col;
  const width = Math.max(...parsed.rows.map((r) => r.length));
  if (insert) {
    store.patchSession(caseId, {
      draft: parsed.rows.length > 1
        // Several rows are inserted into as many records, from the selected one on; each row uses its own gap space or the alignment gets columns.
        ? { mode: 'insertBlock', target: { recordId: top.id, col, colEnd: col, rows: parsed.rows.length }, text: parsed.rows.join('\n'), strategy: s.summary.aligned ? 'consume-gaps' : '', count: 1, delta: 1, header: '' }
        : { mode: 'insert', target: { recordId: top.id, col, colEnd: col }, text: parsed.rows[0] as string, strategy: s.summary.aligned ? 'consume-gaps' : '', count: 1, delta: 1, header: '' },
      preview: null, error: null,
    });
  } else {
    store.patchSession(caseId, {
      draft: { mode: 'paste', target: { recordId: top.id, col, colEnd: col + width - 1 }, text: parsed.rows.join('\n'), strategy: '', count: 1, delta: 1, header: '' },
      preview: null, error: null,
    });
  }
  const left = parsed.spacesRemoved > 0 ? ` ${parsed.spacesRemoved} ${parsed.spacesRemoved === 1 ? 'space was' : 'spaces were'} left out.` : '';
  store.toast('info', `Pasted ${describeBlock(parsed.rows)} to ${insert ? 'insert' : 'replace'}; check the effect and press Enter.${left}`);
  schedulePersist(caseId);
  void requestPreview(caseId);
  return true;
}
