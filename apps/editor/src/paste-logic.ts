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
  | { ok: true; rows: string[]; spacesRemoved: number }
  | { ok: false; message: string; action: string };

export function parsePaste(raw: string): PasteParse {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length > 0 && (lines[lines.length - 1] as string).trim() === '') lines.pop();
  if (lines.length === 0) return { ok: false, message: 'There is nothing to paste: the clipboard holds no text.', action: 'Copy symbols from the grid (Ctrl+C) or from another program first.' };
  if (lines.length > PASTE_MAX_ROWS) return { ok: false, message: `The clipboard has ${lines.length.toLocaleString('en-US')} rows; at most ${PASTE_MAX_ROWS.toLocaleString('en-US')} can be pasted at once.`, action: 'Paste a smaller block.' };
  if (raw.length > PASTE_MAX_CHARS) return { ok: false, message: `The clipboard text is ${raw.length.toLocaleString('en-US')} characters; at most ${PASTE_MAX_CHARS.toLocaleString('en-US')} can be pasted at once.`, action: 'Paste a smaller block, or open the file instead.' };
  const rows: string[] = [];
  let spacesRemoved = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (line.startsWith('>')) return { ok: false, message: `Line ${i + 1} is a FASTA name line. Names are never pasted into the grid.`, action: 'Copy only the symbol rows, or use Open to add a FASTA file as a case.' };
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
