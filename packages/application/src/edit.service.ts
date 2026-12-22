import { Inject, Injectable } from '@nestjs/common';
import { sha256 } from '@seqstudio/adapters';
import { CHECKPOINT_EVERY } from '@seqstudio/adapters';
import {
  DomainError, compareByLedger, compareStates, featureDataEqual, findLockViolation, mapAnchors, newRef, parseFeatureRef, planOperation, type Operation, type Patch, type Plan, type RevisionNode, type SpanEdit,
} from '@seqstudio/domain';
import type {
  CommitResult, ComparisonView, DirtyRegion, HistoryEntry, OperationInput, PreviewResult, QualityOpReport,
} from '@seqstudio/contracts';
import { resolveQualityRemove, resolveQualityTrim } from './quality-ops.js';
import { CaseManager, contentDigest, type OpenCase } from './case-manager.service.js';
import { AppFailure } from './errors.js';
import { guardRanges, protectionsAt } from './protection.js';
import { FeatureService } from './features.service.js';
import { CLOCK, EVENTS, FAULTS, IDS, EventBus, type Clock, type Faults, type IdSource } from './tokens.js';

interface PreviewEntry {
  caseId: string;
  baseRevision: string;
  op: OperationInput;
  plan: Plan;
  hash: string;
  createdAt: number;
}

const MAX_PREVIEWS = 64;
const PREVIEW_TTL_MS = 10 * 60 * 1000;
const MAX_COMPARE_EDITS = 5000;

/**
 * Which displayed columns a change can have altered. A change of length moves everything behind it, so its range runs to the
 * end of the row. Forward and inverse patches share their first changed column, so Undo and Redo use the same answer.
 */
export function dirtyOf(patches: readonly Patch[]): DirtyRegion {
  const out: DirtyRegion = { all: false, records: [] };
  for (const p of patches) {
    if (p.t === 'order' || p.t === 'records') {
      out.all = true;
    } else if (p.t === 'row') {
      const same = p.removed.length === p.inserted.length;
      out.records.push({ recordId: p.recordId, start: p.start, end: same ? p.start + p.removed.length : null });
    } else if (p.t === 'spans' && p.edits.length > 0) {
      const first = p.edits[0] as SpanEdit;
      const last = p.edits[p.edits.length - 1] as SpanEdit;
      const same = p.edits.every((e) => e.removed.length === e.inserted.length);
      out.records.push({ recordId: p.recordId, start: first.at, end: same ? last.at + last.removed.length : null });
    }
  }
  return out;
}

export function planHash(plan: Pick<Plan, 'patches' | 'seqEdits'>): string {
  return sha256(JSON.stringify([plan.patches, plan.seqEdits]));
}

