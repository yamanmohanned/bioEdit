/**
 * Paste with preview. The clipboard text is turned into rows of symbols (`parsePaste`) and staged as an unfinished edit at the
 * top-left cell of the selection; its effect is checked and shown at once, and one Enter writes it as one revision that Undo
 * takes back whole. Nothing is written by the paste itself, in any mode. Ctrl+V replaces the symbols under the pasted block;
 * Ctrl+Shift+V inserts the rows of the block into as many records, from the selected one on, before the selected column.
 */
import { requestPreview, rowViewOf, schedulePersist, selectionRows, store } from './store';
import { describeBlock, parseNames, parsePaste } from './paste-logic';

let namesArmedUntil = 0;
/** How long Ctrl+V keeps meaning "paste names" after the command, in milliseconds. */
const NAMES_ARMED_MS = 20_000;

/** Make the next Ctrl+V paste names instead of symbols. The clipboard cannot be read without a paste, so the command waits for one. */
export function armPasteNames(caseId: string): void {
  const s = store.state.sessions[caseId];
  if (!s) return;
  if (!s.sel) {
    store.toast('info', 'Select the first record that should get a name.', 'Click a cell of that record, then run Paste names.');
    return;
  }
  namesArmedUntil = Date.now() + NAMES_ARMED_MS;
  store.toast('info', 'Press Ctrl+V to paste the names onto the records from the selected one on.', 'One name per line, or FASTA text (its name lines are used). Escape cancels.');
}
export function disarmPasteNames(): void { namesArmedUntil = 0; }
export const pasteNamesArmed = (): boolean => Date.now() < namesArmedUntil;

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
  const unused = parsed.names ? ` The ${parsed.names.length} name${parsed.names.length === 1 ? '' : 's'} in the text ${parsed.names.length === 1 ? 'was' : 'were'} not applied (Paste names does that).` : '';
  const left = parsed.spacesRemoved > 0 ? ` ${parsed.spacesRemoved} ${parsed.spacesRemoved === 1 ? 'space was' : 'spaces were'} left out.` : '';
  store.toast('info', `Pasted ${describeBlock(parsed.rows)} to ${insert ? 'insert' : 'replace'}; check the effect and press Enter.${left}${unused}`);
  schedulePersist(caseId);
  void requestPreview(caseId);
  return true;
}

/**
 * Paste names: the clipboard's names (one per line, or the name lines of FASTA text) become the names of the records from the
 * selected one on, in the order of the case. Staged as an unfinished edit, shown first, written with one Enter as one revision.
 * No sequence is touched.
 */
export function pasteNames(caseId: string, raw: string): boolean {
  const s = store.state.sessions[caseId];
  if (!s) return false;
  if (s.mode === 'review') {
    store.toast('info', 'Review mode does not edit.', 'Switch to Navigate or Quick edit to paste names (Ctrl+Alt+E).');
    return true;
  }
  if (s.draft) {
    store.toast('info', 'An edit is unfinished, so no names were pasted.', 'Press Enter to apply it or Escape to cancel it, then paste again.');
    return true;
  }
  const rows = s.sel ? selectionRows(s) : null;
  if (!s.sel || !rows) {
    store.toast('info', 'Select the first record that should get a name.', 'Click a cell of that record, then paste the names.');
    return true;
  }
  const parsed = parseNames(raw);
  if (!parsed.ok) {
    store.toast('error', parsed.message, parsed.action);
    return true;
  }
  const top = s.summary.records[rows.first];
  if (!top) return true;
  if (rows.first + parsed.names.length > s.summary.records.length) {
    store.toast('error', `${parsed.names.length} names do not fit: only ${s.summary.records.length - rows.first} record${s.summary.records.length - rows.first === 1 ? '' : 's'} from the selected one on. Nothing was pasted.`, 'Select an earlier record, or paste fewer names.');
    return true;
  }
  const view = rowViewOf(s);
  for (let r = rows.first; r < rows.first + parsed.names.length; r++) {
    if (view.isShown(r)) continue;
    store.toast('info', 'These names would also rename hidden records, so nothing was pasted.', 'Show all rows (Ctrl+Alt+U), or paste fewer names.');
    return true;
  }
  store.patchSession(caseId, {
    draft: { mode: 'renameRecords', target: { recordId: top.id, col: 0, colEnd: 0, rows: parsed.names.length }, text: parsed.names.join('\n'), strategy: '', count: 1, delta: 1, header: '' },
    preview: null, error: null,
  });
  store.toast('info', `Pasted ${parsed.names.length} name${parsed.names.length === 1 ? '' : 's'} for the records from ${top.header}; check the effect and press Enter.${parsed.notes.length > 0 ? ` ${parsed.notes.join(' ')}` : ''}`);
  schedulePersist(caseId);
  void requestPreview(caseId);
  return true;
}
