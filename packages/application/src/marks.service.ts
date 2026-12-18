import { Inject, Injectable } from '@nestjs/common';
import { existsSync, rmSync } from 'node:fs';
import {
  CaseStore, SourceStore, FASTA_PARSER_VERSION, serializeFasta, sha256,
} from '@seqstudio/adapters';
import {
  ledgerOf, marksOf, planUngappedCopy, type DeletionMark, type MatchScope, type UngappedCopy,
} from '@seqstudio/domain';
import type {
  CopyPreview, CopyResult, DeletionMarkView, MarkStep, MarkWindow, ScopeInput,
} from '@seqstudio/contracts';
import { CaseManager, contentDigest, type OpenCase } from './case-manager.service.js';
import { scopeOf } from './bulk.service.js';
import { AppFailure } from './errors.js';
import { CLOCK, type Clock } from './tokens.js';

const MAX_TEXT = 200;
const MAX_CACHE = 3;

interface Ordered {
  marks: DeletionMark[];
  /** Reading order: record order, then column. */
  order: { mark: DeletionMark; recordIndex: number }[];
}

@Injectable()
export class MarksService {
  private readonly ordered = new WeakMap<DeletionMark[], Ordered>();
  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Deletion marks of a revision. Derived from the operation log on the path to that revision; never from a text comparison. */
  marksFor(oc: OpenCase, revision: string): DeletionMark[] {
    const hit = oc.markCache.get(revision);
    if (hit) return hit;
    const marks = marksOf(ledgerOf(oc.history.chain(revision), oc.inherited));
    if (oc.markCache.size >= MAX_CACHE) oc.markCache.delete(oc.markCache.keys().next().value as string);
    oc.markCache.set(revision, marks);
    return marks;
  }

  private orderOf(oc: OpenCase, revision: string): Ordered {
    const marks = this.marksFor(oc, revision);
    const hit = this.ordered.get(marks);
    if (hit) return hit;
    const state = this.cases.stateOf(oc, revision);
    const index = new Map(state.records.map((r, i) => [r.id, i] as const));
    const order = marks
      .map((mark) => ({ mark, recordIndex: index.get(mark.recordId) ?? -1 }))
      .filter((m) => m.recordIndex >= 0)
      .sort((a, b) => a.recordIndex - b.recordIndex || a.mark.boundary - b.mark.boundary);
    const o: Ordered = { marks, order };
    this.ordered.set(marks, o);
    return o;
  }

  private numbers(oc: OpenCase): Map<string, number> {
    return new Map(oc.store.db.all<{ id: string; seq: number }>('SELECT id,seq FROM revision').map((r) => [r.id, Number(r.seq)] as const));
  }

  private view(oc: OpenCase, m: DeletionMark, numbers: Map<string, number>): DeletionMarkView {
    return {
      markId: m.markId, recordId: m.recordId, boundary: m.boundary, removedSymbols: m.removedSymbols, removedGaps: m.removedGaps,
      events: m.events.map((e) => {
        const inherited = 'inherited' in e.event;
        return {
          eventId: e.event.eventId, revision: e.event.revisionId, revisionNumber: numbers.get(e.event.revisionId) ?? 0,
          operation: inherited ? 'removeAllGaps' : e.event.operationKind,
          removedText: e.event.removedText.slice(0, MAX_TEXT), removedSymbols: e.event.removedSymbols, removedGaps: e.event.removedGaps,
          inherited,
          summary: inherited
            ? `${e.event.removedGaps.toLocaleString('en-US')} gap${e.event.removedGaps === 1 ? '' : 's'} removed to make this unaligned copy`
            : (oc.history.node(e.event.revisionId).summary),
        };
      }),
    };
  }

