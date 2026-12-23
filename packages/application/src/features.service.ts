import { Inject, Injectable } from '@nestjs/common';
import { SourceMissingError, SourceMismatchError, readAnnotationSnapshot, parseEmbl, parseGenbank, parseGff3, placeGff3Feature, readGff3, type GenbankFeature, type GenbankParse, type GenbankRecord } from '@seqstudio/adapters';
import {
  annotationEdits, attachedRef, buildRowIndex, columnRangeToSequenceRange, mapInterval, normalLocation, ownRef, parseFeatureRef, parseLocation, pathBetween, ungap,
  type CaseState, type FeatureData, type FeatureOverride, type RevisionNode,
} from '@seqstudio/domain';
import type { AttachedAnnotation, FeatureDraft, FeatureEntry, FeatureList, FeatureOrigin, FeaturePart, FeatureRecord, FeatureStatus } from '@seqstudio/contracts';
import { CaseManager, type OpenCase } from './case-manager.service.js';
import { AppFailure } from './errors.js';
import { locationAt } from './feature-location.js';

/** The annotation set that holds the features made here. */
export const USER_SET = 'user';
const USER_SOURCE = 'Added in Sequence Studio';
const MAX_FEATURES = 5000;
const NO_LIMIT = Number.POSITIVE_INFINITY;
const MAX_QUALIFIERS = 24;
const MAX_VALUE = 400;

/** One set of annotation (the opening file's, or one attached file's) for one record, with each feature's source form and carried place. */
export interface PlacedSet {
  annotationId: string | null;
  sourceName: string | null;
  recordId: string;
  topology: 'linear' | 'circular' | null;
  features: GenbankFeature[];
  entries: FeatureEntry[];
  /** Features of the file that a person deleted here: they are in `features` (the exports index into it) and not in `entries`. */
  removed: number;
}
/** Everything a flat-file export needs from the annotation of one revision, with no display limits. */
export interface ExportAnnotation {
  /** The records of the opening file, by case record id, for those whose sequence is the case's record at the start. */
  originals: Map<string, { format: string; fileName: string; record: GenbankRecord }>;
  sets: PlacedSet[];
  /** Annotation that exists but cannot be read now; writing without it would silently drop it. */
  problems: string[];
}

const NO_COUNTS = { unchanged: 0, moved: 0, edited: 0, unplaced: 0, unreadable: 0 };
const none = (revision: string, reason: string, sourceFileName: string | null = null, attachments: AttachedAnnotation[] = []): FeatureList => ({
  attachments, available: false, reason, revision, sourceFileName, records: [], truncated: false, counts: { ...NO_COUNTS },
});

/**
 * The annotation of a case, shown read-only: that of the file it was opened from (GenBank, EMBL, GFF3 with sequence) and that of any
 * annotation files attached to it afterwards. Each is read again from the case's own verified copy of the file, matched to the
 * case's records (by sequence for the opening file, by the checked tie made at attachment for an attached one), and carried to the
 * revision asked for through the committed sequence edits. A feature whose edge symbol was removed is reported as unplaced; nothing
 * is guessed, stored or exported.
 */
@Injectable()
export class FeatureService {
  private readonly parsed = new Map<string, GenbankParse>();

  constructor(@Inject(CaseManager) private readonly cases: CaseManager) {}

  list(caseId: string, revision: string): FeatureList {
    return this.compute(caseId, revision, null);
  }

  /**
   * The same carrying as `list`, for writing the annotation out: every feature (no display limit on count, qualifiers or value length),
   * each with its source form (full qualifiers, location text) next to the place it has at `revision`.
   */
  forExport(caseId: string, revision: string): ExportAnnotation {
    const out: ExportAnnotation = { originals: new Map(), sets: [], problems: [] };
    this.compute(caseId, revision, out);
    return out;
  }

