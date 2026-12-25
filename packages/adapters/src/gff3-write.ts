/**
 * GFF3 writer: `##gff-version 3`, one `##sequence-region` per sequence, nine-column feature lines and, when asked, a `##FASTA`
 * section with the sequences. Written from the public GFF3 specification (Sequence Ontology, version 1.26) and checked by reading the
 * output back with this program's reader and with BCBio-GFF on Biopython.
 *
 * The caller decides what every column holds; the writer only lays it out and escapes it, so that a reader takes back exactly what
 * was meant:
 *  - the sequence name (column 1) may hold only `[a-zA-Z0-9.:^*$@!+_?-|]` unescaped; anything else is written as `%XX` (UTF-8 bytes);
 *  - an attribute tag or value has `%`, `;`, `=`, `&`, `,`, tab, line breaks and other control characters written as `%XX`, and a
 *    space at either end too (readers trim the attribute column);
 *  - several values of one tag are one `tag=a,b` entry, in the order given;
 *  - the lines of one discontinuous feature share an `ID` and are written in ascending order of position.
 */

/** The nucleotides of one sequence written under `##FASTA`, and the length that `##sequence-region` states. */
export interface Gff3Sequence {
  /** The name as read back from a feature line (before escaping); one word, with no white space. It is written as it is under `##FASTA`. */
  seqid: string;
  description: string;
  seq: string;
}

/** One line of the feature table. `phase` is `.` for everything but CDS-like features. Coordinates are one-based and inclusive. */
export interface Gff3Line {
  seqid: string;
  source: string;
  type: string;
  start: number;
  end: number;
  score: string;
  strand: '+' | '-' | '.' | '?';
  phase: string;
  attrs: { name: string; value: string }[];
}

const SEQID_SAFE = /[A-Za-z0-9.:^*$@!+_?|-]/;
const hex = (n: number): string => `%${n.toString(16).toUpperCase().padStart(2, '0')}`;

/** Percent-encodes every UTF-8 byte of `ch`. */
function bytes(ch: string): string {
  let out = '';
  for (const b of new TextEncoder().encode(ch)) out += hex(b);
  return out;
}

/** The sequence name for column 1 and `##sequence-region`: whitelist characters as they are, everything else as `%XX`. */
export function escapeSeqid(name: string): string {
  let out = '';
  for (const ch of name) out += SEQID_SAFE.test(ch) ? ch : bytes(ch);
  return out;
}

/** An attribute tag or value: the characters GFF3 reserves, control characters and the spaces at either end as `%XX`. */
export function escapeAttribute(text: string): string {
  let out = '';
  for (const ch of text) out += /[%;=&,\u0000-\u001f\u007f]/.test(ch) ? bytes(ch) : ch;
  if (out.startsWith(' ')) out = `%20${out.slice(1)}`;
  if (out.endsWith(' ') && out.length > 0) out = `${out.slice(0, -1)}%20`;
  return out;
}

/** Tab, line breaks and other control characters in a column that has no escape rule of its own (source, type): a space. */
const flatten = (s: string): string => s.replace(/[\u0000-\u001f\u007f]+/g, ' ');

/** The attributes in the order a reader returns them: grouped by tag, each tag where it first appeared. */
export function groupAttributes(attrs: readonly { name: string; value: string }[]): { name: string; value: string }[] {
  const order: string[] = [];
  const byTag = new Map<string, string[]>();
  for (const a of attrs) {
    let list = byTag.get(a.name);
    if (!list) { byTag.set(a.name, (list = [])); order.push(a.name); }
    list.push(a.value);
  }
  return order.flatMap((name) => (byTag.get(name) as string[]).map((value) => ({ name, value })));
}

/** The attribute column: tags in order of first appearance, the values of one tag joined by commas; `.` when there are none. */
export function attributeColumn(attrs: readonly { name: string; value: string }[]): string {
  if (attrs.length === 0) return '.';
  const grouped = groupAttributes(attrs);
  const parts: string[] = [];
  for (let i = 0; i < grouped.length; ) {
    const tag = (grouped[i] as { name: string }).name;
    const values: string[] = [];
    while (i < grouped.length && (grouped[i] as { name: string }).name === tag) { values.push((grouped[i] as { value: string }).value); i++; }
    parts.push(`${escapeAttribute(tag)}=${values.map(escapeAttribute).join(',')}`);
  }
  return parts.join(';');
}

export function gff3Line(l: Gff3Line): string {
  return [
    escapeSeqid(l.seqid), l.source === '' ? '.' : flatten(l.source), flatten(l.type), String(l.start), String(l.end),
    l.score === '' ? '.' : flatten(l.score), l.strand, l.phase === '' ? '.' : l.phase, attributeColumn(l.attrs),
  ].join('\t');
}

/** Sequence letters in lines of this many symbols under `##FASTA`. */
export const FASTA_WIDTH = 60;

export interface Gff3Document {
  sequences: readonly Gff3Sequence[];
  /** In the order to write; a reader that needs them sorted by position can sort them. */
  lines: readonly Gff3Line[];
  /** Write the `##FASTA` section. */
  withSequences: boolean;
  /** Comment lines (each starts with `# `) after the version line. */
  comments?: readonly string[];
}

/** The text of a GFF3 file: lines end with LF, and the file ends with one. */
export function writeGff3(doc: Gff3Document): string {
  const out: string[] = ['##gff-version 3'];
  for (const c of doc.comments ?? []) out.push(`# ${flatten(c)}`);
  for (const s of doc.sequences) out.push(`##sequence-region ${escapeSeqid(s.seqid)} 1 ${s.seq.length}`);
  for (const l of doc.lines) out.push(gff3Line(l));
  if (doc.withSequences) {
    out.push('##FASTA');
    for (const s of doc.sequences) {
      const d = flatten(s.description).trim();
      out.push(`>${s.seqid}${d === '' ? '' : ` ${d}`}`);
      for (let i = 0; i < s.seq.length; i += FASTA_WIDTH) out.push(s.seq.slice(i, i + FASTA_WIDTH));
    }
  }
  return `${out.join('\n')}\n`;
}
