import { Inject, Injectable } from '@nestjs/common';
import { existsSync, rmSync, readdirSync } from 'node:fs';
import {
  CaseStore, IndexStore, ProfilePaths, SourceStore, SourceMissingError, serializeFasta, sha256, FASTA_PARSER_VERSION, type QualityOrigin,
} from '@seqstudio/adapters';
import {
  History, buildRowIndex, canonicalize, compareByLedger, mapSequenceAlong, pathBetween, qualityTrack, sequenceToColumn, summariseQuality, trackSources, ungap,
  type QualitySummary, type CaseState, type DeletionMark, type RevisionNode, type InheritedEvent, type RowIndex, type ProvenanceComparison,
} from '@seqstudio/domain';
import type { CaseSummary, EffectView, RecordMeta } from '@seqstudio/contracts';
import { AppFailure } from './errors.js';
import { CLOCK, FAULTS, PROFILE, type Clock, type Faults } from './tokens.js';

export interface BookmarkState {
  id: string;
  recordId: string;
  note: string;
  resolved: boolean;
  lastColumn: number | null;
  createdRevision: string;
  /** Zero-based symbol index in the requested revision, or null when the bookmark cannot be placed there. */
  pos: number | null;
  status: 'ok' | 'content-changed' | 'unresolved';
}

export interface OpenCase {
  caseId: string;
  dir: string;
  store: CaseStore;
  sources: SourceStore;
  history: History;
  rootState: CaseState;
  originals: Map<string, string>;
  indexCache: Map<string, { row: string; idx: RowIndex }>;
  stateCache: Map<string, CaseState>;
  compareCache: { revision: string; value: ProvenanceComparison[] } | null;
  seenHead: string;
  seenCount: number;
  /** Gap runs taken out to make this case, when it is an unaligned copy of another. */
  inherited: InheritedEvent[];
  /** Deletion marks per revision, newest few only. They are derived, never stored. */
  markCache: Map<string, DeletionMark[]>;
  /** Where the measured quality of this case came from; null for a case that holds none. Written once with the case. */
  quality: QualityOrigin | null;
  /** Quality per revision and record, newest few only. It is derived from the operation log, never stored. */
  qualityCache: Map<string, RecordQuality>;
}

/** The quality of one record's bases at one revision (`null` = unknown), with what it adds up to. */
export interface RecordQuality {
  track: (number | null)[];
  summary: QualitySummary;
}
const QUALITY_CACHE = 6;

/** What makes the quality of a case the same as another's: the FASTQ file it was read from and the scale it was read with. */
export function qualityKey(q: Pick<QualityOrigin, 'digest' | 'encoding'>): string {
  return `${q.digest}:${q.encoding}`;
}

export function contentDigest(state: CaseState): string {
  return sha256(canonicalize(state));
}

@Injectable()
export class CaseManager {
  private readonly open = new Map<string, OpenCase>();
  private indexStore: IndexStore | null = null;

  constructor(
    @Inject(PROFILE) readonly paths: ProfilePaths,
    @Inject(CLOCK) readonly clock: Clock,
    @Inject(FAULTS) readonly faults: Faults | null,
  ) {
    paths.ensure();
  }

  get index(): IndexStore {
    this.indexStore ??= IndexStore.open(this.paths.indexDb, this.paths.backupsDir);
    return this.indexStore;
  }

  /** Release every open database. Called when the application context shuts down. */
  closeAll(): void {
    for (const oc of this.open.values()) oc.store.close();
    this.open.clear();
    this.indexStore?.close();
    this.indexStore = null;
  }

  dirExists(caseId: string): boolean {
    return existsSync(this.paths.caseDir(caseId));
  }

  /** Load a case from disk, verifying the rebuilt head against its recorded digest. */
  load(caseId: string): OpenCase {
    const existing = this.open.get(caseId);
    if (existing) return this.refresh(existing);
    const dir = this.paths.caseDir(caseId);
    if (!existsSync(dir)) throw new AppFailure('NOT_FOUND', 'That case is not in local storage.', 'Choose another case.');
    let store: CaseStore;
    try {
      store = CaseStore.open(dir, this.paths.backupsDir);
    } catch {
      throw new AppFailure('STORAGE_FAILED', 'This case file cannot be opened.', 'Restore it from a backup.', { caseId });
    }
    let oc: OpenCase;
    try {
      oc = this.build(caseId, dir, store);
    } catch (e) {
      // a case whose history does not reproduce its content is refused; its file must not stay open (on Windows it could not be moved or removed)
      try { store.close(); } catch { /* the first error is the useful one */ }
      throw e;
    }
    this.open.set(caseId, oc);
    return oc;
  }

