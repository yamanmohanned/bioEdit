/**
 * Shortcuts for commands. The binding of a command can be changed by the person; keys that act inside the grid
 * (arrows, Enter, Escape, typing a symbol) are fixed and listed separately in the keyboard panel, because letting
 * them move would make typing symbols or leaving a draft unreliable.
 */
export interface Bindable { id: string; label: string; key: string }

export const BINDABLE: Bindable[] = [
  { id: 'open', label: 'Open a file', key: 'Ctrl+O' },
  { id: 'goto', label: 'Go to a position', key: 'Ctrl+G' },
  { id: 'sort-rows', label: 'Sort rows…', key: 'Ctrl+Alt+S' },
  { id: 'pin-row', label: 'Pin or unpin the selected row above the grid', key: 'Ctrl+Alt+P' },
  { id: 'filter-rows', label: 'Filter rows…', key: 'Ctrl+Alt+J' },
  { id: 'hide-rows', label: 'Hide the selected rows', key: 'Ctrl+Alt+K' },
  { id: 'show-only-rows', label: 'Show only the selected rows', key: 'Ctrl+Alt+O' },
  { id: 'show-all-rows', label: 'Show all rows', key: 'Ctrl+Alt+U' },
  { id: 'search', label: 'Find', key: 'Ctrl+F' },
  { id: 'motif', label: 'Find a motif (IUPAC codes)', key: 'Ctrl+Alt+F' },
  { id: 'replace', label: 'Find and replace', key: 'Ctrl+Alt+H' },
  { id: 'find-next', label: 'Next match', key: 'F3' },
  { id: 'find-prev', label: 'Previous match', key: 'Shift+F3' },
  { id: 'history', label: 'Show history', key: 'Ctrl+H' },
  { id: 'toggle-marks', label: 'Show or hide deletion marks', key: 'Ctrl+Alt+M' },
  { id: 'next-mark', label: 'Next deletion mark', key: 'Alt+Down' },
  { id: 'prev-mark', label: 'Previous deletion mark', key: 'Alt+Up' },
  { id: 'protect-lock', label: 'Lock the selected range', key: 'Ctrl+Alt+L' },
  { id: 'move-row-up', label: 'Move the selected record up one row', key: 'Alt+Shift+Up' },
  { id: 'move-row-down', label: 'Move the selected record down one row', key: 'Alt+Shift+Down' },
  { id: 'slide-left', label: 'Slide the selected symbols one column left through gaps', key: 'Alt+Shift+Left' },
  { id: 'slide-right', label: 'Slide the selected symbols one column right through gaps', key: 'Alt+Shift+Right' },
  { id: 'bookmarks', label: 'Bookmarks', key: 'Ctrl+B' },
  { id: 'next-review', label: 'Next place to review', key: 'F8' },
  { id: 'prev-review', label: 'Previous place to review', key: 'Shift+F8' },
  { id: 'next-gap', label: 'Next run of gaps in this row', key: 'F6' },
  { id: 'prev-gap', label: 'Previous run of gaps in this row', key: 'Shift+F6' },
  { id: 'next-ambiguous', label: 'Next ambiguity code in this row', key: 'F9' },
  { id: 'prev-ambiguous', label: 'Previous ambiguity code in this row', key: 'Shift+F9' },
  { id: 'residue-groups', label: 'Residue groups: tint residues by what they have in common', key: 'Ctrl+Alt+Q' },
  { id: 'next-group', label: 'Next stretch of the highlighted residue groups in this row', key: 'Ctrl+F9' },
  { id: 'prev-group', label: 'Previous stretch of the highlighted residue groups in this row', key: 'Ctrl+Shift+F9' },
  { id: 'next-diff', label: 'Next difference from the reference row', key: 'F7' },
  { id: 'prev-diff', label: 'Previous difference from the reference row', key: 'Shift+F7' },
  { id: 'analysis', label: 'Analyse and align…', key: 'Ctrl+Alt+A' },
  { id: 'features', label: 'Annotated features and attached GFF3 files', key: 'Ctrl+Alt+G' },
  { id: 'toggle-split', label: 'Show or hide the second view of the grid', key: 'Ctrl+Alt+Y' },
  { id: 'switch-pane', label: 'Move between the two views of the grid', key: 'Ctrl+Alt+W' },
  { id: 'toggle-features', label: 'Show or hide the feature track above the grid', key: 'Ctrl+Alt+T' },
  { id: 'paste-names', label: 'Paste names onto the records from the selected one (then press Ctrl+V)', key: 'Ctrl+Alt+V' },
  { id: 'add-feature', label: 'Add a feature at the selection', key: 'Ctrl+Alt+N' },
  { id: 'edit-feature', label: 'Edit the feature at the selection', key: 'Ctrl+Alt+I' },
  { id: 'mode-quick', label: 'Quick edit on or off', key: 'Ctrl+Alt+E' },
  { id: 'mode-review', label: 'Review mode on or off', key: 'Ctrl+Alt+R' },
  { id: 'undo', label: 'Undo', key: 'Ctrl+Z' },
  { id: 'redo', label: 'Redo', key: 'Ctrl+Y' },
  { id: 'export', label: 'Export aligned FASTA…', key: 'Ctrl+E' },
  { id: 'back', label: 'Back to the previous location', key: 'Alt+Left' },
  { id: 'commands', label: 'Command search', key: 'Ctrl+K' },
  { id: 'close-tab', label: 'Close the tab', key: 'Ctrl+W' },
  { id: 'zoom-in', label: 'Zoom in', key: 'Ctrl+=' },
  { id: 'zoom-out', label: 'Zoom out', key: 'Ctrl+-' },
  { id: 'zoom-reset', label: 'Zoom to 100%', key: 'Ctrl+0' },
];

