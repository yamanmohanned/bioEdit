import { Inject, Injectable } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { sha256 } from '@seqstudio/adapters';
import { isAmbiguousSymbol, describeColumn, readoutText, findMotif, referenceDifferences, searchState, stepGroupRun, stepInRow, sequenceToColumn } from '@seqstudio/domain';
import type {
  BookmarkView, CaseListItem, CaseSummary, MotifResultView, OverviewData, QualityView, Readout, RowStep, SearchResult, SourceCheck, ViewStateInput, WindowData, WorkspaceView,
} from '@seqstudio/contracts';
import { CaseManager } from './case-manager.service.js';
import { ReviewService } from './review.service.js';
import { AppFailure } from './errors.js';
import { GrantService } from './grants.service.js';
import { CLOCK, IDS, type Clock, type IdSource } from './tokens.js';

/** The profile-level preference that holds the tabs of the last session. */
const WORKSPACE_KEY = 'workspace.session';
const MAX_WINDOW_ROWS = 600;
const MAX_WINDOW_COLS = 8000;

@Injectable()
export class ViewService {
  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(GrantService) private readonly grants: GrantService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(IDS) private readonly ids: IdSource,
    @Inject(ReviewService) private readonly reviews: ReviewService,
  ) {}

  list(): CaseListItem[] {
    return this.cases.index.list().map((r) => {
      let s: { recordLengths?: number[]; reviewMarks?: number; stateText?: string; lastPosition?: CaseListItem['lastPosition']; sourceDigest?: string } = {};
      try {
        s = JSON.parse(r.summaryJson) as typeof s;
      } catch {
        /* damaged summary is shown as damaged below */
      }
      const dirOk = this.cases.dirExists(r.caseId);
      const srcOk = s.sourceDigest ? existsSync(`${this.cases.paths.caseDir(r.caseId)}/sources/${s.sourceDigest}.src`) : true;
      const status: CaseListItem['status'] = !dirOk ? 'damaged' : !srcOk ? 'source-missing' : 'ok';
      return {
        caseId: r.caseId, alias: r.alias, pinned: r.pinned, recordLengths: s.recordLengths ?? [], reviewMarks: s.reviewMarks ?? 0,
        stateText: status === 'damaged' ? 'Case data not found' : status === 'source-missing' ? 'Original snapshot missing' : (s.stateText ?? 'Saved locally'),
        lastPosition: s.lastPosition ?? null, updatedAt: r.updatedAt, status,
      };
    });
  }

  open(caseId: string): CaseSummary {
    const oc = this.cases.load(caseId);
    this.cases.touchIndex(oc);
    return this.cases.summary(oc);
  }

  rename(caseId: string, alias: string): void {
    const oc = this.cases.load(caseId);
    oc.store.setAlias(alias.trim());
    this.cases.index.setAlias(caseId, alias.trim());
  }
  pin(caseId: string, pinned: boolean): void {
    this.cases.index.setPinned(caseId, pinned);
  }

  window(caseId: string, revision: string, rowStart: number, rowEnd: number, colStart: number, colEnd: number): WindowData {
    const oc = this.cases.load(caseId);
    if (rowEnd < rowStart || colEnd < colStart || rowEnd - rowStart > MAX_WINDOW_ROWS || colEnd - colStart > MAX_WINDOW_COLS) {
      throw new AppFailure('OUT_OF_RANGE', 'That view window is too large.');
    }
    if (revision === 'head') revision = oc.history.head;
    const state = this.cases.stateOf(oc, revision);
    const rows = state.records.slice(rowStart, rowEnd).map((r) => r.row.slice(colStart, colEnd));
    return { caseId, revision, rowStart, colStart, rows };
  }

  readout(caseId: string, revision: string, recordId: string, column: number): Readout {
    const oc = this.cases.load(caseId);
    const state = this.cases.stateOf(oc, revision === 'head' ? oc.history.head : revision);
    const rec = state.records.find((r) => r.id === recordId);
    if (!rec) throw new AppFailure('UNKNOWN_RECORD', 'That record does not exist.');
    const info = describeColumn(rec.row, this.cases.rowIndex(oc, rec.id, rec.row), column);
    const q = info.kind === 'symbol' ? this.cases.qualityOf(oc, revision === 'head' ? oc.history.head : revision, rec.id) : null;
    return {
      text: readoutText(info), column, kind: info.kind, sequence: info.kind === 'symbol' ? info.seq + 1 : null,
      symbol: info.kind === 'symbol' ? info.symbol : null, recordId, header: rec.header,
      ambiguous: info.kind === 'symbol' && isAmbiguousSymbol(state.alphabet, info.symbol),
      ...(q && info.kind === 'symbol' ? { quality: { value: q.track[info.seq] ?? null, measured: q.summary.measured, unknown: q.summary.unknown } } : {}),
    };
  }

  /** The measured quality of a range of a record's own sequence in one revision; unknown where an edit made or changed the base. */
  quality(caseId: string, revision: string, recordId: string, start: number, end: number): QualityView {
    const oc = this.cases.load(caseId);
    const rev = revision === 'head' ? oc.history.head : revision;
    const state = this.cases.stateOf(oc, rev);
    if (!state.records.some((r) => r.id === recordId)) throw new AppFailure('UNKNOWN_RECORD', 'That record does not exist.');
    const q = this.cases.qualityOf(oc, rev, recordId);
    if (!q) throw new AppFailure('NOT_FOUND', 'This case holds no sequencing quality for that record.', 'Only a case opened from a FASTQ file holds quality values.');
    const length = q.track.length;
    if (end < start || start > length || end - start > 100_000) throw new AppFailure('OUT_OF_RANGE', 'That range is outside the record.');
    const to = Math.min(end, length);
    const s = q.summary;
    return { caseId, revision: rev, recordId, start, end: to, values: q.track.slice(start, to), length, measured: s.measured, unknown: s.unknown, mean: s.mean, min: s.min, max: s.max };
  }

  /** Column that holds a zero-based position of a record's own sequence. */
  locate(caseId: string, revision: string, recordId: string, sequence: number): { column: number } {
    const oc = this.cases.load(caseId);
    const state = this.cases.stateOf(oc, revision === 'head' ? oc.history.head : revision);
    const rec = state.records.find((r) => r.id === recordId);
    if (!rec) throw new AppFailure('UNKNOWN_RECORD', 'That record does not exist.');
    const column = sequenceToColumn(rec.row, this.cases.rowIndex(oc, rec.id, rec.row), sequence);
    if (column < 0) throw new AppFailure('OUT_OF_RANGE', 'That position is outside this sequence.');
    return { column };
  }

  overview(caseId: string, revision: string, bins: number): OverviewData {
    const oc = this.cases.load(caseId);
    const rev = revision === 'head' ? oc.history.head : revision;
    const state = this.cases.stateOf(oc, rev);
    const width = Math.max(1, state.width);
    const n = Math.min(bins, width);
    const out = Array.from({ length: n }, (_, i) => ({
      start: Math.floor((i * width) / n), end: Math.floor(((i + 1) * width) / n), changes: 0, pending: 0, deferred: 0, accepted: 0, modified: 0, reversed: 0, bookmarks: 0,
    }));
    const binOf = (col: number) => Math.min(n - 1, Math.floor((col * n) / width));
    if (rev === oc.history.head) {
      for (const c of this.cases.compare(oc)) {
        for (const e of c.edits) {
          const a = binOf(Math.min(e.workingColumns.start, width - 1));
          const b = binOf(Math.min(Math.max(e.workingColumns.end - 1, e.workingColumns.start), width - 1));
          for (let i = a; i <= b; i++) (out[i] as { changes: number }).changes++;
        }
      }
      for (const it of this.reviews.list(caseId)) {
        if (!it.alignment || it.stale) continue;
        const b = out[binOf(Math.min(it.alignment.start, width - 1))] as Record<string, number>;
        if (it.status === 'pending') b['pending'] = (b['pending'] ?? 0) + 1;
        else if (it.status === 'deferred') b['deferred'] = (b['deferred'] ?? 0) + 1;
        else if (it.status === 'accepted') b['accepted'] = (b['accepted'] ?? 0) + 1;
        else if (it.status === 'modified') b['modified'] = (b['modified'] ?? 0) + 1;
        else if (it.status === 'reversed') b['reversed'] = (b['reversed'] ?? 0) + 1;
      }
      for (const bm of this.bookmarks(caseId)) {
        if (bm.column !== null && bm.status !== 'unresolved' && !bm.resolved) (out[binOf(Math.min(bm.column, width - 1))] as { bookmarks: number }).bookmarks++;
      }
    }
    return { revision: rev, width: state.width, bins: out };
  }

  search(caseId: string, revision: string, query: string, scope: 'headers' | 'symbols', caseSensitive: boolean): SearchResult {
    const oc = this.cases.load(caseId);
    const state = this.cases.stateOf(oc, revision === 'head' ? oc.history.head : revision);
    const { hits, truncated } = searchState(state, query, { caseSensitive, scope });
    return {
      truncated,
      hits: hits.map((h) => ({
        recordId: h.recordId, header: state.records.find((r) => r.id === h.recordId)?.header ?? '', range: { ...h.range },
        columns: h.columns ? { ...h.columns } : null, spansGap: h.spansGap,
        sequencePosition: h.scope === 'headers' ? 'in header' : `Sequence ${h.range.start + 1}–${h.range.end} · Alignment ${(h.columns?.start ?? 0) + 1}–${h.columns?.end ?? 0}`,
      })),
    };
  }

  /** Next or previous run of gaps or ambiguity codes along one row. Navigation only. */
  step(caseId: string, revision: string, recordId: string, from: number, direction: 1 | -1, kind: 'gap' | 'ambiguous'): RowStep {
    const oc = this.cases.load(caseId);
    const state = this.cases.stateOf(oc, revision === 'head' ? oc.history.head : revision);
    const stop = stepInRow(state, recordId, from, direction, kind);
    return { stop: stop ? { start: stop.start, end: stop.end, wrapped: stop.wrapped } : null };
  }

  /** Next or previous stretch of the chosen residue groups along one row. Navigation only. */
  stepGroups(caseId: string, revision: string, recordId: string, from: number, direction: 1 | -1, schemeId: string, groupIds: string[]): RowStep {
    const oc = this.cases.load(caseId);
    const state = this.cases.stateOf(oc, revision === 'head' ? oc.history.head : revision);
    const stop = stepGroupRun(state, recordId, from, direction, schemeId, groupIds);
    return { stop: stop ? { start: stop.start, end: stop.end, wrapped: stop.wrapped } : null };
  }

  /** Motif search with IUPAC codes: navigation only, over the sequence without its gaps. */
  motif(caseId: string, revision: string, pattern: string, bothStrands: boolean, ambiguity: 'certain' | 'possible'): MotifResultView {
    const oc = this.cases.load(caseId);
    const state = this.cases.stateOf(oc, revision === 'head' ? oc.history.head : revision);
    const r = findMotif(state, pattern, { bothStrands, ambiguity });
    return {
      pattern: r.pattern, reversePattern: r.reversePattern, palindromic: r.palindromic, ambiguity, total: r.total, recordsWithHits: r.recordsWithHits, truncated: r.truncated,
      hits: r.hits.map((h) => ({
        recordId: h.recordId, header: state.records.find((x) => x.id === h.recordId)?.header ?? '', strand: h.strand, range: { ...h.range }, columns: { ...h.columns },
        spansGap: h.spansGap, matched: h.matched,
        sequencePosition: `Sequence ${h.range.start + 1}–${h.range.end} · Alignment ${h.columns.start + 1}–${h.columns.end}`,
      })),
    };
  }

  referenceDifferences(caseId: string, revision: string, referenceId: string): { columns: number[]; truncated: boolean } {
    const oc = this.cases.load(caseId);
    const state = this.cases.stateOf(oc, revision === 'head' ? oc.history.head : revision);
    if (!state.records.some((r) => r.id === referenceId)) throw new AppFailure('UNKNOWN_RECORD', 'That reference row does not exist.');
    return referenceDifferences(state, referenceId);
  }

  /** Keep which tabs are open (profile level; it is not part of any case and never in a backup or an export). */
  saveWorkspace(w: { tabs: string[]; pinned: string[]; active: string | null; panel: WorkspaceView['panel'] }): void {
    this.cases.index.setPref(WORKSPACE_KEY, JSON.stringify({ version: 1, ...w }));
  }

  /**
   * The tabs of the last session, kept only where the case still exists. A case that was removed or whose data is not found is left out
   * and named; a session that cannot be read is treated as none. The cases themselves are not opened here.
   */
  loadWorkspace(): WorkspaceView {
    const none: WorkspaceView = { tabs: [], pinned: [], active: null, panel: null, dropped: [] };
    const raw = this.cases.index.getPref(WORKSPACE_KEY);
    if (!raw) return none;
    let saved: { tabs: string[]; pinned: string[]; active: string | null; panel: WorkspaceView['panel'] };
    try {
      const p = JSON.parse(raw) as Record<string, unknown>;
      const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 60) : []);
      const panel = p['panel'];
      saved = {
        tabs: strings(p['tabs']), pinned: strings(p['pinned']), active: typeof p['active'] === 'string' ? p['active'] : null,
        panel: panel === 'search' || panel === 'history' || panel === 'bookmarks' || panel === 'features' || panel === 'review' ? panel : null,
      };
    } catch {
      return none;
    }
    const known = new Map(this.list().map((c) => [c.caseId, c]));
    const tabs: WorkspaceView['tabs'] = [];
    const dropped: WorkspaceView['dropped'] = [];
    for (const caseId of [...new Set(saved.tabs)]) {
      const c = known.get(caseId);
      if (!c) dropped.push({ caseId, reason: 'A case that is no longer in the list of cases was left out.' });
      else if (c.status === 'damaged') dropped.push({ caseId, reason: `${c.alias}: the case data was not found.` });
      else tabs.push({ caseId, alias: c.alias });
    }
    const open = new Set(tabs.map((t) => t.caseId));
    return { tabs, pinned: saved.pinned.filter((id) => open.has(id)), active: saved.active && open.has(saved.active) ? saved.active : (tabs[0]?.caseId ?? null), panel: saved.panel, dropped };
  }

  saveView(caseId: string, view: ViewStateInput): void {
    const oc = this.cases.load(caseId);
    oc.store.saveViewState(view);
    this.cases.touchIndex(oc);
  }

  // ---- bookmarks (anchors in sequence space) ----
  bookmarks(caseId: string): BookmarkView[] {
    const oc = this.cases.load(caseId);
    const state = oc.history.state;
    return this.cases.bookmarkStates(oc).map((b) => {
      const rec = state.records.find((r) => r.id === b.recordId);
      const placed = b.status !== 'unresolved' && b.pos !== null;
      const col = placed ? (rec ? this.cases.columnOfSeq(oc, state, b.recordId, b.pos as number) : null) : b.lastColumn;
      return {
        bookmarkId: b.id, recordId: b.recordId, header: rec?.header ?? b.recordId, column: col,
        sequence: placed ? (b.pos as number) + 1 : null, note: b.note, status: b.status,
        resolved: b.resolved, createdRevision: b.createdRevision,
      };
    });
  }

  addBookmark(caseId: string, revision: string, recordId: string, column: number, note: string): BookmarkView {
    const oc = this.cases.load(caseId);
    if (revision !== oc.history.head) throw new AppFailure('STALE_REVISION', 'The case changed; the position may have moved.', 'Select the position again.');
    const state = oc.history.state;
    const rec = state.records.find((r) => r.id === recordId);
    if (!rec) throw new AppFailure('UNKNOWN_RECORD', 'That record does not exist.');
    const info = describeColumn(rec.row, this.cases.rowIndex(oc, rec.id, rec.row), column);
    if (info.kind !== 'symbol') throw new AppFailure('GAP_TARGET', 'Bookmarks attach to a sequence symbol, and this column is a gap.', 'Select a symbol next to it.');
    const id = `b-${this.ids.next()}`;
    oc.store.db.run(
      'INSERT INTO bookmark(id,record_id,seq_pos,last_column,status,note,resolved,created_revision,created_at,anchor_revision) VALUES(?,?,?,?,?,?,0,?,?,?)',
      id, recordId, info.seq, column, 'ok', note, revision, this.clock.now(), revision,
    );
    this.cases.touchIndex(oc);
    return this.bookmarks(caseId).find((b) => b.bookmarkId === id) as BookmarkView;
  }
  updateBookmark(caseId: string, bookmarkId: string, note: string, resolved?: boolean): void {
    const oc = this.cases.load(caseId);
    oc.store.db.run('UPDATE bookmark SET note=?, resolved=COALESCE(?, resolved) WHERE id=?', note, resolved === undefined ? null : resolved ? 1 : 0, bookmarkId);
  }
  relocateBookmark(caseId: string, revision: string, bookmarkId: string, recordId: string, column: number): BookmarkView {
    const oc = this.cases.load(caseId);
    if (revision !== oc.history.head) throw new AppFailure('STALE_REVISION', 'The case changed.', 'Select the position again.');
    const rec = oc.history.state.records.find((r) => r.id === recordId);
    if (!rec) throw new AppFailure('UNKNOWN_RECORD', 'That record does not exist.');
    const info = describeColumn(rec.row, this.cases.rowIndex(oc, rec.id, rec.row), column);
    if (info.kind !== 'symbol') throw new AppFailure('GAP_TARGET', 'Choose a symbol, not a gap.');
    oc.store.db.run("UPDATE bookmark SET record_id=?, seq_pos=?, last_column=?, status='ok', anchor_revision=? WHERE id=?", recordId, info.seq, column, revision, bookmarkId);
    return this.bookmarks(caseId).find((b) => b.bookmarkId === bookmarkId) as BookmarkView;
  }
  deleteBookmark(caseId: string, bookmarkId: string): void {
    this.cases.load(caseId).store.db.run('DELETE FROM bookmark WHERE id=?', bookmarkId);
  }

  // ---- source integrity ----
  verifySource(caseId: string): SourceCheck {
    const oc = this.cases.load(caseId);
    const src = oc.store.source();
    let snapshot: SourceCheck['storedSnapshot'] = 'verified';
    try {
      oc.sources.read(src.digest);
    } catch (e) {
      snapshot = e instanceof Error && e.message.includes('missing') ? 'missing' : 'mismatch';
    }
    let original: SourceCheck['originalFile'] = 'unknown';
    if (src.originPath) {
      try {
        original = sha256(readFileSync(src.originPath)) === src.digest ? 'unchanged' : 'changed';
      } catch {
        original = 'missing';
      }
    }
    const ok = snapshot === 'verified';
    return {
      ok, expectedDigest: src.digest, storedSnapshot: snapshot, originalFile: original,
      message: ok
        ? original === 'changed'
          ? 'The stored snapshot is intact. The original file on disk has changed since import; the snapshot is unaffected.'
          : 'The stored snapshot of the original is intact.'
        : snapshot === 'missing' ? 'The stored snapshot of the original file is missing.' : 'The stored snapshot no longer matches its digest.',
      ...(ok ? {} : { action: 'Locate the original file. It is accepted only if its digest matches.' }),
    };
  }

  locateSource(caseId: string, grantId: string): SourceCheck {
    const oc = this.cases.load(caseId);
    const src = oc.store.source();
    const path = this.grants.resolve(grantId, 'open');
    const bytes = readFileSync(path);
    if (sha256(bytes) !== src.digest) {
      throw new AppFailure('SOURCE_MISMATCH', 'That file is not the original: its digest does not match. Nothing was reconnected.', 'Choose the original file, or restore from a backup.');
    }
    oc.sources.put(bytes, src.digest);
    return this.verifySource(caseId);
  }
}