  private build(caseId: string, dir: string, store: CaseStore): OpenCase {
    const rootState = store.rootState();
    const nodes = store.nodes();
    const head = store.head();
    const history = History.rebuild(rootState, nodes, head);
    const expected = store.digestOf(head);
    if (contentDigest(history.state) !== expected) {
      // Find the newest revision on the head path whose recorded digest still matches: the last intact one.
      let intact: string | null = null;
      for (const n of [...history.chain(head)].reverse()) {
        const s = history.stateAt(n.id);
        if (contentDigest(s) === store.digestOf(n.id)) {
          intact = n.id;
          break;
        }
      }
      throw new AppFailure(
        'STORAGE_FAILED',
        'The saved history of this case does not reproduce its recorded content.',
        intact ? `The last intact revision is number ${store.numberOf(intact)}. Restore the case from a backup.` : 'Restore the case from a backup.',
        { caseId, intactRevision: intact },
      );
    }
    const sources = new SourceStore(dir);
    sources.recoverOrphans();
    return {
      caseId, dir, store, sources, history, rootState, originals: store.originalHeaders(),
      indexCache: new Map(), stateCache: new Map(), compareCache: null, seenHead: head, seenCount: nodes.length,
      inherited: store.inheritedEvents().map((e) => ({
        eventId: e.id, recordId: e.recordId, boundary: e.boundary, gaps: e.gaps, parentCaseId: e.parentCaseId,
        parentRevisionId: e.parentRevision, parentColumns: { start: e.parentStart, end: e.parentEnd },
      })),
      markCache: new Map(),
      quality: store.qualityOrigin(),
      qualityCache: new Map(),
    };
  }

  /** Another window may have written to the same case. Rebuild from storage when the head moved. */
  private refresh(oc: OpenCase): OpenCase {
    const head = oc.store.head();
    const count = oc.store.nodes().length;
    if (head === oc.seenHead && count === oc.seenCount && head === oc.history.head) return oc;
    const fresh = this.build(oc.caseId, oc.dir, oc.store);
    Object.assign(oc, { history: fresh.history, indexCache: new Map(), stateCache: new Map(), compareCache: null, markCache: new Map(), qualityCache: new Map(), seenHead: head, seenCount: count });
    return oc;
  }

  markSeen(oc: OpenCase): void {
    oc.seenHead = oc.history.head;
    oc.seenCount = oc.history.all().length;
    oc.compareCache = null;
    oc.stateCache.clear();
    oc.markCache.clear();
    oc.qualityCache.clear();
  }

  evict(caseId: string): void {
    const oc = this.open.get(caseId);
    if (oc) {
      oc.store.close();
      this.open.delete(caseId);
    }
  }

  deleteCaseFiles(caseId: string): void {
    this.evict(caseId);
    rmSync(this.paths.caseDir(caseId), { recursive: true, force: true });
  }

