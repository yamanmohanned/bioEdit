/**
 * GenBank flat-file reader (sequence records, header fields, feature table and locations), written from the public
 * INSDC/GenBank feature-table description and checked against Biopython SeqIO.
 *
 * What it does: reads every record of the file, takes the sequence exactly as written in ORIGIN (case kept, spaces and the
 * running numbers removed), checks it against the length LOCUS declares, and reads the feature table far enough to count
 * features and qualifiers, parse every location (complement, join, order, fuzzy and partial ends, between-base sites, remote
 * references) and report locations that cannot be read or fall outside the sequence. Nothing is repaired or guessed.
 *
 * What it does not do: carry features into the case. The case keeps the sequence; the file itself is kept unchanged as the
 * source, and the import preview says what is not carried. Records with no sequence (CONTIG or an empty ORIGIN) are refused.
 */
import type { ImportIssue } from '@seqstudio/contracts';

export interface GenbankLocationPart { start: number; end: number; strand: 1 | -1; startPartial: boolean; endPartial: boolean; betweenBases: boolean; fuzzy: boolean; remote: string | null }
export type GenbankLocation =
  | { ok: true; operator: 'join' | 'order' | 'bond' | null; parts: GenbankLocationPart[]; strand: 1 | -1 | 0; text: string }
  | { ok: false; reason: string; text: string };

export interface GenbankFeature {
  key: string; location: string; line: number; qualifiers: { name: string; value: string | null }[]; parsed: GenbankLocation;
  /** Names of quoted qualifiers that never reached a closing quotation mark; their value is the text as read, without the opening one. */
  unclosed?: string[];
  /**
   * Set on a feature read from GFF3: the columns and attributes as the file gave them, so that writing it again does not have to guess
   * which entries of `qualifiers` came from a column (source, score, phase, strand) and which were attributes.
   */
  gff?: {
    source: string; score: string; strand: '+' | '-' | '.' | '?';
    /** One phase per part, in ascending order of position (the order of the parts in the location text read as written). */
    phases: string[];
    /** The attribute column, one entry per value, as decoded. */
    attrs: { name: string; value: string | null }[];
  };
}

export interface GenbankRecord {
  /** The identifier: the VERSION value when present, else the first accession, else the LOCUS name. */
  id: string;
  locus: string;
  accession: string | null;
  /** Every accession of the record, the first being `accession`. */
  accessions?: string[];
  version: string | null;
  description: string;
  moleculeType: string | null;
  topology: 'linear' | 'circular' | null;
  division: string | null;
  date: string | null;
  declaredLength: number | null;
  unit: 'bp' | 'aa' | null;
  organism: string | null;
  seq: string;
  features: GenbankFeature[];
  /** One-based line of the LOCUS line. */
  line: number;
  /** Header sections that are read and not carried into a case (REFERENCE, COMMENT, ...), by keyword. */
  otherSections: string[];
  /**
   * Those header sections exactly as written (keyword line and continuation lines), kept so a record can be written back out in the
   * same format without losing them. Fields the writer rebuilds (LOCUS, DEFINITION, ACCESSION, VERSION, BASE COUNT) are not in it.
   */
  headerRaw?: { code: string; lines: string[] }[];
}

export interface GenbankParse { records: GenbankRecord[]; issues: ImportIssue[] }

export const err = (issues: ImportIssue[], code: string, message: string, line?: number, action = 'Check the file or export it again from the program that wrote it. The file was not changed.'): void => {
  issues.push({ severity: 'error', code, message, ...(line !== undefined ? { line } : {}), action });
};
export const warn = (issues: ImportIssue[], code: string, message: string, line?: number): void => {
  issues.push({ severity: 'warning', code, message, ...(line !== undefined ? { line } : {}) });
};

export function looksLikeGenbank(text: string): boolean {
  return /^\s*LOCUS\s/.test(text.slice(0, 2048));
}

// ---------------------------------------------------------------------------------------------------------------- locations

class Cursor {
  i = 0;
  constructor(readonly s: string) {}
  peek(n = 1): string { return this.s.slice(this.i, this.i + n); }
  eof(): boolean { return this.i >= this.s.length; }
  eat(t: string): boolean { if (this.s.startsWith(t, this.i)) { this.i += t.length; return true; } return false; }
}

