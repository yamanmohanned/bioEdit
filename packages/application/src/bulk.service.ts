import { Inject, Injectable } from '@nestjs/common';
import { sha256 } from '@seqstudio/adapters';
import {
  findLiteral, pageOfMatches, planBulkAsync, planRemoveAllGapColumns, validateQuery,
  type BulkPlan, type BulkRequest, type GapColumnPlan, type MatchRef, type MatchScope,
} from '@seqstudio/domain';
import type {
  BulkPreviewView, CommitResult, MatchPage, ProtectionView, ScopeInput,
} from '@seqstudio/contracts';
import { CaseManager, type OpenCase } from './case-manager.service.js';
import { EditService, planHash } from './edit.service.js';
import { JobService, type JobContext } from './jobs.service.js';
import { guardRanges, protectionsAt, type MappedProtection } from './protection.js';
import { AppFailure } from './errors.js';
import { CLOCK, IDS, type Clock, type IdSource } from './tokens.js';

type PreviewKind = 'bulk' | 'gaps';

interface Entry {
  kind: PreviewKind;
  caseId: string;
  baseRevision: string;
  request: BulkRequest | { scope: MatchScope };
  plan: BulkPlan | GapColumnPlan;
  planDigest: string;
  protectionDigest: string;
  createdAt: number;
}

const MAX_PREVIEWS = 8;
const PREVIEW_TTL_MS = 10 * 60 * 1000;
const MAX_PER_RECORD_LISTED = 1000;

const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

export type { MappedProtection } from './protection.js';

export function scopeOf(s: ScopeInput): MatchScope {
  return s.kind === 'records' ? { kind: 'records', recordIds: [...s.recordIds] } : s;
}

