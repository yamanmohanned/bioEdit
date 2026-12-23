/**
 * GFF3 reader for files that carry their own sequences (a `##FASTA` section after the annotation lines), written from the public
 * GFF3 specification (Sequence Ontology, version 1.26) and checked against BCBio-GFF on Biopython.
 *
 * It produces the same record shape as the GenBank and EMBL readers, so the import preview, the location checks and the annotated
 * features panel work the same way. Annotation lines whose sequence is not in the file are counted and named, never guessed at.
 *
 * Rules, all from the specification:
 *  - coordinates are one-based and inclusive; strand `-` becomes `complement(...)`; `.` and `?` carry no strand;
 *  - nine tab-separated columns; the attribute column is `tag=value;tag=value`, values may be comma lists, and `%XX` escapes
 *    (tab, newline, `%`, `;`, `=`, `&`, `,` and control characters) are decoded;
 *  - lines that share an `ID` (and a sequence, type and strand) are one discontinuous feature, written as a join of their parts
 *    in ascending order, unless the attribute `seqstudio_part_order` (a tag the specification leaves to programs: it begins with a
 *    lower-case letter) gives the order of the original feature, one number per line;
 *  - the first line must be `##gff-version 3`.
 *
 * A file without `##FASTA` has no sequence to open as a case and is refused with that reason; the file is never changed.
 */
import type { ImportIssue } from '@seqstudio/contracts';
import { err, parseLocation, warn, type GenbankFeature, type GenbankParse, type GenbankRecord } from './genbank.js';

export function looksLikeGff3(text: string): boolean {
  return /^\s*##gff-version\s/.test(text.slice(0, 2048));
}

/** At most this many individual notices of one kind are listed; the rest are counted in one closing notice. */
const MAX_LISTED = 5;

/** Decodes `%XX` escapes (as UTF-8 bytes); a run that is not valid UTF-8 is left as written. */
export function percentDecode(s: string): string {
  if (!s.includes('%')) return s;
  return s.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => { try { return decodeURIComponent(run); } catch { return run; } });
}

/** One feature as the file wrote it (lines that share an ID already joined), before it is placed on a sequence. */
export interface Gff3Feature {
  seqid: string;
  type: string;
  strand: '+' | '-' | '.' | '?';
  parts: { start: number; end: number; line: number; phase: string }[];
  source: string;
  score: string;
  attrs: { name: string; value: string | null }[];
  line: number;
  id: string | null;
  circular: boolean;
}

export interface Gff3Read {
  issues: ImportIssue[];
  /** False when the file is refused outright (no version line, wrong version, unreadable sequence section). */
  ok: boolean;
  feats: Gff3Feature[];
  regions: Map<string, { start: number; end: number; line: number }>;
  seqs: { id: string; description: string; seq: string; line: number }[];
  /** One-based line where the ##FASTA section starts, or null. */
  fastaLine: number | null;
}

