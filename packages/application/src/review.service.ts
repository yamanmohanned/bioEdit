import { Inject, Injectable, Optional } from '@nestjs/common';
import { sha256 } from '@seqstudio/adapters';
import {
  buildRowIndex, mapSequencePosition, planOperation, sequenceToColumn, ungap, DomainError, type Operation, type RevisionNode,
} from '@seqstudio/domain';
import type {
  CommitResult, OperationInput, PreviewResult, ProviderInfo, ReviewDecisionResult, ReviewItemView,
} from '@seqstudio/contracts';
import { CaseManager, type OpenCase } from './case-manager.service.js';
import { EditService } from './edit.service.js';
import { AppFailure } from './errors.js';
import {
  CHECK_NAMES, FINDING_SCHEMA_VERSION, deterministicProvider, providerOutputSchema,
  type CheckName, type Finding, type ReviewProvider, type ReviewSnapshot,
} from './review/provider.js';
import { BUILD, CLOCK, EVENTS, IDS, PROVIDER_LIST, REVIEW_TIMEOUT, EventBus, type BuildInfo, type Clock, type IdSource } from './tokens.js';

type ItemRow = {
  id: string; run_id: string; record_id: string; base_revision: string; aln_start: number | null; aln_end: number | null;
  seq_start: number | null; seq_end: number | null; fingerprint: string; title: string; explanation: string; observation: string;
  limitations: string; action: string; proposal_json: string | null; status: string; uncertainty_json: string | null;
};
type RunRow = { id: string; provider: string; provider_kind: string; provider_version: string }
type DecisionRow = { id: string; review_id: string; decision: string; original_proposal_json: string | null; final_op_json: string | null; resulting_revision: string | null; reason: string | null; differs: number }

interface Resolved {
  stale: boolean;
  aln: { start: number; end: number } | null;
  seq: { start: number; end: number } | null;
  /** The proposal moved onto the current columns when the item was prepared for an earlier revision. */
  proposal: OperationInput | null;
};;

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_ITEMS_LISTED = 2000;

function fingerprint(text: string): string {
  return sha256(text).slice(0, 16);
}

/**
 * Optional assistance. Every provider (a deterministic check today, a model adapter later) goes through the same contract:
 * read-only snapshot in, validated findings out, and the person decides. Nothing here writes a sequence except an explicit decision.
 */