  window(args: { caseId: string; revision: string; rowStart?: number | undefined; rowEnd?: number | undefined; colStart?: number | undefined; colEnd?: number | undefined; limit?: number | undefined }): MarkWindow {
    const oc = this.cases.load(args.caseId);
    const revision = args.revision === 'head' ? oc.history.head : args.revision;
    const { order } = this.orderOf(oc, revision);
    const rowStart = args.rowStart ?? 0;
    const rowEnd = args.rowEnd ?? Number.MAX_SAFE_INTEGER;
    const colStart = args.colStart ?? 0;
    const colEnd = args.colEnd ?? Number.MAX_SAFE_INTEGER;
    const limit = args.limit ?? 2000;
    const numbers = this.numbers(oc);
    const out: DeletionMarkView[] = [];
    const perRecord: Record<string, number> = {};
    for (const o of order) {
      perRecord[o.mark.recordId] = (perRecord[o.mark.recordId] ?? 0) + 1;
      if (o.recordIndex < rowStart || o.recordIndex >= rowEnd) continue;
      if (o.mark.boundary < colStart || o.mark.boundary > colEnd) continue;
      if (out.length < limit) out.push(this.view(oc, o.mark, numbers));
    }
    return { revision, total: order.length, marks: out, perRecord };
  }

  /** The next or previous mark in reading order, continuing from the other end when the edge is passed. */
  step(args: { caseId: string; revision: string; direction: 'next' | 'previous'; from: { recordId: string; boundary: number } | null }): MarkStep {
    const oc = this.cases.load(args.caseId);
    const revision = args.revision === 'head' ? oc.history.head : args.revision;
    const { order } = this.orderOf(oc, revision);
    if (order.length === 0) return { revision, total: 0, wrapped: false, index: null, mark: null };
    const state = this.cases.stateOf(oc, revision);
    const fromRecord = args.from ? state.records.findIndex((r) => r.id === args.from!.recordId) : -1;
    const fromBoundary = args.from?.boundary ?? -1;
    const after = (o: { mark: DeletionMark; recordIndex: number }) =>
      o.recordIndex > fromRecord || (o.recordIndex === fromRecord && o.mark.boundary > fromBoundary);
    let pick = -1;
    let wrapped = false;
    if (args.direction === 'next') {
      pick = order.findIndex(after);
      if (pick < 0) {
        pick = 0;
        wrapped = args.from !== null;
      }
    } else {
      if (args.from === null) {
        pick = order.length - 1;
      } else {
        for (let i = order.length - 1; i >= 0; i--) {
          if (!after(order[i] as never) && !(order[i]!.recordIndex === fromRecord && order[i]!.mark.boundary === fromBoundary)) {
            pick = i;
            break;
          }
        }
        if (pick < 0) {
          pick = order.length - 1;
          wrapped = true;
        }
      }
    }
    const chosen = order[pick] as { mark: DeletionMark; recordIndex: number };
    return { revision, total: order.length, wrapped, index: pick + 1, mark: this.view(oc, chosen.mark, this.numbers(oc)) };
  }

  // ---- unaligned copies ----

  private copyOf(oc: OpenCase, revision: string, scope: MatchScope): UngappedCopy {
    const state = this.cases.stateOf(oc, revision === 'head' ? oc.history.head : revision);
    return planUngappedCopy(state, scope);
  }

  previewCopy(caseId: string, revision: string, scope: ScopeInput): CopyPreview {
    const oc = this.cases.load(caseId);
    const rev = revision === 'head' ? oc.history.head : revision;
    const copy = this.copyOf(oc, rev, scopeOf(scope));
    const state = this.cases.stateOf(oc, rev);
    return {
      records: copy.state.records.length, gapCellsRemoved: copy.gapCellsRemoved, runs: copy.runs.length,
      perRecord: copy.perRecord.map((r) => ({ ...r, header: this.cases.headerOf(oc, state, r.recordId) })),
    };
  }

