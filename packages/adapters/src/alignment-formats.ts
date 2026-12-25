/**
 * Readers for alignment files written by other programs: Clustal (.aln), PHYLIP (interleaved or sequential, relaxed or strict
 * names), Stockholm (one or several alignments, sequences only; a file with several is opened one alignment at a time), GCG MSF and
 * NEXUS. They produce the same records a FASTA file would. Nothing is repaired or guessed: a count that does not match, a row of
 * another length or an unreadable name is refused with a line number. Alignment markup that has no place in a sequence record
 * (Clustal consensus lines, Stockholm annotation) is counted and reported as not read, never silently dropped. Gap spelling is
 * not changed here, except where the format itself spells a gap two ways (MSF `.` and `~`, Stockholm `.`), which is read as `-`
 * and said so; the usual profile check judges the rest afterwards.
 */
import type { ImportIssue } from '@seqstudio/contracts';
import { parseNexus } from './nexus.js';

export const ALIGNMENT_PARSER_VERSION = 'alignment-formats-4';
export type AlignmentFormat = 'clustal' | 'phylip' | 'stockholm' | 'nexus' | 'msf';
export interface AlignmentRecord { header: string; seq: string; line: number }
export interface AlignmentParse { format: AlignmentFormat; records: AlignmentRecord[]; issues: ImportIssue[]; label: string; alignments?: AlignmentChoice[]; alignment?: number }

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
  // GCG PileUp files that other programs wrote often have no "!!" line and no "PileUp" line: only the header line that ends in "..".
  if (lines.some((l) => /\bMSF:\s*\d+\s+Type:\s*[NP]\b.*\.\.\s*$/.test(l))) return 'msf';
  if (/^(CLUSTAL|MUSCLE|MSAPROBS|PROBCONS|KALIGN)\b/i.test(f) || /multiple sequence alignment|alignment in ClustalW format/i.test(f)) return 'clustal';
  if (/^\d+[ \t]+\d+([ \t]+[A-Za-z]+)*[ \t]*$/.test(f)) return 'phylip';
  return null;
}

export function parseAlignmentLines(format: AlignmentFormat, lines: readonly string[], alignment?: number): AlignmentParse {
  const r = format === 'clustal' ? clustal(lines) : format === 'phylip' ? phylip(lines) : format === 'nexus' ? nexus(lines) : format === 'msf' ? msf(lines) : stockholm(lines, alignment);
  return { format, ...r, label: FORMAT_LABEL[format] };
}

type Body = { records: AlignmentRecord[]; issues: ImportIssue[]; alignments?: AlignmentChoice[]; alignment?: number };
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

/** One alignment of a Stockholm file, listed so that a file with several can be opened one at a time. */
export interface AlignmentChoice {
  /** One-based position in the file. */
  index: number;
  /** `#=GF ID`, `#=GF AC` and `#=GF DE` of the alignment, when it has them. */
  id: string | null;
  accession: string | null;
  description: string | null;
  sequences: number;
  columns: number | null;
  /** One-based line of its `# STOCKHOLM` line. */
  line: number;
  /** Why this alignment cannot be opened (the others still can), or null. */
  problem: string | null;
}

interface StockholmPart extends AlignmentChoice {
  records: AlignmentRecord[];
  markup: { gf: number; gs: number; gr: number; gc: number; other: number };
  dots: number;
  error: ImportIssue | null;
}

/**
 * Stockholm 1.0: one or more alignments, each from `# STOCKHOLM 1.0` to `//`. Sequence lines are `name  row`, interleaved blocks are
 * joined per name. Markup (`#=GF` for the file, `#=GS` for a sequence, `#=GR` for the residues of a sequence, `#=GC` for the columns,
 * and plain `#` comments) is counted and named in the import notes; it is not read into the case, and the case keeps the file as it
 * was written. `.` and `-` are both gaps in this format (HMMER writes `.` in insert columns); both are read as `-`.
 */
