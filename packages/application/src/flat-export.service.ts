import { Inject, Injectable } from '@nestjs/common';
import {
  FEATURE_KEY, QUALIFIER_NAME, emblVersion, flatDate, flatName, formatLocation, parseEmbl, parseGenbank, parseLocation, writeEmbl, writeGenbank,
  type FlatFeature, type FlatPart, type FlatRecord, type GenbankFeature, type GenbankLocationPart, type GenbankRecord, type GenbankParse,
} from '@seqstudio/adapters';
import { ungap } from '@seqstudio/domain';
import type { ExportCheck, FeaturePart } from '@seqstudio/contracts';
import { CaseManager, type OpenCase } from './case-manager.service.js';
import { AppFailure } from './errors.js';
import { FeatureService } from './features.service.js';
import { CLOCK, type Clock } from './tokens.js';

export type FlatTarget = 'genbank' | 'embl';

/** What a record must read back as. */
interface ExpectedRecord {
  name: string; seq: string; description: string; accession: string | null; version: string | null; topology: 'linear' | 'circular' | null;
  features: { key: string; operator: string | null; parts: string[]; qualifiers: { name: string; value: string | null }[] }[];
}
export interface FlatBuild { data: Buffer; expected: ExpectedRecord[]; notes: string[] }

const part = (p: { start: number; end: number; strand: number; startPartial: boolean; endPartial: boolean; betweenBases?: boolean; between?: boolean; remote: string | null }) =>
  `${p.remote ?? ''}|${p.start}|${p.end}|${p.strand}|${p.startPartial ? 1 : 0}|${p.endPartial ? 1 : 0}|${(p.betweenBases ?? p.between) ? 1 : 0}`;

const clean = (s: string): string => s.replace(/[\u0000-\u001f\u007f]+/g, ' ');
const oneLine = (s: string): string => s.replace(/[\r\n\t]+/g, ' ').trim();
const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;
const OTHER_THAN_LETTERS = /[^A-Za-z]/;

/** One feature, ready to write, or the reason it cannot be. */
type Converted = { ok: true; flat: FlatFeature; operator: string | null; parts: string[]; edited: boolean; droppedTranslation: boolean; droppedQualifiers: string[]; controlChars: boolean } | { ok: false; reason: string };

/**
 * GenBank and EMBL files from a case: every record of one revision, with the annotation of the file the case was opened from and
 * of the files attached to it, each feature carried to the revision's coordinates by the same function the feature view uses.
 * Nothing is written that the case cannot support: a feature whose edge symbol was removed, or whose location cannot be read, is
 * left out and named; a feature edited inside loses its translation; ACCESSION and VERSION are written only for a record that is
 * still the imported one. The text is read back by `verify` before the export is called checked.
 */
