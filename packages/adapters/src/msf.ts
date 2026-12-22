/**
 * GCG MSF (the format written by GCG PileUp, EMBOSS, MUSCLE and T-COFFEE). One alignment per file.
 *
 * Reading is strict. The header line, the `Name:` lines and every block of sequence lines must be exactly as the format
 * defines them; anything else is refused with a line number. Nothing is padded or repaired: rows of different lengths are
 * returned as they are, and the usual import check says that they are not an alignment. `.` and `~` are how MSF spells a gap
 * (`~` at the ends of a row stands for missing data); both are read as the gap symbol of this program, and the file says so
 * in an information note. Sequence weights are not kept and are named when they are not 1. The per-sequence checksum in each
 * `Name:` line is recomputed and a difference is reported as a warning (a checksum of 0 means "not computed" and is skipped).
 *
 * Writing uses the layout that EMBOSS and GCG write: names padded to one column, blocks of 50 columns in groups of ten, a
 * coordinate line above each block, and `.` for every gap. The whole-file `Check:` in the header is written as 0, as MUSCLE and
 * the IMGT/HLA alignments do; the checksum of each sequence is real and is verified against files from independent programs.
 */
import type { ImportIssue } from '@seqstudio/contracts';

export interface MsfRecord { header: string; seq: string; line: number }
export interface MsfParse { records: MsfRecord[]; issues: ImportIssue[] }

const err = (message: string, line: number | undefined, action = 'Check the file or write it again from the program that made it. The file was not changed.', code = 'ALIGNMENT_FORMAT'): ImportIssue =>
  ({ severity: 'error', code, message, ...(line !== undefined ? { line } : {}), action });

/**
 * The GCG checksum of one sequence: each character's code (upper case) times its place in a cycle of 57, added up, modulo 10 000.
 * It is computed over the text exactly as written, gap symbols included. (Checked against 22 sequences in two MSF files written by
 * other programs: the sequences that hold gaps only match when the gaps are counted.)
 */
export function gcgChecksum(text: string): number {
  let sum = 0;
  let k = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    k++;
    sum += k * (c >= 97 && c <= 122 ? c - 32 : c);
    if (k === 57) k = 0;
  }
  return sum % 10000;
}

/** One or two numbers and nothing else, and not the name of the first sequence (a name may be a number). */
const looksLikeRuler = (text: string, firstName: string): boolean => {
  const w = text.trim().split(/\s+/);
  return w.length <= 2 && w.every((x) => /^\d+$/.test(x)) && w[0] !== firstName;
};

const NAME_LINE = /^\s*Name:\s+(\S+)(?:\s+oo)?\s+Len:\s*(\d+)\s+Check:\s*(\d+)\s+Weight:\s*(\d*\.?\d+)\s*$/;