/** Parse one location string. `length` is used only to check that exact positions lie inside the sequence. */
export function parseLocation(text: string, length: number | null, topology: 'linear' | 'circular' | null = null): GenbankLocation {
  const s = text.replace(/\s+/g, '');
  const c = new Cursor(s);
  const fail = (reason: string): GenbankLocation => ({ ok: false, reason, text });
  if (s === '') return fail('the location is empty');

  const num = (): number | null => {
    const m = /^\d+/.exec(c.s.slice(c.i));
    if (!m) return null;
    c.i += m[0].length;
    const v = Number(m[0]);
    return Number.isSafeInteger(v) ? v : null;
  };
  /** One position: [<|>]n, or (a.b) for "somewhere between a and b". Returns the number used and whether it is inexact. */
  const pos = (): { v: number; partial: boolean; fuzzy: boolean } | null => {
    let partial = false;
    if (c.eat('<') || c.eat('>')) partial = true;
    if (c.eat('(')) {
      const a = num();
      if (a === null || !c.eat('.')) return null;
      const b = num();
      if (b === null || !c.eat(')') || b < a) return null;
      return { v: a, partial, fuzzy: true };
    }
    const v = num();
    return v === null ? null : { v, partial, fuzzy: false };
  };

  const range = (strand: 1 | -1): GenbankLocationPart | null => {
    // optional remote reference: ACCESSION.version:
    let remote: string | null = null;
    const r = /^[A-Za-z_][A-Za-z0-9_.]*:/.exec(c.s.slice(c.i));
    if (r) { remote = r[0].slice(0, -1); c.i += r[0].length; }
    const a = pos();
    if (!a) return null;
    let end = a, between = false;
    if (c.eat('..')) { const b = pos(); if (!b) return null; end = b; }
    else if (c.eat('^')) { const b = pos(); if (!b) return null; end = b; between = true; }
    else if (c.peek() === '.' && c.peek(2) !== '..') { c.i++; const b = pos(); if (!b) return null; end = b; } // "a.b": one base within the range, kept as the range
    return { start: a.v, end: end.v, strand, startPartial: a.partial, endPartial: end.partial, betweenBases: between, fuzzy: a.fuzzy || end.fuzzy, remote };
  };

  const flip = (parts: GenbankLocationPart[]): GenbankLocationPart[] => parts.map((p) => ({ ...p, strand: (p.strand === 1 ? -1 : 1) as 1 | -1 })).reverse();
  let outer: 'join' | 'order' | 'bond' | null = null;
  let bad: string | null = null;

  const element = (strand: 1 | -1): GenbankLocationPart[] | null => {
    if (c.eat('complement(')) {
      const inner = list(strand);
      if (!inner || !c.eat(')')) return null;
      return flip(inner);
    }
    for (const op of ['join', 'order', 'bond'] as const) {
      if (c.eat(`${op}(`)) {
        outer ??= op; // nested operators (for example join(bond(84),bond(115))) are read; the outermost one is reported
        const inner = list(strand);
        if (!inner || !c.eat(')')) return null;
        return inner;
      }
    }
    if (c.peek(4) === 'gap(' || c.peek(7) === 'one-of(' || c.peek(7) === 'one_of(') { bad = 'a gap() or one-of() location is not supported'; return null; }
    const r = range(strand);
    return r ? [r] : null;
  };
  const list = (strand: 1 | -1): GenbankLocationPart[] | null => {
    const out: GenbankLocationPart[] = [];
    for (;;) {
      const e = element(strand);
      if (!e) return null;
      out.push(...e);
      if (!c.eat(',')) return out;
    }
  };

  const parts = element(1);
  if (!parts || !c.eof()) return fail(bad ?? 'the location text does not follow the GenBank location syntax');

  const top = parts.every((p) => p.strand === parts[0]?.strand) ? (parts[0]?.strand ?? 0) : 0;
  for (const p of parts) {
    if (p.remote !== null) continue;
    if (p.start < 1 || p.end < 1) return fail('a position is zero or negative');
    if (length !== null && (p.start > length || p.end > length)) return fail(`a position lies outside the sequence (length ${length})`);
    if (!p.betweenBases && p.start > p.end && !(topology === 'circular' && length !== null)) return fail('the start of a range is after its end (only a circular record can run across its origin)');
    if (p.betweenBases && p.end !== p.start + 1 && !(topology === 'circular' && length !== null && p.start === length && p.end === 1)) return fail('a between-bases site must name two neighbouring bases');
  }
  // A range whose start is after its end, in a circular record, runs across the origin: it is two parts (start..length, 1..end).
  const out: GenbankLocationPart[] = [];
  for (const p of parts) {
    if (p.remote === null && !p.betweenBases && p.start > p.end && length !== null) {
      const a = { ...p, end: length, endPartial: false }, b = { ...p, start: 1, startPartial: false };
      out.push(...(p.strand === 1 ? [a, b] : [b, a]));
    } else out.push(p);
  }
  return { ok: true, operator: outer, parts: out, strand: top, text };
}