@Injectable()
export class FlatExportService {
  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(FeatureService) private readonly features: FeatureService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  build(oc: OpenCase, revision: string, target: FlatTarget): FlatBuild {
    const state = this.cases.stateOf(oc, revision);
    const label = target === 'genbank' ? 'GenBank' : 'EMBL';
    if (state.alphabet === 'unknown') throw new AppFailure('UNSUPPORTED', `${label} files hold nucleotide or protein sequences, and this case has an unspecified alphabet.`, 'Open the case as DNA or protein first. Nothing was written.');
    if (state.alphabet === 'rna') throw new AppFailure('UNSUPPORTED', `${label} files write RNA with “t”, so an RNA case with “u” cannot be written without changing its sequence.`, 'Export FASTA instead. Nothing was written.');
    if (target === 'embl' && state.alphabet === 'protein') throw new AppFailure('UNSUPPORTED', 'EMBL files hold nucleotide sequences, and this case is protein.', 'Export GenBank instead (it has a protein form). Nothing was written.');
    if (state.records.length === 0) throw new AppFailure('UNSUPPORTED', 'This case has no records to write.', 'Nothing was written.');
    const protein = state.alphabet === 'protein';

    const ann = this.features.forExport(oc.caseId, revision);
    if (ann.problems.length > 0) throw new AppFailure('UNSUPPORTED', `The annotation of this case cannot be read now, so it would be left out of the file: ${ann.problems.join(' ')}`, 'Restore the case from a backup, or export FASTA (sequences only). Nothing was written.');
    const now = Date.parse(this.clock.now());
    const today = flatDate(Number.isNaN(now) ? new Date() : new Date(now));

    const notes: string[] = [];
    const flats: FlatRecord[] = [];
    const expected: ExpectedRecord[] = [];
    const left: string[] = [];
    let gaps = 0, written = 0, moved = 0, edited = 0, droppedTranslations = 0, droppedQualifiers = 0, controlChars = 0, noSource = 0, identityDropped = 0, unanchoredOriginal = 0, renamed = 0, assumedLinear = 0;
    const unclosed: string[] = [];
    const droppedSections = new Set<string>();
    const names = new Set<string>();

    state.records.forEach((rec, index) => {
      const number = index + 1;
      const seq = ungap(rec.row);
      gaps += rec.row.length - seq.length;
      if (seq === '') throw new AppFailure('UNSUPPORTED', `Record ${number} has no sequence symbols (it holds only gaps or nothing), and a ${label} record needs a sequence.`, 'Remove that record first, or export FASTA instead. Nothing was written.');
      const bad = OTHER_THAN_LETTERS.exec(seq);
      if (bad) throw new AppFailure('UNSUPPORTED', `Record ${number} holds the symbol “${bad[0]}”, which a ${label} sequence block cannot hold (letters only).`, 'Remove that symbol first, or export FASTA instead. Nothing was written.');

      const orig = ann.originals.get(rec.id);
      const o: GenbankRecord | null = orig?.record ?? null;
      const sameFormat = !!orig && orig.format === target;
      const origHeader = o ? (o.description ? `${o.id} ${o.description}` : o.id) : null;
      const word = rec.header.trim().split(/\s+/)[0] ?? '';
      const keepsId = !!o && word === o.id;
      const sameSeq = !!o && seq === o.seq;

      // ---- identity: the name, description, accession and version
      const keepsAccession = keepsId && sameSeq && !!o;
      const accessions = keepsAccession ? (o!.accessions ?? (o!.accession ? [o!.accession] : [])) : [];
      const accession = accessions[0] ?? null;
      const version = keepsAccession ? o!.version : null;
      // From a GenBank record, an EMBL ID line starts with the primary accession (as EMBL's own do); an EMBL record keeps its own ID name
      let name = target === 'embl' && !sameFormat && accession && accession !== '.' ? flatName(accession) : keepsId && o ? flatName(o.locus) : flatName(rec.header);
      if (names.has(name)) {
        renamed++;
        let k = 2;
        while (names.has(`${name}_${k}`)) k++;
        name = `${name}_${k}`;
      }
      names.add(name);
      const definition = oneLine(origHeader !== null && rec.header === origHeader && o ? o.description : rec.header.trim().slice(word.length));
      const comments: string[] = [];
      if (o && (o.accession || o.version) && !keepsAccession) {
        identityDropped++;
        const from = o.version ?? o.accession ?? o.locus;
        comments.push(!sameSeq
          ? `This record is derived from ${from} (${orig!.fileName}) and its sequence was edited in Sequence Studio. It is not the sequence of that entry, so no ACCESSION or VERSION is given.`
          : `This record is derived from ${from} (${orig!.fileName}) and was renamed in Sequence Studio, so no ACCESSION or VERSION is given.`);
      } else if (o && !sameSeq) {
        comments.push(`This record is derived from ${o.id} (${orig!.fileName}) and its sequence was edited in Sequence Studio.`);
      }

      // ---- features: the opening file's, then attached files', each carried to this revision
      const sets = ann.sets.filter((s) => s.recordId === rec.id);
      // A flat file may leave the topology out; FASTA and GFF3 have no such field. An unstated topology stays unstated in GenBank
      // and is written as linear where the file has no other way (EMBL, and records that came from FASTA or GFF3).
      const noField = !o || orig!.format === 'gff3';
      const stated = (noField ? sets.find((s) => s.topology)?.topology : o!.topology) ?? null;
      const topology: 'linear' | 'circular' | null = stated ?? (noField || target === 'embl' ? 'linear' : null);
      if (stated === null && topology === 'linear') assumedLinear++;
      const out: { flat: FlatFeature; operator: string | null; parts: string[]; first: number; order: number }[] = [];
      for (const set of sets) {
        for (const e of set.entries) {
          const src = set.features[e.index] as GenbankFeature;
          const c = this.convert(src, e.status, e.parts, seq.length, topology ?? 'linear');
          const where = `${state.records.length > 1 ? `record ${number}, ` : ''}${src.key} ${src.location.length > 40 ? `${src.location.slice(0, 37)}…` : src.location}`;
          if (!c.ok) { left.push(`${where}: ${c.reason}`); continue; }
          if (e.status === 'moved') moved++; else if (e.status === 'edited') edited++;
          written++;
          if (c.droppedTranslation) droppedTranslations++;
          droppedQualifiers += c.droppedQualifiers.length;
          if (c.controlChars) controlChars++;
          if (src.unclosed) unclosed.push(`/${src.unclosed[0]} of ${src.key} ${src.location.length > 24 ? `${src.location.slice(0, 21)}…` : src.location}`);
          const firstStart = Math.min(...parseCanonStarts(c.parts));
          out.push({ flat: c.flat, operator: c.operator, parts: c.parts, first: firstStart, order: out.length });
        }
      }
      if (sets.length > 1) out.sort((a, b) => (a.flat.key === 'source' ? 0 : 1) - (b.flat.key === 'source' ? 0 : 1) || a.first - b.first || a.order - b.order);
      if (!out.some((f) => f.flat.key === 'source')) noSource++;
      if (!o && ann.originals.size > 0) unanchoredOriginal++;

      if (o && !sameFormat) for (const sec of o.otherSections) if (sec !== 'SOURCE' && sec !== 'OS') droppedSections.add(sec);
      const molType = protein ? null : o?.moleculeType ?? null;
      const flat: FlatRecord = {
        name, seq, protein, topology, moleculeType: molType,
        division: sameFormat ? o?.division ?? null : null,
        date: o && sameSeq && o.date ? o.date : today,
        definition, accessions, version,
        organism: o?.organism ?? null,
        rawSections: sameFormat && o?.headerRaw ? o.headerRaw.map((s) => ({ code: s.code, lines: [...s.lines] })) : null,
        notes: comments,
        features: out.map((f) => f.flat),
      };
      flats.push(flat);
      expected.push({
        name, seq, topology, description: definition,
        // GenBank's "." (no accession) is written to GenBank only; EMBL reads a record with none under its ID name
        accession: target === 'embl' && accession === '.' ? null : accession,
        version: target === 'embl' ? `${accession && accession !== '.' ? accession : name}.${emblVersion(version)}` : version,
        features: out.map((f) => ({ key: f.flat.key, operator: f.operator, parts: f.parts, qualifiers: f.flat.qualifiers })),
      });
    });

    // ---- what was written, and what was not
    notes.push(`${plural(state.records.length, 'record')} written${protein ? ' (protein)' : ''}; every sequence exactly as in this revision${state.aligned ? ', without gaps' : ''}.`);
    if (renamed > 0) notes.push(`${plural(renamed, 'record')} had a name already used by an earlier record, so a number was added to make the names distinct.`);
    if (gaps > 0) notes.push(`${plural(gaps, 'gap symbol')} of the alignment ${gaps === 1 ? 'was' : 'were'} not written: ${label} sequences have no gaps. Feature positions are those of the ungapped sequences.`);
    if (written > 0) notes.push(`${plural(written, 'feature')} written${moved + edited > 0 ? ` (${[moved > 0 ? `${moved} moved with the sequence` : '', edited > 0 ? `${edited} edited inside` : '', written - moved - edited > 0 ? `${written - moved - edited} at their original place` : ''].filter(Boolean).join(', ')})` : ' at their original place'}.`);
    else if (ann.sets.length > 0) notes.push('No feature could be written.');
    else notes.push('This case has no annotation, so no features were written.');
    if (droppedTranslations > 0) notes.push(`${plural(droppedTranslations, 'feature')} edited inside lost ${droppedTranslations === 1 ? 'its' : 'their'} /translation (it no longer describes the sequence) and ${droppedTranslations === 1 ? 'was' : 'were'} given a /note saying so.`);
    if (left.length > 0) notes.push(`${plural(left.length, 'feature')} left out: ${left.slice(0, 8).join('; ')}${left.length > 8 ? `; and ${left.length - 8} more` : ''}.`);
    if (droppedQualifiers > 0) notes.push(`${plural(droppedQualifiers, 'qualifier')} left out because ${droppedQualifiers === 1 ? 'its' : 'their'} name cannot be written in ${label}.`);
    if (droppedSections.size > 0) notes.push(`Header sections of the opening file that ${label} has no matching field for were not carried (${[...droppedSections].slice(0, 8).join(', ')}${droppedSections.size > 8 ? ', …' : ''}); only the organism was. They stay in the original file.`);
    if (unclosed.length > 0) notes.push(`${plural(unclosed.length, 'feature')} had a quoted qualifier with no closing quotation mark in the source file (${unclosed.slice(0, 3).join('; ')}${unclosed.length > 3 ? '; …' : ''}). The text was written as read, properly quoted; check it.`);
    if (controlChars > 0) notes.push(`${plural(controlChars, 'feature')} had control characters (line breaks or tabs) in a qualifier value; they were written as spaces.`);
    if (identityDropped > 0) notes.push(`${plural(identityDropped, 'record')} ${identityDropped === 1 ? 'is' : 'are'} no longer the imported entry (sequence edited or renamed), so ACCESSION and VERSION were not written and a comment says where ${identityDropped === 1 ? 'it' : 'they'} came from.`);
    if (noSource > 0) notes.push(`${plural(noSource, 'record')} ${noSource === 1 ? 'has' : 'have'} no “source” feature. Sequence databases require one with the organism; this file is not ready to submit as it is.`);
    if (assumedLinear > 0) notes.push(`${plural(assumedLinear, 'record')} came with no stated topology; ${assumedLinear === 1 ? 'it was' : 'they were'} written as linear.`);
    if (target === 'embl' && flats.some((f) => f.version === null)) notes.push('EMBL needs a sequence version on the ID line, so “SV 1” was written for records with no version. Read back, such a record is named NAME.1.');
    if (unanchoredOriginal > 0) notes.push(`${plural(unanchoredOriginal, 'record')} ${unanchoredOriginal === 1 ? 'has' : 'have'} no counterpart in the file this case was opened from, so no annotation of that file was written for ${unanchoredOriginal === 1 ? 'it' : 'them'}.`);

    const text = target === 'genbank' ? writeGenbank(flats) : writeEmbl(flats);
    return { data: Buffer.from(text, 'utf8'), expected, notes };
  }