function stockholmParts(lines: readonly string[]): { parts: StockholmPart[]; fatal: ImportIssue | null } {
  const parts: StockholmPart[] = [];
  type Open = { part: StockholmPart; names: string[]; firstLine: Map<string, number>; seqs: Map<string, string> };
  const hold: { cur: Open | null } = { cur: null };
  const finish = (ln: number, ended: boolean): void => {
    if (!hold.cur) return;
    const { part, names, firstLine, seqs } = hold.cur;
    hold.cur = null;
    const fail1 = (i: ImportIssue): void => { part.error = i; part.problem = i.message; };
    if (!ended) return fail1(err('The alignment does not end with “//”; the file may be cut short.', ln));
    if (names.length === 0) return fail1(err('The file has no sequences.', undefined));
    part.records = names.map((n) => ({ header: n, seq: (seqs.get(n) as string).replace(/\./g, '-'), line: firstLine.get(n) as number }));
    part.sequences = part.records.length;
    part.columns = (part.records[0] as AlignmentRecord).seq.length;
    const bad = part.records.find((r) => r.seq.length !== part.columns);
    if (bad) fail1(err(`“${bad.header}” has ${bad.seq.length} columns but “${(part.records[0] as AlignmentRecord).header}” has ${part.columns}.`, bad.line));
  };
  for (let i = 0; i < lines.length; i++) {
    const t = (lines[i] as string).replace(/\s+$/, '');
    const ln = i + 1;
    if (t === '') continue;
    if (/^# STOCKHOLM\b/.test(t)) {
      if (hold.cur) finish(ln, false);
      const part: StockholmPart = {
        index: parts.length + 1, id: null, accession: null, description: null, sequences: 0, columns: null, line: ln, problem: null,
        records: [], markup: { gf: 0, gs: 0, gr: 0, gc: 0, other: 0 }, dots: 0, error: null,
      };
      parts.push(part);
      hold.cur = { part, names: [], firstLine: new Map(), seqs: new Map() };
      continue;
    }
    const cur = hold.cur;
    if (!cur) {
      return { parts, fatal: parts.length === 0
        ? err('The first line should be “# STOCKHOLM 1.0”.', ln)
        : err(`Line ${ln}: this is not the start of another alignment (“# STOCKHOLM 1.0”). Text after the end of an alignment is not read.`, ln, 'Remove it or move it into a comment line that starts with “#”. The file was not changed.', 'STOCKHOLM_TRAILING') };
    }
    if (t === '//') { finish(ln, true); continue; }
    if (t.startsWith('#')) {
      const m = /^#=(GF|GS|GR|GC)\s+(\S+)\s*(.*)$/.exec(t);
      if (!m) { cur.part.markup.other++; continue; }
      cur.part.markup[(m[1] as string).toLowerCase() as 'gf' | 'gs' | 'gr' | 'gc']++;
      if (m[1] === 'GF') {
        const v = (m[3] as string).trim();
        if (m[2] === 'ID' && cur.part.id === null) cur.part.id = v;
        else if (m[2] === 'AC' && cur.part.accession === null) cur.part.accession = v;
        else if (m[2] === 'DE' && cur.part.description === null) cur.part.description = v;
      }
      continue;
    }
    const m = /^(\S+)\s+(\S+)$/.exec(t);
    if (!m) {
      cur.part.error = err(`Line ${ln} is not a sequence line (name, then the sequence with no spaces).`, ln);
      cur.part.problem = cur.part.error.message;
      continue;
    }
    const name = m[1] as string;
    if (!cur.seqs.has(name)) { cur.names.push(name); cur.firstLine.set(name, ln); cur.seqs.set(name, ''); }
    cur.seqs.set(name, (cur.seqs.get(name) as string) + (m[2] as string));
    cur.part.dots += ((m[2] as string).match(/\./g) ?? []).length;
  }
  if (hold.cur) finish(lines.length, false);
  if (parts.length === 0) return { parts, fatal: err('The first line should be “# STOCKHOLM 1.0”.', 1) };
  return { parts, fatal: null };
}

