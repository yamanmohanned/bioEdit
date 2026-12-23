import { Inject, Injectable } from '@nestjs/common';
import { AbifError, ScfError, SourceMismatchError, SourceMissingError, SourceStore, parseAbif, parseScf, type QualityOrigin } from '@seqstudio/adapters';
import { NO_SOURCE, baseChanges, followBases, ungap, type BaseEditStep } from '@seqstudio/domain';
import type { TraceCaseCalls, TraceCaseChange, TraceCaseSamples } from '@seqstudio/contracts';
import { AppFailure } from './errors.js';
import { CaseManager, type OpenCase } from './case-manager.service.js';

/** More changes than this are counted but not listed (a read edited that heavily is better read as text). */
const MAX_CHANGES = 2000;

interface KeptTrace {
  format: 'abif' | 'scf';
  sampleCount: number;
  channelKind: 'analysed' | 'raw' | null;
  channels: { base: string; samples: number[] }[];
  bases: string;
  peaks: number[];
}

/**
 * The trace kept with a case that was made from the base calls of a trace file. The case's text is edited like any other (every edit is
 * a revision with its own author, time and reason); this service only reads: it draws the kept copy of the trace under the text of a
 * revision and says, base by base, which call the base caller made and what has become of it. Nothing is written, and the copy of the
 * trace is checked against its digest every time it is read.
 */
@Injectable()
export class TraceCaseService {
  private last: { digest: string; trace: KeptTrace } | null = null;

  constructor(@Inject(CaseManager) private readonly cases: CaseManager) {}

  private originOf(oc: OpenCase): QualityOrigin & { trace: NonNullable<QualityOrigin['trace']> } {
    const q = oc.quality;
    if (!q || !q.trace) throw new AppFailure('NOT_FOUND', 'This case was not made from a trace file, so it has no trace to show.', 'Open the base calls of an AB1 or SCF file as a case first.');
    return q as QualityOrigin & { trace: NonNullable<QualityOrigin['trace']> };
  }

  private kept(caseId: string, oc: OpenCase): KeptTrace {
    const o = this.originOf(oc);
    if (this.last?.digest === o.digest) return this.last.trace;
    let bytes: Buffer;
    try {
      bytes = new SourceStore(this.cases.paths.caseDir(caseId)).read(o.digest);
    } catch (e) {
      if (e instanceof SourceMissingError) throw new AppFailure('STORAGE_FAILED', 'The copy of the trace file kept with this case is missing, so the trace cannot be shown.', 'The text of the case is not affected. The original file is not touched.');
      if (e instanceof SourceMismatchError) throw new AppFailure('STORAGE_FAILED', 'The copy of the trace file kept with this case no longer matches its digest, so the trace is not shown.', 'The text of the case is not affected. The original file is not touched.');
      throw e;
    }
    let trace: KeptTrace;
    try {
      if (o.trace.format === 'abif') {
        const c = parseAbif(bytes);
        trace = { format: 'abif', sampleCount: c.sampleCount, channelKind: c.channelKind, channels: c.channels.map((x) => ({ base: x.base, samples: x.samples })), bases: c.bases, peaks: c.peakPositions ?? [] };
      } else {
        const c = parseScf(bytes);
        trace = { format: 'scf', sampleCount: c.sampleCount, channelKind: null, channels: c.channels.map((x) => ({ base: x.base, samples: x.samples })), bases: c.bases, peaks: c.peakPositions };
      }
    } catch (e) {
      if (e instanceof AbifError || e instanceof ScfError) throw new AppFailure('STORAGE_FAILED', `The copy of the trace file kept with this case cannot be read: ${e.message}`, 'The text of the case is not affected.');
      throw e;
    }
    this.last = { digest: o.digest, trace };
    return trace;
  }

  samples(caseId: string): TraceCaseSamples {
    const oc = this.cases.load(caseId);
    const o = this.originOf(oc);
    const t = this.kept(caseId, oc);
    return { caseId, fileName: o.fileName, digest: o.digest, format: t.format, sampleCount: t.sampleCount, channelKind: t.channelKind, channels: t.channels };
  }

