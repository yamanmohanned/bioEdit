/**
 * Changes to a case that are decided by the quality the instrument measured for each base (Milestone 3, B3).
 *
 * The person sends settings, never positions: the program works out here, from the measured quality of the revision the preview is
 * made on, which bases go and which reads go, and hands the domain an ordinary operation (`trimRecords`, `removeRecords`) with a
 * plain statement of the reason, which becomes part of the revision's summary. The same revision then does the same on Undo, Redo, a
 * restart, a restore and a backup, because it is an ordinary change.
 *
 * What is done with a base whose quality is not known (an edit changed or added it):
 *  - Quality is never estimated, copied from a neighbour or assumed to be good or bad.
 *  - A read is judged by quality only when every one of its bases has a measured value. A read with any other base is not judged:
 *    it is left as it is, counted, and named in the report. (The rules on length and on N do not look at quality and apply to every read.)
 * The trimming rules themselves are those of the FASTQ trimming tool (`trimReads`, equal to cutadapt in EV-U66), run on each judged read.
 */
import { TrimSettingsError, trimReads, type TrimParams } from '@seqstudio/adapters';
import { DomainError, type Operation, type RecordCut } from '@seqstudio/domain';
import type { OperationInput, QualityOpReport } from '@seqstudio/contracts';
import { AppFailure } from './errors.js';
import type { CaseManager, OpenCase } from './case-manager.service.js';

export type QualityTrimInput = Extract<OperationInput, { kind: 'qualityTrim' }>;
export type QualityRemoveInput = Extract<OperationInput, { kind: 'qualityRemove' }>;

const EXAMPLES = 8;
const NAMED = 5;

const firstWord = (header: string): string => (header.split(/\s+/)[0] ?? '').slice(0, 60) || '(no name)';

function emptyReport(kind: QualityOpReport['kind'], reads: number): QualityOpReport {
  return { kind, reads, judged: 0, notJudged: 0, affected: 0, basesCut5: 0, basesCut3: 0, basesCutWindow: 0, wouldBeEmpty: 0, failMean: 0, failLength: 0, failN: 0, examples: [] };
}

const plural = (n: number, word: string): string => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

function requireQuality(oc: OpenCase): void {
  if (!oc.quality) throw new AppFailure('UNSUPPORTED', 'This case holds no measured quality, so there is nothing to judge the reads by.', 'Only a case opened from a FASTQ file holds quality values.');
}

/** Cut the low-quality ends (and a low-quality stretch) off the reads whose every base has a measured quality. */
export function resolveQualityTrim(cases: CaseManager, oc: OpenCase, p: QualityTrimInput): { op: Operation; report: QualityOpReport } {
  requireQuality(oc);
  if (p.cut5 === 0 && p.cut3 === 0 && p.window === null) throw new AppFailure('BAD_REQUEST', 'Choose at least one rule: a cut-off for the start, a cut-off for the end, or a low-quality stretch.');
  // The rules and the limits of the viewer's trimming tool; nothing is dropped for length or N here (a record stays in the case).
  const params: TrimParams = { cut5: p.cut5, cut3: p.cut3, window: p.window, minLength: 1, maxN: null };
  const cuts: RecordCut[] = [];
  const emptied: string[] = [];
  const unjudged: string[] = [];
  let total = 0;
  const report = emptyReport('trim', 0);
  try {
    for (const r of cases.eachQuality(oc, oc.history.head)) {
      total++;
      if (r.track.some((q) => q === null)) {
        report.notJudged++;
        if (unjudged.length < NAMED) unjudged.push(firstWord(r.header));
        continue;
      }
      report.judged++;
      const n = r.sequence.length;
      const out = trimReads([{ id: '', description: '', sequence: r.sequence, quality: r.track as number[] }], params);
      const t = out.reads[0] as { start: number; end: number; kept: boolean };
      if (!t.kept) {
        report.wouldBeEmpty++;
        if (emptied.length < NAMED) emptied.push(firstWord(r.header));
        continue;
      }
      if (t.start === 0 && t.end === n) continue;
      const s = out.summary;
      report.basesCut5 += s.basesCut5;
      report.basesCut3 += s.basesCut3;
      report.basesCutWindow += s.basesCutWindow;
      cuts.push({ recordId: r.id, keepStart: t.start, keepEnd: t.end });
      if (report.examples.length < EXAMPLES) {
        const parts = [s.basesCut5 > 0 ? `${plural(s.basesCut5, 'base')} cut at the start` : '', s.basesCut3 + s.basesCutWindow > 0 ? `${plural(s.basesCut3 + s.basesCutWindow, 'base')} cut at the end` : ''].filter(Boolean);
        report.examples.push({ name: firstWord(r.header), length: n, after: t.end - t.start, note: parts.join(', ') });
      }
    }
  } catch (e) {
    if (e instanceof TrimSettingsError) throw new AppFailure('BAD_REQUEST', e.message);
    throw e;
  }
  report.reads = total;
  report.affected = cuts.length;
  const rules = [
    p.cut5 > 0 ? `start below Q${p.cut5}` : '',
    p.cut3 > 0 ? `end below Q${p.cut3}` : '',
    p.window ? `first stretch of ${plural(p.window.size, 'base')} with a mean below Q${p.window.minMean}` : '',
  ].filter(Boolean).join(', ');
  if (cuts.length === 0) {
    throw new DomainError(
      'NOOP',
      `No read is changed by these settings: ${plural(report.judged, 'read')} judged, ${report.notJudged.toLocaleString('en-US')} not judged (a base without measured quality)${report.wouldBeEmpty > 0 ? `, ${plural(report.wouldBeEmpty, 'read')} left alone because nothing would remain` : ''}.`,
    );
  }
  const because = `by quality (${rules})${report.notJudged > 0 ? `; ${plural(report.notJudged, 'read')} not judged, a base without measured quality` : ''}${report.wouldBeEmpty > 0 ? `; ${plural(report.wouldBeEmpty, 'read')} left alone, nothing would remain` : ''}`;
  return { op: { kind: 'trimRecords', cuts, because }, report };
}