// ---------------------------------------------------------------------------------------------------------------- records

interface Section { keyword: string; line: number; lines: { text: string; no: number }[]; raw: string[] }

export function splitFeatureTable(sec: { lines: { text: string; no: number }[] }, length: number | null, topology: 'linear' | 'circular' | null, issues: ImportIssue[]): GenbankFeature[] {
  const out: GenbankFeature[] = [];
  type Building = { key: string; loc: string; line: number; quals: { name: string; value: string | null; open: boolean; raw: string }[] };
  let cur: Building | null = null;
  let skipping = false;
  const finish = () => {
    if (!cur) return;
    const open = cur.quals.find((q) => q.open);
    if (open) warn(issues, 'GBK_QUALIFIER', `A quoted qualifier (/${open.name}) of the ${cur.key} feature that starts here has no closing quotation mark.`, cur.line);
    const unclosed = cur.quals.filter((q) => q.open).map((q) => q.name);
    out.push({
      key: cur.key, location: cur.loc, line: cur.line,
      qualifiers: cur.quals.map((q) => ({ name: q.name, value: q.open ? unquote(q.raw) : q.value })), parsed: parseLocation(cur.loc, length, topology),
      ...(unclosed.length > 0 ? { unclosed } : {}),
    });
    cur = null;
  };
  for (const { text, no } of sec.lines) {
    if (text.trim() === '') continue;
    const indent = /^ */.exec(text)![0].length;
    const body = text.trim();
    if (indent < 10) {
      finish();
      const m = /^(\S+)\s+(\S.*)$/.exec(body);
      if (!m) { warn(issues, 'GBK_FEATURE', `The feature “${body}” has no location and is not read.`, no); skipping = true; continue; }
      skipping = false;
      cur = { key: m[1] as string, loc: m[2] as string, line: no, quals: [] };
      continue;
    }
    if (!cur) { if (!skipping) warn(issues, 'GBK_FEATURE', 'A qualifier line comes before any feature and is not read.', no); continue; }
    const last = cur.quals[cur.quals.length - 1];
    if (last?.open) {
      // inside a quoted value: a doubled quote is a quote, a single one ends the value
      last.raw += (last.name === 'translation' ? '' : ' ') + body;
      if (closes(last.raw)) { last.open = false; last.value = unquote(last.raw); }
      continue;
    }
    if (body.startsWith('/')) {
      const m = /^\/([A-Za-z0-9_\-]+)(?:=(.*))?$/.exec(body);
      if (!m) { warn(issues, 'GBK_QUALIFIER', 'A qualifier line is not of the form /name or /name=value and is not read.', no); continue; }
      const val = m[2];
      if (val === undefined) cur.quals.push({ name: m[1] as string, value: null, open: false, raw: '' });
      else if (val.startsWith('"')) {
        const q = { name: m[1] as string, value: null as string | null, open: !closes(val), raw: val };
        if (!q.open) q.value = unquote(val);
        cur.quals.push(q);
      } else cur.quals.push({ name: m[1] as string, value: val, open: false, raw: val });
    } else if (last) {
      // continuation of an unquoted qualifier value
      last.value = (last.value ?? '') + ' ' + body;
    } else {
      cur.loc += body; // location continued on the next line
    }
  }
  finish();
  return out;
}

/**
 * True when a quoted value (starting with ") is complete: the text ends with a quotation mark and the number of quotation
 * marks is even (a doubled "" inside the value is one escaped quote; stray quotes inside a value are counted the same way).
 */
function closes(raw: string): boolean {
  const t = raw.trimEnd();
  if (t.length < 2 || !t.endsWith('"')) return false;
  let n = 0;
  for (const ch of t) if (ch === '"') n++;
  return n % 2 === 0;
}
const unquote = (raw: string): string => raw.replace(/^"/, '').replace(/"\s*$/, '').replace(/""/g, '"');