  calls(caseId: string, revision: string, recordId: string): TraceCaseCalls {
    const oc = this.cases.load(caseId);
    const o = this.originOf(oc);
    const rev = revision === 'head' ? oc.history.head : revision;
    const state = this.cases.stateOf(oc, rev);
    const rec = state.records.find((r) => r.id === recordId);
    const first = oc.rootState.records.find((r) => r.id === recordId);
    if (!rec || !first) throw new AppFailure('UNKNOWN_RECORD', 'That record does not exist.');
    const t = this.kept(caseId, oc);
    const rootText = ungap(first.row);
    // the first revision holds the calls of the file (a "-" call is written as N): anything else means the copy is not this case's trace
    if (rootText !== t.bases.replace(/-/g, 'N') || t.peaks.length !== rootText.length) {
      throw new AppFailure('STORAGE_FAILED', 'The trace kept with this case does not hold the base calls this case started from, so the trace is not shown.', 'The text of the case is not affected.');
    }
    const chain = oc.history.chain(rev);
    const steps: BaseEditStep[] = chain.map((n, k) => ({ step: k, edits: n.seqEdits.filter((e) => e.recordId === recordId) }));
    const text = ungap(rec.row);
    const prov = followBases(rootText.length, steps);
    const changes = baseChanges(text, rootText, prov);
    const quality = this.cases.qualityOf(oc, rev, recordId);
    if (!quality) throw new AppFailure('STORAGE_FAILED', 'This case holds no quality for that record.', 'Restore the case from a backup.');

    const n = text.length;
    const peaks = new Array<number>(n);
    let status = '', calls = '';
    for (let i = 0; i < n; i++) {
      const src = prov.sources[i] as number;
      peaks[i] = src === NO_SOURCE ? -1 : (t.peaks[src] as number);
    }
    const changedAt = new Set<number>(), insertedAt = new Set<number>();
    for (const c of changes) { if (c.kind === 'changed') changedAt.add(c.position); else if (c.kind === 'inserted') insertedAt.add(c.position); }
    for (let i = 0; i < n; i++) {
      if (insertedAt.has(i)) { status += 'i'; calls += '-'; }
      else if (changedAt.has(i)) { status += 'c'; calls += rootText[prov.sources[i] as number] as string; }
      else { status += 'u'; calls += text[i] as string; }
    }
    const counts = {
      unchanged: n - changedAt.size - insertedAt.size, changed: changedAt.size, inserted: insertedAt.size,
      deleted: changes.filter((c) => c.kind === 'deleted').length, callsInFile: rootText.length,
    };
    const shown: TraceCaseChange[] = changes.slice(0, MAX_CHANGES).map((c) => {
      const node = chain[c.step];
      if (!node) throw new AppFailure('STORAGE_FAILED', 'A change points at a revision that is not on the path of this case.', 'Restore the case from a backup.');
      return {
        kind: c.kind, position: c.position + 1, call: c.source === null ? null : c.source + 1, was: c.was, now: c.now,
        revisionNumber: c.step, revisionId: node.id, summary: node.summary, at: node.createdAt, author: node.author, reason: node.reason ?? null,
      };
    });
    return {
      caseId, revision: rev, recordId, length: n, bases: text, peaks, status, calls, quality: quality.track.map((q) => (q === null ? -1 : q)),
      gone: changes.filter((c) => c.kind === 'deleted').slice(0, MAX_CHANGES).map((c) => ({ call: (c.source as number) + 1, base: c.was as string, peak: t.peaks[c.source as number] as number })),
      counts, changes: shown, changesShown: shown.length,
      origin: { fileName: o.fileName, digest: o.digest, format: o.trace.format, version: o.trace.version, sampleCount: o.trace.sampleCount, path: o.path },
    };
  }
}
