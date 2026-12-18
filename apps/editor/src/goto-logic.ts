/**
 * What the Go to box understands. Pure, so it is tested without a window.
 *
 * The same box serves three kinds of position, chosen next to it: alignment columns (gaps count), sequence positions of one
 * record (gaps do not count) and record numbers (rows). Everything is counted from 1, as it is shown. A number goes there; two
 * numbers joined by "-", "–" or ".." select that range; a number with a leading + or - moves from the cell that is selected now.
 */
export type GotoCoord = 'alignment' | 'sequence' | 'record';

export type GotoTarget =
  | { kind: 'point'; n: number }
  | { kind: 'range'; from: number; to: number }
  | { kind: 'relative'; by: number }
  /** Record mode only: a name or part of one. */
  | { kind: 'name'; text: string };

export type GotoParse = { ok: true; target: GotoTarget } | { ok: false; message: string; action: string };

const DIGITS = /^\d+$/;

/** Digits with an optional thousands separator (a comma or a space): "1,200" and "1 200" are 1200. */
function whole(text: string): number | null {
  const t = text.trim().replace(/(?<=\d)[ ,\u2009](?=\d{3}(\D|$))/g, '');
  if (!DIGITS.test(t)) return null;
  const n = Number(t);
  return Number.isSafeInteger(n) ? n : null;
}

export function parseGoto(raw: string, coord: GotoCoord): GotoParse {
  const text = raw.trim();
  if (text === '') return { ok: false, message: 'Enter a position.', action: coord === 'record' ? 'Type a row number or part of a name.' : 'Type a number, two numbers joined by "-" to select a range, or +N / -N to move.' };
  const first = whole(text);
  if (first !== null) {
    if (first < 1) return { ok: false, message: 'Positions start at 1.', action: 'Enter a number from 1 up.' };
    return { ok: true, target: { kind: 'point', n: first } };
  }
  const rel = /^([+-])\s*(\d[\d ,]*)$/.exec(text);
  if (rel) {
    const n = whole(rel[2] as string);
    if (n === null || n === 0) return { ok: false, message: 'A move needs a distance of at least 1.', action: 'For example +100 or -20.' };
    if (coord === 'sequence') return { ok: false, message: 'A move counts columns or rows, not sequence positions.', action: 'Choose Alignment columns or Record number, or type the position itself.' };
    return { ok: true, target: { kind: 'relative', by: rel[1] === '-' ? -n : n } };
  }
  const range = /^(.+?)\s*(?:\.\.|–|—|-)\s*(.+)$/.exec(text);
  if (range) {
    const a = whole(range[1] as string);
    const b = whole(range[2] as string);
    if (a !== null && b !== null) {
      if (coord === 'record') return { ok: false, message: 'A range of rows cannot be selected from here.', action: 'Go to one row, then extend the selection with Shift+Down.' };
      if (a < 1 || b < 1) return { ok: false, message: 'Positions start at 1.', action: 'Enter numbers from 1 up.' };
      if (b < a) return { ok: false, message: `The range runs backwards (${a} to ${b}).`, action: `Write it as ${b}-${a}.` };
      return { ok: true, target: { kind: 'range', from: a, to: b } };
    }
  }
  if (coord === 'record') return { ok: true, target: { kind: 'name', text } };
  return { ok: false, message: `"${text.length > 30 ? `${text.slice(0, 30)}…` : text}" is not a position.`, action: 'Type a whole number, a range such as 100-250, or a move such as +50.' };
}

/** Records whose name holds `text` (any case). A whole-name match wins over a partial one. */
export function recordsNamed(records: readonly { id: string; header: string }[], text: string, display: (h: string) => string = (h) => h): { id: string; header: string }[] {
  const t = text.trim().toLowerCase();
  if (t === '') return [];
  const exact = records.filter((r) => display(r.header).toLowerCase() === t || r.header.toLowerCase() === t);
  if (exact.length > 0) return exact;
  return records.filter((r) => display(r.header).toLowerCase().includes(t) || r.header.toLowerCase().includes(t));
}
