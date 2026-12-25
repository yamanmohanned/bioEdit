import { Inject, Injectable } from '@nestjs/common';
import type { PipelineStepView, PipelineView } from '@seqstudio/contracts';
import { isAmbiguousSymbol } from '@seqstudio/domain';
import { CaseManager } from './case-manager.service.js';
import { RunLog } from './run-log.service.js';
import { AppFailure } from './errors.js';
import { CLOCK, type Clock } from './tokens.js';

/** A case with more residues than this is not scanned for ambiguous symbols when the panel opens; the panel says so. */
const SCAN_LIMIT = 20_000_000;

const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

const STEPS: { id: PipelineStepView['id']; title: string; purpose: string; command: string | null; canDecide: boolean }[] = [
  { id: 'import', title: 'Import and verify', purpose: 'Read an existing file, check that the original is kept as it was, and see what the reader noted.', command: null, canDecide: false },
  { id: 'inspect', title: 'Inspect the evidence', purpose: 'Look at the sequence and, where there is any, the measured quality or the trace. Trimming is optional and is previewed first.', command: 'quality-trim', canDecide: true },
  { id: 'review', title: 'Review the issues', purpose: 'Check duplicate names, ambiguous symbols and places that need a decision. Nothing is changed unless a person accepts it.', command: 'run-checks', canDecide: true },
  { id: 'align', title: 'Align and compare', purpose: 'Work with comparable records in one alignment and look at the differences from a reference row.', command: 'analysis', canDecide: true },
  { id: 'analyse', title: 'Analyse', purpose: 'Run composition, identity, translation or the comparative analyses that were asked for. Each run is kept with the case.', command: 'analysis', canDecide: true },
  { id: 'report', title: 'Report and export', purpose: 'Write a report and export checked derivative files. The original is never changed.', command: 'report', canDecide: true },
  { id: 'resume', title: 'Resume later', purpose: 'The tabs and the place in each case are kept, and so are pending places and the saved runs.', command: null, canDecide: false },
];

/**
 * Where a case stands in the guided workflow (Milestone 3, G6). The facts of every step are read from the case when the panel is asked for;
 * nothing is stored but a person's decision (done or skipped) with the revision it was made at. No step runs by itself, and nothing here
 * changes a base. A step that is `done` because an outcome is recorded stops being done when that outcome stops being true (a stale run).
 */