export function parseGenbank(text: string): GenbankParse {
  const issues: ImportIssue[] = [];
  const records: GenbankRecord[] = [];
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

  let i = 0;
  const blank = (s: string) => s.trim() === '';
  while (i < lines.length) {
    while (i < lines.length && blank(lines[i] as string)) i++;
    if (i >= lines.length) break;
    const start = i;
    if (!/^LOCUS\s/.test(lines[i] as string)) {
      err(issues, 'GBK_FORMAT', `Expected a LOCUS line at the start of a record, found “${(lines[i] as string).slice(0, 40)}”.`, i + 1);
      return { records, issues };
    }
    // collect the record up to its "//" terminator
    const sections: Section[] = [];
    let cur: Section | null = null;
    let terminated = false;
    for (; i < lines.length; i++) {
      const ln = lines[i] as string;
      if (ln.startsWith('//')) { terminated = true; i++; break; }
      if (/^LOCUS\s/.test(ln) && i > start) break; // the next record starts without a terminator
      if (!/^\s/.test(ln) && ln !== '') {
        const m = /^(\S+)\s*(.*)$/.exec(ln)!;
        cur = { keyword: m[1] as string, line: i + 1, lines: [{ text: m[2] as string, no: i + 1 }], raw: [ln] };
        sections.push(cur);
      } else if (cur) { cur.lines.push({ text: ln, no: i + 1 }); cur.raw.push(ln); }
    }
    const first = sections[0] as Section;
    const rec = readRecord(sections, first.line, terminated, issues);
    if (rec) records.push(rec);
    if (!terminated && i >= lines.length) break;
  }
  if (records.length === 0 && !issues.some((x) => x.severity === 'error')) err(issues, 'GBK_FORMAT', 'No GenBank record was found.', undefined);
  return { records, issues };
}