  /**
   * Make a new, explicitly unaligned case from some or all records of this one. The parent is never changed. The copy keeps
   * its own snapshot and remembers where each removed gap run was, so its deletion marks can show them. Retrying the same
   * request returns the same copy.
   */
  removeGapsInCopy(args: { caseId: string; revision: string; requestId: string; scope: ScopeInput; alias?: string | undefined }): CopyResult {
    const oc = this.cases.load(args.caseId);
    const revision = args.revision === 'head' ? oc.history.head : args.revision;
    const scope = scopeOf(args.scope);
    const hash = sha256(JSON.stringify(['copy', args.caseId, revision, scope, args.alias ?? null]));
    const prior = oc.store.request(args.requestId);
    if (prior) {
      if (prior.payloadHash !== hash) throw new AppFailure('REQUEST_REUSED', 'That request ID was already used for a different action.');
      return prior.result as CopyResult;
    }
    const copy = this.copyOf(oc, revision, scope);
    const childId = `c-${sha256(`${args.caseId}\u0000${args.requestId}`).slice(0, 16)}`;
    const dir = this.cases.paths.caseDir(childId);
    const parentAlias = oc.store.meta().alias;
    const alias = args.alias?.trim() || `${parentAlias} (unaligned)`;
    const result: CopyResult = {
      caseId: childId, alias, records: copy.state.records.length, gapCellsRemoved: copy.gapCellsRemoved,
      parentCaseId: args.caseId, parentRevision: revision,
    };
    if (existsSync(dir)) {
      // An earlier attempt got as far as creating the copy but not as far as noting it. Use it if it is whole.
      try {
        const existing = this.cases.load(childId);
        if (existing.store.derivation()?.parentCaseId === args.caseId) {
          oc.store.logRequest(args.requestId, hash, result, this.clock.now());
          this.cases.touchIndex(existing);
          return result;
        }
      } catch {
        this.cases.deleteCaseFiles(childId);
      }
    }
    const bytes = serializeFasta(copy.state.records, { wrap: 0 });
    const digest = sha256(bytes);
    const now = this.clock.now();
    const rootId = `v-${sha256(`${childId}\u0000root`).slice(0, 12)}`;
    try {
      new SourceStore(dir).put(bytes, digest);
      CaseStore.create(dir, this.cases.paths.backupsDir, {
        caseId: childId, alias, rootRevisionId: rootId, rootDigest: contentDigest(copy.state), rootState: copy.state,
        source: {
          digest, size: bytes.length, fileName: `${alias}.fasta`, format: 'fasta', parserVersion: FASTA_PARSER_VERSION,
          aligned: false, alphabet: copy.state.alphabet, issues: [], originPath: null, originIdentity: null, createdAt: now,
        },
        originalHeaders: copy.state.records.map((r) => ({ id: r.id, header: r.header })),
        now,
        derivation: {
          parentCaseId: args.caseId, parentRevision: revision, kind: 'ungapped-copy',
          events: copy.runs.map((r, i) => ({
            id: `ie-${childId}-${i}`, recordId: r.recordId, boundary: r.boundary, gaps: r.gaps, parentCaseId: args.caseId,
            parentRevision: revision, parentStart: r.parentColumns.start, parentEnd: r.parentColumns.end,
          })),
        },
      }).close();
    } catch (e) {
      rmSync(dir, { recursive: true, force: true });
      if (e instanceof AppFailure) throw e;
      throw new AppFailure('STORAGE_FAILED', 'The copy could not be saved locally. Nothing was created.', 'Check free disk space and try again.');
    }
    try {
      const child = this.cases.load(childId);
      this.cases.touchIndex(child);
      oc.store.logRequest(args.requestId, hash, result, this.clock.now());
    } catch (e) {
      this.cases.deleteCaseFiles(childId);
      throw e instanceof AppFailure ? e : new AppFailure('STORAGE_FAILED', 'The copy could not be saved locally. Nothing was created.', 'Check free disk space and try again.');
    }
    return result;
  }
}