@Injectable()
export class PipelineService {
  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(RunLog) private readonly runs: RunLog,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  status(caseId: string): PipelineView {
    const oc = this.cases.load(caseId);
    const head = oc.history.head;
    const headNumber = oc.store.numberOf(head);
    const state = this.cases.stateOf(oc, head);
    const summary = this.cases.summary(oc);
    const decided = new Map(oc.store.pipelineSteps().map((d) => [d.step, d]));
    const counts = oc.store.reviewCounts();
    const reviewRuns = oc.store.reviewRunCount();
    const runs = this.runs.list(caseId);
    // a stale run that was run again is still kept and still marked stale, but it no longer needs a look
    const stale = runs.filter((r) => r.state === 'stale' && !runs.some((x) => x.rerunOf === r.id));
    const exports = oc.store.exportLog();
    const atHead = exports.filter((e) => e.revisionId === head);
    const importIssues = oc.store.source().issues;

    // facts of step 3: names that repeat, and symbols that stand for more than one base
    const names = new Map<string, number>();
    for (const r of state.records) names.set(r.header, (names.get(r.header) ?? 0) + 1);
    const repeated = [...names.values()].filter((n) => n > 1);
    const residues = state.records.reduce((n, r) => n + r.row.length, 0);
    let ambiguous: number | null = null;
    if (residues <= SCAN_LIMIT) {
      ambiguous = 0;
      for (const r of state.records) for (let i = 0; i < r.row.length; i++) if (isAmbiguousSymbol(state.alphabet, r.row[i] as string)) ambiguous++;
    }

    const facts: Record<number, { facts: string[]; warnings: string[]; derived: PipelineStepView['state'] }> = {};
    // 1. import
    {
      const f = [`Read as ${summary.source.format} from ${summary.source.fileName}: ${plural(summary.records.length, 'record')}, ${summary.alphabet === 'unknown' ? 'alphabet not decided' : summary.alphabet.toUpperCase()}.`];
      const w: string[] = [];
      if (summary.source.verified) f.push('The original snapshot matches its fingerprint (SHA-256).');
      else w.push('The original snapshot could not be verified against its fingerprint.');
      const notes = importIssues.filter((i) => i.severity !== 'info');
      f.push(notes.length === 0 ? 'The reader noted nothing that needed a decision.' : `The reader noted ${plural(notes.length, 'thing')} (${plural(notes.filter((i) => i.severity === 'error').length, 'error')}, ${plural(notes.filter((i) => i.severity === 'warning').length, 'warning')}).`);
      if (summary.derivedFrom) f.push(`Made from ${summary.derivedFrom.parentAlias ?? 'another case'} (${summary.derivedFrom.kind}), a recorded fact.`);
      facts[1] = { facts: f, warnings: w, derived: summary.source.verified ? 'done' : 'attention' };
    }
    // 2. inspect
    {
      const q = summary.quality;
      const f: string[] = [];
      const w: string[] = [];
      if (q) {
        f.push(q.trace ? `Base calls and quality come from a ${q.trace.format.toUpperCase()} trace file (${q.fileName}); ${plural(q.readsInCase, 'read')} in this case.` : `Measured quality (${q.encoding === 'phred64' ? 'Phred+64' : 'Phred+33'}) comes from ${q.fileName}; ${plural(q.readsInCase, 'read')} in this case of ${plural(q.readsInFile, 'read')} in the file.`);
        f.push('A base that an edit changed or added has no measured quality, and is shown as unknown, never filled in.');
      } else {
        f.push('Measured quality: none. Trace: none.');
        w.push('This case holds no measured quality and no trace, so the quality of the bases cannot be judged here. It is not guessed.');
      }
      facts[2] = { facts: f, warnings: w, derived: 'open' };
    }
    // 3. review
    {
      const f: string[] = [];
      const w: string[] = [];
      f.push(repeated.length === 0 ? 'No record name appears twice.' : `${plural(repeated.length, 'record name')} ${repeated.length === 1 ? 'appears' : 'appear'} more than once (${plural(repeated.reduce((a, b) => a + b, 0), 'record')}).`);
      if (repeated.length > 0) w.push('Duplicate names make a record hard to point at. They are reported, never renamed for you.');
      f.push(ambiguous === null ? `Ambiguous symbols were not counted: the case has more than ${SCAN_LIMIT.toLocaleString('en-US')} residues.` : `${plural(ambiguous, 'symbol')} ${ambiguous === 1 ? 'stands' : 'stand'} for more than one base or residue (counted in the head revision).`);
      f.push(reviewRuns === 0 ? 'No check has been run on this case.' : `${plural(reviewRuns, 'check')} run; ${plural(counts.pending, 'place')} pending and ${counts.deferred} decided later.`);
      if (counts.pending + counts.deferred > 0) w.push(`${plural(counts.pending + counts.deferred, 'place')} still need a decision.`);
      facts[3] = { facts: f, warnings: w, derived: reviewRuns > 0 && counts.pending + counts.deferred === 0 ? 'done' : counts.pending + counts.deferred > 0 ? 'attention' : 'open' };
    }
    // 4. align
    {
      const refId = summary.view?.referenceId ?? null;
      const refIndex = refId ? summary.records.findIndex((r) => r.id === refId) : -1;
      const f = [summary.aligned ? `The case is one alignment of ${plural(summary.records.length, 'record')} and ${plural(summary.width, 'column')}.` : `The case is not aligned: ${plural(summary.records.length, 'record')} of their own lengths.`];
      f.push(refIndex >= 0 ? `Differences are shown against record ${refIndex + 1}.` : 'No reference row is chosen.');
      facts[4] = { facts: f, warnings: [], derived: summary.aligned ? 'done' : 'open' };
    }
    // 5. analyse
    {
      const byTask = new Map<string, number>();
      for (const r of runs) byTask.set(r.task, (byTask.get(r.task) ?? 0) + 1);
      const f = runs.length === 0 ? ['No analysis has been run on this case.'] : [`${plural(runs.length, 'run')} kept: ${[...byTask].map(([t, n]) => `${t} ×${n}`).join(', ')}.`];
      const w = stale.length > 0 ? [`${plural(stale.length, 'run')} read rows that have changed since and ${stale.length === 1 ? 'has' : 'have'} not been run again; stale runs are marked and never replaced.`] : [];
      facts[5] = { facts: f, warnings: w, derived: runs.length === 0 ? 'open' : stale.length > 0 ? 'attention' : 'done' };
    }
    // 6. report and export
    {
      const f = exports.length === 0 ? ['No file has been written from this case.'] : [`${plural(exports.length, 'file')} written: ${[...new Set(exports.map((e) => e.kind))].join(', ')}.`];
      const w: string[] = [];
      if (exports.length > 0 && atHead.length === 0) w.push('Every file was written for an earlier revision; the case has changed since.');
      if (atHead.length > 0) f.push(`${plural(atHead.length, 'file')} written for the revision that is open (${atHead.map((e) => e.kind).join(', ')}).`);
      facts[6] = { facts: f, warnings: w, derived: atHead.length > 0 ? 'done' : exports.length > 0 ? 'attention' : 'open' };
    }
    // 7. resume
    {
      const v = summary.view;
      const place = v && v.recordId && v.column !== null ? summary.records.findIndex((r) => r.id === v.recordId) : -1;
      const f = place >= 0 && v?.column != null ? [`Your place is kept: record ${place + 1}, column ${v.column + 1}.`] : ['No place has been kept yet; it is kept when you select something.'];
      f.push(`${plural(counts.pending + counts.deferred, 'pending place')} and ${plural(runs.length, 'saved run')} are kept with the case.`);
      facts[7] = { facts: f, warnings: [], derived: place >= 0 ? 'done' : 'open' };
    }

    const steps: PipelineStepView[] = STEPS.map((def, i) => {
      const n = i + 1;
      const f = facts[n] as (typeof facts)[number];
      const d = decided.get(n);
      const decision: PipelineStepView['decision'] = d
        ? { state: d.state, revision: d.revisionId, revisionNumber: oc.store.numberOf(d.revisionId), note: d.note, at: d.decidedAt, current: d.revisionId === head }
        : null;
      let stateOf: PipelineStepView['state'] = f.derived;
      if (def.canDecide && decision) stateOf = decision.current ? decision.state : 'changed';
      return {
        step: n, id: def.id, title: def.title, purpose: def.purpose, state: stateOf, facts: f.facts, warnings: f.warnings,
        command: n === 2 && !summary.quality ? null : def.command, decision, canDecide: def.canDecide,
      };
    });
    return { caseId, revision: head, revisionNumber: headNumber, steps };
  }

  /** Keep a decision about a step, or take it back (`open`). The decision is made for the revision that is open. */
  set(caseId: string, step: number, decision: 'done' | 'skipped' | 'open', note: string): PipelineView {
    const oc = this.cases.load(caseId);
    const def = STEPS[step - 1];
    if (!def) throw new AppFailure('BAD_REQUEST', 'There is no such step.');
    if (!def.canDecide) throw new AppFailure('BAD_REQUEST', `“${def.title}” is only what is recorded; it cannot be marked.`, 'Its state follows the case.');
    if (decision === 'open') oc.store.clearPipelineStep(step);
    else oc.store.setPipelineStep(step, decision, oc.history.head, note.trim(), this.clock.now());
    return this.status(caseId);
  }
}
