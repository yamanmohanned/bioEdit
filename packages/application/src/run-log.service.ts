import { Inject, Injectable } from '@nestjs/common';
import type { StoredRun } from '@seqstudio/adapters';
import type { AnalysisResult, AnalysisRunView } from '@seqstudio/contracts';
import type { SeqRecord } from '@seqstudio/domain';
import { AppFailure } from './errors.js';
import { CaseManager } from './case-manager.service.js';
import { RESULT_KEEP_LIMIT, compareInputs, recordDigest, resultDigest } from './analysis-runs.js';
import { BUILD, CLOCK, IDS, type BuildInfo, type Clock, type IdSource } from './tokens.js';

/** What was asked, as it is stored: the channel that answers it and the request without the case, the revision and the job. */
export interface StoredRequest {
  channel: 'analysis.run' | 'analysis.mlTree';
  request: Record<string, unknown>;
}

/** The records a request names, in order, or null when it names none and so reads every record of the case. */
function namedRecords(request: Record<string, unknown>): string[] | null {
  const many = request['recordIds'];
  if (Array.isArray(many)) return many as string[];
  const one = request['recordId'];
  if (typeof one === 'string') return [one];
  const a = request['aRecordId'], b = request['bRecordId'];
  if (typeof a === 'string' && typeof b === 'string') return [a, b];
  return null;
}

/**
 * The analysis runs kept with a case (Milestone 3, G2). A run is added when an analysis finishes and is never changed or replaced; running
 * the same request again adds another. Whether a run is current is decided when the list is read, from the rows the run read and the rows
 * at the head of the case now, so nothing has to be updated when the case is edited, and Undo and Redo need no step of their own.
 */
@Injectable()
export class RunLog {
  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(IDS) private readonly ids: IdSource,
    @Inject(BUILD) private readonly build: BuildInfo,
  ) {}

  /**
   * Keeps a finished run. If it cannot be kept the result is returned anyway with a warning that says so: an analysis is never lost
   * because its record could not be written.
   */
  keep(args: { caseId: string; asked: StoredRequest; inputs: readonly SeqRecord[]; result: AnalysisResult; engine?: { name: string; version: string }; rerunOf: string | null }): AnalysisResult {
    const { result } = args;
    try {
      const oc = this.cases.load(args.caseId);
      const id = this.ids.next();
      const kept: AnalysisResult = { ...result, runId: id };
      const json = JSON.stringify(kept);
      const bytes = Buffer.byteLength(json);
      const engine = args.engine ?? { name: 'Sequence Studio (built-in code)', version: this.build.version };
      oc.store.addRun({
        id, task: result.task, revisionId: result.revision, requestJson: JSON.stringify(args.asked), inputDigest: result.inputDigest,
        inputs: args.inputs.map((r) => ({ id: r.id, digest: recordDigest(r) })), algorithm: result.algorithm,
        engine: engine.name, engineVersion: engine.version, programVersion: this.build.version,
        parametersJson: JSON.stringify(result.parameters), warnings: result.warnings, elapsedMs: result.elapsedMs,
        resultDigest: resultDigest(result), resultJson: bytes <= RESULT_KEEP_LIMIT ? json : null, resultKept: bytes <= RESULT_KEEP_LIMIT, resultBytes: bytes,
        rerunOf: args.rerunOf, createdAt: this.clock.now(),
      });
      return kept;
    } catch {
      return { ...result, warnings: [...result.warnings, 'This result could not be kept with the case. It is shown here, and running it again gives it again.'] };
    }
  }

  private view(r: StoredRun, headRecords: readonly SeqRecord[]): AnalysisRunView {
    const asked = JSON.parse(r.requestJson) as StoredRequest;
    const ids = namedRecords(asked.request);
    const byId = new Map(headRecords.map((x) => [x.id, x] as const));
    // The records the same request reads now: the named ones that are still there, or every record when it named none.
    const now = (ids === null ? headRecords : ids.map((i) => byId.get(i)).filter((x): x is SeqRecord => x !== undefined)).map((x) => ({ id: x.id, digest: recordDigest(x) }));
    const c = compareInputs(r.inputs, now);
    return {
      id: r.id, task: r.task, algorithm: r.algorithm, parameters: JSON.parse(r.parametersJson) as AnalysisRunView['parameters'], revision: r.revisionId,
      inputDigest: r.inputDigest, resultDigest: r.resultDigest, engine: r.engine, engineVersion: r.engineVersion, programVersion: r.programVersion,
      warnings: r.warnings, elapsedMs: r.elapsedMs, createdAt: r.createdAt, resultKept: r.resultKept, resultBytes: r.resultBytes, rerunOf: r.rerunOf,
      state: c.stale ? 'stale' : 'current', changedRecords: c.changed, removedRecords: c.removed, addedRecords: c.added, reordered: c.reordered,
    };
  }

  /** The runs kept with a case, the latest first, each saying whether the rows it read are still as they were at the head of the case. */
  list(caseId: string): AnalysisRunView[] {
    const oc = this.cases.load(caseId);
    const head = this.cases.stateOf(oc, oc.history.head).records;
    return oc.store.listRuns().map((r) => this.view(r, head));
  }

  /** The result of a kept run, as it was shown. */
  result(caseId: string, runId: string): AnalysisResult {
    const r = this.cases.load(caseId).store.getRun(runId);
    if (!r) throw new AppFailure('NOT_FOUND', 'That run is not kept with this case.');
    if (r.resultJson === null) throw new AppFailure('TOO_LARGE', `The result of this run was larger than the limit for keeping a result (${Math.round(RESULT_KEEP_LIMIT / 1048576)} MiB) and was not kept.`, 'Run it again to see it.');
    return JSON.parse(r.resultJson) as AnalysisResult;
  }

  /** The request of a kept run. */
  asked(caseId: string, runId: string): StoredRequest {
    const r = this.cases.load(caseId).store.getRun(runId);
    if (!r) throw new AppFailure('NOT_FOUND', 'That run is not kept with this case.');
    return JSON.parse(r.requestJson) as StoredRequest;
  }
}
