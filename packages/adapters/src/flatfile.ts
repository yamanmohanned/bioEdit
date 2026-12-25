/**
 * GenBank and EMBL flat-file writers (header, feature table with locations and qualifiers, sequence block), written from the public
 * INSDC feature-table description and checked by reading the output back with Biopython SeqIO and with this program's own readers.
 *
 * Nothing is guessed. The caller decides what each field holds; the writer only lays it out (columns, wrapping, quoting) so that the
 * readers in genbank.ts and embl.ts, and Biopython, take back exactly what was meant:
 *  - a location is written from one-based inclusive parts, with complement()/join()/order()/bond(), <, > and a^b kept;
 *  - a quoted value is wrapped only at a single space between two non-space symbols (readers join wrapped lines with one space), a
 *    translation is wrapped anywhere (readers join it with nothing), and a word that does not fit stays whole on a long line;
 *  - the sequence is written exactly as given (case kept), 60 symbols to a line.
 */

/** One part of a location, one-based and inclusive. */
export interface FlatPart { start: number; end: number; strand: 1 | -1; startPartial: boolean; endPartial: boolean; between: boolean; remote: string | null }
export interface FlatFeature { key: string; location: string; qualifiers: { name: string; value: string | null }[] }

export interface FlatRecord {
  /** LOCUS name (GenBank) or ID name (EMBL): one word. */
  name: string;
  seq: string;
  protein: boolean;
  /** null: not stated (GenBank leaves the column blank; EMBL has no way to say so and gets linear). */
  topology: 'linear' | 'circular' | null;
  /** As written in a flat file's header: DNA, ds-DNA, mRNA, genomic DNA ... Converted to the target format's wording. */
  moleculeType: string | null;
  /** Three-letter division; null writes the format's "unclassified" code. */
  division: string | null;
  /** GenBank LOCUS date, DD-MON-YYYY. */
  date: string;
  /** Without a closing full stop; GenBank gets one added. */
  definition: string;
  /** All accessions, the primary one first. A lone "." is GenBank's and EMBL's "none" and is written as it came. */
  accessions: string[];
  /** "ACCESSION.n"; the EMBL ID line carries only n. */
  version: string | null;
  organism: string | null;
  /** Header sections of the imported file of the same format, as written; null when the header is built from the fields above only. */
  rawSections: { code: string; lines: string[] }[] | null;
  /** Free text to add to the record's comment. */
  notes: string[];
  features: FlatFeature[];
}

export const LINE_WIDTH = 79;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

