import { Inject, Injectable } from '@nestjs/common';
import { SourceMissingError, SourceMismatchError, parseEmbl, parseGenbank, parseGff3, type GenbankParse } from '@seqstudio/adapters';
import { mapInterval, pathBetween, ungap, type RevisionNode } from '@seqstudio/domain';
import type { FeatureEntry, FeatureList, FeaturePart, FeatureRecord, FeatureStatus } from '@seqstudio/contracts';
import { CaseManager } from './case-manager.service.js';

const MAX_FEATURES = 5000;
const MAX_QUALIFIERS = 24;
const MAX_VALUE = 400;

const none = (revision: string, reason: string, sourceFileName: string | null = null): FeatureList => ({
  available: false, reason, revision, sourceFileName, records: [], truncated: false, counts: { unchanged: 0, moved: 0, edited: 0, unplaced: 0, unreadable: 0 },
});

/**
 * The annotation of a case opened from a GenBank file, shown read-only. It is read again from the case's own verified copy of the
 * file, matched to the case's records by their sequence (a record whose sequence differs from the file's is not annotated), and
 * carried to the revision asked for through the committed sequence edits. A feature whose edge symbol was removed is reported as
 * unplaced; nothing is guessed, stored or exported.
 */
@Injectable()
export class FeatureService {
  private readonly parsed = new Map<string, GenbankParse>();

  constructor(@Inject(CaseManager) private readonly cases: CaseManager) {}

  list(caseId: string, revision: string): FeatureList {
    const oc = this.cases.load(caseId);
    const src = oc.store.source();
    if (src.format !== 'genbank' && src.format !== 'embl' && src.format !== 'gff3') return none(revision, 'This case was not opened from a GenBank, EMBL or GFF3 file, so it has no annotation to show.', src.fileName);
    const state = this.cases.stateOf(oc, revision);
    let g = this.parsed.get(src.digest);
    if (!g) {
      let bytes: Buffer;
      try { bytes = oc.sources.read(src.digest); } catch (e) {
        if (e instanceof SourceMissingError || e instanceof SourceMismatchError) return none(revision, 'The case\'s copy of the original annotated file is missing or does not match its fingerprint, so the annotation is not shown.', src.fileName);
        throw e;
      }
      const text = new TextDecoder('utf-8').decode(bytes);
      g = src.format === 'embl' ? parseEmbl(text) : src.format === 'gff3' ? parseGff3(text) : parseGenbank(text);
      if (this.parsed.size >= 4) this.parsed.delete(this.parsed.keys().next().value as string);
      this.parsed.set(src.digest, g);
    }
    if (g.issues.some((i) => i.severity === 'error')) return none(revision, 'The original annotated file cannot be read again.', src.fileName);

    const rootState = this.cases.stateOf(oc, oc.history.rootId);
    const chains = new Map<string, readonly RevisionNode[]>();
    const chainOf = (id: string) => { let c = chains.get(id); if (!c) chains.set(id, (c = oc.history.chain(id))); return c; };
    const steps = pathBetween(chainOf, oc.history.rootId, revision);

    const counts = { unchanged: 0, moved: 0, edited: 0, unplaced: 0, unreadable: 0 };
    const records: FeatureRecord[] = [];
    let total = 0;
    let truncated = false;
    g.records.forEach((gr, i) => {
      const recordId = `r${i + 1}`;
      const rootRec = rootState.records.find((r) => r.id === recordId);
      // The file's record is the case's record only if the sequences are the same at the start.
      if (!rootRec || ungap(rootRec.row) !== gr.seq) return;
      const rec = state.records.find((r) => r.id === recordId);
      if (!rec) return; // the record is not in this revision
      const col = (seq: number): number | null => this.cases.columnOfSeq(oc, state, recordId, seq);
      const features: FeatureEntry[] = [];
      for (const [index, f] of gr.features.entries()) {
        if (total >= MAX_FEATURES) { truncated = true; break; }
        total++;
        const quals = f.qualifiers.slice(0, MAX_QUALIFIERS).map((q) => ({ name: q.name, value: q.value === null ? null : q.value.length > MAX_VALUE ? `${q.value.slice(0, MAX_VALUE)}…` : q.value }));
        const base = { index, key: f.key, location: f.location, line: f.line, qualifiers: quals, qualifiersTruncated: f.qualifiers.length > MAX_QUALIFIERS };
        if (!f.parsed.ok) {
          counts.unreadable++;
          features.push({ ...base, operator: null, parts: [], status: 'unreadable', reason: f.parsed.reason });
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
        counts[worst as 'unchanged']++;
        features.push({ ...base, operator: f.parsed.operator, parts, status: worst, reason: null });
      }
      records.push({ recordId, header: rec.header, locus: gr.locus, topology: gr.topology, features });
    });
    if (records.length === 0) return none(revision, 'No record of this case matches a record of its original file, so no annotation is shown.', src.fileName);
    return { available: true, reason: null, revision, sourceFileName: src.fileName, records, truncated, counts };
  }
}