  /**
   * Write a NEW case that is a derived, aligned copy of rows taken from another case: the rows as one FASTA source, the first
   * revision, and the derivation with its provenance (which gets the digest of the source and the time). A written case is
   * complete or removed: on any failure the folder is deleted and nothing is left. The parent is not touched. `what` names the
   * thing in the refusal ("The alignment", "The hit").
   */
  createDerived(a: {
    childId: string; alias: string; derived: CaseState; parentCaseId: string; parentRevision: string; kind: 'aligned-copy' | 'blast-hit';
    provenance: (outputDigest: string, now: string) => Record<string, unknown>; what: string;
  }): void {
    const dir = this.paths.caseDir(a.childId);
    const bytes = serializeFasta(a.derived.records, { wrap: 0 });
    const digest = sha256(bytes);
    const now = this.clock.now();
    const rootId = `v-${sha256(`${a.childId}\u0000root`).slice(0, 12)}`;
    const provenance = JSON.stringify(a.provenance(digest, now));
    try {
      new SourceStore(dir).put(bytes, digest);
      CaseStore.create(dir, this.paths.backupsDir, {
        caseId: a.childId, alias: a.alias, rootRevisionId: rootId, rootDigest: contentDigest(a.derived), rootState: a.derived,
        source: { digest, size: bytes.length, fileName: `${a.alias}.fasta`, format: 'fasta', parserVersion: FASTA_PARSER_VERSION, aligned: true, alphabet: a.derived.alphabet, issues: [], originPath: null, originIdentity: null, createdAt: now },
        originalHeaders: a.derived.records.map((r) => ({ id: r.id, header: r.header })),
        now,
        derivation: { parentCaseId: a.parentCaseId, parentRevision: a.parentRevision, kind: a.kind, events: [], provenance },
      }).close();
    } catch (e) {
      rmSync(dir, { recursive: true, force: true });
      if (e instanceof AppFailure) throw e;
      throw new AppFailure('STORAGE_FAILED', `${a.what} could not be saved locally. Nothing was created.`, 'Check free disk space and try again.');
    }
    try {
      this.touchIndex(this.load(a.childId));
    } catch (e) {
      this.deleteCaseFiles(a.childId);
      throw e instanceof AppFailure ? e : new AppFailure('STORAGE_FAILED', `${a.what} could not be saved locally. Nothing was created.`);
    }
  }

  stateOf(oc: OpenCase, revision: string): CaseState {
    if (revision === oc.history.head) return oc.history.state;
    if (revision === oc.history.rootId) return oc.rootState;
    const hit = oc.stateCache.get(revision);
    if (hit) return hit;
    let s: CaseState;
    try {
      s = oc.history.stateAt(revision);
    } catch {
      throw new AppFailure('NOT_FOUND', 'That revision does not exist in this case.');
    }
    if (oc.stateCache.size >= 3) oc.stateCache.delete(oc.stateCache.keys().next().value as string);
    oc.stateCache.set(revision, s);
    return s;
  }

  rowIndex(oc: OpenCase, recordId: string, row: string): RowIndex {
    const hit = oc.indexCache.get(recordId);
    if (hit && hit.row === row) return hit.idx;
    const idx = buildRowIndex(row);
    oc.indexCache.set(recordId, { row, idx });
    return idx;
  }

  /** What changed from the original to the current content, read from the committed operations. */
  compare(oc: OpenCase): ProvenanceComparison[] {
    const head = oc.history.head;
    if (oc.compareCache?.revision === head) return oc.compareCache.value;
    const value = compareByLedger(oc.history.chain(head), oc.rootState, oc.history.state);
    oc.compareCache = { revision: head, value };
    return value;
  }

  /**
   * The measured quality of a record's bases at a revision, or null when this case holds none. The values the instrument measured are
   * stored once, for the first revision; the quality of any later revision is worked out by following the recorded edits of that
   * record from the first revision to this one, so Undo, Redo, restoring and branches all give the quality that belongs to the text.
   */
  qualityOf(oc: OpenCase, revision: string, recordId: string): RecordQuality | null {
    if (!oc.quality) return null;
    const key = `${revision}|${recordId}`;
    const hit = oc.qualityCache.get(key);
    if (hit) return hit;
    const root = oc.store.rootQuality(recordId);
    if (!root) return null;
    const state = this.stateOf(oc, revision);
    const rec = state.records.find((r) => r.id === recordId);
    const first = oc.rootState.records.find((r) => r.id === recordId);
    if (!rec || !first) throw new AppFailure('UNKNOWN_RECORD', 'That record does not exist.');
    const rootSequence = ungap(first.row);
    if (rootSequence.length !== root.length) throw new AppFailure('STORAGE_FAILED', 'The saved quality of this case does not match its first revision.', 'Restore the case from a backup.');
    const edits = oc.history.chain(revision).flatMap((n) => n.seqEdits.filter((e) => e.recordId === recordId));
    const track = qualityTrack(ungap(rec.row), { sequence: rootSequence, quality: root }, trackSources(rootSequence.length, edits));
    const value: RecordQuality = { track, summary: summariseQuality(track) };
    if (oc.qualityCache.size >= QUALITY_CACHE) oc.qualityCache.delete(oc.qualityCache.keys().next().value as string);
    oc.qualityCache.set(key, value);
    return value;
  }