/** Reads the annotation lines and, when there is one, the ##FASTA section. Sequences are not required here. */
export function readGff3(text: string): Gff3Read {
  const issues: ImportIssue[] = [];
  const refused = (): Gff3Read => ({ issues, ok: false, feats: [], regions: new Map(), seqs: [], fastaLine: null });
  const all = text.split(/\r\n|\n|\r/);
  if (all.length > 0 && all[all.length - 1] === '') all.pop();
  let i = 0;
  while (i < all.length && (all[i] as string).trim() === '') i++;
  const first = (all[i] ?? '').trim();
  const ver = /^##gff-version\s+(\S+)/.exec(first)?.[1];
  if (ver === undefined) { err(issues, 'GFF3_FORMAT', 'A GFF3 file must start with “##gff-version 3”.', i + 1); return refused(); }
  if (!/^3(\.\d+)*$/.test(ver)) {
    err(issues, 'GFF3_VERSION', `This file says “##gff-version ${ver}”. Only GFF version 3 is read (version 2 and GTF use a different attribute syntax).`, i + 1, 'Convert it to GFF3 or open the sequence as FASTA. The file was not changed.');
    return refused();
  }

  const counts = new Map<string, number>();
  const listed = (code: string, message: string, line: number): void => {
    const n = (counts.get(code) ?? 0) + 1;
    counts.set(code, n);
    if (n <= MAX_LISTED) warn(issues, code, message, line);
  };

  const feats: Gff3Feature[] = [];
  const byId = new Map<string, Gff3Feature>();
  const regions = new Map<string, { start: number; end: number; line: number }>();
  let fastaAt = -1;
  for (let k = i + 1; k < all.length; k++) {
    const ln = all[k] as string;
    const no = k + 1;
    if (ln.trim() === '') continue;
    if (ln.startsWith('##FASTA')) { fastaAt = k + 1; break; }
    if (ln.startsWith('>')) { fastaAt = k; break; } // a FASTA section without its ##FASTA line is still read as one
    if (ln.startsWith('#')) {
      const m = /^##sequence-region\s+(\S+)\s+(\d+)\s+(\d+)\s*$/.exec(ln);
      if (m) regions.set(percentDecode(m[1] as string), { start: Number(m[2]), end: Number(m[3]), line: no });
      continue;
    }
    const cols = ln.split('\t');
    if (cols.length !== 9) { listed('GFF3_COLUMNS', `This line has ${cols.length} tab-separated column${cols.length === 1 ? '' : 's'}, not 9; it is not used.`, no); continue; }
    const [seqidRaw, source, type, startS, endS, score, strandS, phase, attrS] = cols as [string, string, string, string, string, string, string, string, string];
    if (!/^\d+$/.test(startS) || !/^\d+$/.test(endS)) { listed('GFF3_COORDINATE', `The start (“${startS.slice(0, 20)}”) or end (“${endS.slice(0, 20)}”) is not a whole number; the line is not used.`, no); continue; }
    const start = Number(startS), end = Number(endS);
    if (start < 1 || end < start) { listed('GFF3_COORDINATE', `The range ${start}..${end} is not valid (positions start at 1 and the end may not be before the start); the line is not used.`, no); continue; }
    if (strandS !== '+' && strandS !== '-' && strandS !== '.' && strandS !== '?') { listed('GFF3_STRAND', `The strand “${strandS.slice(0, 10)}” is not one of + - . ?; the line is not used.`, no); continue; }
    if (type === '' || type === '.') { listed('GFF3_TYPE', 'The type column is empty; the line is not used.', no); continue; }
    const attrs: { name: string; value: string | null }[] = [];
    let id: string | null = null;
    let circular = false;
    if (attrS !== '.' && attrS.trim() !== '') {
      for (const tok of attrS.split(';')) {
        const t = tok.trim();
        if (t === '') continue;
        const eq = t.indexOf('=');
        if (eq <= 0) { listed('GFF3_ATTRIBUTE', `The attribute “${t.slice(0, 40)}” has no “tag=value” form and is skipped.`, no); continue; }
        const name = percentDecode(t.slice(0, eq));
        const values = t.slice(eq + 1).split(',');
        for (const v of values) attrs.push({ name, value: percentDecode(v) });
        if (name === 'ID') id = percentDecode(t.slice(eq + 1));
        if (name === 'Is_circular' && percentDecode(t.slice(eq + 1)).toLowerCase() === 'true') circular = true;
      }
    }
    const seqid = percentDecode(seqidRaw);
    const part = { start, end, line: no, phase: phase === '' ? '.' : phase };
    if (id !== null) {
      const prev = byId.get(`${seqid}\t${id}`);
      if (prev) {
        if (prev.type === type && prev.strand === strandS) { prev.parts.push(part); continue; }
        listed('GFF3_DUPLICATE_ID', `ID “${id.slice(0, 40)}” is already used by a ${prev.type} feature on line ${prev.line} with a different type or strand, so this line is kept as a separate feature.`, no);
      }
    }
    const p: Gff3Feature = { seqid, type, strand: strandS, parts: [part], source: source === '.' ? '' : source, score: score === '.' ? '' : score, attrs, line: no, id, circular };
    feats.push(p);
    if (id !== null && !byId.has(`${seqid}\t${id}`)) byId.set(`${seqid}\t${id}`, p);
  }

  // ---- sequences
  const seqs: { id: string; description: string; seq: string; line: number }[] = [];
  if (fastaAt >= 0) {
    let cur: { id: string; description: string; parts: string[]; line: number } | null = null;
    const done = (): void => { if (cur) { seqs.push({ id: cur.id, description: cur.description, seq: cur.parts.join(''), line: cur.line }); cur = null; } };
    for (let k = fastaAt; k < all.length; k++) {
      const ln = all[k] as string;
      if (ln.startsWith('>')) {
        done();
        const h = ln.slice(1).trim();
        const m = /^(\S+)\s*(.*)$/.exec(h);
        if (!m) { err(issues, 'GFF3_SEQUENCE', 'A sequence in the ##FASTA section has an empty name.', k + 1); continue; }
        cur = { id: m[1] as string, description: m[2] as string, parts: [], line: k + 1 };
      } else if (ln.trim() !== '') {
        if (!cur) { err(issues, 'GFF3_SEQUENCE', 'Sequence letters come before the first “>” name line in the ##FASTA section.', k + 1); continue; }
        const letters = ln.replace(/[ \t]/g, '');
        const bad = /[^A-Za-z*\-.]/.exec(letters);
        if (bad) { err(issues, 'GFF3_SEQUENCE', `A sequence line holds a symbol that is not a letter (“${bad[0]}”).`, k + 1); continue; }
        cur.parts.push(letters);
      }
    }
    done();
  }
  const seen = new Set<string>();
  for (const s of seqs) {
    if (seen.has(s.id)) err(issues, 'GFF3_SEQUENCE', `The name “${s.id}” is used by more than one sequence in the ##FASTA section.`, s.line);
    seen.add(s.id);
    if (s.seq === '') err(issues, 'GFF3_SEQUENCE', `Sequence ${s.id} is empty.`, s.line);
  }
  for (const [code, n] of counts) if (n > MAX_LISTED) warn(issues, code, `${n - MAX_LISTED} more notices of this kind (${n} in all) are not listed.`);
  return { issues, ok: !issues.some((x) => x.severity === 'error'), feats, regions, seqs, fastaLine: fastaAt >= 0 ? fastaAt : null };
}