/** Remove the reads that fail a rule on their measured mean quality, their length or their number of N. */
export function resolveQualityRemove(cases: CaseManager, oc: OpenCase, p: QualityRemoveInput): { op: Operation; report: QualityOpReport } {
  if (p.belowMean === null && p.shorterThan === null && p.moreN === null) throw new AppFailure('BAD_REQUEST', 'Choose at least one rule: a mean quality, a length, or a number of N.');
  if (p.belowMean !== null) requireQuality(oc);
  const ids: string[] = [];
  const report = emptyReport('remove', 0);
  let total = 0;
  const visit = (id: string, header: string, sequence: string, track: (number | null)[] | null): void => {
    total++;
    let failMean = false;
    let note = '';
    if (p.belowMean !== null && track) {
      if (track.some((q) => q === null) || track.length === 0) report.notJudged++;
      else {
        report.judged++;
        let sum = 0;
        for (const q of track as number[]) sum += q;
        const mean = sum / track.length;
        if (mean < p.belowMean) { failMean = true; note = `mean quality ${mean.toFixed(1)}`; }
      }
    }
    const failLength = p.shorterThan !== null && sequence.length < p.shorterThan;
    if (failLength && note === '') note = `${plural(sequence.length, 'base')}`;
    let failN = false;
    if (p.moreN !== null) {
      let n = 0;
      for (let i = 0; i < sequence.length; i++) { const c = sequence.charCodeAt(i); if (c === 78 || c === 110) n++; }
      failN = n > p.moreN;
      if (failN && note === '') note = `${plural(n, 'N')}`;
    }
    if (failMean) report.failMean++;
    if (failLength) report.failLength++;
    if (failN) report.failN++;
    if (failMean || failLength || failN) {
      ids.push(id);
      if (report.examples.length < EXAMPLES) report.examples.push({ name: firstWord(header), length: sequence.length, after: null, note });
    }
  };
  if (p.belowMean !== null) {
    for (const r of cases.eachQuality(oc, oc.history.head)) visit(r.id, r.header, r.sequence, r.track);
  } else {
    // Length and N do not need quality, so a case without quality can be filtered by them.
    for (const r of oc.history.state.records) visit(r.id, r.header, r.row.replace(/-/g, ''), null);
  }
  report.reads = total;
  report.affected = ids.length;
  if (ids.length === 0) {
    throw new DomainError('NOOP', `No read fails these rules: ${plural(total, 'read')} looked at${report.notJudged > 0 ? `, ${plural(report.notJudged, 'read')} not judged by quality (a base without measured quality)` : ''}.`);
  }
  const rules = [
    p.belowMean !== null ? `mean quality below Q${p.belowMean}` : '',
    p.shorterThan !== null ? `shorter than ${plural(p.shorterThan, 'base')}` : '',
    p.moreN !== null ? `more than ${plural(p.moreN, 'N')}` : '',
  ].filter(Boolean).join(', ');
  const because = `${rules}${report.notJudged > 0 ? `; ${plural(report.notJudged, 'read')} not judged by quality, a base without measured quality` : ''}`;
  return { op: { kind: 'removeRecords', recordIds: ids, because }, report };
}