  /**
   * The measured quality of every record of a revision, one record at a time, in the order of the case (so a case of 200,000 reads is
   * never held as 200,000 tracks at once). The same values as `qualityOf`, worked out the same way from the first revision's values
   * and the recorded edits; the edits are gathered once for the whole case instead of once per record.
   */
  *eachQuality(oc: OpenCase, revision: string): Generator<{ index: number; id: string; header: string; sequence: string; track: (number | null)[] }> {
    if (!oc.quality) throw new AppFailure('NOT_FOUND', 'This case holds no sequencing quality.', 'Only a case opened from a FASTQ file holds quality values.');
    const state = this.stateOf(oc, revision);
    const editsOf = new Map<string, import('@seqstudio/domain').SeqEdit[]>();
    for (const n of oc.history.chain(revision)) {
      for (const e of n.seqEdits) {
        const list = editsOf.get(e.recordId);
        if (list) list.push(e);
        else editsOf.set(e.recordId, [e]);
      }
    }
    const first = new Map(oc.rootState.records.map((r) => [r.id, r.row] as const));
    for (let index = 0; index < state.records.length; index++) {
      const rec = state.records[index] as CaseState['records'][number];
      const rootRow = first.get(rec.id);
      const root = oc.store.rootQuality(rec.id);
      if (rootRow === undefined || !root) throw new AppFailure('STORAGE_FAILED', `Record ${index + 1} has no stored quality, although this case holds quality.`, 'Restore the case from a backup.');
      const rootSequence = ungap(rootRow);
      if (rootSequence.length !== root.length) throw new AppFailure('STORAGE_FAILED', 'The saved quality of this case does not match its first revision.', 'Restore the case from a backup.');
      const sequence = ungap(rec.row);
      yield { index, id: rec.id, header: rec.header, sequence, track: qualityTrack(sequence, { sequence: rootSequence, quality: root }, trackSources(rootSequence.length, editsOf.get(rec.id) ?? [])) };
    }
  }

  headerOf(oc: OpenCase, state: CaseState, recordId: string): string {
    return state.records.find((r) => r.id === recordId)?.header ?? oc.originals.get(recordId) ?? recordId;
  }

  effectViews(oc: OpenCase, state: CaseState, effects: readonly import('@seqstudio/domain').Effect[]): EffectView[] {
    return effects.map((e) => ({
      recordId: e.recordId,
      header: this.headerOf(oc, state, e.recordId),
      alignment: { ...e.alignment },
      sequenceBefore: { ...e.sequenceBefore },
      sequenceAfter: { ...e.sequenceAfter },
      before: e.before,
      after: e.after,
      label: e.label,
    }));
  }

  recordsMeta(oc: OpenCase, state: CaseState): RecordMeta[] {
    return state.records.map((r) => ({ id: r.id, header: r.header, symbols: this.rowIndex(oc, r.id, r.row).symbols }));
  }

  /** Revisions on the path from the root to the head, excluding the root. Reversed edits are not counted. */
  changeCount(oc: OpenCase): number {
    return oc.history.chain(oc.history.head).length - 1;
  }

  summary(oc: OpenCase, saveStatus: CaseSummary['saveStatus'] = 'saved-locally'): CaseSummary {
    const state = oc.history.state;
    const meta = oc.store.meta();
    const src = oc.store.source();
    const counts = oc.store.reviewCounts();
    let verified = false;
    try {
      oc.sources.read(src.digest);
      verified = true;
    } catch {
      verified = false;
    }
    return {
      caseId: oc.caseId,
      alias: meta.alias,
      aligned: state.aligned,
      alphabet: state.alphabet,
      width: state.width,
      records: this.recordsMeta(oc, state),
      revision: oc.history.head,
      revisionNumber: oc.store.numberOf(oc.history.head),
      sourceRevision: oc.history.rootId,
      canUndo: oc.history.canUndo,
      canRedo: oc.history.canRedo,
      saveStatus,
      source: { digest: src.digest, size: src.size, fileName: src.fileName, format: src.format, verified },
      view: oc.store.viewState(),
      pendingReviewCount: counts.pending + counts.deferred,
      changeCount: this.changeCount(oc),
      quality: oc.quality,
      derivedFrom: this.derivedFrom(oc),
    };
  }