  /** Read the written bytes back with this program's reader and compare them with what was meant. */
  verify(data: Buffer, build: FlatBuild, target: FlatTarget): ExportCheck[] {
    const checks: ExportCheck[] = [];
    const text = new TextDecoder('utf-8').decode(data);
    const back: GenbankParse = target === 'genbank' ? parseGenbank(text) : parseEmbl(text);
    const problems = back.issues.filter((i) => i.severity === 'error' || i.severity === 'warning');
    checks.push({ name: 'Re-read without errors', passed: problems.length === 0, detail: problems[0]?.message ?? `The ${target === 'genbank' ? 'GenBank' : 'EMBL'} file parses cleanly.` });

    const exp = build.expected;
    const sameCount = back.records.length === exp.length;
    const seqBad = sameCount ? exp.findIndex((e, i) => (back.records[i] as GenbankRecord).seq !== e.seq) : -1;
    checks.push({ name: 'Sequences match the revision', passed: sameCount && seqBad < 0, detail: !sameCount ? `${exp.length} records were written but ${back.records.length} were read back.` : seqBad >= 0 ? `Record ${seqBad + 1} reads back with a different sequence.` : `${plural(exp.length, 'sequence')} compared symbol by symbol, case included.` });

    let headerBad = '';
    let featBad = '';
    let featTotal = 0;
    if (sameCount) {
      exp.forEach((e, i) => {
        const r = back.records[i] as GenbankRecord;
        if (!headerBad) {
          if (r.locus !== e.name) headerBad = `Record ${i + 1} reads back with the name ${r.locus}, not ${e.name}.`;
          else if (r.description !== e.description) headerBad = `Record ${i + 1} reads back with a different description.`;
          else if (r.accession !== e.accession) headerBad = `Record ${i + 1} reads back with the accession ${r.accession ?? 'none'}, not ${e.accession ?? 'none'}.`;
          else if (r.version !== e.version) headerBad = `Record ${i + 1} reads back with the version ${r.version ?? 'none'}, not ${e.version ?? 'none'}.`;
          else if (r.topology !== e.topology) headerBad = `Record ${i + 1} reads back as ${r.topology ?? 'of unstated topology'}, not ${e.topology ?? 'unstated'}.`;
        }
        featTotal += e.features.length;
        if (featBad) return;
        if (r.features.length !== e.features.length) { featBad = `Record ${i + 1} reads back with ${r.features.length} features, not ${e.features.length}.`; return; }
        e.features.forEach((f, k) => {
          if (featBad) return;
          const g = r.features[k] as GenbankFeature;
          const at = `Record ${i + 1}, feature ${k + 1} (${f.key})`;
          if (g.key !== f.key) featBad = `${at} reads back as ${g.key}.`;
          else if (!g.parsed.ok) featBad = `${at} reads back with an unreadable location.`;
          else if (g.parsed.operator !== f.operator) featBad = `${at} reads back with the operator ${g.parsed.operator ?? 'none'}, not ${f.operator ?? 'none'}.`;
          else if (g.parsed.parts.map(part).join(';') !== f.parts.join(';')) featBad = `${at} reads back at a different place.`;
          else if (JSON.stringify(g.qualifiers) !== JSON.stringify(f.qualifiers)) featBad = `${at} reads back with different qualifiers.`;
        });
      });
    }
    checks.push({ name: 'Names, descriptions and identifiers match', passed: sameCount && !headerBad, detail: headerBad || `${plural(exp.length, 'record header')} compared.` });
    checks.push({ name: 'Features read back as written', passed: sameCount && !featBad, detail: featBad || `${plural(featTotal, 'feature')} compared: key, location (every part, strand and end flag) and every qualifier.` });
    return checks;
  }

