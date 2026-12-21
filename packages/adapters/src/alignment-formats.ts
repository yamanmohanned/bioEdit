/**
 * Readers for alignment files written by other programs: Clustal (.aln), PHYLIP (interleaved or sequential, relaxed or strict
 * names) and Stockholm (one alignment, sequences only). They produce the same records a FASTA file would. Nothing is repaired or
 * guessed: a count that does not match, a row of another length, an unreadable name or a file with several alignments is refused
 * with a line number. Alignment markup that has no place in a sequence record (Clustal consensus lines, Stockholm annotation) is
 * reported as ignored, never silently dropped. Gap spelling is not changed here; the usual profile check judges it afterwards.
 */
import type { ImportIssue } from '@seqstudio/contracts';
import { parseNexus } from './nexus.js';

export const ALIGNMENT_PARSER_VERSION = 'alignment-formats-3';
export type AlignmentFormat = 'clustal' | 'phylip' | 'stockholm' | 'nexus' | 'msf';
export interface AlignmentRecord { header: string; seq: string; line: number }
export interface AlignmentParse { format: AlignmentFormat; records: AlignmentRecord[]; issues: ImportIssue[]; label: string }

const err = (message: string, line: number | undefined, action = 'Check the file or export it again from the program that wrote it. The file was not changed.', code = 'ALIGNMENT_FORMAT'): ImportIssue =>
  ({ severity: 'error', code, message, ...(line !== undefined ? { line } : {}), action });
const warn = (message: string, code = 'ALIGNMENT_NOTE'): ImportIssue => ({ severity: 'warning', code, message });

export const FORMAT_LABEL: Record<AlignmentFormat, string> = { clustal: 'Clustal alignment', phylip: 'PHYLIP alignment', stockholm: 'Stockholm alignment', nexus: 'NEXUS matrix', msf: 'GCG MSF alignment' };