export function parseMsf(lines: readonly string[]): MsfParse {
  const issues: ImportIssue[] = [];
  const fail = (i: ImportIssue): MsfParse => ({ records: [], issues: [i] });
  // ---- header: a first line that names the format, free text, then the line with MSF: <columns> Type: <N|P> ... Check: <n> ..
  let at = 0;
  while (at < lines.length && (lines[at] as string).trim() === '') at++;
  if (at >= lines.length) return fail(err('The file is empty.', undefined));
  const first = (lines[at] as string).trim().split(/\s+/)[0] as string;
  if (!['!!NA_MULTIPLE_ALIGNMENT', '!!AA_MULTIPLE_ALIGNMENT', 'PileUp'].includes(first)) {
    return fail(err('The first line should be “!!NA_MULTIPLE_ALIGNMENT”, “!!AA_MULTIPLE_ALIGNMENT” or “PileUp”.', at + 1));
  }
  let h = at + 1;
  while (h < lines.length && !/\bMSF:/.test(lines[h] as string) && (lines[h] as string).trim() !== '//') h++;
  if (h >= lines.length || (lines[h] as string).trim() === '//') return fail(err('The file has no “MSF: <columns> Type: <N or P> … Check: <number> ..” line.', at + 1));
  const parts = (lines[h] as string).trim().split(/\s+/);
  const m = parts.indexOf('MSF:');
  const last = parts[parts.length - 1];
  const columns = /^\d+$/.test(parts[m + 1] ?? '') ? Number(parts[m + 1]) : NaN;
  if (m < 0 || parts[m + 2] !== 'Type:' || !['N', 'P'].includes(parts[m + 3] ?? '') || last !== '..' || !['Check:', 'CompCheck:'].includes(parts[parts.length - 3] ?? '') || !Number.isInteger(columns) || columns < 1) {
    return fail(err('The header line should read “MSF: <columns> Type: <N or P> … Check: <number> ..”.', h + 1));
  }
  // ---- Name lines, up to the line that holds only //
  if (!lines.slice(h + 1).some((l) => l.trim() === '//')) return fail(err('The list of names does not end with “//”; the file may be cut short.', lines.length));
  const names: { name: string; len: number; check: number; weight: number; line: number }[] = [];
  let i = h + 1;
  let dashes = -1; // the `//` line, always found because of the check above
  for (; i < lines.length; i++) {
    const t = (lines[i] as string).trim();
    if (t === '//') { dashes = i; break; }
    if (t === '') continue;
    const nm = NAME_LINE.exec(lines[i] as string);
    if (!nm) return fail(err(`Line ${i + 1} is not a “Name: <name> Len: <n> Check: <n> Weight: <n>” line.`, i + 1));
    names.push({ name: nm[1] as string, len: Number(nm[2]), check: Number(nm[3]), weight: Number(nm[4]), line: i + 1 });
  }
  if (names.length === 0) return fail(err('The file lists no sequences.', dashes + 1));
  const longest = names.reduce((a, n) => Math.max(a, n.len), 0);
  if (longest !== columns) {
    return fail(err(`The header says ${columns} columns but the longest sequence is listed with ${longest}.`, h + 1, 'The two numbers disagree, so the file is not read. It was not changed.'));
  }
  // ---- blocks: groups of lines separated by blank lines. Each holds one line per name, in the order of the Name lines,
  // optionally preceded by a coordinate line (one or two numbers).
  const n = names.length;
  const rows: string[] = names.map(() => '');
  const firstLine: number[] = names.map(() => 0);
  let block: { text: string; line: number }[] = [];
  let blocks = 0;
  const flush = (): MsfParse | null => {
    if (block.length === 0) return null;
    blocks++;
    let body = block;
    if (block.length === n + 1) {
      const ruler = block[0] as { text: string; line: number };
      const w = ruler.text.trim().split(/\s+/);
      if (w.length > 2 || !w.every((x) => /^\d+$/.test(x))) return fail(err(`Line ${ruler.line} should be the column numbers above this block (one or two numbers).`, ruler.line));
      body = block.slice(1);
    } else if (block.length === n && looksLikeRuler((block[0] as { text: string }).text, (names[0] as { name: string }).name)) {
      const at0 = block[0] as { line: number };
      return fail(err(`The block that starts on line ${at0.line} has column numbers and ${n - 1} sequence line${n === 2 ? '' : 's'}; ${n} (one per sequence) are expected.`, at0.line));
    } else if (block.length !== n) {
      const at0 = block[0] as { line: number };
      return fail(err(`The block that starts on line ${at0.line} has ${block.length} line${block.length === 1 ? '' : 's'}; ${n} (one per sequence) or ${n + 1} (with column numbers) are expected.`, at0.line));
    }
    for (let k = 0; k < n; k++) {
      const row = body[k] as { text: string; line: number };
      const w = row.text.trim().split(/\s+/);
      if (w[0] !== (names[k] as { name: string }).name) return fail(err(`Line ${row.line} should hold the sequence “${(names[k] as { name: string }).name.slice(0, 40)}”, but starts with “${(w[0] as string).slice(0, 40)}”.`, row.line, 'The sequences of every block must come in the order of the Name lines. The file was not changed.'));
      if (w.length < 2) return fail(err(`Line ${row.line} has a name but no sequence.`, row.line));
      if (firstLine[k] === 0) firstLine[k] = row.line;
      rows[k] += w.slice(1).join('');
    }
    block = [];
    return null;
  };
  for (let j = dashes + 1; j < lines.length; j++) {
    const text = lines[j] as string;
    if (text.trim() === '') { const f = flush(); if (f) return f; continue; }
    block.push({ text, line: j + 1 });
  }
  const f = flush();
  if (f) return f;
  if (blocks === 0) return fail(err('The file has no sequence blocks after “//”.', dashes + 1));
  // ---- each listed length must match the sequence that was read; gaps are spelled "-" afterwards
  let dots = 0;
  for (let k = 0; k < n; k++) {
    const nmk = names[k] as { name: string; len: number; line: number };
    const row = rows[k] as string;
    if (row.length !== nmk.len) {
      return fail(err(`“${nmk.name.slice(0, 40)}” is listed with Len: ${nmk.len} but its blocks hold ${row.length} symbols.`, nmk.line, 'The file is damaged or was edited by hand. It was not changed.'));
    }
  }
  // checksums: recomputed over the text as written; the "~ as ." spelling is also accepted, since some programs write it that way
  let checked = 0, wrong = 0, firstWrong = '';
  for (let k = 0; k < n; k++) {
    const nmk = names[k] as { name: string; check: number };
    if (nmk.check === 0) continue;
    checked++;
    const row = rows[k] as string;
    if (gcgChecksum(row) !== nmk.check && gcgChecksum(row.replace(/~/g, '.')) !== nmk.check) { wrong++; if (!firstWrong) firstWrong = nmk.name; }
  }
  const seqs = rows.map((r) => r.replace(/[.~]/g, () => { dots++; return '-'; }));
  if (wrong > 0) issues.push({ severity: 'warning', code: 'MSF_CHECKSUM', message: `${wrong} of ${checked} sequence checksums in the file do not match the sequences (first: “${firstWrong.slice(0, 40)}”). The file may have been edited after it was written. The sequences are read as written.` });
  else if (checked > 0) issues.push({ severity: 'info', code: 'MSF_CHECKSUM_OK', message: `The checksums of all ${checked} sequences match.` });
  else issues.push({ severity: 'info', code: 'MSF_CHECKSUM_NONE', message: 'The file carries no sequence checksums (Check: 0), so none were verified.' });
  if (dots > 0) issues.push({ severity: 'info', code: 'MSF_GAPS', message: `${dots} gap symbol${dots === 1 ? '' : 's'} written “.” or “~” (MSF spellings of a gap; “~” at the ends of a row stands for missing data) ${dots === 1 ? 'was' : 'were'} read as “-”.` });
  if (names.some((x) => x.weight !== 1)) issues.push({ severity: 'info', code: 'MSF_WEIGHTS', message: 'The file gives sequence weights other than 1. Weights are not kept; the sequences are.' });
  if (names.some((x, k) => names.findIndex((y) => y.name === x.name) !== k)) issues.push({ severity: 'warning', code: 'DUPLICATE_HEADERS', message: 'Two sequences have the same name. They stay separate records, in file order.' });
  return { records: names.map((x, k) => ({ header: x.name, seq: seqs[k] as string, line: firstLine[k] as number })), issues };
}