function stockholm(lines: readonly string[], alignment = 1): Body {
  const { parts, fatal } = stockholmParts(lines);
  if (fatal) return fail(fatal);
  const choices: AlignmentChoice[] = parts.map((p) => ({ index: p.index, id: p.id, accession: p.accession, description: p.description, sequences: p.sequences, columns: p.columns, line: p.line, problem: p.problem }));
  const at = Math.min(Math.max(1, Math.trunc(alignment) || 1), parts.length);
  const part = parts[at - 1] as StockholmPart;
  if (part.error) return { records: [], issues: [part.error], alignments: choices, alignment: at };
  const issues: ImportIssue[] = [];
  if (parts.length > 1) {
    const names = choices.slice(0, 3).map((c) => `“${c.id ?? `alignment ${c.index}`}”`).join(', ');
    issues.push({
      severity: 'info', code: 'STOCKHOLM_SEVERAL',
      message: `This file holds ${parts.length.toLocaleString('en-US')} alignments (${names}${parts.length > 3 ? ', …' : ''}). Alignment ${at} is shown; each alignment of a file opens as its own case.`,
      action: 'Choose another alignment in this window to open it.',
    });
  }
  const mk = part.markup;
  const total = mk.gf + mk.gs + mk.gr + mk.gc + mk.other;
  if (total > 0) {
    const bits = [
      mk.gf > 0 ? `${mk.gf.toLocaleString('en-US')} #=GF (about the alignment)` : '', mk.gs > 0 ? `${mk.gs.toLocaleString('en-US')} #=GS (about a sequence)` : '',
      mk.gr > 0 ? `${mk.gr.toLocaleString('en-US')} #=GR (about the residues of a sequence)` : '', mk.gc > 0 ? `${mk.gc.toLocaleString('en-US')} #=GC (about the columns)` : '',
      mk.other > 0 ? `${mk.other.toLocaleString('en-US')} other # line${mk.other === 1 ? '' : 's'}` : '',
    ].filter((x) => x !== '');
    issues.push(warn(`Markup is not read into the case: ${bits.join(', ')}. The case keeps the file as it was written, markup included, and “Export original copy” gives it back unchanged.`, 'STOCKHOLM_MARKUP'));
  }
  if (part.dots > 0) {
    issues.push(warn(`${part.dots.toLocaleString('en-US')} gap symbol(s) written “.” in this format were read as “-”. (HMMER and Infernal write “.” for a gap in an insert column and “-” for a deletion; the case text does not tell them apart, the file does.)`, 'STOCKHOLM_GAP'));
  }
  return { records: part.records, issues, alignments: choices, alignment: at };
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
  const declared = new Map<string, number>();
  const firstLine = new Map<string, number>();
  let i = header + 1;
  for (; i < lines.length; i++) {
    const t = (lines[i] as string).trim();
    if (t === '//') break;
    if (t === '') continue;
    const m = /^Name:\s*(\S+)(?:\s+oo)?\s+Len:\s*(\d+)\b(?:\s+Check:\s*(\d+))?/.exec(t);
    if (!m) return fail(err(`Line ${i + 1} should be a “Name:” line or “//”.`, i + 1));
    if (lengths.has(m[1] as string)) return fail(err(`The name “${m[1]}” appears twice in the list of names.`, i + 1));
    names.push(m[1] as string);
    lengths.set(m[1] as string, Number(m[2]));
    if (m[3] !== undefined) declared.set(m[1] as string, Number(m[3]));
    firstLine.set(m[1] as string, i + 1);
  }
  if (i >= lines.length) return fail(err('The list of names does not end with “//”; the file may be cut short.', lines.length));
  if (names.length === 0) return fail(err('The file lists no sequences.', header + 1));
  const seqs = new Map<string, string>(names.map((n) => [n, '']));
  // the sequences as the file spells them (gaps as "." or "~"): GCG's checksum is worked out on that spelling
  const spelled = new Map<string, string>(names.map((n) => [n, '']));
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
    spelled.set(name, (spelled.get(name) as string) + chunk);
    seqs.set(name, (seqs.get(name) as string) + chunk.replace(/[.~]/g, '-'));
  }
  const records = names.map((n) => ({ header: n, seq: seqs.get(n) as string, line: firstLine.get(n) as number }));
  for (const r of records) {
    if (r.seq.length !== width) {
      const lens = new Set(records.map((x) => x.seq.length));
      const lenLines = records.every((x) => lengths.get(x.header) === r.seq.length);
      return fail(err(
        `“${r.header}” has ${r.seq.length} columns but the header says ${width}.`, r.line,
        lens.size === 1 && lenLines
          ? `Every sequence and every “Len:” says ${r.seq.length} columns; only the number after “MSF:” differs, which some programs fill with something else (for example the number of sequences). Nothing is repaired: correct that number, or write the alignment again.`
          : undefined,
      ));
    }
    if (r.seq.length !== lengths.get(r.header)) return fail(err(`“${r.header}” has ${r.seq.length} columns but its Name: line says Len: ${lengths.get(r.header)}.`, r.line));
  }
  if (gapSpelling > 0) issues.push(warn(`${gapSpelling.toLocaleString('en-US')} gap symbol(s) written “.” or “~” in this format were read as “-”.`));
  // The checksums are GCG's own; a nonzero one that does not match was not written for these sequences (edited since, or counted differently).
  const checked = records.filter((r) => (declared.get(r.header) ?? 0) !== 0);
  const wrong = checked.filter((r) => gcgChecksum(spelled.get(r.header) as string) !== declared.get(r.header));
  if (wrong.length > 0) {
    issues.push(warn(`${wrong.length.toLocaleString('en-US')} of ${checked.length.toLocaleString('en-US')} sequence(s) do not match their “Check:” value (${wrong.slice(0, 3).map((r) => `“${r.header.slice(0, 40)}”`).join(', ')}${wrong.length > 3 ? ', …' : ''}). The file may have been edited after it was written, or written by a program that counts differently. The sequences are read as written.`, 'MSF_CHECKSUM'));
  }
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
 * gap inside a sequence (the `~` of GCG for an unknown end is never invented). Each `Check:` is the GCG checksum of the sequence as
 * written, gaps included: that is how GCG's own PileUp files are checked (the checksums of 14 sequences of three such files from GCG
 * software are reproduced exactly, and so are their file totals).
 */
export function serializeMsf(names: readonly string[], rows: readonly string[], type: 'N' | 'P'): Buffer {
  const w = checkRows(rows);
  // GCG works its checksum out on the sequence as written to the file, gaps included (as "."): checked against three PileUp files that GCG wrote
  const checks = rows.map((r) => gcgChecksum(r.split('-').join('.')));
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