  private compute(caseId: string, revision: string, collect: ExportAnnotation | null): FeatureList {
    const oc = this.cases.load(caseId);
    const src = oc.store.source();
    const state = this.cases.stateOf(oc, revision);
    const rootState = this.cases.stateOf(oc, oc.history.rootId);
    const chains = new Map<string, readonly RevisionNode[]>();
    const chainOf = (id: string) => { let c = chains.get(id); if (!c) chains.set(id, (c = oc.history.chain(id))); return c; };
    const chain = chainOf(revision);
    const steps = pathBetween(chainOf, oc.history.rootId, revision);
    const counts = { ...NO_COUNTS };
    const records: FeatureRecord[] = [];
    const budget = { total: 0, truncated: false, limit: collect ? NO_LIMIT : MAX_FEATURES, full: collect !== null };
    const edits = annotationEdits(chain);
    const topologies = new Map<string, 'linear' | 'circular'>();
    const place = (annotationId: string | null, sourceName: string | null, recordId: string, locus: string, topology: 'linear' | 'circular' | null, features: GenbankFeature[], refOf: (index: number) => string) => {
      const rec = state.records.find((r) => r.id === recordId);
      if (!rec) return; // the record is not in this revision
      if (topology && !topologies.has(recordId)) topologies.set(recordId, topology);
      // What a person changed here: a feature of the file is replaced by the new data or hidden; its place is carried from the
      // revision that holds the change, not from the file.
      const effective = features.slice();
      const meta: EntryMeta = { refOf, removed: new Set(), anchors: new Map(), changed: new Set() };
      if (edits.size > 0) {
        features.forEach((_f, i) => {
          const e = edits.get(refOf(i));
          if (!e || e.recordId !== recordId) return;
          if (e.value === 'removed') { meta.removed.add(i); return; }
          effective[i] = featureFromData(e.value, topology);
          meta.anchors.set(i, e.at);
          meta.changed.add(i);
        });
      }
      const entries = this.entries(oc, state, steps, recordId, effective, meta, counts, budget);
      const deleted = [...meta.removed].sort((a, b) => a - b).map((i) => { const f = features[i] as GenbankFeature; return { ref: refOf(i), key: f.key, location: f.location, line: f.line }; });
      records.push({ annotationId, sourceName, recordId, header: rec.header, locus, topology, features: entries, deleted });
      collect?.sets.push({ annotationId, sourceName, recordId, topology, features: effective, entries, removed: meta.removed.size });
    };

    // ---- the file the case was opened from
    let ownReason: string | null = null;
    const annotatedSource = src.format === 'genbank' || src.format === 'embl' || src.format === 'gff3';
    if (!annotatedSource) ownReason = 'This case was not opened from a GenBank, EMBL or GFF3 file, so it has no annotation of its own.';
    else {
      const g = this.parseStored(oc, src.digest, src.format);
      if (g === 'missing') { ownReason = 'The case\'s copy of the original annotated file is missing or does not match its fingerprint, so the annotation is not shown.'; collect?.problems.push(`The case's copy of ${src.fileName} is missing or does not match its fingerprint.`); }
      else if (g.issues.some((i) => i.severity === 'error')) { ownReason = 'The original annotated file cannot be read again.'; collect?.problems.push(`${src.fileName} cannot be read again.`); }
      else {
        const before = records.length;
        g.records.forEach((gr, i) => {
          const recordId = `r${i + 1}`;
          const rootRec = rootState.records.find((r) => r.id === recordId);
          // The file's record is the case's record only if the sequences are the same at the start.
          if (!rootRec || ungap(rootRec.row) !== gr.seq) return;
          collect?.originals.set(recordId, { format: src.format, fileName: src.fileName, record: gr });
          place(null, src.fileName, recordId, gr.locus, gr.topology, gr.features, (i) => ownRef(recordId, i));
        });
        if (records.length === before) ownReason = 'No record of this case matches a record of its original file, so no annotation is shown.';
      }
    }

    // ---- attached files
    const attachments: AttachedAnnotation[] = [];
    for (const a of oc.store.annotations()) {
      const view: AttachedAnnotation = {
        annotationId: a.id, fileName: a.fileName, format: a.format, size: a.size, digest: a.digest, attachedAt: a.attachedAt, featureCount: 0, problem: null,
        sequences: a.mapping.map((m) => ({ seqid: m.seqid, recordId: m.recordId, header: rootState.records.find((r) => r.id === m.recordId)?.header ?? null, checked: m.checked, by: m.by })),
      };
      attachments.push(view);
      let bytes: Buffer;
      try { bytes = oc.sources.read(a.digest); } catch (e) {
        if (e instanceof SourceMissingError || e instanceof SourceMismatchError) { view.problem = 'The case\'s copy of this file is missing or does not match its fingerprint, so its features are not shown.'; collect?.problems.push(`The case's copy of ${a.fileName} is missing or does not match its fingerprint.`); continue; }
        throw e;
      }
      const rd = readGff3(new TextDecoder('utf-8').decode(bytes));
      if (!rd.ok) { view.problem = 'The stored file cannot be read again.'; collect?.problems.push(`${a.fileName} cannot be read again.`); continue; }
      const circular = new Set(rd.feats.filter((f) => f.circular).map((f) => f.seqid));
      for (const m of a.mapping) {
        const rootRec = rootState.records.find((r) => r.id === m.recordId);
        if (!rootRec) continue;
        const length = ungap(rootRec.row).length;
        const features = rd.feats.filter((f) => f.seqid === m.seqid).map((f) => placeGff3Feature(f, length, circular.has(m.seqid) ? 'circular' : null));
        view.featureCount += features.length;
        place(a.id, a.fileName, m.recordId, m.seqid, circular.has(m.seqid) ? 'circular' : null, features, (i) => attachedRef(a.id, m.recordId, i));
      }
    }

    // ---- features made here, in the order they were first made
    if (edits.size > 0) {
      const made = new Map<string, { ref: string; data: FeatureData; at: number }[]>();
      for (const e of edits.values()) {
        const r = parseFeatureRef(e.ref);
        if (!r || r.kind !== 'new' || e.value === 'removed') continue;
        (made.get(e.recordId) ?? made.set(e.recordId, []).get(e.recordId)!).push({ ref: e.ref, data: e.value, at: e.at });
      }
      for (const rec of state.records) {
        const list = made.get(rec.id);
        if (!list) continue;
        const topology = topologies.get(rec.id) ?? null;
        const features = list.map((m) => featureFromData(m.data, topology));
        const meta: EntryMeta = { refOf: (i) => (list[i] as { ref: string }).ref, removed: new Set(), anchors: new Map(list.map((m, i) => [i, m.at] as const)), changed: new Set(), added: true };
        const entries = this.entries(oc, state, steps, rec.id, features, meta, counts, budget);
        records.push({ annotationId: USER_SET, sourceName: USER_SOURCE, recordId: rec.id, header: rec.header, locus: rec.header.trim().split(/\s+/)[0] || rec.id, topology, features: entries, deleted: [] });
        collect?.sets.push({ annotationId: USER_SET, sourceName: USER_SOURCE, recordId: rec.id, topology, features, entries, removed: 0 });
      }
    }

    if (records.length === 0) {
      const reason = attachments.length > 0 ? 'The attached annotation files have no features that can be shown for this case.' : (ownReason ?? 'There is no annotation to show.');
      return none(revision, `${reason}${attachments.length === 0 && !annotatedSource ? ' Attach a GFF3 file, or add a feature, to annotate it.' : ''}`, src.fileName, attachments);
    }
    return { attachments, available: true, reason: null, revision, sourceFileName: records.some((r) => r.annotationId === null) ? src.fileName : null, records, truncated: budget.truncated, counts };
  }