/**
 * One MSF alignment. `type` is N for DNA and RNA and P for protein. Every gap is written as `.`; the sequence checksums are
 * computed over the text as written. Rows must be the same length (the caller checks) and names must have no white space.
 */
export function serializeMsf(names: readonly string[], rows: readonly string[], type: 'N' | 'P'): Buffer {
  const w = rows[0]?.length ?? 0;
  if (rows.length === 0 || w === 0) throw new Error('There is nothing to write.');
  const text = rows.map((r) => r.replace(/-/g, '.'));
  const pad = names.reduce((m, x) => Math.max(m, x.length), 0);
  const out: string[] = [
    `!!${type === 'N' ? 'NA' : 'AA'}_MULTIPLE_ALIGNMENT 1.0`, '',
    `   MSF: ${w}  Type: ${type}  Check: 0  ..`, '',
  ];
  names.forEach((nm, i) => out.push(` Name: ${nm.padEnd(pad)}  Len: ${String(w).padStart(5)}  Check: ${String(gcgChecksum(text[i] as string)).padStart(4)}  Weight:  1.00`));
  out.push('', '//', '');
  const lead = pad + 2;
  for (let at = 0; at < w; at += 50) {
    const end = Math.min(w, at + 50);
    const groups = Math.ceil((end - at) / 10);
    const width = (end - at) + groups - 1;
    const a = String(at + 1), b = String(end);
    out.push(' '.repeat(lead) + (width >= a.length + b.length + 1 ? a + b.padStart(width - a.length) : a));
    text.forEach((r, i) => out.push(`${(names[i] as string).padEnd(pad)}  ${(r.slice(at, end).match(/.{1,10}/g) ?? []).join(' ')}`));
    out.push('');
  }
  return Buffer.from(out.join('\n'), 'utf8');
}