  /** The case this one was copied from, when it is an unaligned copy. */
  derivedFrom(oc: OpenCase): CaseSummary['derivedFrom'] {
    const d = oc.store.derivation();
    if (!d) return null;
    const row = this.index.list().find((r) => r.caseId === d.parentCaseId);
    return { parentCaseId: d.parentCaseId, parentAlias: row?.alias ?? null, parentRevision: d.parentRevision, kind: d.kind, provenance: oc.store.provenance() };
  }

  /** Keep the case list in step with the case: lengths, review marks, last position, one plain-language state. */
  touchIndex(oc: OpenCase): void {
    const meta = oc.store.meta();
    const state = oc.history.state;
    const counts = oc.store.reviewCounts();
    const view = oc.store.viewState();
    const rec = view?.recordId ? state.records.find((r) => r.id === view.recordId) : undefined;
    const marks = counts.pending + counts.deferred;
    const summary = {
      sourceDigest: oc.store.source().digest,
      qualityKey: oc.quality ? qualityKey(oc.quality) : oc.store.sourceSelection(),
      recordLengths: state.records.slice(0, 64).map((r) => this.rowIndex(oc, r.id, r.row).symbols),
      reviewMarks: marks,
      stateText: marks > 0 ? `${marks} place${marks === 1 ? '' : 's'} to review` : 'Saved locally',
      lastPosition: rec && view?.column != null ? { recordAlias: `Record ${state.records.indexOf(rec) + 1}`, column: view.column } : null,
    };
    this.index.upsert({ caseId: oc.caseId, alias: meta.alias, summaryJson: JSON.stringify(summary), createdAt: meta.createdAt, updatedAt: this.clock.now() });
  }

  /**
   * Where every bookmark sits in `revision` (default: head). A bookmark is a symbol position in the revision it was placed on;
   * the position here is worked out by walking the operation log between the two revisions, so nothing stored is rewritten and
   * undoing the edit that removed a symbol brings its bookmark back. A bookmark is unresolved when the walk would have to guess.
   */
  bookmarkStates(oc: OpenCase, revision: string = oc.history.head): BookmarkState[] {
    const rows = oc.store.db.all<{ id: string; record_id: string; seq_pos: number; anchor_revision: string | null; note: string; resolved: number; last_column: number | null; created_revision: string; created_at: string }>(
      'SELECT id,record_id,seq_pos,anchor_revision,note,resolved,last_column,created_revision,created_at FROM bookmark ORDER BY created_at, id',
    );
    const chains = new Map<string, readonly RevisionNode[]>();
    const chainOf = (id: string) => {
      let c = chains.get(id);
      if (!c) chains.set(id, (c = oc.history.chain(id)));
      return c;
    };
    const present = new Set(this.stateOf(oc, revision).records.map((x) => x.id));
    return rows.map((r) => {
      const base = { id: r.id, recordId: r.record_id, note: r.note, resolved: r.resolved === 1, lastColumn: r.last_column, createdRevision: r.created_revision };
      if (r.anchor_revision === null) return { ...base, pos: null, status: 'unresolved' as const };
      // the record was taken out of the case in this revision; the bookmark returns with it (Undo)
      if (!present.has(r.record_id)) return { ...base, pos: null, status: 'unresolved' as const };
      try {
        const m = mapSequenceAlong(pathBetween(chainOf, r.anchor_revision, revision), r.record_id, r.seq_pos);
        if (!m) return { ...base, pos: null, status: 'unresolved' as const };
        return { ...base, pos: m.pos, status: m.changed ? ('content-changed' as const) : ('ok' as const) };
      } catch {
        return { ...base, pos: null, status: 'unresolved' as const };
      }
    });
  }

  columnOfSeq(oc: OpenCase, state: CaseState, recordId: string, seq: number): number | null {
    const rec = state.records.find((r) => r.id === recordId);
    if (!rec) return null;
    const idx = this.rowIndex(oc, rec.id, rec.row);
    const c = sequenceToColumn(rec.row, idx, seq);
    return c < 0 ? null : c;
  }

  ungapped(row: string): string {
    return ungap(row);
  }
  sourceMissing(oc: OpenCase): boolean {
    try {
      oc.sources.read(oc.store.source().digest);
      return false;
    } catch (e) {
      if (e instanceof SourceMissingError) return true;
      return true;
    }
  }
  listCaseDirs(): string[] {
    return existsSync(this.paths.casesDir) ? readdirSync(this.paths.casesDir) : [];
  }
}