export function flatDate(d: Date): string {
  return `${String(d.getUTCDate()).padStart(2, '0')}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}

/** One word usable as a LOCUS or ID name: the first word of a header, visible ASCII only, no ";" (EMBL field separator). */
export function flatName(header: string): string {
  const word = header.trim().split(/\s+/)[0] ?? '';
  const out = word.replace(/[^\x21-\x7e]/g, '_').replace(/;/g, '_');
  return out === '' ? 'record' : out;
}

// ---------------------------------------------------------------------------------------------------------------- locations

function partText(p: FlatPart): string {
  const pre = p.remote !== null ? `${p.remote}:` : '';
  if (p.between) return `${pre}${p.start}^${p.end}`;
  if (p.start === p.end && !p.startPartial && !p.endPartial) return `${pre}${p.start}`;
  return `${pre}${p.startPartial ? '<' : ''}${p.start}..${p.endPartial ? '>' : ''}${p.end}`;
}

/**
 * The location of a feature, from parts in the order a reader returns them (5' to 3' along the feature). All parts on the
 * minus strand are written as complement(join(...)) with the parts in ascending order; a mix of strands as join(complement(..),..).
 */
export function formatLocation(parts: readonly FlatPart[], operator: 'join' | 'order' | 'bond' | null): string {
  if (parts.length === 0) return '';
  const op = operator ?? (parts.length > 1 ? 'join' : null);
  const wrap = (inner: string) => (op ? `${op}(${inner})` : inner);
  if (parts.every((p) => p.strand === -1)) return `complement(${wrap([...parts].reverse().map(partText).join(','))})`;
  if (parts.every((p) => p.strand === 1)) return wrap(parts.map(partText).join(','));
  return wrap(parts.map((p) => (p.strand === -1 ? `complement(${partText(p)})` : partText(p))).join(','));
}

/** Break a location after commas so that every line fits `width`; a piece that is longer than the width stays whole. */
export function wrapLocation(text: string, firstWidth: number, width: number): string[] {
  const pieces = text.split(/(?<=,)/);
  const lines: string[] = [];
  let cur = '';
  let limit = firstWidth;
  for (const piece of pieces) {
    if (cur !== '' && cur.length + piece.length > limit) { lines.push(cur); cur = ''; limit = width; }
    cur += piece;
  }
  lines.push(cur);
  return lines;
}

// ---------------------------------------------------------------------------------------------------------------- text wrapping

/**
 * Break text into lines of at most `width` symbols (`firstWidth` for the first), only at a single space between two non-space
 * symbols. Readers join wrapped lines with exactly one space, so the text comes back the same; a word longer than the width
 * stays whole on a long line rather than being cut. A word that starts with "/" is kept with the word before it.
 */
export function wrapAtSpaces(text: string, firstWidth: number, width: number): string[] {
  // a word that starts with "/" never starts a line (in a feature table it would look like a new qualifier)
  const words: string[] = [];
  for (const w of text.split(/(?<=\S) (?=\S)/)) {
    if (w.startsWith('/') && words.length > 0) words[words.length - 1] += ` ${w}`;
    else words.push(w);
  }
  const lines: string[] = [];
  let cur = '';
  let limit = firstWidth;
  for (const w of words) {
    if (cur === '') cur = w;
    else if (cur.length + 1 + w.length <= limit) cur += ` ${w}`;
    else { lines.push(cur); cur = w; limit = width; }
  }
  lines.push(cur);
  return lines;
}

// ---------------------------------------------------------------------------------------------------------------- qualifiers

/** Qualifiers whose values the INSDC description gives without quotation marks. */
const UNQUOTED = new Set([
  'anticodon', 'citation', 'codon_start', 'compare', 'cons_splice', 'direction', 'estimated_length', 'evidence', 'mod_base', 'number',
  'rpt_type', 'rpt_unit_range', 'tag_peptide', 'transl_except', 'transl_table', 'usedin',
]);

export const QUALIFIER_NAME = /^[A-Za-z0-9_-]+$/;
export const FEATURE_KEY = /^[A-Za-z0-9_'*-]{1,15}$/;

/** True when a value can be written unquoted and read back the same. */
function plain(name: string, value: string): boolean {
  return UNQUOTED.has(name) && value !== '' && !/[\s"]/.test(value);
}

/** The lines of one qualifier, each to be put after the 21-column feature indent. */
export function qualifierLines(name: string, value: string | null, width = LINE_WIDTH - 21): string[] {
  if (value === null) return [`/${name}`];
  if (plain(name, value)) return [`/${name}=${value}`];
  const body = value.replace(/"/g, '""');
  if (name === 'translation') {
    // readers join translation lines with nothing, so any break is safe
    const head = `/${name}="`;
    const all = `${head}${body}"`;
    const out: string[] = [];
    let at = 0;
    let limit = width;
    while (all.length - at > limit) { out.push(all.slice(at, at + limit)); at += limit; limit = width; }
    out.push(all.slice(at));
    return out;
  }
  return wrapAtSpaces(`/${name}="${body}"`, width, width);
}

// ---------------------------------------------------------------------------------------------------------------- feature table