@Injectable()
export class BulkService {
  private readonly previews = new Map<string, Entry>();
  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(EditService) private readonly edits: EditService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(IDS) private readonly ids: IdSource,
    @Inject(JobService) private readonly jobs: JobService,
  ) {}

  private prune(): void {
    const now = Date.now();
    for (const [k, v] of this.previews) if (now - v.createdAt > PREVIEW_TTL_MS) this.previews.delete(k);
    while (this.previews.size >= MAX_PREVIEWS) this.previews.delete(this.previews.keys().next().value as string);
  }

  private revisionOf(oc: OpenCase, revision: string): string {
    return revision === 'head' ? oc.history.head : revision;
  }

  // ---- search ----

  /** An exact, uncapped literal search. The page is a window into the complete result, not a truncation of it. */
  find(args: { caseId: string; revision: string; query: string; caseSensitive: boolean; scope: ScopeInput; offset?: number | undefined; limit?: number | undefined }): MatchPage {
    const oc = this.cases.load(args.caseId);
    const revision = this.revisionOf(oc, args.revision);
    const state = this.cases.stateOf(oc, revision);
    validateQuery(state, args.query);
    const set = findLiteral(state, args.query, { caseSensitive: args.caseSensitive, scope: scopeOf(args.scope) });
    const offset = args.offset ?? 0;
    const limit = args.limit ?? 500;
    const page = pageOfMatches(set, offset, limit);
    return {
      revision, query: args.query, caseSensitive: args.caseSensitive, length: set.length,
      rawTotal: set.rawTotal, effectiveTotal: set.effectiveTotal,
      records: set.records.slice(0, MAX_PER_RECORD_LISTED).map((r) => ({
        recordId: r.recordId, header: this.cases.headerOf(oc, state, r.recordId), recordIndex: r.recordIndex, raw: r.raw, effective: r.starts.length,
      })),
      page, offset, hasMore: offset + page.length < set.effectiveTotal,
    };
  }

  // ---- protection ----

  protectionsAt(oc: OpenCase, revision: string): MappedProtection[] {
    return protectionsAt(oc, revision);
  }

  private protectionDigest(list: readonly MappedProtection[]): string {
    return sha256(JSON.stringify(list.map((p) => [p.range.id, p.range.recordId, p.range.start, p.range.end, p.range.level, p.status])));
  }

  listProtections(caseId: string, revision: string): ProtectionView[] {
    const oc = this.cases.load(caseId);
    const rev = this.revisionOf(oc, revision);
    const state = this.cases.stateOf(oc, rev);
    return this.protectionsAt(oc, rev).map((p) => ({
      protectionId: p.range.id, recordId: p.range.recordId, header: this.cases.headerOf(oc, state, p.range.recordId),
      start: p.range.start, end: p.range.end, level: p.range.level, status: p.status, createdRevision: p.createdRevision,
    }));
  }

  addProtection(args: { caseId: string; revision: string; recordId: string; start: number; end: number; level: 'lock' | 'caution' }): ProtectionView {
    const oc = this.cases.load(args.caseId);
    const revision = this.revisionOf(oc, args.revision);
    if (revision !== oc.history.head) throw new AppFailure('STALE_REVISION', 'Protect a range on the current content.', 'Go back to the current revision first.');
    const state = oc.history.state;
    const rec = state.records.find((r) => r.id === args.recordId);
    if (!rec) throw new AppFailure('UNKNOWN_RECORD', 'That record does not exist.');
    if (args.end <= args.start || args.end > rec.row.length) {
      throw new AppFailure('OUT_OF_RANGE', 'Select at least one column inside the record to protect it.');
    }
    const id = `pr-${this.ids.next()}`;
    oc.store.addProtection({ id, recordId: args.recordId, start: args.start, end: args.end, level: args.level, createdRevision: revision, createdAt: this.clock.now() });
    return {
      protectionId: id, recordId: args.recordId, header: rec.header, start: args.start, end: args.end, level: args.level, status: 'ok', createdRevision: revision,
    };
  }

  removeProtection(caseId: string, protectionId: string): void {
    const oc = this.cases.load(caseId);
    if (!oc.store.removeProtection(protectionId)) throw new AppFailure('NOT_FOUND', 'That protected range does not exist.');
  }

  // ---- preview ----

  private store(entry: Omit<Entry, 'createdAt'>): string {
    const previewId = `bp-${this.ids.next()}`;
    this.prune();
    this.previews.set(previewId, { ...entry, createdAt: Date.now() });
    return previewId;
  }

  private perRecordView(oc: OpenCase, plan: BulkPlan): BulkPreviewView['perRecord'] {
    const state = oc.history.state;
    return plan.bulk.perRecord.slice(0, MAX_PER_RECORD_LISTED).map((r) => ({
      recordId: r.recordId, header: this.cases.headerOf(oc, state, r.recordId), matches: r.matches, applied: r.applied, blocked: r.blocked, lengthDelta: r.lengthDelta,
    }));
  }

  /** Plan the change and keep the plan for the confirming call. Nothing is written; the plan can be stopped. */
  async preview(args: {
    caseId: string; baseRevision: string; query: string; caseSensitive: boolean; scope: ScopeInput;
    action: { kind: 'delete' } | { kind: 'replace'; replacement: string };
    excluded?: readonly MatchRef[] | undefined; only?: readonly MatchRef[] | null | undefined; jobId?: string | undefined;
  }): Promise<BulkPreviewView> {
    return this.jobs.run(args.jobId, 'Finding the matches', async (job) => {
      const oc = this.cases.load(args.caseId);
      this.edits.requireHead(oc, args.baseRevision);
      const request: BulkRequest = {
        query: args.query, caseSensitive: args.caseSensitive, scope: scopeOf(args.scope), action: args.action,
        excluded: args.excluded ?? [], only: args.only ?? null,
      };
      const state = oc.history.state;
      const protections = this.protectionsAt(oc, args.baseRevision);
      const plan = await planBulkAsync(state, request, guardRanges(protections), job);
      job.check();
      // The planning gave the event loop turns; the case must still be the one the screen showed.
      this.edits.requireHead(oc, args.baseRevision);
      return this.previewView(oc, args, request, plan, protections);
    });
  }

  private previewView(
    oc: OpenCase,
    args: { caseId: string; baseRevision: string; action: { kind: 'delete' } | { kind: 'replace'; replacement: string } },
    request: BulkRequest, plan: BulkPlan, protections: MappedProtection[],
  ): BulkPreviewView {
    const previewId = this.store({
      kind: 'bulk', caseId: args.caseId, baseRevision: args.baseRevision, request, plan,
      planDigest: planHash(plan), protectionDigest: this.protectionDigest(protections),
    });
    const b = plan.bulk;
    const verb = args.action.kind === 'delete' ? 'Delete' : 'Replace';
    const actionLabel = !plan.canApply && b.blocked > 0
      ? `${verb} ${plural(b.eligible, 'match', 'matches')} (blocked)`
      : `${verb} ${plural(b.applied, 'match', 'matches')} in ${plural(b.affectedRecords, 'record')}`;
    const blockedReason = b.blocked > 0 && !plan.canApply
      ? `${plural(b.blocked, 'match', 'matches')} ${b.blocked === 1 ? 'is' : 'are'} inside locked ranges or would empty a record. Exclude ${b.blocked === 1 ? 'it' : 'them'} to continue.`
      : plan.canApply && b.applied === 0 ? 'Nothing would change.' : null;
    return {
      previewId, baseRevision: args.baseRevision, kind: plan.kind as BulkPreviewView['kind'], actionLabel, summary: plan.summary,
      canApply: plan.canApply && b.applied > 0, blockedReason, warnings: [...plan.warnings],
      acknowledgments: plan.acknowledgments.map((a) => ({ code: a.code, message: a.message, count: a.count })), widthDelta: plan.widthDelta,
      counts: {
        rawMatches: b.rawMatches, effectiveMatches: b.effectiveMatches, eligible: b.eligible, excluded: b.excluded, blocked: b.blocked,
        unchanged: b.unchanged, applied: b.applied, caution: b.caution, affectedRecords: b.affectedRecords, lengthDelta: b.lengthDelta,
        symbolsRemoved: b.symbolsRemoved, symbolsAdded: b.symbolsAdded, gapsToSymbols: b.gapsToSymbols, symbolsToGaps: b.symbolsToGaps,
      },
      perRecord: this.perRecordView(oc, plan),
      blockedMatches: b.blockedMatches.map((m) => ({ recordId: m.recordId, start: m.start, end: m.end, reason: m.reason })),
      gapReport: null, effectsTruncated: plan.effectsTruncated,
    };
  }

  previewGaps(args: { caseId: string; baseRevision: string; scope: ScopeInput }): BulkPreviewView {
    const oc = this.cases.load(args.caseId);
    this.edits.requireHead(oc, args.baseRevision);
    const scope = scopeOf(args.scope);
    const plan = planRemoveAllGapColumns(oc.history.state, scope);
    const protections = this.protectionsAt(oc, args.baseRevision);
    const previewId = this.store({
      kind: 'gaps', caseId: args.caseId, baseRevision: args.baseRevision, request: { scope }, plan,
      planDigest: planHash(plan), protectionDigest: this.protectionDigest(protections),
    });
    const g = plan.gapReport;
    // Removing a column deletes cells in every record. A lock on any of them blocks it.
    const locked = protections.filter((p) => p.range.level === 'lock' && p.status !== 'collapsed' && g.runs.some((r) => p.range.start < r.end && p.range.end > r.start));
    return {
      previewId, baseRevision: args.baseRevision, kind: 'removeAllGapColumns',
      actionLabel: `Remove ${plural(g.eligibleColumns, 'all-gap column')}`, summary: plan.summary,
      canApply: locked.length === 0 && g.eligibleColumns > 0,
      blockedReason: locked.length > 0 ? 'A locked range covers some of these columns. Unlock it first.' : null,
      warnings: [...plan.warnings],
      acknowledgments: [
        { code: 'coordinate-shift', message: `Columns after each removed column move left; the alignment becomes ${(oc.history.state.width + plan.widthDelta).toLocaleString('en-US')} columns wide.`, count: g.eligibleColumns },
      ],
      widthDelta: plan.widthDelta, counts: null, perRecord: [], blockedMatches: [],
      gapReport: {
        candidateColumns: g.candidateColumns, gapCells: g.gapCells, eligibleColumns: g.eligibleColumns, eligibleCells: g.eligibleCells,
        mixedColumns: g.mixedColumns, remainingGapCells: g.remainingGapCells, runs: g.runs.map((r) => ({ start: r.start, end: r.end })),
        mixed: g.mixed.slice(0, 200).map((m) => ({ ...m })),
      },
      effectsTruncated: false,
    };
  }

  // ---- commit ----

  private readonly inflight = new Map<string, { hash: string; promise: Promise<CommitResult> }>();

  /**
   * Write the previewed change as one revision. The plan is built again from the current content (this part can be stopped), and the
   * write itself is one transaction after a point of no return: a stop before it changes nothing, a stop after it is refused.
   */
  async commit(args: { caseId: string; baseRevision: string; requestId: string; previewId: string; acknowledged: readonly string[]; reason?: string | undefined; jobId?: string | undefined }): Promise<CommitResult> {
    const ack = [...new Set(args.acknowledged)].sort();
    const hash = sha256(JSON.stringify(['bulk', args.caseId, args.previewId, args.baseRevision, ack, args.reason ?? null]));
    // The same request arriving twice while the first is still being planned waits for the first and gets its answer.
    const running = this.inflight.get(args.requestId);
    if (running) {
      if (running.hash !== hash) throw new AppFailure('REQUEST_REUSED', 'That request ID was already used for a different change.', 'Preview the change again.');
      return { ...(await running.promise), replayed: true };
    }
    const promise = this.jobs.run(args.jobId, 'Checking the change', (job) => this.commitNow(args, ack, hash, job));
    this.inflight.set(args.requestId, { hash, promise });
    try {
      return await promise;
    } finally {
      this.inflight.delete(args.requestId);
    }
  }

  private async commitNow(
    args: { caseId: string; baseRevision: string; requestId: string; previewId: string; reason?: string | undefined },
    ack: string[], hash: string, job: JobContext,
  ): Promise<CommitResult> {
    const oc = this.cases.load(args.caseId);
    const prior = oc.store.request(args.requestId);
    if (prior) {
      if (prior.payloadHash !== hash) throw new AppFailure('REQUEST_REUSED', 'That request ID was already used for a different change.', 'Preview the change again.');
      return { ...(prior.result as CommitResult), replayed: true };
    }
    const entry = this.previews.get(args.previewId);
    if (!entry || entry.caseId !== args.caseId || entry.baseRevision !== args.baseRevision) {
      throw new AppFailure('PREVIEW_MISMATCH', 'That preview does not match this case and revision.', 'Preview the change again.');
    }
    this.edits.requireHead(oc, args.baseRevision);
    // Plan again from current content, current protections and the stored request. Anything that moved invalidates the preview.
    const protections = this.protectionsAt(oc, args.baseRevision);
    const plan: BulkPlan | GapColumnPlan = entry.kind === 'bulk'
      ? await planBulkAsync(oc.history.state, entry.request as BulkRequest, guardRanges(protections), job)
      : planRemoveAllGapColumns(oc.history.state, (entry.request as { scope: MatchScope }).scope);
    job.check();
    this.edits.requireHead(oc, args.baseRevision);
    if (planHash(plan) !== entry.planDigest || this.protectionDigest(protections) !== entry.protectionDigest) {
      throw new AppFailure('PREVIEW_MISMATCH', 'The content or the protected ranges under the preview changed.', 'Preview the change again.');
    }
    if (entry.kind === 'bulk' && !(plan as BulkPlan).canApply) {
      throw new AppFailure('PROTECTED', 'Some matches are locked or would empty a record, so nothing was changed.', 'Exclude those matches and preview again.');
    }
    const required = entry.kind === 'bulk' ? (plan as BulkPlan).acknowledgments.map((a) => a.code) : ['coordinate-shift'];
    const missing = required.filter((c) => !ack.includes(c));
    if (missing.length > 0) {
      throw new AppFailure('ACK_REQUIRED', 'Confirm each warning before applying this change.', 'Review the warnings and confirm them.', { missing });
    }
    if (entry.kind === 'gaps') {
      const g = (plan as GapColumnPlan).gapReport;
      const locked = protections.some((p) => p.range.level === 'lock' && p.status !== 'collapsed' && g.runs.some((r) => p.range.start < r.end && p.range.end > r.start));
      if (locked) throw new AppFailure('PROTECTED', 'A locked range covers some of these columns, so nothing was changed.', 'Unlock it or choose another scope.');
    }
    job.progress(1, 2);
    job.commitPoint();
    const result = this.edits.commitPlan({
      caseId: args.caseId, baseRevision: args.baseRevision, plan, author: 'human', reason: args.reason,
      requestId: args.requestId, requestHash: hash, extra: () => undefined,
    });
    this.previews.delete(args.previewId);
    job.progress(2, 2);
    return result;
  }
}
