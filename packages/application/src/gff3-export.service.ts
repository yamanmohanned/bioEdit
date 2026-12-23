import { Inject, Injectable } from '@nestjs/common';
import { PART_ORDER_TAG, groupAttributes, readGff3, writeGff3, type Gff3Line, type Gff3Sequence, type GenbankFeature } from '@seqstudio/adapters';
import { ungap } from '@seqstudio/domain';
import type { ExportCheck, FeaturePart } from '@seqstudio/contracts';
import { CaseManager, type OpenCase } from './case-manager.service.js';
import { AppFailure } from './errors.js';
import { editedAnnotationNote } from './feature-location.js';
import { FeatureService } from './features.service.js';

type Strand = '+' | '-' | '.' | '?';
interface ExpectedPart { start: number; end: number; phase: string }
/** What one feature must read back as: every column and the attributes in the order a reader returns them. */
interface ExpectedFeature { seqid: string; type: string; source: string; score: string; strand: Strand; parts: ExpectedPart[]; attrs: { name: string; value: string }[] }
export interface Gff3Build {
  data: Buffer;
  withSequences: boolean;
  sequences: { seqid: string; description: string; seq: string }[];
  features: ExpectedFeature[];
  notes: string[];
}

const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;
const OTHER_THAN_LETTERS = /[^A-Za-z*]/;
/** Attribute names GFF3 gives a meaning to; a flat-file qualifier of such a name must not take that meaning. */
const RESERVED = new Set(['ID', 'Name', 'Alias', 'Parent', 'Target', 'Gap', 'Derives_from', 'Note', 'Dbxref', 'Ontology_term', 'Is_circular']);
/** Attributes whose value holds a position or a range, which an edit does not carry along. */
const POSITIONAL = new Set(['Target', 'Gap', 'start_range', 'end_range']);
const oneLine = (s: string): string => s.replace(/[\r\n\t]+/g, ' ').trim();

interface OutFeature {
  type: string; source: string; score: string; strand: Strand;
  parts: ExpectedPart[]; attrs: { name: string; value: string }[];
  id: string | null; first: number; set: number;
  /** The record's own length-spanning single part, for the circular flag. */
  whole: boolean;
}
type Converted = {
  ok: true; f: OutFeature; between: number; ordered: boolean; reordered: boolean; flags: number; reservedRenamed: number; partial: boolean; innerPartial: boolean;
  droppedTranslation: boolean; cdsFrom: 'codon_start' | 'invalid' | null; positional: boolean;
} | { ok: false; reason: string };

/**
 * GFF3 files from a case: the annotation of one revision (that of the file the case was opened from and of the files attached to it),
 * each feature carried to the revision's coordinates by the same function the feature view and the flat-file export use, and
 * optionally the sequences in a `##FASTA` section. Nothing is written that the case cannot support: a feature whose edge symbol was
 * removed, whose location cannot be read, that lies partly on another sequence, that has an uncertain position or parts on both
 * strands is left out and named; a feature edited inside loses its `/translation`. What GFF3 has no field for (open ends, flags, the
 * difference between join and order) is written the way NCBI writes it and counted in the notes. The text is read back by `verify`.
 */