export function sniffAlignmentFormat(lines: readonly string[]): AlignmentFormat | null {
  const first = lines.find((l) => l.trim() !== '');
  if (first === undefined) return null;
  const f = first.trim();
  if (/^# STOCKHOLM\b/.test(f)) return 'stockholm';
  if (/^#NEXUS\b/i.test(f)) return 'nexus';
  if (/^(!!NA_MULTI|!!AA_MULTI|PileUp\b)/.test(f)) return 'msf';
  if (/^(CLUSTAL|MUSCLE|MSAPROBS|PROBCONS|KALIGN)\b/i.test(f) || /multiple sequence alignment|alignment in ClustalW format/i.test(f)) return 'clustal';
  if (/^\d+[ \t]+\d+([ \t]+[A-Za-z]+)*[ \t]*$/.test(f)) return 'phylip';
  return null;
}

export function parseAlignmentLines(format: AlignmentFormat, lines: readonly string[]): AlignmentParse {
  const r = format === 'clustal' ? clustal(lines) : format === 'phylip' ? phylip(lines) : format === 'nexus' ? nexus(lines) : format === 'msf' ? msf(lines) : stockholm(lines);
  return { format, ...r, label: FORMAT_LABEL[format] };
}

type Body = { records: AlignmentRecord[]; issues: ImportIssue[] };
const fail = (i: ImportIssue): Body => ({ records: [], issues: [i] });

function clustal(lines: readonly string[]): Body {
  const issues: ImportIssue[] = [];
  const names: string[] = [];
  const firstLine = new Map<string, number>();
  const parts = new Map<string, string[]>();
  const counts = new Map<string, number>();
  let started = false, order = 0, consensus = 0, countMismatch = 0;
  let blockSeen = new Set<string>();
  let blockSize = -1;
  const endBlock = (at: number): ImportIssue | null => {
    if (blockSeen.size === 0) return null;
    if (blockSize < 0) blockSize = blockSeen.size;
    if (blockSeen.size !== names.length) return err(`The block ending before line ${at} has ${blockSeen.size} sequences but the alignment has ${names.length}.`, at);
    blockSeen = new Set();
    order = 0;
    return null;
  };
  let headerDone = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] as string;
    const ln = i + 1;
    if (!headerDone) { if (raw.trim() === '') continue; headerDone = true; continue; } // the title line
    if (raw.trim() === '') { const e = endBlock(ln); if (e) return fail(e); continue; }
    if (/^\s/.test(raw) || /^[ *:.]+$/.test(raw)) { consensus++; continue; } // conservation line
    const m = /^(\S+)\s+(\S+)(?:\s+(\d+))?\s*$/.exec(raw);
    if (!m) return fail(err(`Line ${ln} is not a sequence line (name, sequence, optional residue count).`, ln));
    const name = m[1] as string, chunk = m[2] as string;
    if (started === false) started = true;
    if (!firstLine.has(name)) {
      if (names.length > 0 && blockSize >= 0) return fail(err(`Line ${ln}: the name “${name}” was not in the first block.`, ln));
      names.push(name); firstLine.set(name, ln); parts.set(name, []); counts.set(name, 0);
    }
    if (blockSeen.has(name)) return fail(err(`Line ${ln}: “${name}” appears twice in one block.`, ln));
    if (names[order] !== name) return fail(err(`Line ${ln}: expected “${names[order] ?? ''}” here; the sequences must come in the same order in every block.`, ln));
    order++;
    blockSeen.add(name);
    (parts.get(name) as string[]).push(chunk);
    const residues = chunk.replace(/[-.]/g, '').length;
    const total = (counts.get(name) as number) + residues;
    counts.set(name, total);
    if (m[3] !== undefined && Number(m[3]) !== total) countMismatch++;
  }
  const e = endBlock(lines.length + 1);
  if (e) return fail(e);
  if (names.length === 0) return fail(err('The file has no sequences.', undefined));
  const records = names.map((n) => ({ header: n, seq: (parts.get(n) as string[]).join(''), line: firstLine.get(n) as number }));
  const w = records[0]?.seq.length ?? 0;
  const bad = records.find((r) => r.seq.length !== w);
  if (bad) return fail(err(`“${bad.header}” has ${bad.seq.length} columns but “${(records[0] as AlignmentRecord).header}” has ${w}.`, bad.line));
  if (consensus > 0) issues.push(warn(`${consensus} conservation line(s) (* : .) were ignored; they are not sequence.`));
  if (countMismatch > 0) issues.push(warn(`${countMismatch} residue count(s) at the end of lines did not match the sequence shown. The sequence text was used.`));
  return { records, issues };
}

function nexus(lines: readonly string[]): Body {
  const r = parseNexus(lines.join('\n'));
  return { records: r.records, issues: r.issues };
}

function stripSpaces(s: string): string { return s.replace(/[ \t]+/g, ''); }

function phylip(lines: readonly string[]): Body {
  let h = lines.findIndex((l) => l.trim() !== '');
  const m = /^\s*(\d+)[ \t]+(\d+)([ \t]+[A-Za-z]+)*[ \t]*$/.exec(lines[h] as string);
  if (!m) return fail(err('The first line should hold the number of sequences and the number of columns.', h + 1));
  if (m[3]) return fail(err('PHYLIP option letters on the first line are not supported.', h + 1, 'Remove them in the program that wrote the file, or export it as FASTA.'));
  const n = Number(m[1]), cols = Number(m[2]);
  if (n < 1 || cols < 1) return fail(err('The counts on the first line must be positive.', h + 1));
  const body: { text: string; line: number }[] = [];
  for (let i = h + 1; i < lines.length; i++) { const t = lines[i] as string; if (t.trim() !== '') body.push({ text: t, line: i + 1 }); }
  const tries: { how: string; r: AlignmentRecord[] | null }[] = [];
  for (const split of ['relaxed', 'strict'] as const) {
    for (const layout of ['interleaved', 'sequential'] as const) tries.push({ how: `${split} names, ${layout}`, r: phylipTry(body, n, cols, split, layout) });
  }
  const good = tries.filter((t) => t.r !== null);
  if (good.length === 0) return fail(err(`The sequences do not match the counts on the first line (${n} sequences, ${cols} columns) in any PHYLIP layout.`, h + 1, 'Check the counts and the layout, or export the file as FASTA.'));
  const key = (r: AlignmentRecord[]) => r.map((x) => `${x.header}\u0000${x.seq}`).join('\u0001');
  const first = good[0] as { how: string; r: AlignmentRecord[] };
  const differ = good.find((g) => key(g.r as AlignmentRecord[]) !== key(first.r));
  if (differ) return fail(err(`The file can be read in more than one way (${first.how}; ${differ.how}) and the results differ, so it was not opened.`, h + 1, 'Put a space between each name and its sequence, or export the file as FASTA.', 'AMBIGUOUS_FORMAT'));
  return { records: first.r, issues: [] };
}