function featureLines(f: FlatFeature, first: string, cont: string): string[] {
  const out: string[] = [];
  const loc = wrapLocation(f.location, LINE_WIDTH - first.length - 16, LINE_WIDTH - cont.length);
  out.push(`${first}${f.key.padEnd(16)}${loc[0]}`);
  for (const l of loc.slice(1)) out.push(`${cont}${l}`);
  // the feature indent is 21 columns in both formats; `first` and `cont` already include the part before the key column
  for (const q of f.qualifiers) for (const l of qualifierLines(q.name, q.value, LINE_WIDTH - cont.length)) out.push(`${cont}${l}`);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------- molecule types

const GB_PREFIX = /^(ss-|ds-|ms-)/;
const GB_MOL = /^(?:ss-|ds-|ms-)?(?:DNA|RNA|mRNA|tRNA|rRNA|cRNA|uRNA|snRNA|snoRNA|scRNA|ncRNA|tmRNA|mtDNA|cDNA|NA)$/;

/** GenBank wording (DNA, ds-DNA, mRNA ...) from a molecule type written in either format. */
export function genbankMolecule(mol: string | null): string {
  if (!mol) return 'DNA';
  if (GB_MOL.test(mol)) return mol;
  if (/RNA$/i.test(mol)) return /^mRNA$/i.test(mol) ? 'mRNA' : /^tRNA$/i.test(mol) ? 'tRNA' : /^rRNA$/i.test(mol) ? 'rRNA' : 'RNA';
  return 'DNA'; // genomic DNA, unassigned DNA, other DNA
}

/** EMBL wording (genomic DNA, mRNA ...) from a molecule type written in either format. */
export function emblMolecule(mol: string | null): string {
  if (!mol) return 'unassigned DNA';
  if (/^(genomic|unassigned|other|viral|transcribed)\b/i.test(mol)) return mol;
  const base = mol.replace(GB_PREFIX, '');
  if (/^mRNA$/i.test(base)) return 'mRNA';
  if (/^tRNA$/i.test(base)) return 'tRNA';
  if (/^rRNA$/i.test(base)) return 'rRNA';
  if (/RNA$/i.test(base)) return 'unassigned RNA';
  return 'genomic DNA';
}

// ---------------------------------------------------------------------------------------------------------------- GenBank

function originLines(seq: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < seq.length; i += 60) {
    const chunk = seq.slice(i, i + 60);
    const groups: string[] = [];
    for (let k = 0; k < chunk.length; k += 10) groups.push(chunk.slice(k, k + 10));
    out.push(`${String(i + 1).padStart(9)} ${groups.join(' ')}`);
  }
  return out;
}

function sectionLines(keyword: string, text: string): string[] {
  const head = keyword.padEnd(12);
  const lines = wrapAtSpaces(text, LINE_WIDTH - 12, LINE_WIDTH - 12);
  return lines.map((l, i) => (i === 0 ? head : ' '.repeat(12)) + l);
}

export function writeGenbank(records: readonly FlatRecord[]): string {
  const out: string[] = [];
  for (const r of records) {
    const mol = r.protein ? '' : genbankMolecule(r.moleculeType);
    const strand = GB_PREFIX.exec(mol)?.[1] ?? '';
    out.push(
      `LOCUS       ${r.name.padEnd(16)} ${String(r.seq.length).padStart(11)} ${r.protein ? 'aa' : 'bp'} ${strand.padEnd(3)}${mol.slice(strand.length).padEnd(6)}  ${(r.topology ?? '').padEnd(8)} ${r.division ?? 'UNA'} ${r.date}`,
    );
    out.push(...sectionLines('DEFINITION', `${r.definition}.`));
    if (r.accessions.length > 0) out.push(...sectionLines('ACCESSION', r.accessions.join(' ')));
    if (r.version) out.push(...sectionLines('VERSION', r.version));
    const sections = r.rawSections ? r.rawSections.map((s) => ({ code: s.code, lines: [...s.lines] })) : [];
    if (!r.rawSections && r.organism) sections.push({ code: 'SOURCE', lines: [`SOURCE      ${r.organism}`, `  ORGANISM  ${r.organism}`] });
    if (r.notes.length > 0) {
      const text: string[] = [];
      r.notes.forEach((n, i) => {
        if (i > 0) text.push(' '.repeat(12));
        text.push(...wrapAtSpaces(n, LINE_WIDTH - 12, LINE_WIDTH - 12).map((l) => ' '.repeat(12) + l));
      });
      const at = sections.find((s) => s.code === 'COMMENT');
      if (at) at.lines.push(' '.repeat(12), ...text);
      else sections.push({ code: 'COMMENT', lines: [`COMMENT     ${text[0]!.slice(12)}`, ...text.slice(1)] });
    }
    for (const s of sections) out.push(...s.lines);
    out.push('FEATURES             Location/Qualifiers');
    for (const f of r.features) out.push(...featureLines(f, ' '.repeat(5), ' '.repeat(21)));
    out.push('ORIGIN', ...originLines(r.seq), '//');
  }
  return `${out.join('\n')}\n`;
}