@Injectable()
export class ReviewService {
  private readonly registry = new Map<string, ReviewProvider>();
  /** Previews the person has seen; a write that needs a fresh preview is refused without one. */
  private readonly seen = new Set<string>();
  private readonly running = new Map<string, AbortController>();

  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(EditService) private readonly edits: EditService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(IDS) private readonly ids: IdSource,
    @Inject(BUILD) private readonly build: BuildInfo,
    @Inject(EVENTS) private readonly events: EventBus,
    @Optional() @Inject(PROVIDER_LIST) extra: ReviewProvider[] | null,
    @Optional() @Inject(REVIEW_TIMEOUT) private readonly timeoutMs: number | null,
  ) {
    this.registry.set(deterministicProvider.id, deterministicProvider);
    // Only a test build is ever given extra providers. A production build refuses them even if they were passed in.
    if (this.build.kind === 'test') for (const p of extra ?? []) this.registry.set(p.id, p);
  }

  providers(): ProviderInfo[] {
    return [...this.registry.values()].map((p) => ({
      id: p.id, label: p.kind === 'test-fixture' ? 'Test fixture (not a trained model)' : p.label, kind: p.kind, available: true, note: p.note,
    }));
  }

  /** Stop anything still running for a case. Late results are discarded. */
  cancel(caseId: string): void {
    this.running.get(caseId)?.abort();
  }

  // ------------------------------------------------------------------ running a check

  private snapshot(oc: OpenCase): ReviewSnapshot {
    const state = oc.history.state;
    const bm = oc.store.db.all<{ id: string; record_id: string; status: string; note: string }>('SELECT id,record_id,status,note FROM bookmark WHERE resolved=0');
    return {
      caseId: oc.caseId, revision: oc.history.head, alphabet: state.alphabet, aligned: state.aligned, width: state.width,
      records: state.records.map((r) => ({ id: r.id, header: r.header, row: r.row })),
      anchors: bm.map((b) => ({ id: b.id, recordId: b.record_id, status: b.status as 'ok' | 'content-changed' | 'unresolved', note: b.note })),
    };
  }

  async run(r: { caseId: string; revision: string; provider: string; checks: readonly string[] }): Promise<{ runId: string; items: number }> {
    const oc = this.cases.load(r.caseId);
    if (oc.history.head !== r.revision) {
      throw new AppFailure('STALE_REVISION', 'This case changed since the screen was last updated.', 'Review the current content, then run the check again.');
    }
    const provider = this.registry.get(r.provider);
    if (!provider) {
      throw new AppFailure('PROVIDER_FAILED', 'That checker is not available in this build. Editing is not affected.', 'Use the local checks, or continue without assistance.');
    }
    const checks = r.checks.filter((c): c is CheckName => (CHECK_NAMES as readonly string[]).includes(c));
    const snap = this.snapshot(oc);
    const controller = new AbortController();
    this.running.set(r.caseId, controller);
    const limit = this.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let raw: unknown;
    try {
      raw = await Promise.race([
        provider.run(snap, checks, controller.signal),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => { controller.abort(); reject(new Error('timeout')); }, limit);
          controller.signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
        }),
      ]);
    } catch (e) {
      const why = e instanceof Error && e.message === 'timeout' ? 'The check took too long and was stopped.' : e instanceof Error && e.message === 'cancelled' ? 'The check was cancelled.' : 'The check could not finish.';
      throw new AppFailure('PROVIDER_FAILED', `${why} Nothing was changed.`, 'You can keep editing, or run the check again.');
    } finally {
      if (timer) clearTimeout(timer);
      if (this.running.get(r.caseId) === controller) this.running.delete(r.caseId);
    }
    const parsed = providerOutputSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppFailure('PROVIDER_FAILED', 'The checker returned a result the program cannot accept. Nothing was changed.', 'Run the local checks instead, or continue without assistance.');
    }
    // The result belongs to the case and revision it was prepared for, wherever the person is now.
    const target = this.cases.load(r.caseId);
    const prepared = this.validated(snap, parsed.data.findings);
    const runId = `run-${this.ids.next()}`;
    const now = this.clock.now();
    target.store.db.tx(() => {
      target.store.db.run(
        'INSERT INTO review_run(id,provider,provider_kind,provider_version,schema_version,base_revision,checks_json,created_at) VALUES(?,?,?,?,?,?,?,?)',
        runId, provider.id, provider.kind, provider.version, FINDING_SCHEMA_VERSION, snap.revision, JSON.stringify(checks), now,
      );
      for (const p of prepared) {
        target.store.db.run(
          `INSERT INTO review_item(id,run_id,record_id,base_revision,aln_start,aln_end,seq_start,seq_end,fingerprint,title,explanation,observation,limitations,action,proposal_json,status,uncertainty_json,created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?)`,
          `ri-${this.ids.next()}`, runId, p.finding.recordId, snap.revision, p.aln?.start ?? null, p.aln?.end ?? null, p.seq?.start ?? null, p.seq?.end ?? null,
          p.fp, p.finding.title, p.finding.explanation, p.finding.observation, p.finding.limitations, p.finding.action.kind,
          p.finding.action.kind === 'propose' ? JSON.stringify(p.finding.action.operation) : null,
          p.finding.uncertainty ? JSON.stringify(p.finding.uncertainty) : null, now,
        );
      }
    });
    this.cases.touchIndex(target);
    this.events.emit({ channel: 'case.changed', payload: { caseId: r.caseId, revision: target.history.head } });
    return { runId, items: prepared.length };
  }

  /** Check every finding against the snapshot it claims to describe. One bad finding rejects the whole result. */
  private validated(snap: ReviewSnapshot, findings: readonly Finding[]) {
    const bad = (): never => {
      throw new AppFailure('PROVIDER_FAILED', 'The checker returned a result that does not match this case. Nothing was changed.', 'Run the local checks instead, or continue without assistance.');
    };
    const state = { alphabet: snap.alphabet, aligned: snap.aligned, width: snap.width, records: snap.records.map((x) => ({ id: x.id, header: x.header, row: x.row })) };
    return findings.map((f) => {
      const rec = snap.records.find((x) => x.id === f.recordId);
      if (!rec || f.end < f.start) return bad();
      let aln: { start: number; end: number } | null = null;
      let seq: { start: number; end: number } | null = null;
      let text: string;
      if (f.space === 'alignment') {
        if (f.end > rec.row.length) return bad();
        aln = { start: f.start, end: f.end };
        const idx = buildRowIndex(rec.row);
        seq = { start: idx.before[f.start] as number, end: idx.before[f.end] as number };
        text = ungap(rec.row.slice(f.start, f.end));
      } else {
        if (f.end > rec.header.length) return bad();
        text = rec.header.slice(f.start, f.end);
      }
      if (f.action.kind === 'propose') {
        const op = f.action.operation;
        if (op.recordId !== f.recordId) return bad();
        if (op.kind === 'overwrite' && (f.space !== 'alignment' || op.start < f.start || op.start + op.text.length > Math.max(f.end, f.start + 1))) return bad();
        if (op.kind === 'renameRecord' && f.space !== 'header') return bad();
        try {
          planOperation(state as never, op as Operation);
        } catch {
          return bad();
        }
      }
      return { finding: f, aln, seq, fp: fingerprint(`${f.space}|${f.recordId}|${text}`) };
    });
  }

  // ------------------------------------------------------------------ reading items

  private itemsOf(oc: OpenCase): ItemRow[] {
    return oc.store.db.all<ItemRow>('SELECT * FROM review_item ORDER BY created_at, rowid LIMIT ?', MAX_ITEMS_LISTED);
  }

  private decisionsOf(oc: OpenCase): Map<string, DecisionRow> {
    const rows = oc.store.db.all<DecisionRow>('SELECT * FROM decision ORDER BY created_at, rowid');
    const last = new Map<string, DecisionRow>();
    for (const d of rows) last.set(d.review_id, d);
    return last;
  }

  /** Where an item is now. Items prepared for an earlier revision are moved through the recorded edits only when that is certain. */
  private resolve(oc: OpenCase, it: ItemRow): Resolved {
    const head = oc.history.head;
    const proposal = it.proposal_json ? (JSON.parse(it.proposal_json) as OperationInput) : null;
    const fixed = (aln: Resolved['aln'], seq: Resolved['seq'], prop: OperationInput | null): Resolved => ({ stale: false, aln, seq, proposal: prop });
    const stale = (): Resolved => ({
      stale: true, aln: it.aln_start === null ? null : { start: it.aln_start, end: it.aln_end as number },
      seq: it.seq_start === null ? null : { start: it.seq_start, end: it.seq_end as number }, proposal,
    });
    const state = oc.history.state;
    const rec = state.records.find((r) => r.id === it.record_id);
    if (!rec) return stale();
    const header = it.aln_start === null;
    if (it.base_revision === head) {
      return header
        ? fixed(null, null, proposal)
        : fixed({ start: it.aln_start as number, end: it.aln_end as number }, { start: it.seq_start as number, end: it.seq_end as number }, proposal);
    }
    if (header) {
      // A label finding is still valid when the label is exactly what the finding described.
      const same = fingerprint(`header|${it.record_id}|${rec.header}`) === it.fingerprint;
      return same ? fixed(null, null, proposal) : stale();
    }
    const chain = oc.history.chain(head);
    const at = chain.findIndex((n) => n.id === it.base_revision);
    if (at < 0) return stale();
    const path: RevisionNode[] = chain.slice(0, at).reverse();
    const edits = path.flatMap((n) => n.seqEdits.filter((e) => e.recordId === it.record_id));
    const s0 = it.seq_start as number;
    const s1 = it.seq_end as number;
    let start = s0;
    let end = s1;
    if (edits.length > 0) {
      const a = mapSequencePosition(edits, s0);
      const b = s1 > s0 ? mapSequencePosition(edits, s1 - 1) : a;
      if (!a || !b || a.changed || b.changed) return stale();
      start = a.pos;
      end = s1 > s0 ? b.pos + 1 : a.pos;
    }
    const idx = this.cases.rowIndex(oc, rec.id, rec.row);
    if (end > idx.symbols || end - start !== s1 - s0) return stale();
    const cur = ungap(rec.row).slice(start, end);
    if (fingerprint(`alignment|${it.record_id}|${cur}`) !== it.fingerprint) return stale();
    if (end === start) return stale();
    const c0 = sequenceToColumn(rec.row, idx, start);
    const c1 = sequenceToColumn(rec.row, idx, end - 1) + 1;
    if (c0 < 0) return stale();
    let moved = proposal;
    if (proposal && proposal.kind === 'overwrite') {
      const rel = proposal.start - (it.aln_start as number);
      moved = { ...proposal, start: c0 + rel };
    }
    return fixed({ start: c0, end: c1 }, { start, end }, moved);
  }

  private view(oc: OpenCase, it: ItemRow, run: RunRow | undefined, dec: DecisionRow | undefined, all: Map<string, { aln: Resolved['aln']; rec: string; open: boolean; action: string }>): ReviewItemView {
    const res = this.resolve(oc, it);
    const headChain = new Set(oc.history.chain(oc.history.head).map((n) => n.id));
    let status = it.status as ReviewItemView['status'];
    if ((status === 'accepted' || status === 'modified') && dec?.resulting_revision && !headChain.has(dec.resulting_revision)) status = 'reversed';
    const open = status === 'pending' || status === 'deferred';
    const conflictWith: string[] = [];
    if (open && it.status === 'pending' && it.action === 'propose' && res.aln && !res.stale) {
      for (const [id, o] of all) {
        if (id === it.id || !o.open || o.rec !== it.record_id || !o.aln || o.action !== 'propose') continue;
        if (o.aln.start < res.aln.end && res.aln.start < o.aln.end) conflictWith.push(id);
      }
    }
    return {
      reviewId: it.id, runId: it.run_id, provider: run?.provider ?? 'unknown', providerKind: run?.provider_kind ?? 'unknown',
      providerVersion: run?.provider_version ?? '', recordId: it.record_id, header: this.cases.headerOf(oc, oc.history.state, it.record_id),
      alignment: res.aln ? { ...res.aln } : null, sequence: res.seq ? { ...res.seq } : null, baseRevision: it.base_revision,
      stale: open ? res.stale : false, status, title: it.title, explanation: it.explanation, observation: it.observation,
      limitations: it.limitations, action: it.action as ReviewItemView['action'], proposal: res.proposal, conflictWith,
      uncertainty: it.uncertainty_json ? (JSON.parse(it.uncertainty_json) as ReviewItemView['uncertainty']) : null,
      decision: dec ? {
        decision: dec.decision, reason: dec.reason, resultingRevision: dec.resulting_revision, differsFromProposal: dec.differs === 1,
        finalOperation: dec.final_op_json ? (JSON.parse(dec.final_op_json) as OperationInput) : null,
      } : null,
    };
  }

  list(caseId: string): ReviewItemView[] {
    const oc = this.cases.load(caseId);
    const items = this.itemsOf(oc);
    if (items.length === 0) return [];
    const runs = new Map(oc.store.db.all<RunRow>('SELECT id,provider,provider_kind,provider_version FROM review_run').map((r) => [r.id, r] as const));
    const decisions = this.decisionsOf(oc);
    const info = new Map<string, { aln: Resolved['aln']; rec: string; open: boolean; action: string }>();
    for (const it of items) {
      const r = this.resolve(oc, it);
      info.set(it.id, { aln: r.stale ? null : r.aln, rec: it.record_id, open: it.status === 'pending', action: it.action });
    }
    return items.map((it) => this.view(oc, it, runs.get(it.run_id), decisions.get(it.id), info));
  }

  /** Item counts used by the case list and the overview. */
  statusOf(oc: OpenCase): { id: string; status: ReviewItemView['status']; aln: { start: number; end: number } | null }[] {
    return this.list(oc.caseId).map((v) => ({ id: v.reviewId, status: v.status, aln: v.stale ? null : v.alignment }));
  }

  // ------------------------------------------------------------------ preview and decisions

  private itemOf(oc: OpenCase, reviewId: string): ItemRow {
    const it = oc.store.db.get<ItemRow>('SELECT * FROM review_item WHERE id=?', reviewId);
    if (!it) throw new AppFailure('NOT_FOUND', 'That review item does not exist in this case.');
    return it;
  }

  private operationFor(oc: OpenCase, it: ItemRow, res: Resolved, modified?: OperationInput): OperationInput {
    if (modified) return modified;
    if (it.action !== 'propose' || !res.proposal) {
      throw new AppFailure('BAD_REQUEST', 'This finding only points out something to look at. There is nothing to accept.', 'Use Mark resolved, or Decide later.');
    }
    return res.proposal;
  }

  private key(reviewId: string, head: string, op: OperationInput): string {
    return sha256(JSON.stringify([reviewId, head, op]));
  }

  preview(r: { caseId: string; reviewId: string; baseRevision: string; modified?: OperationInput | undefined }): PreviewResult {
    const oc = this.cases.load(r.caseId);
    if (oc.history.head !== r.baseRevision) {
      throw new AppFailure('STALE_REVISION', 'This case changed since the screen was last updated.', 'Reload the review list.');
    }
    const it = this.itemOf(oc, r.reviewId);
    if (it.status !== 'pending' && it.status !== 'deferred') throw new AppFailure('ALREADY_DECIDED', 'This item was already decided.', 'Open History to see what happened.');
    const res = this.resolve(oc, it);
    if (res.stale) {
      throw new AppFailure('REVIEW_STALE', 'The content this was prepared for has changed, so it cannot be applied.', 'Reject it or decide later, then run the check again.');
    }
    const op = this.operationFor(oc, it, res, r.modified);
    if (r.modified && (r.modified as { recordId?: string }).recordId !== it.record_id) {
      throw new AppFailure('BAD_REQUEST', 'A changed suggestion has to stay on the same record.');
    }
    const p = this.edits.preview(r.caseId, r.baseRevision, op);
    this.seen.add(this.key(r.reviewId, r.baseRevision, op));
    return p;
  }

  decide(r: {
    caseId: string; requestId: string; reviewId: string; baseRevision: string;
    decision: 'accept' | 'modify' | 'reject' | 'defer' | 'resolve'; modified?: OperationInput | undefined; reason?: string | undefined;
  }): ReviewDecisionResult {
    const oc = this.cases.load(r.caseId);
    const hash = sha256(JSON.stringify(['review.decide', r.caseId, r.reviewId, r.baseRevision, r.decision, r.modified ?? null, r.reason ?? null]));
    const prior = oc.store.request(r.requestId);
    if (prior) {
      if (prior.payloadHash !== hash) throw new AppFailure('REQUEST_REUSED', 'That request ID was already used for a different decision.');
      return prior.result as ReviewDecisionResult;
    }
    const it = this.itemOf(oc, r.reviewId);
    if (it.status !== 'pending' && it.status !== 'deferred') {
      throw new AppFailure('ALREADY_DECIDED', 'This item was already decided.', 'Open History to see what happened.');
    }
    const now = this.clock.now();
    const decisionId = `dc-${this.ids.next()}`;
    const original = it.proposal_json;
    const finish = (status: string, finalOp: OperationInput | null, revisionId: string | null, differs: boolean): void => {
      oc.store.db.run('UPDATE review_item SET status=? WHERE id=?', status, it.id);
      oc.store.db.run(
        'INSERT INTO decision(id,review_id,decision,original_proposal_json,final_op_json,resulting_revision,reason,differs,request_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
        decisionId, it.id, r.decision, original, finalOp ? JSON.stringify(finalOp) : null, revisionId, r.reason ?? null, differs ? 1 : 0, r.requestId, now,
      );
    };
    const snapshotResult = (commit: CommitResult | null): ReviewDecisionResult => {
      const items = this.list(r.caseId);
      const item = items.find((x) => x.reviewId === r.reviewId) as ReviewItemView;
      return { item, commit };
    };

    if (r.decision === 'reject' || r.decision === 'defer' || r.decision === 'resolve') {
      if (r.decision === 'resolve' && it.action === 'propose') {
        throw new AppFailure('BAD_REQUEST', 'A suggestion with a proposed change is accepted, modified, rejected or deferred.', 'Choose Reject to dismiss it.');
      }
      let out!: ReviewDecisionResult;
      oc.store.db.tx(() => {
        finish(r.decision === 'reject' ? 'rejected' : r.decision === 'defer' ? 'deferred' : 'resolved', null, null, false);
        out = snapshotResult(null);
        oc.store.logRequest(r.requestId, hash, out, now);
      });
      this.cases.touchIndex(oc);
      this.events.emit({ channel: 'case.changed', payload: { caseId: r.caseId, revision: oc.history.head } });
      return out;
    }

    // accept / modify write content
    if (oc.history.head !== r.baseRevision) {
      throw new AppFailure('STALE_REVISION', 'This case changed since the screen was last updated.', 'Reload the review list and look at the refreshed preview.');
    }
    if (r.decision === 'modify' && !r.modified) throw new AppFailure('BAD_REQUEST', 'Modify needs your changed version of the suggestion.');
    if (r.decision === 'accept' && r.modified) throw new AppFailure('BAD_REQUEST', 'Accept applies the suggestion as it is. Use Modify to change it.');
    const res = this.resolve(oc, it);
    if (res.stale) {
      throw new AppFailure('REVIEW_STALE', 'The content this was prepared for has changed, so it cannot be applied.', 'Reject it or decide later, then run the check again.');
    }
    const view = this.list(r.caseId).find((x) => x.reviewId === it.id);
    if (view && view.conflictWith.length > 0) {
      throw new AppFailure('REVIEW_CONFLICT', 'Another suggestion overlaps this one. Nothing is applied automatically.', 'Reject or defer one of them first.');
    }
    const op = this.operationFor(oc, it, res, r.modified);
    if (r.decision === 'modify' && (op as { recordId?: string }).recordId !== it.record_id) {
      throw new AppFailure('BAD_REQUEST', 'A changed suggestion has to stay on the same record.');
    }
    // A change that was prepared for an earlier revision, or edited by the person, is applied only after its preview was shown.
    const needsPreview = r.decision === 'modify' || it.base_revision !== oc.history.head;
    if (needsPreview && !this.seen.has(this.key(it.id, oc.history.head, op))) {
      throw new AppFailure('REVIEW_STALE', 'Look at the refreshed preview before applying this change.', 'Open the preview, then confirm.');
    }
    let plan;
    try {
      plan = planOperation(oc.history.state, op as Operation);
    } catch (e) {
      if (e instanceof DomainError) throw e;
      throw e;
    }
    const differs = r.decision === 'modify' && JSON.stringify(op) !== (original ?? '');
    let out!: ReviewDecisionResult;
    const commit = this.edits.commitPlan({
      caseId: r.caseId, baseRevision: r.baseRevision, plan, author: 'review', reason: r.reason, requestId: r.requestId, requestHash: hash,
      extra: (revisionId) => {
        finish(r.decision === 'accept' ? 'accepted' : 'modified', op, revisionId, differs);
      },
      // The stored replay result is filled in right after the transaction, once the item can be read in its final state.
      result: () => ({ pending: true }),
    });
    // The item view is read after the revision exists; it is stored for replays on the next call of the same request.
    out = snapshotResult(commit);
    oc.store.db.run('UPDATE request_log SET result_json=? WHERE request_id=?', JSON.stringify(out), r.requestId);
    this.seen.delete(this.key(it.id, r.baseRevision, op));
    return out;
  }
}