function phylipTry(body: { text: string; line: number }[], n: number, cols: number, split: 'relaxed' | 'strict', layout: 'interleaved' | 'sequential'): AlignmentRecord[] | null {
  const head = (t: string): { name: string; seq: string } | null => {
    if (/^\s/.test(t)) return null; // a name starts in the first column; an indented line continues a sequence
    if (split === 'relaxed') {
      const mm = /^\s*(\S+)[ \t]+(.*)$/.exec(t);
      return mm ? { name: mm[1] as string, seq: stripSpaces(mm[2] as string) } : null;
    }
    const name = t.slice(0, 10).trim();
    return name === '' ? null : { name, seq: stripSpaces(t.slice(10)) };
  };
  const recs: { name: string; seq: string; line: number }[] = [];
  if (layout === 'interleaved') {
    if (body.length < n) return null;
    for (let i = 0; i < n; i++) { const p = head((body[i] as { text: string }).text); if (!p) return null; recs.push({ ...p, line: (body[i] as { line: number }).line }); }
    let k = 0;
    for (let i = n; i < body.length; i++) { (recs[k % n] as { seq: string }).seq += stripSpaces((body[i] as { text: string }).text); k++; }
    if (k % n !== 0) return null;
  } else {
    let cur: { name: string; seq: string; line: number } | null = null;
    for (const b of body) {
      if (cur === null || cur.seq.length >= cols) {
        if (recs.length >= n) return null;
        const p = head(b.text);
        if (!p) return null;
        cur = { ...p, line: b.line };
        recs.push(cur);
      } else cur.seq += stripSpaces(b.text);
    }
  }
  if (recs.length !== n) return null;
  if (recs.some((r) => r.seq.length !== cols)) return null;
  return recs.map((r) => ({ header: r.name, seq: r.seq, line: r.line }));
}

function stockholm(lines: readonly string[]): Body {
  const issues: ImportIssue[] = [];
  const names: string[] = [];
  const firstLine = new Map<string, number>();
  const seqs = new Map<string, string>();
  let markup = 0, ended = false, sawHeader = false;
  for (let i = 0; i < lines.length; i++) {
    const t = (lines[i] as string).replace(/\s+$/, '');
    const ln = i + 1;
    if (t === '') continue;
    if (/^# STOCKHOLM\b/.test(t)) {
      if (sawHeader) return fail(err(`Line ${ln}: this file holds more than one alignment.`, ln, 'Split the file so that each alignment is in its own file.', 'MULTIPLE_ALIGNMENTS'));
      sawHeader = true;
      continue;
    }
    if (!sawHeader) return fail(err('The first line should be “# STOCKHOLM 1.0”.', ln));
    if (t === '//') { ended = true; if (lines.slice(i + 1).some((l) => l.trim() !== '')) return fail(err('This file holds more than one alignment.', ln + 1, 'Split the file so that each alignment is in its own file.', 'MULTIPLE_ALIGNMENTS')); break; }
    if (t.startsWith('#')) { markup++; continue; }
    const m = /^(\S+)\s+(\S+)$/.exec(t);
    if (!m) return fail(err(`Line ${ln} is not a sequence line (name, then the sequence with no spaces).`, ln));
    const name = m[1] as string;
    if (!seqs.has(name)) { names.push(name); firstLine.set(name, ln); seqs.set(name, ''); }
    seqs.set(name, (seqs.get(name) as string) + (m[2] as string));
  }
  if (!ended) return fail(err('The alignment does not end with “//”; the file may be cut short.', lines.length));
  if (names.length === 0) return fail(err('The file has no sequences.', undefined));
  const records = names.map((n) => ({ header: n, seq: seqs.get(n) as string, line: firstLine.get(n) as number }));
  const w = (records[0] as AlignmentRecord).seq.length;
  const bad = records.find((r) => r.seq.length !== w);
  if (bad) return fail(err(`“${bad.header}” has ${bad.seq.length} columns but “${(records[0] as AlignmentRecord).header}” has ${w}.`, bad.line));
  if (markup > 0) issues.push(warn(`${markup} annotation or comment line(s) (# lines) were ignored; only the sequences are kept.`));
  return { records, issues };
}