  /** One feature of a record by its reference, in the annotation of `revision`, with the form it takes in an export. */
  private find(sets: readonly PlacedSet[], recordId: string, ref: string): { set: PlacedSet; entry: FeatureEntry; src: GenbankFeature } | null {
    for (const set of sets) {
      if (set.recordId !== recordId) continue;
      const entry = set.entries.find((e) => e.ref === ref);
      if (entry) return { set, entry, src: set.features[entry.index] as GenbankFeature };
    }
    return null;
  }

  /**
   * What the feature form starts from: one feature as it is at `revision` (its key, every qualifier in full, and its location
   * written for this revision's coordinates), or a new feature at a range of columns. The location is null when it cannot be worked
   * out; the person then writes one. Nothing is changed.
   */
  draft(caseId: string, revision: string, recordId: string, ref: string | null, cols: { start: number; end: number } | null): FeatureDraft {
    const oc = this.cases.load(caseId);
    const state = this.cases.stateOf(oc, revision);
    const rec = state.records.find((r) => r.id === recordId);
    if (!rec) throw new AppFailure('NOT_FOUND', 'That record is not in this revision.', 'Select a record and try again.');
    const recordLength = ungap(rec.row).length;
    const all: ExportAnnotation = { originals: new Map(), sets: [], problems: [] };
    this.compute(caseId, revision, all);
    const topology = all.sets.find((x) => x.recordId === recordId && x.topology)?.topology ?? null;
    const common = { recordId, recordLength, topology };
    if (ref === null) {
      let location: string | null = null;
      let note: string | null = 'Write where the feature is, for example 120..450, complement(120..450) or join(1..40,60..90). Positions count the sequence without gaps.';
      if (cols) {
        const r = columnRangeToSequenceRange(buildRowIndex(rec.row), { start: cols.start, end: cols.end + 1 });
        if (r.end > r.start) {
          location = r.end - r.start === 1 ? `${r.start + 1}` : `${r.start + 1}..${r.end}`;
          note = null;
        } else note = 'The selected columns hold only gaps, so they have no sequence position. Write the location.';
      }
      return { ...common, ref: null, origin: 'new', key: 'misc_feature', location, locationNote: note, fileLocation: null, qualifiers: [], status: null, sourceName: null, restorable: false, label: 'new feature' };
    }
    if (!parseFeatureRef(ref)) throw new AppFailure('NOT_FOUND', 'That feature reference is not valid.', 'Reload the feature list and try again.');
    const hit = this.find(all.sets, recordId, ref);
    if (!hit) throw new AppFailure('NOT_FOUND', 'That feature is not in this revision of the annotation.', 'Reload the feature list and try again.');
    const { set, entry, src } = hit;
    const placed = locationAt(src, entry.status, entry.parts, recordLength, topology ?? 'linear');
    const shown = placed.ok ? placed.location : src.location;
    return {
      ...common, ref, origin: entry.origin, key: src.key, location: placed.ok ? placed.location : null,
      locationNote: placed.ok ? null : `This feature has no place in this revision: ${placed.reason}. Write the location it should have, or delete the feature.`,
      fileLocation: entry.origin === 'file' ? src.location : null,
      qualifiers: src.qualifiers.map((q) => ({ name: q.name, value: q.value })),
      status: entry.status, sourceName: set.sourceName, restorable: entry.origin === 'changed',
      label: `${src.key} ${shown.length > 40 ? `${shown.slice(0, 39)}…` : shown}`,
    };
  }

