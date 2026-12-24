/**
 * Reports of a case (Milestone 3, G3): the tables and facts of one revision, written as HTML or CSV. Everything here is a pure function of
 * its input: the same data gives the same bytes, with no clock, no random value and no locale in them. Which words and tables a report
 * holds is decided by `ReportData`, which the report service fills; nothing in this file reads a case.
 */

export type Cell = string | number | null;

export interface ReportTable {
  id: 'records' | 'identity' | 'runs';
  title: string;
  columns: string[];
  rows: Cell[][];
  /** One sentence under the table that says what its numbers are. */
  note: string | null;
}

export interface ReportData {
  title: string;
  /** What the report is about, as label and value pairs. */
  facts: [string, string][];
  /** What was asked for. The words say it, so that a reader can see whether names and sequence text are in the file. */
  options: { names: boolean; sequences: boolean; generatedAt: string | null };
  tables: ReportTable[];
  /** The text of each record, in order, when it was asked for. The label is the record's alias. */
  sequences: { record: string; text: string }[] | null;
  /** The functions that made the numbers, and what the report does not say. */
  methods: string[];
  notes: string[];
}

/** The alias of the record at an index: R001, R002 … with as many digits as the largest number needs (at least three). */
export function aliasOf(index: number, count: number): string {
  const width = Math.max(3, String(count).length);
  return `R${String(index + 1).padStart(width, '0')}`;
}

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const show = (c: Cell): string => (c === null ? '' : typeof c === 'number' ? String(c) : c);

const STYLE = [
  'body{font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:68rem;margin:2rem auto;padding:0 1rem;color:#1b1f23;line-height:1.45}',
  'h1{font-size:1.5rem}h2{font-size:1.15rem;margin-top:2rem}',
  'table{border-collapse:collapse;font-size:.9rem;margin:.5rem 0}th,td{border:1px solid #c5ccd3;padding:.25rem .5rem;text-align:left;vertical-align:top}',
  'th{background:#eef1f4}td.n{text-align:right;font-variant-numeric:tabular-nums}td.h{font-family:ui-monospace,Consolas,monospace;font-size:.8rem;word-break:break-all}',
  'pre{white-space:pre-wrap;word-break:break-all;background:#f5f7f9;padding:.5rem;font-size:.8rem}.note{color:#4a5560;font-size:.85rem}',
].join('');

/** The report as one self-contained HTML file: no script, no outside file, no font or image from elsewhere. */
export function renderHtml(d: ReportData): Buffer {
  const out: string[] = [];
  const p = (s: string) => out.push(s);
  p('<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n');
  p(`<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escapeHtml(d.title)}</title>\n<style>${STYLE}</style>\n</head>\n<body>\n`);
  p(`<h1>${escapeHtml(d.title)}</h1>\n`);
  p('<h2 id="about">About this report</h2>\n<table data-table="facts">\n<tbody>\n');
  for (const [k, v] of d.facts) p(`<tr><th scope="row">${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>\n`);
  p('</tbody>\n</table>\n');
  p('<p class="note" id="options">');
  p(escapeHtml(`Record names: ${d.options.names ? 'included' : 'not included (records are called R001, R002 and so on, in the order of the case)'}. Sequence text: ${d.options.sequences ? 'included' : 'not included'}. Time of writing: ${d.options.generatedAt === null ? 'not included' : d.options.generatedAt}.`));
  p('</p>\n');
  for (const t of d.tables) {
    p(`<h2 id="${t.id}">${escapeHtml(t.title)}</h2>\n<table data-table="${t.id}">\n<thead><tr>`);
    for (const c of t.columns) p(`<th scope="col">${escapeHtml(c)}</th>`);
    p('</tr></thead>\n<tbody>\n');
    for (const row of t.rows) {
      p('<tr>');
      row.forEach((c, i) => {
        const cls = typeof c === 'number' ? ' class="n"' : /^[0-9a-f]{64}$/.test(show(c)) ? ' class="h"' : '';
        p(i === 0 ? `<th scope="row">${escapeHtml(show(c))}</th>` : `<td${cls}>${escapeHtml(show(c))}</td>`);
      });
      p('</tr>\n');
    }
    p('</tbody>\n</table>\n');
    if (t.note) p(`<p class="note">${escapeHtml(t.note)}</p>\n`);
  }
  if (d.sequences) {
    p('<h2 id="sequences">Sequences</h2>\n');
    for (const s of d.sequences) p(`<h3>${escapeHtml(s.record)}</h3>\n<pre data-sequence="${escapeHtml(s.record)}">${escapeHtml(s.text)}</pre>\n`);
  }
  p('<h2 id="methods">Methods</h2>\n<ul>\n');
  for (const m of d.methods) p(`<li>${escapeHtml(m)}</li>\n`);
  p('</ul>\n');
  if (d.notes.length > 0) {
    p('<h2 id="limits">What this report does not say</h2>\n<ul>\n');
    for (const n of d.notes) p(`<li>${escapeHtml(n)}</li>\n`);
    p('</ul>\n');
  }
  p('</body>\n</html>\n');
  return Buffer.from(out.join(''), 'utf8');
}

/**
 * One table as CSV (RFC 4180: comma, double quotes around a cell that holds a comma, a quote or a line break, a quote written twice,
 * lines ended by CR LF, one header line). A text cell that begins with `=`, `+`, `-` or `@` is written with a leading apostrophe so that
 * a spreadsheet does not read it as a formula; numbers are written as they are.
 */
export function renderCsv(t: ReportTable): Buffer {
  const cell = (c: Cell): string => {
    let s = show(c);
    if (typeof c === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [t.columns, ...t.rows].map((r) => r.map((c) => cell(c)).join(','));
  return Buffer.from(lines.join('\r\n') + '\r\n', 'utf8');
}

/** The cells a CSV file holds, read the way RFC 4180 says. Used to read back what was written. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\r' && text[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

/** What a cell reads back as from the CSV file: the text with the apostrophe that guards a formula. */
export function csvCellText(c: Cell): string {
  const s = show(c);
  return typeof c === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}