/**
 * GCG MSF (PileUp). The header ends with a line ending in `..`; the `Name:` lines list the records with their lengths; `//` starts
 * the interleaved blocks of `name  residues`, which may be preceded by a coordinate line. Gaps are written `.` (inside a
 * sequence) or `~` (an unknown end) in this format and are read as `-`, which the file is told about. The checksums are not
 * verified: they are GCG's own and a mismatch would only mean another program wrote them differently.
 */
function msf(lines: readonly string[]): Body {
  const issues: ImportIssue[] = [];
  const first = lines.findIndex((l) => l.trim() !== '');
  let at = first;
  let header = -1;
  for (; at < lines.length; at++) if (/\bMSF:\s*\d+/.test(lines[at] as string) && /\.\.\s*$/.test((lines[at] as string).trimEnd())) { header = at; break; }
  if (header < 0) return fail(err('The line that starts “MSF:” and ends with “..” was not found.', first + 1));
  const count = /\bMSF:\s*(\d+)/.exec(lines[header] as string);
  const width = Number(count?.[1] ?? 0);
  const names: string[] = [];
  const lengths = new Map<string, number>();
  const firstLine = new Map<string, number>();
  let i = header + 1;
  for (; i < lines.length; i++) {
    const t = (lines[i] as string).trim();
    if (t === '//') break;
    if (t === '') continue;
    const m = /^Name:\s*(\S+)(?:\s+oo)?\s+Len:\s*(\d+)\b/.exec(t);
    if (!m) return fail(err(`Line ${i + 1} should be a “Name:” line or “//”.`, i + 1));
    if (lengths.has(m[1] as string)) return fail(err(`The name “${m[1]}” appears twice in the list of names.`, i + 1));
    names.push(m[1] as string);
    lengths.set(m[1] as string, Number(m[2]));
    firstLine.set(m[1] as string, i + 1);
  }
  if (i >= lines.length) return fail(err('The list of names does not end with “//”; the file may be cut short.', lines.length));
  if (names.length === 0) return fail(err('The file lists no sequences.', header + 1));
  const seqs = new Map<string, string>(names.map((n) => [n, '']));
  let gapSpelling = 0;
  for (i += 1; i < lines.length; i++) {
    const t = (lines[i] as string).trim();
    if (t === '') continue;
    const words = t.split(/\s+/);
    const name = words[0] as string;
    if (!seqs.has(name)) {
      // a coordinate line above a block: numbers only
      if (words.every((w) => /^\d+$/.test(w)) && words.length <= 2) continue;
      return fail(err(`Line ${i + 1} starts with “${name.slice(0, 40)}”, which is not in the list of names.`, i + 1));
    }
    if (words.length < 2) return fail(err(`Line ${i + 1} has a name and no sequence.`, i + 1));
    const chunk = words.slice(1).join('');
    gapSpelling += (chunk.match(/[.~]/g) ?? []).length;
    seqs.set(name, (seqs.get(name) as string) + chunk.replace(/[.~]/g, '-'));
  }
  const records = names.map((n) => ({ header: n, seq: seqs.get(n) as string, line: firstLine.get(n) as number }));
  for (const r of records) {
    if (r.seq.length !== width) return fail(err(`“${r.header}” has ${r.seq.length} columns but the header says ${width}.`, r.line));
    if (r.seq.length !== lengths.get(r.header)) return fail(err(`“${r.header}” has ${r.seq.length} columns but its Name: line says Len: ${lengths.get(r.header)}.`, r.line));
  }
  if (gapSpelling > 0) issues.push(warn(`${gapSpelling.toLocaleString('en-US')} gap symbol(s) written “.” or “~” in this format were read as “-”.`));
  return { records, issues };
}