/**
 * The tag of the one attribute that Sequence Studio adds to a GFF3 feature: for a feature whose parts are not in the order a GFF3
 * reader takes (ascending on +, descending on −), one number per line, in the order the lines are written (ascending by position):
 * the place of that line among the parts of the original feature, read from its 5' end. Other programs ignore it.
 */
export const PART_ORDER_TAG = 'seqstudio_part_order';

/** The order of the parts of one feature as the attribute gives it, when it gives a usable one; otherwise why it is not used. */
export function readPartOrder(f: Gff3Feature): { order: number[] | null; problem: string | null } {
  const given = f.attrs.filter((a) => a.name === PART_ORDER_TAG);
  if (given.length === 0) return { order: null, problem: null };
  const n = f.parts.length;
  const nums = given.map((a) => (a.value !== null && /^[1-9]\d{0,6}$/.test(a.value.trim()) ? Number(a.value.trim()) : Number.NaN));
  if (nums.length !== n || new Set(nums).size !== n || nums.some((x) => !(x >= 1 && x <= n))) {
    return { order: null, problem: `The attribute ${PART_ORDER_TAG} has ${given.length} value${given.length === 1 ? '' : 's'} for a feature of ${n} line${n === 1 ? '' : 's'}, or they are not each of 1 to ${n} once, so it is not used and the parts are taken in the order of the strand.` };
  }
  return { order: nums, problem: null };
}