  /** One feature in the form to write, from its source form and its place at this revision. */
  private convert(src: GenbankFeature, status: string, parts: FeaturePart[], length: number, topology: 'linear' | 'circular'): Converted {
    if (status === 'unreadable') return { ok: false, reason: `its location could not be read when the file was opened (${src.parsed.ok ? '' : src.parsed.reason})` };
    if (status === 'unplaced') return { ok: false, reason: 'an end symbol was removed by an edit, so it has no place in this revision' };
    if (!src.parsed.ok) return { ok: false, reason: 'its location cannot be read' };
    if (!FEATURE_KEY.test(src.key)) return { ok: false, reason: `its key “${src.key.slice(0, 20)}” cannot be written (at most 15 letters, digits and _ - ' *)` };

    let location: string;
    let operator: string | null;
    let expectedParts: string[];
    // (a.b) is an uncertain position and a.b the old "one base within" form; a remote reference such as J00194.1: is neither
    const fuzzy = src.parsed.parts.some((p: GenbankLocationPart) => p.fuzzy) || /\d\.[<>]?\d/.test(src.location.replace(/[A-Za-z_][A-Za-z0-9_.]*:/g, ''));
    const verbatim = src.location.replace(/\s+/g, '');
    const reread = parseLocation(verbatim, length, topology);
    if (status === 'unchanged' && reread.ok && reread.parts.map(part).join(';') === src.parsed.parts.map(part).join(';')) {
      // nothing moved: the location is written as it was read
      location = verbatim;
      operator = reread.operator;
      expectedParts = reread.parts.map(part);
    } else {
      if (fuzzy) return { ok: false, reason: 'its location has an uncertain position, (a.b) or a.b, which cannot be carried through an edit' };
      const flat: FlatPart[] = [];
      for (const p of parts) {
        if (p.remote !== null) { flat.push({ start: p.originalStart, end: p.originalEnd, strand: p.strand, startPartial: p.startPartial, endPartial: p.endPartial, between: p.betweenBases, remote: p.remote }); continue; }
        if (p.start === null || p.end === null) return { ok: false, reason: 'a part of its location has no place in this revision' };
        if (p.betweenBases) {
          if (p.start + 2 <= length) flat.push({ start: p.start + 1, end: p.start + 2, strand: p.strand, startPartial: p.startPartial, endPartial: p.endPartial, between: true, remote: null });
          else if (topology === 'circular' && p.start + 1 === length) flat.push({ start: length, end: 1, strand: p.strand, startPartial: p.startPartial, endPartial: p.endPartial, between: true, remote: null });
          else return { ok: false, reason: 'its between-bases site now lies after the last base' };
          continue;
        }
        flat.push({ start: p.start + 1, end: p.end, strand: p.strand, startPartial: p.startPartial, endPartial: p.endPartial, between: false, remote: null });
      }
      const op = src.parsed.operator ?? (flat.length > 1 ? 'join' : null);
      location = formatLocation(flat, src.parsed.operator);
      operator = op;
      const check = parseLocation(location, length, topology);
      if (!check.ok) return { ok: false, reason: `its location after the edit cannot be written (${check.reason})` };
      expectedParts = check.parts.map(part);
    }

    const droppedQualifiers: string[] = [];
    let controlChars = false;
    const qualifiers: { name: string; value: string | null }[] = [];
    let droppedTranslation = false;
    for (const q of src.qualifiers) {
      if (!QUALIFIER_NAME.test(q.name)) { droppedQualifiers.push(q.name); continue; }
      if (status === 'edited' && q.name === 'translation') { droppedTranslation = true; continue; }
      let value = q.value;
      if (value !== null && /[\u0000-\u001f\u007f]/.test(value)) { controlChars = true; value = clean(value); }
      qualifiers.push({ name: q.name, value });
    }
    if (status === 'edited') qualifiers.push({ name: 'note', value: `The sequence inside this feature was edited in Sequence Studio.${droppedTranslation ? ' The /translation of the original feature was not carried.' : ''}` });
    return { ok: true, flat: { key: src.key, location, qualifiers }, operator, parts: expectedParts, edited: status === 'edited', droppedTranslation, droppedQualifiers, controlChars };
  }
}

/** The smallest start among canonical part strings (for ordering features). */
function parseCanonStarts(parts: string[]): number[] {
  const starts = parts.map((p) => Number(p.split('|')[1])).filter((n) => Number.isFinite(n));
  return starts.length > 0 ? starts : [0];
}