@Injectable()
export class Gff3ExportService {
  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(FeatureService) private readonly features: FeatureService,
  ) {}

  build(oc: OpenCase, revision: string, withSequences: boolean): Gff3Build {
    const state = this.cases.stateOf(oc, revision);
    if (state.alphabet === 'protein') throw new AppFailure('UNSUPPORTED', 'GFF3 describes positions on nucleotide sequences, and this case is protein.', 'Export GenBank (it has a protein form) or FASTA instead. Nothing was written.');
    if (state.records.length === 0) throw new AppFailure('UNSUPPORTED', 'This case has no records to write.', 'Nothing was written.');
    const ann = this.features.forExport(oc.caseId, revision);
    if (ann.problems.length > 0) throw new AppFailure('UNSUPPORTED', `The annotation of this case cannot be read now, so it would be left out of the file: ${ann.problems.join(' ')}`, 'Restore the case from a backup, or export FASTA (sequences only). Nothing was written.');

    // Every ID the annotation already uses, so that an ID made up for a multi-part feature cannot collide with one of them.
    const usedIds = new Set<string>();
    for (const set of ann.sets) for (const f of set.features) for (const a of f.gff?.attrs ?? []) if (a.name === 'ID' && a.value !== null) usedIds.add(a.value);
    const idOwner = new Map<string, number>();
    const setIndex = new Map<(typeof ann.sets)[number], number>(ann.sets.map((s, i) => [s, i]));

    const sequences: Gff3Sequence[] = [];
    const lines: Gff3Line[] = [];
    const expected: ExpectedFeature[] = [];
    const notes: string[] = [];
    const left: string[] = [];
    const names = new Set<string>();
    const here = { changed: 0, added: 0, removed: 0 };
    const stat = { gaps: 0, written: 0, moved: 0, edited: 0, between: 0, ordered: 0, reordered: 0, partial: 0, innerPartial: 0, flags: 0, renamedAttr: 0, droppedTranslations: 0, ids: 0, idsBare: 0, idsRenamed: 0, idsRepeated: 0, cds: 0, cdsInvalid: 0, positional: 0, circularFlagged: 0, circularLost: 0, seqidRenamed: 0, seqidDot: 0, seqidEscaped: 0, fromFlat: 0 };

    state.records.forEach((rec, index) => {
      const number = index + 1;
      const seq = ungap(rec.row);
      stat.gaps += rec.row.length - seq.length;
      if (seq === '') throw new AppFailure('UNSUPPORTED', `Record ${number} has no sequence symbols (it holds only gaps or nothing), and a GFF3 sequence region needs a length.`, 'Remove that record first, or export FASTA instead. Nothing was written.');
      const bad = OTHER_THAN_LETTERS.exec(seq);
      if (bad) throw new AppFailure('UNSUPPORTED', `Record ${number} holds the symbol “${bad[0]}”, which a GFF3 sequence cannot hold (letters only).`, 'Remove that symbol first, or export FASTA instead. Nothing was written.');

      const word = rec.header.trim().split(/\s+/)[0] ?? '';
      // “.” in the first column of a GFF3 line would read as “no value”
      let seqid = word === '' || word === '.' ? `record${number}` : word;
      if (word === '.') stat.seqidDot++;
      if (names.has(seqid)) {
        stat.seqidRenamed++;
        let k = 2;
        while (names.has(`${seqid}_${k}`)) k++;
        seqid = `${seqid}_${k}`;
      }
      names.add(seqid);
      if (/[^A-Za-z0-9.:^*$@!+_?|-]/.test(seqid)) stat.seqidEscaped++;
      sequences.push({ seqid, description: oneLine(rec.header.trim().slice(word.length)), seq });

      const sets = ann.sets.filter((s) => s.recordId === rec.id);
      const circular = sets.some((s) => s.topology === 'circular');
      const out: OutFeature[] = [];
      let anyCircularAttr = false;
      for (const set of sets) {
        here.removed += set.removed;
        for (const e of set.entries) {
          const src = set.features[e.index] as GenbankFeature;
          const c = this.convert(src, e.status, e.parts, seq.length);
          const where = `${state.records.length > 1 ? `record ${number}, ` : ''}${src.key} ${src.location.length > 40 ? `${src.location.slice(0, 37)}…` : src.location}`;
          if (!c.ok) { left.push(`${where}: ${c.reason}`); continue; }
          stat.written++;
          if (e.origin === 'changed') here.changed++; else if (e.origin === 'added') here.added++;
          if (e.status === 'moved') stat.moved++; else if (e.status === 'edited') stat.edited++;
          stat.between += c.between;
          if (c.ordered) stat.ordered++;
          if (c.reordered) stat.reordered++;
          stat.flags += c.flags;
          stat.renamedAttr += c.reservedRenamed;
          if (c.partial) stat.partial++;
          if (c.innerPartial) stat.innerPartial++;
          if (c.droppedTranslation) stat.droppedTranslations++;
          if (c.cdsFrom === 'codon_start') stat.cds++; else if (c.cdsFrom === 'invalid') stat.cdsInvalid++;
          if (c.positional && (e.status === 'moved' || e.status === 'edited')) stat.positional++;
          if (!src.gff) stat.fromFlat++;
          const f = c.f;
          f.set = setIndex.get(set) as number;
          if (f.attrs.some((a) => a.name === 'Is_circular')) anyCircularAttr = true;

          // IDs: one file-wide name per feature; a feature of several parts must have one to join its lines
          const bare = !src.gff && f.attrs.length === 0;
          if (f.id === null && (f.parts.length > 1 || bare)) {
            let k = 1;
            while (usedIds.has(`${f.type}_${k}`)) k++;
            f.id = `${f.type}_${k}`;
            usedIds.add(f.id);
            f.attrs.unshift({ name: 'ID', value: f.id });
            if (f.parts.length > 1) stat.ids++; else stat.idsBare++;
          } else if (f.id !== null) {
            const key = `${seqid}\t${f.id}\t${f.type}\t${f.strand}`;
            const owner = idOwner.get(key);
            if (owner === undefined) idOwner.set(key, f.set);
            else if (owner !== f.set) {
              // the same ID, type and strand on the same sequence in two files would be read back as one feature
              let k = 2;
              while (usedIds.has(`${f.id}_${k}`)) k++;
              const renamed = `${f.id}_${k}`;
              usedIds.add(renamed);
              const at = f.attrs.findIndex((a) => a.name === 'ID');
              if (at >= 0) f.attrs[at] = { name: 'ID', value: renamed };
              f.id = renamed;
              idOwner.set(`${seqid}\t${renamed}\t${f.type}\t${f.strand}`, f.set);
              stat.idsRenamed++;
            }
          }
          out.push(f);
        }
      }
      if (sets.length > 1) out.sort((a, b) => a.first - b.first);

      // GFF3 says a sequence is circular on a feature that spans it (`Is_circular=true`); nothing is made up to carry that
      if (circular && !anyCircularAttr) {
        const whole = out.filter((f) => f.whole);
        const pick = whole.find((f) => f.type === 'source' || f.type === 'region') ?? whole[0];
        if (pick) { pick.attrs.push({ name: 'Is_circular', value: 'true' }); stat.circularFlagged++; } else stat.circularLost++;
      }

      const seenIds = new Map<string, Set<string>>();
      for (const f of out) {
        if (f.id === null) continue;
        const kinds = seenIds.get(f.id) ?? new Set<string>();
        if (kinds.size > 0 && !kinds.has(`${f.type}\t${f.strand}`)) stat.idsRepeated++;
        kinds.add(`${f.type}\t${f.strand}`);
        seenIds.set(f.id, kinds);
      }
      for (const f of out) {
        const attrs = f.attrs;
        for (const p of f.parts) lines.push({ seqid, source: f.source, type: f.type, start: p.start, end: p.end, score: f.score, strand: f.strand, phase: p.phase, attrs });
        expected.push({ seqid, type: f.type, source: f.source, score: f.score, strand: f.strand, parts: f.parts, attrs: groupAttributes(attrs) });
      }
    });

    if (!withSequences && stat.written === 0) {
      throw new AppFailure('UNSUPPORTED',
        ann.sets.length === 0 ? 'This case has no annotation, so a GFF3 file without sequences would hold no feature.' : `No feature of this case can be written: ${left.slice(0, 5).join('; ')}${left.length > 5 ? `; and ${left.length - 5} more` : ''}.`,
        'Export GFF3 with the sequences, or another format. Nothing was written.');
    }

    // ---- what was written, and what was not
    const label = (n: number) => plural(n, 'record');
    notes.push(`${label(state.records.length)} written ${withSequences ? 'with the sequences in a ##FASTA section, every sequence exactly as in this revision' : 'as annotation only: no sequences were written, only their names and lengths (##sequence-region)'}${state.aligned && withSequences ? ', without gaps' : ''}.`);
    if (stat.gaps > 0) notes.push(`${plural(stat.gaps, 'gap symbol')} of the alignment ${stat.gaps === 1 ? 'was' : 'were'} not written: GFF3 positions count sequence symbols. Feature positions are those of the ungapped sequences.`);
    if (stat.seqidRenamed > 0) notes.push(`${plural(stat.seqidRenamed, 'record')} had a name already used by an earlier record, so a number was added: a GFF3 file names each sequence once.`);
    if (stat.seqidDot > 0) notes.push(`${plural(stat.seqidDot, 'record')} ${stat.seqidDot === 1 ? 'was' : 'were'} named “.”, which a GFF3 sequence name column reads as “no value”; ${stat.seqidDot === 1 ? 'it is' : 'they are'} called record + its number in the file.`);
    if (stat.seqidEscaped > 0) notes.push(`${plural(stat.seqidEscaped, 'record name')} hold${stat.seqidEscaped === 1 ? 's' : ''} characters that GFF3 sequence names may not hold as they are; ${stat.seqidEscaped === 1 ? 'it is' : 'they are'} written with %XX escapes on the feature lines and as they are under ##FASTA.`);
    if (stat.written > 0) notes.push(`${plural(stat.written, 'feature')} written${stat.moved + stat.edited > 0 ? ` (${[stat.moved > 0 ? `${stat.moved} moved with the sequence` : '', stat.edited > 0 ? `${stat.edited} edited inside` : '', stat.written - stat.moved - stat.edited > 0 ? `${stat.written - stat.moved - stat.edited} at their original place` : ''].filter(Boolean).join(', ')})` : ' at their original place'}, one line for each part of a feature.`);
    else if (ann.sets.length > 0) notes.push('No feature could be written.');
    else notes.push('This case has no annotation, so no feature lines were written.');
    const editedNote = editedAnnotationNote(here);
    if (editedNote) notes.push(editedNote);
    if (left.length > 0) notes.push(`${plural(left.length, 'feature')} left out: ${left.slice(0, 8).join('; ')}${left.length > 8 ? `; and ${left.length - 8} more` : ''}.`);
    if (stat.droppedTranslations > 0) notes.push(`${plural(stat.droppedTranslations, 'feature')} edited inside lost ${stat.droppedTranslations === 1 ? 'its' : 'their'} translation (it no longer describes the sequence) and ${stat.droppedTranslations === 1 ? 'was' : 'were'} given a Note saying so.`);
    if (stat.fromFlat > 0) notes.push(`${plural(stat.fromFlat, 'feature')} from a GenBank or EMBL file keep ${stat.fromFlat === 1 ? 'its' : 'their'} key as the GFF3 type (gene, CDS, misc_feature …) and have no source or score ("."). GFF3 asks for Sequence Ontology terms as types, so a program that requires them needs the types renamed.`);
    if (stat.cds > 0) notes.push(`The phase of ${plural(stat.cds, 'CDS feature')} was worked out from /codon_start (1 when absent) and the lengths of the parts before each part, in the direction of the feature.`);
    if (stat.cdsInvalid > 0) notes.push(`${plural(stat.cdsInvalid, 'CDS feature')} had a /codon_start that is not 1, 2 or 3, so ${stat.cdsInvalid === 1 ? 'its' : 'their'} phase is “.”.`);
    if (stat.ordered > 0) notes.push(`${plural(stat.ordered, 'feature')} had order() or bond(); GFF3 has no such distinction, so ${stat.ordered === 1 ? 'it was' : 'they were'} written as ${stat.ordered === 1 ? 'a feature' : 'features'} of several lines like a join.`);
    if (stat.reordered > 0) notes.push(`${plural(stat.reordered, 'feature')} had parts that are not in ascending order on the + strand (descending on the − strand), such as a join across the origin of a circular record. GFF3 lines carry no order, so the parts were written in ascending order of position, and the order of the original location is written in the attribute ${PART_ORDER_TAG} (one number per line: its place among the parts, from the 5′ end). Sequence Studio reads that attribute back; a program that does not reads the parts in the order of the strand, and the codon phase of each CDS line is still the one of the original order.`);
    if (stat.between > 0) notes.push(`${plural(stat.between, 'between-bases site')} (a^b) ${stat.between === 1 ? 'was' : 'were'} written as GFF3 writes an insertion site: start and end both at the base on the left. A reader sees one base.`);
    if (stat.partial > 0) notes.push(`${plural(stat.partial, 'feature')} had an open end (< or >), written as partial=true with start_range / end_range as NCBI does; GFF3 itself has no such mark.`);
    if (stat.innerPartial > 0) notes.push(`${plural(stat.innerPartial, 'feature')} had an open end on a part that is not the first or the last, which cannot be said in GFF3; it was not written.`);
    if (stat.flags > 0) notes.push(`${plural(stat.flags, 'qualifier')} with no value (such as /pseudo) ${stat.flags === 1 ? 'was' : 'were'} written as tag=true.`);
    if (stat.renamedAttr > 0) notes.push(`${plural(stat.renamedAttr, 'qualifier')} had a name that GFF3 gives a meaning to (ID, Name, Parent …); ${stat.renamedAttr === 1 ? 'it is' : 'they are'} written with the prefix “qualifier_”.`);
    if (stat.fromFlat > 0) notes.push('/note and /db_xref were written as the GFF3 attributes Note and Dbxref; every other qualifier keeps its name.');
    if (stat.ids > 0) notes.push(`${plural(stat.ids, 'feature')} of several parts ${stat.ids === 1 ? 'was' : 'were'} given an ID, which GFF3 needs to join the lines of one feature.`);
    if (stat.idsBare > 0) notes.push(`${plural(stat.idsBare, 'feature')} had no qualifier at all, and ${stat.idsBare === 1 ? 'was' : 'were'} given an ID: some GFF3 readers (BCBio-GFF, for one) cannot read a line whose attribute column is empty.`);
    if (stat.idsRepeated > 0) notes.push(`${plural(stat.idsRepeated, 'feature')} repeat${stat.idsRepeated === 1 ? 's' : ''} the ID of a feature of another type or strand, as the annotation did; GFF3 asks for IDs to be unique, and a reader keeps such features apart.`);
    if (stat.idsRenamed > 0) notes.push(`${plural(stat.idsRenamed, 'feature')} shared an ID with a feature of another annotation file on the same sequence; a number was added to keep them apart.`);
    if (stat.positional > 0) notes.push(`${plural(stat.positional, 'moved or edited feature')} ${stat.positional === 1 ? 'carries' : 'carry'} an attribute that holds a position (Target, Gap, start_range, end_range); ${stat.positional === 1 ? 'its' : 'their'} value is as the file gave it and is not recomputed.`);
    if (stat.circularFlagged > 0) notes.push(`${plural(stat.circularFlagged, 'circular record')} ${stat.circularFlagged === 1 ? 'is' : 'are'} marked Is_circular=true on the feature that spans ${stat.circularFlagged === 1 ? 'it' : 'them'}; GFF3 has no other place for the topology.`);
    if (stat.circularLost > 0) notes.push(`${plural(stat.circularLost, 'circular record')} ${stat.circularLost === 1 ? 'has' : 'have'} no feature spanning the whole sequence to carry the topology, so ${stat.circularLost === 1 ? 'it reads' : 'they read'} as linear from this file.`);

    const comments = [`Written by Sequence Studio from revision ${revision.slice(0, 8)} of the case.`];
    const text = writeGff3({ sequences, lines, withSequences, comments });
    return { data: Buffer.from(text, 'utf8'), withSequences, sequences, features: expected, notes };
  }

  /** Read the written bytes back with this program's reader and compare them with what was meant. */
  verify(data: Buffer, build: Gff3Build): ExportCheck[] {
    const checks: ExportCheck[] = [];
    const text = new TextDecoder('utf-8').decode(data);
    const rd = readGff3(text);
    // a repeated ID on another type or strand is kept as the file it came from had it (and named in the notes); the reader's notice about it is not a fault of the file written
    const problems = rd.issues.filter((i) => (i.severity === 'error' || i.severity === 'warning') && i.code !== 'GFF3_DUPLICATE_ID');
    checks.push({ name: 'Re-read without errors', passed: rd.ok && problems.length === 0, detail: problems[0]?.message ?? 'The GFF3 file parses cleanly.' });

    const seqs = build.sequences;
    const regionBad = seqs.find((s) => { const r = rd.regions.get(s.seqid); return !r || r.start !== 1 || r.end !== s.seq.length; });
    checks.push({
      name: 'Sequence names and lengths match the revision', passed: !regionBad && rd.regions.size === seqs.length,
      detail: regionBad ? `${regionBad.seqid} reads back with a different length or none.` : rd.regions.size !== seqs.length ? `${seqs.length} sequences were written but ${rd.regions.size} regions were read back.` : `${plural(seqs.length, 'sequence region')} compared (name and length).`,
    });
    if (build.withSequences) {
      const same = rd.seqs.length === seqs.length;
      const at = same ? seqs.findIndex((s, i) => { const b = rd.seqs[i]; return !b || b.id !== s.seqid || b.seq !== s.seq || b.description !== s.description; }) : -1;
      checks.push({ name: 'Sequences match the revision', passed: same && at < 0, detail: !same ? `${seqs.length} sequences were written but ${rd.seqs.length} were read back.` : at >= 0 ? `Record ${at + 1} reads back with a different name, description or sequence.` : `${plural(seqs.length, 'sequence')} compared symbol by symbol, case included.` });
    } else {
      checks.push({ name: 'No sequences in the file', passed: rd.seqs.length === 0 && rd.fastaLine === null, detail: 'The file holds the annotation and the sequence names and lengths only.' });
    }

    const exp = build.features;
    let bad = '';
    if (rd.feats.length !== exp.length) bad = `${exp.length} features were written but ${rd.feats.length} were read back.`;
    else {
      exp.forEach((e, i) => {
        if (bad) return;
        const g = rd.feats[i] as (typeof rd.feats)[number];
        const at = `Feature ${i + 1} (${e.type})`;
        const length = rd.regions.get(e.seqid)?.end ?? 0;
        if (g.seqid !== e.seqid) bad = `${at} reads back on ${g.seqid}, not ${e.seqid}.`;
        else if (g.type !== e.type) bad = `${at} reads back as ${g.type}.`;
        else if (g.source !== e.source) bad = `${at} reads back with a different source.`;
        else if (g.score !== e.score) bad = `${at} reads back with a different score.`;
        else if (g.strand !== e.strand) bad = `${at} reads back on strand ${g.strand}, not ${e.strand}.`;
        else if (g.parts.length !== e.parts.length || g.parts.some((p, k) => { const w = e.parts[k] as ExpectedPart; return p.start !== w.start || p.end !== w.end || p.phase !== w.phase; })) bad = `${at} reads back at a different place or phase.`;
        else if (g.parts.some((p) => p.end > length)) bad = `${at} reads back beyond the end of its sequence.`;
        else if (JSON.stringify(g.attrs) !== JSON.stringify(e.attrs)) bad = `${at} reads back with different attributes.`;
      });
    }
    checks.push({ name: 'Features read back as written', passed: bad === '', detail: bad || `${plural(exp.length, 'feature')} compared: type, source, score, strand, every part (start, end, phase) and every attribute, and each inside its sequence.` });
    return checks;
  }

  /** One feature in the form to write, or the reason it cannot be. */
  private convert(src: GenbankFeature, status: string, parts: FeaturePart[], length: number): Converted {
    if (status === 'unreadable') return { ok: false, reason: `its location could not be read when the file was opened (${src.parsed.ok ? '' : src.parsed.reason})` };
    if (status === 'unplaced') return { ok: false, reason: 'an end symbol was removed by an edit, so it has no place in this revision' };
    if (!src.parsed.ok) return { ok: false, reason: 'its location cannot be read' };
    if (src.key === '' || /[\u0000-\u001f\u007f]/.test(src.key)) return { ok: false, reason: 'its type cannot be written' };
    if (parts.some((p) => p.remote !== null)) return { ok: false, reason: 'a part of its location lies on another sequence, which one GFF3 line cannot say' };
    const fuzzy = src.parsed.parts.some((p) => p.fuzzy) || /\d\.[<>]?\d/.test(src.location.replace(/[A-Za-z_][A-Za-z0-9_.]*:/g, ''));
    if (fuzzy) return { ok: false, reason: 'its location has an uncertain position, (a.b) or a.b, which GFF3 cannot say' };
    if (parts.some((p) => p.strand !== (parts[0] as FeaturePart).strand)) return { ok: false, reason: 'its parts lie on both strands, which one GFF3 feature cannot hold' };
    if (parts.some((p) => p.start === null || p.end === null)) return { ok: false, reason: 'a part of its location has no place in this revision' };

    const gff = src.gff;
    const strand: Strand = gff ? gff.strand : (parts[0] as FeaturePart).strand === -1 ? '-' : '+';
    // parts as the feature reads, 5' to 3'; the phase of each part is found along that direction
    const along = parts.map((p) => (p.betweenBases ? { start: (p.start as number) + 1, end: (p.start as number) + 1, p } : { start: (p.start as number) + 1, end: p.end as number, p }));
    const between = parts.filter((p) => p.betweenBases).length;
    for (const a of along) if (a.start < 1 || a.end > length || a.end < a.start) return { ok: false, reason: 'a part of its location falls outside the sequence' };

    let phases: string[];
    let cdsFrom: 'codon_start' | 'invalid' | null = null;
    if (gff) {
      // the phases as the file gave them, in ascending order of the original positions
      const rank = parts.map((_, i) => i).sort((a, b) => (parts[a] as FeaturePart).originalStart - (parts[b] as FeaturePart).originalStart || (parts[a] as FeaturePart).originalEnd - (parts[b] as FeaturePart).originalEnd || a - b);
      const place = new Map(rank.map((i, k) => [i, k]));
      phases = parts.map((_, i) => gff.phases[place.get(i) as number] ?? '.');
    } else if (src.key === 'CDS') {
      const cs = src.qualifiers.find((q) => q.name === 'codon_start');
      const v = cs ? (cs.value ?? '').trim() : '1';
      // /codon_start 2 means the first whole codon starts at the second base: one base is skipped, which is GFF3's phase 1
      const skip = v === '1' ? 0 : v === '2' ? 1 : v === '3' ? 2 : null;
      if (skip === null) { phases = parts.map(() => '.'); cdsFrom = 'invalid'; }
      else {
        let cum = 0;
        phases = along.map((a) => { const ph = String((3 - ((((cum - skip) % 3) + 3) % 3)) % 3); cum += a.end - a.start + 1; return ph; });
        cdsFrom = 'codon_start';
      }
    } else phases = parts.map(() => '.');

    const ascending = along.map((a, i) => ({ start: a.start, end: a.end, phase: phases[i] as string, p: a.p, i }));
    ascending.sort((a, b) => a.start - b.start || a.end - b.end || a.i - b.i);
    const reordered = along.some((a, k) => k > 0 && (strand === '-' ? a.start > (along[k - 1] as (typeof along)[number]).start : a.start < (along[k - 1] as (typeof along)[number]).start));
    const outParts: ExpectedPart[] = ascending.map((a) => ({ start: a.start, end: a.end, phase: a.phase }));

    // ---- attributes
    let flags = 0, reservedRenamed = 0, droppedTranslation = false;
    const attrs: { name: string; value: string }[] = [];
    let id: string | null = null;
    if (gff) {
      for (const a of gff.attrs) {
        if (a.name === PART_ORDER_TAG) continue; // written again below, from the parts as they are now
        if (status === 'edited' && a.name === 'translation') { droppedTranslation = true; continue; }
        attrs.push({ name: a.name, value: a.value ?? '' });
        if (a.name === 'ID' && id === null) id = a.value;
      }
    } else {
      for (const q of src.qualifiers) {
        if (status === 'edited' && q.name === 'translation') { droppedTranslation = true; continue; }
        if (q.value === null) flags++;
        let name = q.name;
        if (name === 'note') name = 'Note';
        else if (name === 'db_xref') name = 'Dbxref';
        else if (RESERVED.has(name)) { name = `qualifier_${name}`; reservedRenamed++; }
        attrs.push({ name, value: q.value ?? 'true' });
      }
    }
    const positional = attrs.some((a) => POSITIONAL.has(a.name));
    if (status === 'edited') attrs.push({ name: 'Note', value: `The sequence inside this feature was edited in Sequence Studio.${droppedTranslation ? ' The translation of the original feature was not carried.' : ''}` });

    // open ends: NCBI's partial / start_range / end_range, for the lowest and the highest coordinate only
    let partial = false, innerPartial = false;
    if (!gff && !between) {
      const lo = ascending[0] as (typeof ascending)[number], hi = ascending[ascending.length - 1] as (typeof ascending)[number];
      innerPartial = ascending.some((a) => (a !== lo && a.p.startPartial) || (a !== hi && a.p.endPartial));
      const startOpen = lo.p.startPartial, endOpen = hi.p.endPartial;
      if (startOpen || endOpen) {
        partial = true;
        attrs.push({ name: 'partial', value: 'true' });
        // one tag with two values, “.,start” and “end,.”, as NCBI writes them (the comma is the separator of GFF3's value list)
        if (startOpen) attrs.push({ name: 'start_range', value: '.' }, { name: 'start_range', value: String(lo.start) });
        if (endOpen) attrs.push({ name: 'end_range', value: String(hi.end) }, { name: 'end_range', value: '.' });
      }
    }
    // the order of the parts of the feature, for the one whose order GFF3 lines cannot carry: one number per line, in the order written
    if (reordered) for (const a of ascending) attrs.push({ name: PART_ORDER_TAG, value: String(a.i + 1) });
    const whole = outParts.length === 1 && (outParts[0] as ExpectedPart).start === 1 && (outParts[0] as ExpectedPart).end === length;
    const operator = src.parsed.operator;
    return {
      ok: true,
      f: { type: src.key, source: gff?.source ?? '', score: gff?.score ?? '', strand, parts: outParts, attrs, id, first: (outParts[0] as ExpectedPart).start, set: 0, whole },
      between, ordered: operator === 'order' || operator === 'bond', reordered, flags, reservedRenamed, partial, innerPartial, droppedTranslation, cdsFrom,
      positional,
    };
  }
}