function readRecord(sections: Section[], lineNo: number, terminated: boolean, issues: ImportIssue[]): GenbankRecord | null {
  const startErrors = issues.filter((x) => x.severity === 'error').length;
  const locusLine = (sections[0] as Section).lines[0]!.text;
  // LOCUS name length unit [mol-type] [topology] [division] [date]
  const lm = /^(\S+)\s+(\d+)\s*(bp|aa|BP|AA)\b\s*(.*)$/.exec(locusLine);
  let locus: string, declaredLength: number | null = null, unit: 'bp' | 'aa' | null = null, rest = '';
  if (lm) { locus = lm[1] as string; declaredLength = Number(lm[2]); unit = (lm[3] as string).toLowerCase() as 'bp' | 'aa'; rest = lm[4] as string; }
  else {
    locus = (/^(\S+)/.exec(locusLine)?.[1]) ?? '';
    warn(issues, 'GBK_LOCUS', 'The LOCUS line does not give a length and unit (bp or aa) in the usual place, so the sequence length cannot be checked against it.', lineNo);
    rest = locusLine;
  }
  const topology = /\b(linear|circular)\b/i.exec(rest)?.[1]?.toLowerCase() as 'linear' | 'circular' | undefined;
  const mol = /\b((?:ss-|ds-|ms-)?(?:genomic |unassigned )?(?:DNA|RNA|mRNA|tRNA|rRNA|cRNA|uRNA|snRNA|snoRNA|scRNA|ncRNA|tmRNA|mtDNA|cDNA)|[A-Za-z]*RNA)\b/.exec(rest)?.[1] ?? null;
  const division = /\b([A-Z]{3})\s+\d{1,2}-[A-Za-z]{3}-\d{4}\b/.exec(rest)?.[1] ?? null;
  const date = /\b(\d{1,2}-[A-Za-z]{3}-\d{4})\b/.exec(rest)?.[1] ?? null;

  const text = (sec: Section | undefined): string | null => (sec ? sec.lines.map((l) => l.text.trim()).filter((t) => t !== '').join(' ') : null);
  const sec = (k: string) => sections.find((s) => s.keyword === k);
  const defn = text(sec('DEFINITION'));
  const description = (defn ?? '').replace(/\.$/, '');
  const accs = (text(sec('ACCESSION')) ?? '').split(/\s+/).filter((a) => a !== '');
  const acc = accs[0] || null;
  const versionLine = text(sec('VERSION'));
  const version = versionLine ? (versionLine.split(/\s+/)[0] || null) : null;
  const orgSec = sec('SOURCE');
  const organism = orgSec ? (orgSec.lines.find((l) => /^\s*ORGANISM\s/.test(l.text))?.text.replace(/^\s*ORGANISM\s+/, '').trim() ?? null) : null;

  // sequence
  const origin = sec('ORIGIN');
  const hasContig = !!sec('CONTIG');
  let seq = '';
  let numberingWarned = false;
  if (origin) {
    for (const { text: t, no } of origin.lines) {
      if (no === origin.line) { if (t.trim() !== '') err(issues, 'GBK_ORIGIN', 'The ORIGIN line has text after the keyword.', no); continue; }
      if (t.trim() === '') continue;
      const m = /^\s*(\d+)?\s*([^\d]*)$/.exec(t);
      if (!m) { err(issues, 'GBK_SEQUENCE', 'A sequence line holds digits or symbols inside the sequence.', no); continue; }
      const letters = (m[2] as string).replace(/[ \t]/g, '');
      if (/[^A-Za-z]/.test(letters)) { err(issues, 'GBK_SEQUENCE', `A sequence line holds a symbol that is not a letter (“${(/[^A-Za-z]/.exec(letters) as RegExpExecArray)[0]}”).`, no); continue; }
      if (m[1] !== undefined && Number(m[1]) !== seq.length + 1 && !numberingWarned) { warn(issues, 'GBK_NUMBERING', `The position number at the start of this sequence line is ${m[1]}, but the sequence read so far has ${seq.length} symbols.`, no); numberingWarned = true; }
      seq += letters;
    }
  }
  if (hasContig && seq === '') err(issues, 'GBK_NO_SEQUENCE', `Record ${locus} is built from other records (a CONTIG line) and holds no sequence of its own.`, lineNo, 'Download the full sequence record (with its ORIGIN section) instead. The file was not changed.');
  else if (seq === '') err(issues, 'GBK_NO_SEQUENCE', `Record ${locus} has no sequence (its ORIGIN section is missing or empty).`, lineNo, 'Download the record with its sequence. The file was not changed.');
  if (seq !== '' && declaredLength !== null && seq.length !== declaredLength) err(issues, 'GBK_LENGTH', `Record ${locus} declares ${declaredLength} ${unit} on its LOCUS line, but its sequence has ${seq.length} symbols.`, lineNo, 'The file may be truncated or edited by hand. It was not changed and nothing was imported.');
  if (!terminated) warn(issues, 'GBK_NO_TERMINATOR', `Record ${locus} does not end with “//”.`, undefined);

  const ft = sec('FEATURES');
  const features = ft ? splitFeatureTable({ ...ft, lines: ft.lines.slice(1) }, seq.length || declaredLength, topology ?? null, issues) : [];
  for (const f of features) {
    if (!f.parsed.ok) warn(issues, 'GBK_LOCATION', `The ${f.key} feature “${f.location.length > 60 ? f.location.slice(0, 57) + '…' : f.location}” cannot be used: ${f.parsed.reason}.`, f.line);
  }
  if (issues.filter((x) => x.severity === 'error').length > startErrors) return null;

  const other = [...new Set(sections.map((s) => s.keyword).filter((k) => !['LOCUS', 'DEFINITION', 'ACCESSION', 'VERSION', 'FEATURES', 'ORIGIN', 'CONTIG'].includes(k)))];
  const id = version ?? acc ?? locus;
  const rebuilt = new Set(['LOCUS', 'DEFINITION', 'ACCESSION', 'VERSION', 'FEATURES', 'ORIGIN', 'CONTIG', 'BASE']);
  const headerRaw = sections.filter((x) => !rebuilt.has(x.keyword)).map((x) => ({ code: x.keyword, lines: trimBlankTail(x.raw) }));
  return { id, locus, accession: acc, accessions: accs, version, description, moleculeType: mol, topology: topology ?? null, division, date, declaredLength, unit, organism, seq, features, line: lineNo, otherSections: other, headerRaw };
}

const trimBlankTail = (lines: string[]): string[] => {
  let n = lines.length;
  while (n > 1 && (lines[n - 1] as string).trim() === '') n--;
  return lines.slice(0, n);
};

/** Counts of features by key, most frequent first, for a short loss notice. */
export function featureSummary(rec: GenbankRecord): string {
  const by = new Map<string, number>();
  for (const f of rec.features) by.set(f.key, (by.get(f.key) ?? 0) + 1);
  return [...by.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `${k} ${n}`).join(', ');
}