// ---------------------------------------------------------------------------------------------------------------- writing

export class AlignmentExportError extends Error {
  constructor(message: string, readonly action: string) { super(message); this.name = 'AlignmentExportError'; }
}

export interface ExportNames { names: string[]; shortened: number; longest: number }

/**
 * The names a Clustal or PHYLIP file can carry. Both formats separate the name from the sequence by white space, so a name
 * cannot contain it. With `whole` any name with white space is refused; with `first-word` the first word is used, and the
 * result is refused if two records would then share a name. Nothing is cut silently: the number of shortened names is returned.
 */
export function exportNames(headers: readonly string[], mode: 'whole' | 'first-word', format: AlignmentFormat): ExportNames {
  const bad = format === 'phylip' ? /[()[\]:;,]/ : null;
  const names: string[] = [];
  let shortened = 0;
  headers.forEach((h, i) => {
    let n = h;
    if (/\s/.test(h) || h === '') {
      if (mode === 'whole') throw new AlignmentExportError(`The name of record ${i + 1} contains a space or is empty${h ? ` (“${h.slice(0, 40)}${h.length > 40 ? '…' : ''}”)` : ''}. ${FORMAT_LABEL[format]} files cannot hold it.`, 'Rename the record, or export using the first word of each name.');
      n = h.trim().split(/\s+/)[0] ?? '';
      if (n === '') throw new AlignmentExportError(`Record ${i + 1} has no name to use.`, 'Rename the record first.');
      shortened++;
    }
    if ((format === 'stockholm' && (n.startsWith('#') || n.startsWith('/'))) || (format === 'msf' && (n.startsWith('!') || n === '//' || n.endsWith(' oo')))) {
      throw new AlignmentExportError(`The name of record ${i + 1} (“${n.slice(0, 40)}”) would be read as markup in a ${FORMAT_LABEL[format]} file.`, 'Rename the record first.');
    }
    if (bad?.test(n)) throw new AlignmentExportError(`The name of record ${i + 1} (“${n.slice(0, 40)}”) contains a character that PHYLIP programs cannot read: ( ) [ ] : ; ,`, 'Rename the record first.');
    names.push(n);
  });
  const seen = new Map<string, number>();
  names.forEach((n, i) => {
    if (seen.has(n)) throw new AlignmentExportError(`Records ${(seen.get(n) as number) + 1} and ${i + 1} would both be named “${n.slice(0, 40)}”. The file could not tell them apart.`, 'Rename one of them first.');
    seen.set(n, i);
  });
  return { names, shortened, longest: names.reduce((m, n) => Math.max(m, n.length), 0) };
}

function checkRows(rows: readonly string[]): number {
  const w = rows[0]?.length ?? 0;
  if (rows.length === 0 || w === 0) throw new AlignmentExportError('There is nothing to write.', 'Open a case with sequences.');
  if (rows.some((r) => r.length !== w)) throw new AlignmentExportError('The records have different lengths, so this is not an alignment.', 'Align the records first, or export FASTA.');
  return w;
}

/** Clustal: blocks of 60 columns, name column padded, a blank conservation line after each block. Residue counts are not written. */
export function serializeClustal(names: readonly string[], rows: readonly string[]): Buffer {
  const w = checkRows(rows);
  const pad = names.reduce((m, n) => Math.max(m, n.length), 0) + 6;
  const out: string[] = ['CLUSTAL W multiple sequence alignment (written by Sequence Studio)', '', ''];
  for (let at = 0; at < w; at += 60) {
    rows.forEach((r, i) => out.push((names[i] as string).padEnd(pad) + r.slice(at, at + 60)));
    out.push(' '.repeat(pad + Math.min(60, w - at)), '');
  }
  return Buffer.from(out.join('\n') + '\n', 'utf8');
}