// ---------------------------------------------------------------------------------------------------------------- EMBL

function emblSequence(seq: string): string[] {
  const out: string[] = [];
  const count = { a: 0, c: 0, g: 0, t: 0, other: 0 };
  for (const ch of seq.toLowerCase()) { if (ch === 'a' || ch === 'c' || ch === 'g' || ch === 't') count[ch]++; else count.other++; }
  out.push(`SQ   Sequence ${seq.length} BP; ${count.a} A; ${count.c} C; ${count.g} G; ${count.t} T; ${count.other} other;`);
  for (let i = 0; i < seq.length; i += 60) {
    const chunk = seq.slice(i, i + 60);
    const groups: string[] = [];
    for (let k = 0; k < chunk.length; k += 10) groups.push(chunk.slice(k, k + 10));
    out.push(`     ${groups.join(' ').padEnd(65)}${String(i + chunk.length).padStart(10)}`);
  }
  return out;
}

/** The sequence version for an EMBL ID line: the number after the last full stop of "ACCESSION.n", else 1. */
export function emblVersion(version: string | null): number {
  const n = version ? Number(/\.(\d+)$/.exec(version)?.[1]) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : 1;
}

export function writeEmbl(records: readonly FlatRecord[]): string {
  const out: string[] = [];
  const prefixed = (code: string, lines: string[]) => lines.map((l) => `${code}   ${l}`);
  for (const r of records) {
    if (r.protein) throw new Error('EMBL files hold nucleotide sequences.');
    out.push(`ID   ${r.name}; SV ${emblVersion(r.version)}; ${r.topology ?? 'linear'}; ${emblMolecule(r.moleculeType)}; STD; ${r.division ?? 'UNC'}; ${r.seq.length} BP.`);
    out.push('XX');
    if (r.accessions.length > 0) out.push(...prefixed('AC', wrapAtSpaces(r.accessions.map((a) => `${a};`).join(' '), LINE_WIDTH - 5, LINE_WIDTH - 5)), 'XX');
    // an empty description is left out rather than faked: the reader (and Biopython) take a record with no DE line as having none
    if (r.definition !== '') out.push(...prefixed('DE', wrapAtSpaces(r.definition, LINE_WIDTH - 5, LINE_WIDTH - 5)), 'XX');
    const groups = r.rawSections ? r.rawSections.map((s) => s.lines) : r.organism ? [[`OS   ${r.organism}`]] : [];
    if (r.notes.length > 0) groups.push(r.notes.flatMap((n) => prefixed('CC', wrapAtSpaces(n, LINE_WIDTH - 5, LINE_WIDTH - 5))));
    for (const g of groups) out.push(...g, 'XX');
    out.push('FH   Key             Location/Qualifiers', 'FH');
    for (const f of r.features) out.push(...featureLines(f, 'FT   ', 'FT'.padEnd(21)));
    out.push('XX', ...emblSequence(r.seq), '//');
  }
  return `${out.join('\n')}\n`;
}