@Injectable()
export class EditService {
  private readonly previews = new Map<string, PreviewEntry>();
  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(IDS) private readonly ids: IdSource,
    @Inject(FAULTS) private readonly faults: Faults | null,
    @Inject(EVENTS) private readonly events: EventBus,
    @Inject(FeatureService) private readonly features: FeatureService,
  ) {}

  requireHead(oc: OpenCase, baseRevision: string): void {
    if (oc.history.head !== baseRevision) {
      throw new AppFailure(
        'STALE_REVISION',
        'This case changed since the screen was last updated (another window or an earlier action). Your unsaved entry was kept.',
        'Review the current content, then apply the change again.',
        { currentRevision: oc.history.head },
      );
    }
  }

  private prune(): void {
    const now = Date.now();
    for (const [k, v] of this.previews) if (now - v.createdAt > PREVIEW_TTL_MS) this.previews.delete(k);
    while (this.previews.size > MAX_PREVIEWS) this.previews.delete(this.previews.keys().next().value as string);
  }

  /**
   * An operation that needs what only the case knows is completed here, once, at preview: a change to a feature gets the reference
   * of a new feature, the edit that was in force, and what the feature is called. The completed operation is what the commit runs.
   */
  private prepare(oc: OpenCase, op: OperationInput): OperationInput {
    if (op.kind !== 'setFeature') return op;
    const ref = op.ref ?? newRef(`f-${this.ids.next()}`);
    const parsed = parseFeatureRef(ref);
    if (!parsed) throw new AppFailure('BAD_REQUEST', 'That feature reference is not valid.', 'Reload the feature list and try again.');
    if (parsed.kind !== 'new' && parsed.recordId !== op.recordId) throw new AppFailure('NOT_FOUND', 'That feature belongs to another record.', 'Reload the feature list and try again.');
    if (op.ref === null && (op.feature === null || op.feature === 'removed')) throw new AppFailure('BAD_REQUEST', 'A new feature needs a key and a location.', 'Fill in the form and try again.');
    const info = this.features.resolve(oc, oc.history.head, op.recordId, ref);
    if (op.ref !== null && !info.exists) throw new AppFailure('NOT_FOUND', 'That feature is not in the annotation of this revision. It may have been deleted, or the annotation changed.', 'Reload the feature list and try again.');
    if (op.feature !== null && op.feature !== 'removed' && info.current && featureDataEqual(op.feature, info.current)) throw new DomainError('NOOP', 'The feature is unchanged.');
    return { kind: 'setFeature', recordId: op.recordId, ref, feature: op.feature, before: info.before, label: info.label } as OperationInput;
  }

  /**
   * A locked range is read-only for every change, not only for Find and replace. Nothing is written when a plan would remove, replace
   * or insert inside one; the change is refused at preview and again at commit.
   */
  private assertUnlocked(oc: OpenCase, plan: Plan): void {
    if (plan.patches.length === 0) return;
    const locks = guardRanges(protectionsAt(oc, oc.history.head)).filter((p) => p.level === 'lock');
    if (locks.length === 0) return;
    const hit = findLockViolation(plan, locks);
    if (!hit) return;
    const rec = oc.history.state.records.find((r) => r.id === hit.recordId);
    const where = hit.end > hit.start ? `columns ${hit.start + 1} to ${hit.end}` : `column ${hit.start + 1}`;
    throw new AppFailure(
      'PROTECTED',
      `That change would write into a locked range (${rec ? this.cases.headerOf(oc, oc.history.state, rec.id) : 'a record'}, ${where}). Nothing was changed.`,
      'Remove the lock in the Protected ranges panel, or choose columns outside it.',
      { protectionId: hit.protectionId, recordId: hit.recordId },
    );
  }

  preview(caseId: string, baseRevision: string, input: OperationInput): PreviewResult {
    const oc = this.cases.load(caseId);
    this.requireHead(oc, baseRevision);
    const state = oc.history.state;
    let op = this.prepare(oc, input);
    // A change decided by measured quality is worked out here, on this revision, into an ordinary operation; the commit runs that one.
    let qualityReport: QualityOpReport | undefined;
    if (op.kind === 'qualityTrim' || op.kind === 'qualityRemove') {
      const done = op.kind === 'qualityTrim' ? resolveQualityTrim(this.cases, oc, op) : resolveQualityRemove(this.cases, oc, op);
      op = done.op as unknown as OperationInput;
      qualityReport = done.report;
    }
    const plan = planOperation(state, op as Operation);
    this.assertUnlocked(oc, plan);
    // Bookmarks that sit on a symbol now; those already unresolved cannot be moved further by this change.
    const open = this.cases.bookmarkStates(oc).filter((b) => !b.resolved);
    const rows = open.filter((b) => b.pos !== null);
    const mapped = mapAnchors(rows.map((r) => ({ id: r.id, recordId: r.recordId, pos: r.pos as number })), plan.seqEdits);
    const previewId = `pv-${this.ids.next()}`;
    this.prune();
    this.previews.set(previewId, { caseId, baseRevision, op, plan, hash: planHash(plan), createdAt: Date.now() });
    const width = state.width + plan.widthDelta;
    return {
      previewId, baseRevision, summary: plan.summary, kind: plan.kind,
      effects: this.cases.effectViews(oc, state, plan.effects), warnings: [...plan.warnings], widthDelta: plan.widthDelta,
      anchors: {
        total: open.length,
        unresolved: mapped.filter((m) => m.status === 'unresolved').length,
        contentChanged: mapped.filter((m) => m.status === 'content-changed').length,
      },
      exportNote: state.aligned ? `Aligned FASTA export stays valid: every row keeps ${width} columns.` : 'FASTA export is unaffected.',
      operation: input,
      ...(qualityReport ? { qualityReport } : {}),
    };
  }

  private persistNode(oc: OpenCase, built: ReturnType<typeof oc.history.commit>, baseRevision: string, requestLog?: { id: string; hash: string; result: () => unknown }, extra?: () => void): number {
    const { node, branchedFrom } = built;
    const count = oc.history.all().length;
    return oc.store.commitRevision({
      node,
      guard: () => {
        if (oc.store.head() !== baseRevision) {
          throw new AppFailure('STALE_REVISION', 'Another window changed this case first. Your entry was kept.', 'Review the current content, then apply the change again.');
        }
      },
      digest: contentDigest(oc.history.state),
      now: node.createdAt,
      relabel: branchedFrom?.label ? { id: branchedFrom.id, label: branchedFrom.label } : undefined,
      checkpoint: (count - 1) % CHECKPOINT_EVERY === 0 ? oc.history.state : undefined,
      extra: () => {
        extra?.();
        if (requestLog) oc.store.logRequest(requestLog.id, requestLog.hash, requestLog.result(), node.createdAt);
      },
    });
  }

  private resultOf(oc: OpenCase, node: RevisionNode, replayed: boolean, saveStatus: CommitResult['saveStatus'] = 'saved-locally'): CommitResult {
    const state = oc.history.state;
    const touched = new Set<string>();
    for (const p of node.patches) {
      if (p.t === 'row' || p.t === 'spans' || p.t === 'header') touched.add(p.recordId);
    }
    const changedRecords = state.records
      .filter((r) => touched.has(r.id))
      .map((r) => ({ id: r.id, header: r.header, symbols: this.cases.rowIndex(oc, r.id, r.row).symbols }));
    const orderPatch = node.patches.find((p) => p.t === 'order');
    return {
      revision: oc.history.head, revisionNumber: oc.store.numberOf(oc.history.head), summary: node.summary,
      effects: this.cases.effectViews(oc, state, node.effects), canUndo: oc.history.canUndo, canRedo: oc.history.canRedo,
      width: state.width, replayed, changedRecords, dirty: dirtyOf(node.patches),
      ...(orderPatch && orderPatch.t === 'order' ? { order: [...orderPatch.after] } : {}),
      saveStatus,
    };
  }

  /** Run a persisting step; on failure restore memory and report that the save failed. */
  private guarded<T>(rollback: () => void, step: () => T): T {
    try {
      if (this.faults && this.faults.failCommits > 0) {
        this.faults.failCommits--;
        throw new Error('simulated commit failure');
      }
      return step();
    } catch (e) {
      rollback();
      if (e instanceof AppFailure) throw e;
      throw new AppFailure(
        'STORAGE_FAILED',
        'Save failed. The change was not applied and the case is unchanged.',
        'Your entry is still on screen. Free disk space or try again.',
      );
    }
  }

  commit(args: { caseId: string; requestId: string; previewId: string; baseRevision: string; reason?: string | undefined }): CommitResult {
    const oc = this.cases.load(args.caseId);
    const hash = sha256(JSON.stringify([args.caseId, args.previewId, args.baseRevision, args.reason ?? null]));
    const prior = oc.store.request(args.requestId);
    if (prior) {
      if (prior.payloadHash !== hash) {
        throw new AppFailure('REQUEST_REUSED', 'That request ID was already used for a different change.', 'Preview the change again.');
      }
      return { ...(prior.result as CommitResult), replayed: true };
    }
    const entry = this.previews.get(args.previewId);
    if (!entry || entry.caseId !== args.caseId || entry.baseRevision !== args.baseRevision) {
      throw new AppFailure('PREVIEW_MISMATCH', 'That preview does not match this case and revision.', 'Preview the change again.');
    }
    this.requireHead(oc, args.baseRevision);
    // Validate again against current content: the preview is only a proposal until this succeeds.
    const plan = planOperation(oc.history.state, entry.op as Operation);
    if (planHash(plan) !== entry.hash) {
      throw new AppFailure('PREVIEW_MISMATCH', 'The content under the preview changed.', 'Preview the change again.');
    }
    this.assertUnlocked(oc, plan);
    const built = oc.history.commit(plan, {
      id: `v-${this.ids.next()}`, author: 'human', createdAt: this.clock.now(),
      ...(args.reason ? { reason: args.reason } : {}),
    });
    const result = this.guarded(built.rollback, () => {
      let res!: CommitResult;
      this.persistNode(oc, built, args.baseRevision, { id: args.requestId, hash, result: () => res }, () => {
        res = this.resultOf(oc, built.node, false);
      });
      return res;
    });
    this.previews.delete(args.previewId);
    this.cases.markSeen(oc);
    this.cases.touchIndex(oc);
    this.events.emit({ channel: 'case.changed', payload: { caseId: args.caseId, revision: oc.history.head } });
    return result;
  }

  /**
   * Commit an already validated plan on behalf of the review workflow. The caller's `extra` writes the decision in the same
   * transaction as the revision, so a decision never exists without its change (and the other way round).
   */
  commitPlan(args: {
    caseId: string; baseRevision: string; plan: Plan; author: 'human' | 'review'; reason?: string | undefined;
    requestId: string; requestHash: string; extra: (revisionId: string) => void; result?: (() => unknown) | undefined;
  }): CommitResult {
    const oc = this.cases.load(args.caseId);
    this.requireHead(oc, args.baseRevision);
    this.assertUnlocked(oc, args.plan);
    const built = oc.history.commit(args.plan, {
      id: `v-${this.ids.next()}`, author: args.author, createdAt: this.clock.now(), ...(args.reason ? { reason: args.reason } : {}),
    });
    const res = this.guarded(built.rollback, () => {
      let out!: CommitResult;
      this.persistNode(oc, built, args.baseRevision, { id: args.requestId, hash: args.requestHash, result: args.result ?? (() => out) }, () => {
        out = this.resultOf(oc, built.node, false);
        args.extra(built.node.id);
      });
      return out;
    });
    this.cases.markSeen(oc);
    this.cases.touchIndex(oc);
    this.events.emit({ channel: 'case.changed', payload: { caseId: args.caseId, revision: oc.history.head } });
    return res;
  }

  private move(caseId: string, baseRevision: string, dir: 'undo' | 'redo'): CommitResult {
    const oc = this.cases.load(caseId);
    this.requireHead(oc, baseRevision);
    if (dir === 'undo' && !oc.history.canUndo) throw new AppFailure('HISTORY', 'Nothing to undo.');
    if (dir === 'redo' && !oc.history.canRedo) throw new AppFailure('HISTORY', 'Nothing to redo.');
    const fromNode = oc.history.node(oc.history.head);
    const target = dir === 'undo' ? (fromNode.parent as string) : (fromNode.redoChild as string);
    if (dir === 'undo') oc.history.undo();
    else oc.history.redo();
    const revert = () => (dir === 'undo' ? oc.history.redo() : oc.history.undo());
    this.guarded(revert, () => {
      oc.store.db.tx(() => {
        if (oc.store.head() !== baseRevision) {
          throw new AppFailure('STALE_REVISION', 'Another window changed this case first.', 'Review the current content.');
        }
        oc.store.moveHead(target, dir === 'undo' ? { id: target, redoChild: fromNode.id } : null, this.clock.now());
      });
    });
    this.cases.markSeen(oc);
    this.cases.touchIndex(oc);
    const stepNode = dir === 'undo' ? fromNode : oc.history.node(oc.history.head);
    const res = this.resultOf(oc, { ...stepNode, summary: `${dir === 'undo' ? 'Undid' : 'Redid'}: ${stepNode.summary}` }, false);
    this.events.emit({ channel: 'case.changed', payload: { caseId, revision: oc.history.head } });
    return res;
  }

  undo(caseId: string, baseRevision: string): CommitResult {
    return this.move(caseId, baseRevision, 'undo');
  }
  redo(caseId: string, baseRevision: string): CommitResult {
    return this.move(caseId, baseRevision, 'redo');
  }

  restore(args: { caseId: string; requestId: string; baseRevision: string; toRevision: string }): CommitResult {
    const oc = this.cases.load(args.caseId);
    const hash = sha256(JSON.stringify(['restore', args.caseId, args.baseRevision, args.toRevision]));
    const prior = oc.store.request(args.requestId);
    if (prior) {
      if (prior.payloadHash !== hash) throw new AppFailure('REQUEST_REUSED', 'That request ID was already used for a different change.');
      return { ...(prior.result as CommitResult), replayed: true };
    }
    this.requireHead(oc, args.baseRevision);
    let built: ReturnType<typeof oc.history.restore>;
    try {
      built = oc.history.restore(args.toRevision, { id: `v-${this.ids.next()}`, author: 'human', createdAt: this.clock.now() });
    } catch (e) {
      if (e instanceof DomainError) throw e;
      throw new AppFailure('NOT_FOUND', 'That revision does not exist in this case.');
    }
    const result = this.guarded(built.rollback, () => {
      let res!: CommitResult;
      this.persistNode(oc, built, args.baseRevision, { id: args.requestId, hash, result: () => res }, () => {
        res = this.resultOf(oc, built.node, false);
      });
      return res;
    });
    this.cases.markSeen(oc);
    this.cases.touchIndex(oc);
    this.events.emit({ channel: 'case.changed', payload: { caseId: args.caseId, revision: oc.history.head } });
    return result;
  }

  label(caseId: string, revision: string, label: string | null): void {
    const oc = this.cases.load(caseId);
    try {
      oc.history.node(revision);
    } catch {
      throw new AppFailure('NOT_FOUND', 'That revision does not exist in this case.');
    }
    oc.store.setLabel(revision, label);
    oc.history.setLabel(revision, label ?? undefined);
  }

  list(caseId: string): HistoryEntry[] {
    const oc = this.cases.load(caseId);
    const headPath = new Set(oc.history.chain(oc.history.head).map((n) => n.id));
    const decisions = new Map(
      oc.store.db
        .all<{ id: string; review_id: string; decision: string; differs: number; resulting_revision: string }>(
          'SELECT id,review_id,decision,differs,resulting_revision FROM decision WHERE resulting_revision IS NOT NULL',
        )
        .map((d) => [d.resulting_revision, d] as const),
    );
    const exported = oc.store.exportedRevisions();
    return oc.history.all().map((n) => {
      const d = decisions.get(n.id);
      const state = oc.history.stateAt(n.id === oc.history.rootId ? n.id : (n.parent as string));
      return {
        revision: n.id, number: oc.store.numberOf(n.id), parent: n.parent, kind: n.kind, summary: n.summary, author: n.author,
        createdAt: n.createdAt, label: n.label ?? (exported.has(n.id) ? 'Exported' : null), reason: n.reason ?? null,
        isHead: n.id === oc.history.head, onHeadPath: headPath.has(n.id),
        effects: this.cases.effectViews(oc, state, n.effects), digest: oc.store.digestOf(n.id),
        decision: d ? { id: d.id, reviewId: d.review_id, decision: d.decision, differsFromProposal: d.differs === 1 } : null,
      } satisfies HistoryEntry;
    }).sort((a, b) => a.number - b.number);
  }

  compare(caseId: string, revision: string, against?: string): ComparisonView {
    const oc = this.cases.load(caseId);
    const base = against ?? oc.history.rootId;
    const a = this.cases.stateOf(oc, base);
    const b = this.cases.stateOf(oc, revision);
    const path = oc.history.chain(revision);
    const at = path.findIndex((n) => n.id === base);
    let approximate = false;
    let cmp: readonly import('@seqstudio/domain').ProvenanceComparison[];
    if (base === oc.history.rootId && revision === oc.history.head) {
      cmp = this.cases.compare(oc);
    } else if (at >= 0) {
      // The base is an ancestor: every change on the way is in the operation log.
      cmp = compareByLedger(path.slice(at), a, b);
    } else {
      // Different branches: only the text is left to compare, so equal neighbouring symbols can be placed ambiguously.
      approximate = true;
      cmp = compareStates(a, b).map((c) => ({
        recordId: c.recordId, headerChanged: c.headerChanged, gapsChanged: c.gapsChanged,
        edits: c.sequenceEdits.map((e) => ({
          type: e.type, eventId: '', revisionId: '', source: e.source, working: e.working, before: e.before, after: e.after,
          sourceColumns: e.sourceColumns, workingColumns: e.workingColumns, gaps: 0, status: 'ok' as const,
        })),
      }));
    }
    let total = 0;
    let truncated = false;
    const records: ComparisonView['records'] = [];
    for (const c of cmp) {
      if (!c.headerChanged && !c.gapsChanged && c.edits.length === 0) continue;
      const edits = c.edits.slice(0, Math.max(0, MAX_COMPARE_EDITS - total));
      if (edits.length < c.edits.length) truncated = true;
      total += edits.length;
      records.push({
        recordId: c.recordId, header: this.cases.headerOf(oc, b, c.recordId), headerChanged: c.headerChanged, gapsChanged: c.gapsChanged,
        edits: edits.map((e) => ({
          type: e.type, eventId: e.eventId, gaps: e.gaps, source: { ...e.source }, working: { ...e.working }, sourceColumns: { ...e.sourceColumns },
          workingColumns: { ...e.workingColumns }, before: e.before.slice(0, 200), after: e.after.slice(0, 200),
        })),
      });
    }
    return { revision, against: base, records, truncated, approximate };
  }
}