/** Relaxed PHYLIP, interleaved: a count line, then blocks of 50 columns in groups of ten. Names are written whole. */
export function serializePhylip(names: readonly string[], rows: readonly string[]): Buffer {
  const w = checkRows(rows);
  const pad = Math.max(10, names.reduce((m, n) => Math.max(m, n.length), 0)) + 2;
  const group = (s: string) => (s.match(/.{1,10}/g) ?? []).join(' ');
  const out: string[] = [` ${rows.length} ${w}`];
  for (let at = 0; at < w; at += 50) {
    rows.forEach((r, i) => out.push((at === 0 ? (names[i] as string).padEnd(pad) : ' '.repeat(pad)) + group(r.slice(at, at + 50))));
    if (at + 50 < w) out.push('');
  }
  return Buffer.from(out.join('\n') + '\n', 'utf8');
}

/**
 * Stockholm 1.0, interleaved in blocks of 60 columns: sequences only, one `name  row` line per record, closed by `//`. No
 * annotation or comment line is written, so a reader has nothing to ignore.
 */
export function serializeStockholm(names: readonly string[], rows: readonly string[]): Buffer {
  const w = checkRows(rows);
  const pad = names.reduce((m, n) => Math.max(m, n.length), 0) + 2;
  const out: string[] = ['# STOCKHOLM 1.0', ''];
  for (let at = 0; at < w; at += 60) {
    rows.forEach((r, i) => out.push((names[i] as string).padEnd(pad) + r.slice(at, at + 60)));
    out.push('');
  }
  out.push('//');
  return Buffer.from(out.join('\n') + '\n', 'utf8');
}

/** The GCG checksum of a sequence, as in Biopython's `Bio.SeqUtils.CheckSum.gcg`: position weights 1 to 57 on upper-case characters. */
export function gcgChecksum(seq: string): number {
  let index = 0;
  let sum = 0;
  for (const ch of seq) {
    index += 1;
    sum += index * ch.toUpperCase().charCodeAt(0);
    if (index === 57) index = 0;
  }
  return sum % 10000;
}

/**
 * GCG MSF (PileUp), blocks of 50 columns in groups of ten with a coordinate line. Gaps are written as `.`, the GCG spelling for a
 * gap inside a sequence (the `~` of GCG for an unknown end is never invented). Each `Check:` is the GCG checksum of the sequence
 * without its gaps; it was computed here and was not compared with GCG's own software, which was not available.
 */
export function serializeMsf(names: readonly string[], rows: readonly string[], type: 'N' | 'P'): Buffer {
  const w = checkRows(rows);
  const plain = rows.map((r) => r.split('-').join(''));
  const checks = plain.map(gcgChecksum);
  const total = checks.reduce((a, b) => a + b, 0) % 10000;
  const pad = Math.max(...names.map((n) => n.length)) + 2;
  const out: string[] = [
    type === 'N' ? '!!NA_MULTIPLE_ALIGNMENT 1.0' : '!!AA_MULTIPLE_ALIGNMENT 1.0',
    '',
    `   MSF: ${w}  Type: ${type}  Check: ${total}  ..`,
    '',
  ];
  names.forEach((n, i) => out.push(` Name: ${n.padEnd(pad - 2)} Len: ${String(w).padStart(5)}  Check: ${String(checks[i]).padStart(5)}  Weight: 1.00`));
  out.push('', '//', '');
  const group = (s: string) => (s.match(/.{1,10}/g) ?? []).join(' ');
  for (let at = 0; at < w; at += 50) {
    const end = Math.min(w, at + 50);
    const left = String(at + 1);
    out.push(' '.repeat(pad) + left + ' '.repeat(Math.max(1, Math.min(50, end - at) + Math.floor((Math.min(50, end - at) - 1) / 10) - left.length - String(end).length)) + String(end));
    rows.forEach((r, i) => out.push((names[i] as string).padEnd(pad) + group(r.slice(at, at + 50).split('-').join('.'))));
    out.push('');
  }
  return Buffer.from(out.join('\n'), 'utf8');
}
