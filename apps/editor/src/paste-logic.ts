/**
 * What the clipboard text becomes before anything is previewed. Pure, so it is tested without a window.
 *
 * The text must be rows of symbols, as copied from the grid without names (Ctrl+C). Spaces inside a row are dropped (sequence
 * blocks are often written in groups of ten); everything else is left for the application layer to validate, so a digit or an
 * invalid letter is refused there with its position. Letters keep their case: a lower-case run is data.
 */
export const PASTE_MAX_ROWS = 1000;
export const PASTE_MAX_CHARS = 1_000_000;

export type PasteParse =
  | { ok: true; rows: string[]; spacesRemoved: number; /** The names of a FASTA clipboard, in order; they are not pasted. */ names?: string[] }
  | { ok: false; message: string; action: string };

const isFastaText = (raw: string): boolean => /^\s*>/.test(raw);

/** A FASTA clipboard: one name line per record, then its sequence on one or more lines. Blank lines and spaces inside a sequence are dropped. */
function parseFasta(raw: string): { names: string[]; rows: string[]; spacesRemoved: number } | { error: string } {
  const names: string[] = [];
  const rows: string[] = [];
  let spacesRemoved = 0;
  let cur: string | null = null;
  for (const line of raw.replace(/\r\n?/g, '\n').split('\n')) {
    if (line.startsWith('>')) {
      if (cur !== null) rows.push(cur);
      names.push(line.slice(1).trim());
      cur = '';
    } else if (line.trim() !== '') {
      if (cur === null) return { error: 'The text before the first name line has symbols but no name.' };
      const clean = line.replace(/[ \t\u00a0]+/g, '');
      spacesRemoved += line.length - clean.length;
      cur += clean;
    }
  }
  if (cur !== null) rows.push(cur);
  const empty = rows.findIndex((r) => r.length === 0);
  if (empty >= 0) return { error: `Record ${empty + 1} of the clipboard (${names[empty] || 'no name'}) has no sequence.` };
  return { names, rows, spacesRemoved };
}

export function parsePaste(raw: string): PasteParse {
  if (isFastaText(raw)) {
    if (raw.length > PASTE_MAX_CHARS) return { ok: false, message: `The clipboard text is ${raw.length.toLocaleString('en-US')} characters; at most ${PASTE_MAX_CHARS.toLocaleString('en-US')} can be pasted at once.`, action: 'Paste a smaller block, or open the file instead.' };
    const f = parseFasta(raw);
    if ('error' in f) return { ok: false, message: f.error, action: 'Check the copied FASTA text and paste again.' };
    if (f.rows.length > PASTE_MAX_ROWS) return { ok: false, message: `The clipboard has ${f.rows.length.toLocaleString('en-US')} records; at most ${PASTE_MAX_ROWS.toLocaleString('en-US')} can be pasted at once.`, action: 'Paste a smaller block.' };
    return { ok: true, rows: f.rows, spacesRemoved: f.spacesRemoved, names: f.names };
  }
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length > 0 && (lines[lines.length - 1] as string).trim() === '') lines.pop();
  if (lines.length === 0) return { ok: false, message: 'There is nothing to paste: the clipboard holds no text.', action: 'Copy symbols from the grid (Ctrl+C) or from another program first.' };
  if (lines.length > PASTE_MAX_ROWS) return { ok: false, message: `The clipboard has ${lines.length.toLocaleString('en-US')} rows; at most ${PASTE_MAX_ROWS.toLocaleString('en-US')} can be pasted at once.`, action: 'Paste a smaller block.' };
  if (raw.length > PASTE_MAX_CHARS) return { ok: false, message: `The clipboard text is ${raw.length.toLocaleString('en-US')} characters; at most ${PASTE_MAX_CHARS.toLocaleString('en-US')} can be pasted at once.`, action: 'Paste a smaller block, or open the file instead.' };
  const rows: string[] = [];
  let spacesRemoved = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (line.startsWith('>')) return { ok: false, message: `Line ${i + 1} is a FASTA name line in the middle of symbol rows.`, action: 'Copy either symbol rows only, or whole FASTA records, and paste again.' };
    if (line.includes('\t')) return { ok: false, message: `Line ${i + 1} has a tab, so it looks like a copy that includes record names.`, action: 'Copy the block without names (Ctrl+C, not Ctrl+Shift+C) and paste again.' };
    const clean = line.replace(/[ \u00a0]+/g, '');
    if (clean.length === 0) return { ok: false, message: `Line ${i + 1} of the clipboard is empty, so the rows of the block cannot be told apart.`, action: 'Remove the empty line, or paste one block at a time.' };
    spacesRemoved += line.length - clean.length;
    rows.push(clean);
  }
  return { ok: true, rows, spacesRemoved };
}

/** The words that name a pasted block in a message. */
export function describeBlock(rows: readonly string[]): string {
  const width = Math.max(...rows.map((r) => r.length));
  const widthText = rows.every((r) => r.length === width) ? `${width} ${width === 1 ? 'column' : 'columns'}` : `up to ${width} columns`;
  return `${rows.length} ${rows.length === 1 ? 'row' : 'rows'} × ${widthText}`;
}

export type NamesParse = { ok: true; names: string[]; notes: string[] } | { ok: false; message: string; action: string };

/**
 * The names a clipboard holds: the name lines of FASTA text, or one name per line. A line copied from the grid with names
 * (`name<TAB>sequence`) gives its first field. Blank lines are skipped; an empty name is refused, never invented.
 */
export function parseNames(raw: string): NamesParse {
  const notes: string[] = [];
  let names: string[];
  if (isFastaText(raw)) {
    names = raw.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.startsWith('>')).map((l) => l.slice(1).trim());
  } else {
    const lines = raw.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim() !== '');
    let tabs = 0;
    names = lines.map((l) => { if (l.includes('\t')) { tabs++; return (l.split('\t')[0] as string).trim(); } return l.trim(); });
    if (tabs > 0) notes.push(`${tabs} line${tabs === 1 ? ' has' : 's have'} a tab; only the text before it was used as the name.`);
  }
  if (names.length === 0) return { ok: false, message: 'There are no names to paste: the clipboard holds no text.', action: 'Copy the names (one per line) or FASTA text first.' };
  if (names.length > PASTE_MAX_ROWS) return { ok: false, message: `The clipboard has ${names.length.toLocaleString('en-US')} names; at most ${PASTE_MAX_ROWS.toLocaleString('en-US')} can be pasted at once.`, action: 'Paste fewer names.' };
  const blank = names.findIndex((n) => n.length === 0);
  if (blank >= 0) return { ok: false, message: `Name ${blank + 1} on the clipboard is empty, so no record can be given it.`, action: 'Fill in or remove that name, then paste again.' };
  if (raw.length > PASTE_MAX_CHARS) return { ok: false, message: `The clipboard text is ${raw.length.toLocaleString('en-US')} characters; at most ${PASTE_MAX_CHARS.toLocaleString('en-US')} can be pasted at once.`, action: 'Paste fewer names.' };
  return { ok: true, names, notes };
}
