import { Inject, Injectable } from '@nestjs/common';
import { SourceMissingError, SourceMismatchError, parseEmbl, parseGenbank, parseGff3, placeGff3Feature, readGff3, type GenbankFeature, type GenbankParse, type GenbankRecord } from '@seqstudio/adapters';
import { mapInterval, pathBetween, ungap, type CaseState, type RevisionNode } from '@seqstudio/domain';
import type { AttachedAnnotation, FeatureEntry, FeatureList, FeaturePart, FeatureRecord, FeatureStatus } from '@seqstudio/contracts';
import { CaseManager, type OpenCase } from './case-manager.service.js';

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
    const steps = pathBetween(chainOf, oc.history.rootId, revision);
    const counts = { ...NO_COUNTS };
    const records: FeatureRecord[] = [];
    const budget = { total: 0, truncated: false, limit: collect ? NO_LIMIT : MAX_FEATURES, full: collect !== null };
    const place = (annotationId: string | null, sourceName: string | null, recordId: string, locus: string, topology: 'linear' | 'circular' | null, features: GenbankFeature[]) => {
      const rec = state.records.find((r) => r.id === recordId);
      if (!rec) return; // the record is not in this revision
      const entries = this.entries(oc, state, steps, recordId, features, counts, budget);
      records.push({ annotationId, sourceName, recordId, header: rec.header, locus, topology, features: entries });
      collect?.sets.push({ annotationId, sourceName, recordId, topology, features, entries });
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
          place(null, src.fileName, recordId, gr.locus, gr.topology, gr.features);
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
        place(a.id, a.fileName, m.recordId, m.seqid, circular.has(m.seqid) ? 'circular' : null, features);
      }
    }

    if (records.length === 0) {
      const reason = attachments.length > 0 ? 'The attached annotation files have no features that can be shown for this case.' : (ownReason ?? 'There is no annotation to show.');
      return none(revision, `${reason}${attachments.length === 0 && !annotatedSource ? ' Attach a GFF3 file to add one.' : ''}`, src.fileName, attachments);
    }
    return { attachments, available: true, reason: null, revision, sourceFileName: records.some((r) => r.annotationId === null) ? src.fileName : null, records, truncated: budget.truncated, counts };
  }

  private parseStored(oc: OpenCase, digest: string, format: string): GenbankParse | 'missing' {
    let g = this.parsed.get(digest);
    if (!g) {
      let bytes: Buffer;
      try { bytes = oc.sources.read(digest); } catch (e) {
        if (e instanceof SourceMissingError || e instanceof SourceMismatchError) return 'missing';
        throw e;
      }
      const text = new TextDecoder('utf-8').decode(bytes);
      g = format === 'embl' ? parseEmbl(text) : format === 'gff3' ? parseGff3(text) : parseGenbank(text);
      if (this.parsed.size >= 4) this.parsed.delete(this.parsed.keys().next().value as string);
      this.parsed.set(digest, g);
    }
    return g;
  }

  /** The features of one record at `state`, each carried from the imported sequence through the committed edits. */
  private entries(oc: OpenCase, state: CaseState, steps: ReturnType<typeof pathBetween>, recordId: string, features: GenbankFeature[], counts: Record<FeatureStatus, number>, budget: { total: number; truncated: boolean; limit: number; full: boolean }): FeatureEntry[] {
    const col = (seq: number): number | null => this.cases.columnOfSeq(oc, state, recordId, seq);
    const out: FeatureEntry[] = [];
    for (const [index, f] of features.entries()) {
      if (budget.total >= budget.limit) { budget.truncated = true; break; }
      budget.total++;
      const quals = budget.full ? [] : f.qualifiers.slice(0, MAX_QUALIFIERS).map((q) => ({ name: q.name, value: q.value === null ? null : q.value.length > MAX_VALUE ? `${q.value.slice(0, MAX_VALUE)}…` : q.value }));
      const base = { index, key: f.key, location: f.location, line: f.line, qualifiers: quals, qualifiersTruncated: !budget.full && f.qualifiers.length > MAX_QUALIFIERS };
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
        const m = mapInterval(steps, recordId, first, last);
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