  /**
   * What a request to change one feature needs to know before it becomes an operation: whether the feature exists at `revision`,
   * which edit of it is in force (`before`), what it is now (`current`, to refuse a change that changes nothing) and what to call it.
   */
  resolve(oc: OpenCase, revision: string, recordId: string, ref: string): { exists: boolean; before: FeatureOverride; current: FeatureData | null; label: string } {
    const edit = annotationEdits(oc.history.chain(revision)).get(ref);
    const before: FeatureOverride = edit ? edit.value : null;
    const all: ExportAnnotation = { originals: new Map(), sets: [], problems: [] };
    this.compute(oc.caseId, revision, all);
    const hit = this.find(all.sets, recordId, ref);
    if (!hit) {
      // A deleted feature is not listed, but the file's version is still there to be named
      const r = parseFeatureRef(ref);
      const set = r && r.kind !== 'new' ? all.sets.find((x) => x.recordId === recordId && x.annotationId === (r.kind === 'own' ? null : r.annotationId)) : undefined;
      const was = r && r.kind !== 'new' ? set?.features[r.index] : undefined;
      const text = was ? `${was.key} ${was.location.length > 40 ? `${was.location.slice(0, 39)}…` : was.location}` : 'feature';
      return { exists: before === 'removed' && was !== undefined, before, current: null, label: text };
    }
    const state = this.cases.stateOf(oc, revision);
    const rec = state.records.find((r) => r.id === recordId);
    const length = rec ? ungap(rec.row).length : 0;
    const topology = hit.set.topology ?? 'linear';
    const placed = locationAt(hit.src, hit.entry.status, hit.entry.parts, length, topology);
    const where = placed.ok ? placed.location : hit.src.location;
    return {
      exists: true, before,
      current: placed.ok ? { key: hit.src.key, location: placed.location, qualifiers: hit.src.qualifiers.map((q) => ({ name: q.name, value: q.value })) } : null,
      label: `${hit.src.key} ${where.length > 40 ? `${where.slice(0, 39)}…` : where}`,
    };
  }

  private parseStored(oc: OpenCase, digest: string, format: string): GenbankParse | 'missing' {
    // The annotation as it was read when the case was made, if the case kept it. Two cases with the same file may differ in this
    // (one made before snapshots existed), so the cache tells them apart.
    const snap = oc.store.annotationSnapshot();
    const pinned = snap && snap.sourceDigest === digest ? snap : null;
    const key = `${digest}:${pinned ? pinned.digest : 'file'}`;
    const cache = (g: GenbankParse): GenbankParse => {
      if (this.parsed.size >= 4) this.parsed.delete(this.parsed.keys().next().value as string);
      this.parsed.set(key, g);
      return g;
    };
    const hit = this.parsed.get(key);
    if (hit) return hit;
    if (pinned) {
      try {
        const kept = readAnnotationSnapshot(oc.sources.read(pinned.digest));
        if (kept) return cache(kept);
      } catch (e) {
        // a snapshot that is missing or no longer matches its digest is not used; the file it was read from is
        if (!(e instanceof SourceMissingError || e instanceof SourceMismatchError)) throw e;
      }
    }
    let bytes: Buffer;
    try { bytes = oc.sources.read(digest); } catch (e) {
      if (e instanceof SourceMissingError || e instanceof SourceMismatchError) return 'missing';
      throw e;
    }
    const text = new TextDecoder('utf-8').decode(bytes);
    return cache(format === 'embl' ? parseEmbl(text) : format === 'gff3' ? parseGff3(text) : parseGenbank(text));
  }

