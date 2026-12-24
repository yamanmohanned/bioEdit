import { useCallback, useEffect, useState } from 'react';
import type { AnalysisResult, AnalysisRunView, AppError } from '@seqstudio/contracts';
import { api, ApiError } from '../api';
import { displayName } from '../alias';
import { runJob } from '../store';
import type { Session } from '../store';

const TASK_NAMES: Record<string, string> = {
  composition: 'Composition', identity: 'Identity', columns: 'Conservation and consensus', tree: 'Distance tree', mltree: 'Maximum-likelihood tree',
  translate: 'Translation', codons: 'Codon usage', orfs: 'Open reading frames', pairwise: 'Pairwise alignment',
};
const taskName = (t: string): string => TASK_NAMES[t] ?? t;
const when = (iso: string): string => `${iso.slice(0, 19).replace('T', ' ')} UTC`;
const asError = (e: unknown): AppError => (e instanceof ApiError ? e.error : { code: 'INTERNAL', message: e instanceof Error ? e.message : 'The operation failed.' });

/**
 * The analyses that were run on this case, kept with it (Milestone 3, G2). Each says what was asked, which program ran, when, and whether
 * the rows it read are still as they were. Showing a run gives back the result that was shown then; running it again adds a new run beside
 * it. Nothing here edits the case.
 */
export function SavedRuns({ s, busy, setBusy, onResult, onError }: {
  s: Session; busy: boolean; setBusy: (b: boolean) => void; onResult: (r: AnalysisResult) => void; onError: (e: AppError | null) => void;
}) {
  const [runs, setRuns] = useState<AnalysisRunView[] | null>(null);
  const load = useCallback(async () => {
    try { setRuns(await api<AnalysisRunView[]>('analysis.runs', { caseId: s.caseId })); } catch (e) { onError(asError(e)); setRuns([]); }
  }, [s.caseId, onError]);
  // read again whenever the case moves to another revision (an edit, Undo or Redo changes which runs are current)
  useEffect(() => { void load(); }, [load, s.summary.revision]);

  const names = (ids: string[], missing: string): string => ids.map((id) => {
    const r = s.summary.records.find((x) => x.id === id);
    return r ? displayName(r.header) : missing;
  }).join(', ');

  const show = async (r: AnalysisRunView) => {
    onError(null);
    try { onResult(await api<AnalysisResult>('analysis.runResult', { caseId: s.caseId, runId: r.id })); } catch (e) { onError(asError(e)); }
  };
  const again = async (r: AnalysisRunView) => {
    setBusy(true); onError(null);
    try {
      onResult(await runJob('Analysing', (jobId) => api<AnalysisResult>('analysis.rerun', { caseId: s.caseId, runId: r.id, jobId })));
      await load();
    } catch (e) { onError(asError(e)); } finally { setBusy(false); }
  };

  if (runs === null) return <div className="sub" data-testid="runs-loading">Reading the saved runs…</div>;
  if (runs.length === 0) return <div className="notice" data-testid="runs-empty">No analysis has been run on this case yet. Each one you run is kept here with the case.</div>;
  return (
    <div className="stack" data-testid="runs-list">
      <p className="sub" style={{ margin: 0 }}>{runs.length} saved run{runs.length === 1 ? '' : 's'}, newest first. A run is stale when a row it read has changed since; it is never changed or removed, and running it again adds another.</p>
      {runs.map((r) => (
        <div key={r.id} className="notice" data-testid="run-row" data-run={r.id} data-state={r.state} data-task={r.task}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong data-testid="run-task">{taskName(r.task)}</strong>
            <span data-testid="run-state" className={r.state === 'stale' ? 'warn' : ''}>{r.state === 'stale' ? 'Stale' : 'Current'}</span>
          </div>
          <div className="sub" data-testid="run-meta">
            {when(r.createdAt)} · {r.algorithm} · {Object.entries(r.parameters).map(([k, v]) => `${k} ${String(v)}`).join(', ') || 'no parameters'} · {r.engine} {r.engineVersion} · {r.elapsedMs} ms
            {r.rerunOf ? ' · a repeat of an earlier run' : ''}
          </div>
          <div className="sub" data-testid="run-digests">Rows read {r.inputDigest.slice(0, 12)}… · result {r.resultDigest.slice(0, 12)}…{r.warnings.length > 0 ? ` · ${r.warnings.length} warning${r.warnings.length === 1 ? '' : 's'}` : ''}</div>
          {r.state === 'stale' && (
            <div className="sub" data-testid="run-why">
              {r.changedRecords.length > 0 && <div>Changed since: {names(r.changedRecords, 'a record')}.</div>}
              {r.removedRecords.length > 0 && <div>No longer in the case: {r.removedRecords.length} record{r.removedRecords.length === 1 ? '' : 's'}.</div>}
              {r.addedRecords.length > 0 && <div>Added since: {names(r.addedRecords, 'a record')}.</div>}
              {r.reordered && <div>The records are in another order.</div>}
            </div>
          )}
          {!r.resultKept && <div className="sub" data-testid="run-notkept">The result was larger than the limit for keeping a result ({Math.round(r.resultBytes / 1048576)} MiB) and was not kept; the digest above is of the result that was shown. Run it again to see it.</div>}
          <div className="row">
            <button type="button" disabled={busy || !r.resultKept} onClick={() => void show(r)} data-testid="run-show">Show result</button>
            <button type="button" disabled={busy} onClick={() => void again(r)} data-testid="run-again">Run again</button>
          </div>
        </div>
      ))}
    </div>
  );
}