export type Overrides = Record<string, string>;

const NAMES: Record<string, string> = { ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', ' ': 'Space', '+': '=' };
const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock']);

/** The binding a key event stands for, e.g. "Ctrl+Shift+F8", or null while only a modifier is held. */
export function eventBinding(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  let key = NAMES[e.key] ?? e.key;
  if (key.length === 1) key = key.toUpperCase();
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  // Shift only counts for named keys: Shift+= is "+", which is the same key as Ctrl+= for zooming.
  if (e.shiftKey && (key.length > 1)) parts.push('Shift');
  parts.push(key);
  return parts.join('+');
}

export function effectiveBindings(overrides: Overrides): Record<string, string> {
  const out: Record<string, string> = {};
  for (const b of BINDABLE) out[b.id] = overrides[b.id] ?? b.key;
  return out;
}

/** binding → command id. */
export function lookup(overrides: Overrides): Map<string, string> {
  const m = new Map<string, string>();
  for (const [id, key] of Object.entries(effectiveBindings(overrides))) m.set(key, id);
  return m;
}

/** Why a binding cannot be used, or null when it can. */
export function refusal(binding: string, forId: string, overrides: Overrides): string | null {
  const parts = binding.split('+');
  const key = parts[parts.length - 1] as string;
  const hasMod = parts.includes('Ctrl') || parts.includes('Alt');
  const isFunction = /^F([1-9]|1[0-2])$/.test(key);
  if (['Escape', 'Tab', 'Enter'].includes(key)) return `${key} keeps its fixed job (cancel a draft, move between controls, start editing).`;
  if (!hasMod && !isFunction) return 'Use Ctrl or Alt with the key, or a function key, so typing symbols is never taken over.';
  if (hasMod && key === 'Tab') return 'Ctrl+Tab switches tabs.';
  if (parts.length === 2 && parts[0] === 'Ctrl' && ['C', 'V', 'X', 'A'].includes(key)) return `Ctrl+${key} is used for text in fields.`;
  const owner = [...lookup(overrides).entries()].find(([k, id]) => k === binding && id !== forId);
  if (owner) {
    const label = BINDABLE.find((b) => b.id === owner[1])?.label ?? owner[1];
    return `${binding} already runs "${label}". Change that shortcut first; nothing was reassigned.`;
  }
  return null;
}

/** The overrides after assigning `binding` to `id`; a binding equal to the default removes the override. */
export function assign(overrides: Overrides, id: string, binding: string): Overrides {
  const next = { ...overrides };
  const def = BINDABLE.find((b) => b.id === id)?.key;
  if (def === binding) delete next[id];
  else next[id] = binding;
  return next;
}

/** Only known commands and well-formed bindings survive loading from storage. */
export function sanitize(raw: unknown): Overrides {
  const out: Overrides = {};
  if (!raw || typeof raw !== 'object') return out;
  const known = new Set(BINDABLE.map((b) => b.id));
  for (const [id, key] of Object.entries(raw as Record<string, unknown>)) {
    if (known.has(id) && typeof key === 'string' && /^((Ctrl|Alt|Shift)\+)*[A-Za-z0-9=\-\[\];',./`\\ ]+$|^((Ctrl|Alt|Shift)\+)*(F([1-9]|1[0-2])|Left|Right|Up|Down|Home|End|PageUp|PageDown|Insert|Delete|Space)$/.test(key) && key.length < 24) out[id] = key;
  }
  // an override that collides with another command's binding is dropped rather than letting two commands share a key
  const seen = new Set<string>();
  const eff = effectiveBindings(out);
  for (const id of Object.keys(out)) {
    const key = eff[id] as string;
    if (seen.has(key) || Object.entries(eff).some(([other, k]) => other !== id && k === key && !(other in out))) delete out[id];
    seen.add(key);
  }
  return out;
}