  /**
   * The features of one record at `state`, each carried from the imported sequence through the committed edits. A feature that a
   * person changed or made is carried from the revision that holds that change instead (`meta.anchors`: the index in the chain, so
   * the steps after it are `steps.slice(index)`).
   */
  private entries(oc: OpenCase, state: CaseState, steps: ReturnType<typeof pathBetween>, recordId: string, features: GenbankFeature[], meta: EntryMeta, counts: Record<FeatureStatus, number>, budget: { total: number; truncated: boolean; limit: number; full: boolean }): FeatureEntry[] {
    const col = (seq: number): number | null => this.cases.columnOfSeq(oc, state, recordId, seq);
    const out: FeatureEntry[] = [];
    for (const [index, f] of features.entries()) {
      if (meta.removed.has(index)) continue;
      if (budget.total >= budget.limit) { budget.truncated = true; break; }
      budget.total++;
      const own = meta.anchors.get(index);
      const mine = own === undefined ? steps : steps.slice(own);
      const origin: FeatureOrigin = meta.added ? 'added' : meta.changed.has(index) ? 'changed' : 'file';
      const quals = budget.full ? [] : f.qualifiers.slice(0, MAX_QUALIFIERS).map((q) => ({ name: q.name, value: q.value === null ? null : q.value.length > MAX_VALUE ? `${q.value.slice(0, MAX_VALUE)}…` : q.value }));
      const base = { index, ref: meta.refOf(index), origin, key: f.key, location: f.location, line: f.line, qualifiers: quals, qualifiersTruncated: !budget.full && f.qualifiers.length > MAX_QUALIFIERS };
      if (!f.parsed.ok) {
        counts.unreadable++;
        out.push({ ...base, operator: null, parts: [], status: 'unreadable', reason: f.parsed.reason });
        continue;
      }
      let worst: FeatureStatus = 'unchanged';
      const rank: Record<FeatureStatus, number> = { unchanged: 0, moved: 1, edited: 2, unplaced: 3, unreadable: 4 };
      const parts: FeaturePart[] = f.parsed.parts.map((p) => {
        const common = { originalStart: p.start, originalEnd: p.end, strand: p.strand, startPartial: p.startPartial, endPartial: p.endPartial, betweenBases: p.betweenBases, remote: p.remote };
        if (p.remote !== null) return { ...common, start: null, end: null, columnStart: null, columnEnd: null };
        const first = p.start - 1;
        const last = p.betweenBases ? p.start - 1 : p.end - 1;
        const m = mapInterval(mine, recordId, first, last);
        const status: FeatureStatus = m ? m.status : 'unplaced';
        if (rank[status] > rank[worst]) worst = status;
        if (!m) return { ...common, start: null, end: null, columnStart: null, columnEnd: null };
        return { ...common, start: m.first, end: m.last + 1, columnStart: col(m.first), columnEnd: col(m.last) };
      });
      counts[worst]++;
      out.push({ ...base, operator: f.parsed.operator, parts, status: worst, reason: null });
    }
    return out;
  }
}

/** What `entries` needs to know about the features of one set besides the features themselves. */
interface EntryMeta {
  refOf: (index: number) => string;
  /** Indexes of features a person deleted. They stay in the list the exports index into, and are not listed. */
  removed: Set<number>;
  /** Index in the chain of the revision a changed or added feature is carried from. */
  anchors: Map<number, number>;
  changed: Set<number>;
  added?: boolean;
}

/** A feature as the application reads one from a file, made from what a person wrote. */
export function featureFromData(data: FeatureData, topology: 'linear' | 'circular' | null): GenbankFeature {
  const location = normalLocation(data.location);
  return { key: data.key, location, line: 0, qualifiers: data.qualifiers.map((q) => ({ name: q.name, value: q.value })), parsed: parseLocation(location, null, topology) };
}