/** Places one feature on a sequence of the given length: the location text, qualifiers and the checked location. */
export function placeGff3Feature(f: Gff3Feature, length: number, topology: 'linear' | 'circular' | null): GenbankFeature {
  const parts = [...f.parts].sort((a, b) => a.start - b.start || a.end - b.end);
  const { order } = readPartOrder(f);
  // the parts as the location text lists them: ascending, or (with an order) from the 5' end of the feature, which on − is the text read backwards
  let text = parts;
  if (order) {
    const reading = new Array<(typeof parts)[number]>(parts.length);
    parts.forEach((p, i) => { reading[(order[i] as number) - 1] = p; });
    text = f.strand === '-' ? reading.reverse() : reading;
  }
  const attrs = order ? f.attrs.filter((a) => a.name !== PART_ORDER_TAG) : f.attrs;
  const span = (p: { start: number; end: number }) => (p.start === p.end ? `${p.start}` : `${p.start}..${p.end}`);
  const body = text.length === 1 ? span(text[0] as { start: number; end: number }) : `join(${text.map(span).join(',')})`;
  const location = f.strand === '-' ? `complement(${body})` : body;
  const qualifiers: { name: string; value: string | null }[] = [];
  if (f.source !== '') qualifiers.push({ name: 'source', value: f.source });
  if (f.score !== '') qualifiers.push({ name: 'score', value: f.score });
  const phases = f.parts.map((p) => p.phase);
  if (phases.some((p) => p !== '.')) qualifiers.push({ name: 'phase', value: phases.join(',') });
  if (f.strand === '?') qualifiers.push({ name: 'strand', value: 'unknown (?)' });
  qualifiers.push(...attrs);
  return {
    key: f.type, location, line: f.line, qualifiers, parsed: parseLocation(location, length, topology),
    gff: { source: f.source, score: f.score, strand: f.strand, phases: parts.map((p) => p.phase), attrs: attrs.map((a) => ({ ...a })) },
  };
}

export function parseGff3(text: string): GenbankParse {
  const rd = readGff3(text);
  const { issues, feats, regions, seqs } = rd;
  if (!rd.ok) return { records: [], issues };
  if (seqs.length === 0) {
    err(issues, 'GFF3_NO_SEQUENCE', `This GFF3 file holds ${feats.length} annotation line${feats.length === 1 ? '' : 's'} and no sequence (it has no ##FASTA section), so there is nothing to open as a case.`,
      rd.fastaLine ?? undefined, 'Open the sequence as a FASTA file, then attach this file to that case from the Annotated features panel. The file was not changed.');
    return { records: [], issues };
  }
  // ---- features onto their sequences
  const circular = new Set(feats.filter((f) => f.circular).map((f) => f.seqid));
  const records: GenbankRecord[] = seqs.map((s) => ({
    id: s.id, locus: s.id, accession: null, version: null, description: s.description, moleculeType: null,
    topology: circular.has(s.id) ? 'circular' : null, division: null, date: null, declaredLength: null, unit: null, organism: null,
    seq: s.seq, features: [], line: s.line, otherSections: [],
  }));
  const index = new Map(records.map((r) => [r.id, r]));
  const orphan = new Map<string, number>();
  for (const f of feats) {
    const rec = index.get(f.seqid);
    if (!rec) { orphan.set(f.seqid, (orphan.get(f.seqid) ?? 0) + 1); continue; }
    const feature = placeGff3Feature(f, rec.seq.length, rec.topology);
    rec.features.push(feature);
    const po = readPartOrder(f);
    if (po.problem) warn(issues, 'GFF3_PART_ORDER', po.problem, f.line);
    if (!feature.parsed.ok) warn(issues, 'GFF3_LOCATION', `The ${f.type} feature at ${feature.location.length > 60 ? feature.location.slice(0, 57) + '…' : feature.location} cannot be used: ${feature.parsed.reason}.`, f.line);
  }
  for (const [id, n] of orphan) warn(issues, 'GFF3_NO_SEQUENCE_FOR', `${n} annotation line${n === 1 ? '' : 's'} name${n === 1 ? 's' : ''} the sequence “${id.slice(0, 40)}”, which is not in the file's ##FASTA section; they are not shown.`);
  for (const [id, r] of regions) {
    const rec = index.get(id);
    if (rec && r.end !== rec.seq.length) warn(issues, 'GFF3_REGION', `##sequence-region says ${id} runs ${r.start}..${r.end}, but its sequence has ${rec.seq.length} symbols.`, r.line);
  }
  return { records, issues };
}
