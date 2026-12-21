import { useEffect, useMemo, useState } from 'react';
import type { AppError, BlastHitRow, BlastResult, BlastStatus, FileGrant, PickOpenResult, PickSaveResult, BlastSaveResult } from '@seqstudio/contracts';
import { api, ApiError } from '../api';
import { runJob, gotoRange, selectionRows } from '../store';
import type { Session } from '../store';
import { JobStrip } from './Shell';

type Program = 'blastn' | 'blastp' | 'blastx' | 'tblastn';
type SubjectKind = 'records' | 'fasta' | 'database';
const ROW_LIMIT = 500;

const asError = (e: unknown): AppError =>
  e instanceof ApiError && e.error.code === 'CANCELLED' ? { code: 'CANCELLED', message: 'Stopped. Nothing was changed and no file was written.' }
    : e instanceof ApiError ? e.error : { code: 'INTERNAL', message: e instanceof Error ? e.message : String(e) };

const fmtE = (v: number): string => (v === 0 ? '0' : v < 0.001 ? v.toExponential(1) : v.toPrecision(2));

/** Programs that can run for a case: the query alphabet decides, and the subject must then match the program (the service checks both). */
function programsFor(alphabet: Session['summary']['alphabet']): Program[] {
  if (alphabet === 'protein') return ['blastp', 'tblastn'];
  if (alphabet === 'dna' || alphabet === 'rna') return ['blastn', 'blastx'];
  return ['blastn', 'blastp', 'blastx', 'tblastn'];
}

/**
 * Local BLAST+ search of the records of the open case. The search runs on this computer with the BLAST+ programs the user installed;
 * no sequence leaves it. Hits name their positions in the residues WITHOUT gaps and, when the case is an alignment, the alignment
 * columns that hold them; "Go to this hit" selects those columns in the grid. The case is not changed.
 */
export function BlastTab({ s, onClose }: { s: Session; onClose: () => void }) {
  const recs = s.summary.records;
  const [status, setStatus] = useState<BlastStatus | null>(null);
  const programs = useMemo(() => programsFor(s.summary.alphabet), [s.summary.alphabet]);
  const [program, setProgram] = useState<Program>(programs[0] as Program);
  const [task, setTask] = useState<'megablast' | 'blastn' | 'dc-megablast' | 'blastn-short'>('megablast');
  const [evalue, setEvalue] = useState(10);
  const [maxTargets, setMaxTargets] = useState(100);
  const [wordSize, setWordSize] = useState<number | ''>('');
  const [filter, setFilter] = useState(true);
  const [strand, setStrand] = useState<'both' | 'plus' | 'minus'>('both');
  const [geneticCode, setGeneticCode] = useState(1);
  const [queryScope, setQueryScope] = useState<'selected' | 'all'>(selectionRows(s) ? 'selected' : 'all');
  const [kind, setKind] = useState<SubjectKind>('fasta');
  const [grant, setGrant] = useState<FileGrant | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const [result, setResult] = useState<BlastResult | null>(null);
  const [pick, setPick] = useState<number | null>(null);
  const [saved, setSaved] = useState<BlastSaveResult | null>(null);

  useEffect(() => { void api<BlastStatus>('analysis.blastStatus').then(setStatus).catch((e) => setError(asError(e))); }, []);
  useEffect(() => { setGrant(null); }, [kind]);

  const sel = selectionRows(s);
  const queryIds = useMemo(() => {
    if (queryScope === 'all' || !sel) return recs.map((r) => r.id);
    return recs.slice(sel.first, sel.last + 1).map((r) => r.id);
  }, [queryScope, sel?.first, sel?.last, recs]);
  const subjectRecordIds = useMemo(() => recs.filter((r) => !queryIds.includes(r.id)).map((r) => r.id), [recs, queryIds]);

  const stale = result !== null && result.revision !== s.summary.revision;
  const unavailable = status !== null && !status.available;
  const subjectReady = kind === 'records' ? subjectRecordIds.length > 0 : grant !== null;
  const canRun = !busy && status?.available === true && status.programs.includes(program) && subjectReady && queryIds.length > 0;

  const choose = async () => {
    setError(null);
    try {
      const r = await api<PickOpenResult>('files.pickOpen', { multiple: false, kind: kind === 'database' ? 'blast-database' : 'fasta' });
      if (!r.cancelled && r.grants[0]) setGrant(r.grants[0]);
    } catch (e) { setError(asError(e)); }
  };

  const run = async () => {
    setBusy(true); setError(null); setResult(null); setPick(null); setSaved(null);
    try {
      const subject = kind === 'records' ? { kind: 'records' as const, recordIds: subjectRecordIds } : { kind, grantId: (grant as FileGrant).grantId };
      const r = await runJob('Searching with BLAST+', (jobId) => api<BlastResult>('analysis.blast', {
        caseId: s.caseId, revision: s.summary.revision, jobId, recordIds: queryIds, subject,
        params: {
          program, evalue, maxTargets, filter,
          ...(program === 'blastn' ? { task, strand } : {}),
          ...(program === 'blastn' && wordSize !== '' ? { wordSize } : {}),
          ...(program === 'blastx' || program === 'tblastn' ? { geneticCode } : {}),
        },
      }));
      setResult(r);
      if (r.hits.length > 0) setPick(0);
    } catch (e) { setError(asError(e)); } finally { setBusy(false); }
  };

  const save = async () => {
    if (!result) return;
    setError(null);
    try {
      const picked = await api<PickSaveResult>('files.pickSave', { suggestedName: `blast-${result.program}.tsv`, kind: 'blast' });
      if (picked.cancelled) return;
      setSaved(await api<BlastSaveResult>('analysis.blastSave', { resultId: result.resultId, saveGrantId: picked.grant.grantId }));
    } catch (e) { setError(asError(e)); }
  };

  const go = (h: BlastHitRow) => {
    if (!h.columns) return;
    gotoRange(s.caseId, { recordId: h.queryRecordId, col: h.columns.start, colEnd: h.columns.end - 1 });
    onClose();
  };

  const hit = result && pick !== null ? result.hits[pick] : undefined;
  const p = programs.includes(program) ? program : (programs[0] as Program);
  useEffect(() => { if (p !== program) setProgram(p); }, [p, program]);

  return (
    <div className="stack" data-testid="an-blast">
      <p className="sub" style={{ margin: 0 }}>Searches on this computer with the BLAST+ programs you installed. No sequence is sent anywhere. The case is not changed.</p>
      {status && (
        <div className={unavailable ? 'notice error' : 'sub'} role="status" data-testid="blast-status">
          {status.available ? `BLAST+ ${status.version ?? ''} is available.` : 'BLAST+ is not available.'}
          {status.problems.map((m, i) => <div key={i}>{m}</div>)}
          {unavailable && <div className="sub">Install BLAST+ {status.minVersion} or newer from NCBI and make it findable on the PATH (or set SEQSTUDIO_BLAST_DIR), then reopen this dialog. Sequence Studio does not ship BLAST+.</div>}
        </div>
      )}
      <div className="row">
        <div className="field"><label htmlFor="blast-program">Program</label>
          <select id="blast-program" value={p} onChange={(e) => setProgram(e.target.value as Program)} data-testid="blast-program">
            {programs.map((x) => <option key={x} value={x} disabled={status ? !status.programs.includes(x) : false}>{x}</option>)}
          </select></div>
        {p === 'blastn' && (
          <div className="field"><label htmlFor="blast-task">Task</label>
            <select id="blast-task" value={task} onChange={(e) => setTask(e.target.value as typeof task)} data-testid="blast-task">
              <option value="megablast">megablast (highly similar)</option><option value="dc-megablast">discontiguous megablast</option><option value="blastn">blastn (somewhat similar)</option><option value="blastn-short">blastn-short (queries under 50 bases)</option>
            </select></div>
        )}
        <div className="field"><label htmlFor="blast-evalue">E-value cut-off</label><input id="blast-evalue" type="number" min={0} step="any" value={evalue} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v > 0) setEvalue(v); }} data-testid="blast-evalue" /></div>
        <div className="field"><label htmlFor="blast-max">Hits kept per query</label><input id="blast-max" type="number" min={1} max={5000} value={maxTargets} onChange={(e) => { const v = Math.trunc(Number(e.target.value)); if (v >= 1 && v <= 5000) setMaxTargets(v); }} data-testid="blast-max" /></div>
        {p === 'blastn' && <div className="field"><label htmlFor="blast-word">Word size (blank: program default)</label><input id="blast-word" type="number" min={2} max={64} value={wordSize} onChange={(e) => setWordSize(e.target.value === '' ? '' : Math.trunc(Number(e.target.value)))} data-testid="blast-word" /></div>}
        {p === 'blastn' && (
          <div className="field"><label htmlFor="blast-strand">Query strand</label>
            <select id="blast-strand" value={strand} onChange={(e) => setStrand(e.target.value as typeof strand)} data-testid="blast-strand"><option value="both">both</option><option value="plus">plus</option><option value="minus">minus</option></select></div>
        )}
        {(p === 'blastx' || p === 'tblastn') && (
          <div className="field"><label htmlFor="blast-code">Genetic code</label>
            <select id="blast-code" value={geneticCode} onChange={(e) => setGeneticCode(Number(e.target.value))} data-testid="blast-code"><option value={1}>1 Standard</option><option value={2}>2 Vertebrate mitochondrial</option><option value={4}>4 Mold, protozoan, mycoplasma</option><option value={11}>11 Bacterial, archaeal, plant plastid</option></select></div>
        )}
        <label className="row"><input type="checkbox" checked={filter} onChange={(e) => setFilter(e.target.checked)} data-testid="blast-filter" /> Mask low-complexity regions</label>
      </div>
      <div className="row">
        <div className="field"><label htmlFor="blast-scope">Queries</label>
          <select id="blast-scope" value={queryScope} onChange={(e) => setQueryScope(e.target.value as typeof queryScope)} data-testid="blast-scope">
            <option value="selected" disabled={!sel}>the selected record{sel && sel.last > sel.first ? 's' : ''} ({queryScope === 'selected' ? queryIds.length : sel ? sel.last - sel.first + 1 : 1})</option>
            <option value="all">all {recs.length} records</option>
          </select></div>
        <div className="field"><label htmlFor="blast-kind">Search in</label>
          <select id="blast-kind" value={kind} onChange={(e) => setKind(e.target.value as SubjectKind)} data-testid="blast-kind">
            <option value="fasta">a FASTA file</option><option value="database">a BLAST database</option><option value="records" disabled={recs.length < 2}>the other records of this case</option>
          </select></div>
        {kind !== 'records' && (
          <div className="field"><label>{kind === 'fasta' ? 'FASTA file' : 'Database file (any of its files)'}</label>
            <div className="row"><button type="button" onClick={() => void choose()} data-testid="blast-choose">Choose…</button><span className="sub" data-testid="blast-subject">{grant ? grant.name : 'none chosen'}</span></div></div>
        )}
        {kind === 'records' && <span className="sub" data-testid="blast-subject">{subjectRecordIds.length} other record{subjectRecordIds.length === 1 ? '' : 's'}</span>}
      </div>
      <div className="row">
        <button type="button" className="primary" disabled={!canRun} onClick={() => void run()} data-testid="blast-run">{busy ? 'Searching…' : 'Search'}</button>
        {result && <button type="button" onClick={() => void save()} data-testid="blast-save">Save hit table (tab-separated)</button>}
      </div>
      {busy && <JobStrip inline />}
      {error && <div className={error.code === 'CANCELLED' ? 'notice' : 'notice error'} role={error.code === 'CANCELLED' ? 'status' : 'alert'} data-testid="blast-error"><strong>{error.message}</strong>{error.action && <div className="sub">{error.action}</div>}</div>}
      {saved && <div className="notice" role="status" data-testid="blast-saved">Saved {saved.fileName} ({saved.bytes.toLocaleString()} bytes), checked by reading it back. sha-256 {saved.sha256.slice(0, 16)}…</div>}
      {result && (
        <div className="stack" data-testid="blast-result">
          {stale && <div className="notice" role="status" data-testid="blast-stale">This result belongs to an earlier revision; the case has changed. Search again.</div>}
          <div className="sub" data-testid="blast-provenance">
            {result.program} · BLAST+ {result.blastVersion} · {result.database.name} ({result.database.sequences.toLocaleString()} sequences, {result.database.letters.toLocaleString()} letters{result.database.date ? `, ${result.database.date}` : ''}) · {result.queries.length} {result.queries.length === 1 ? 'query' : 'queries'}, digest {result.queryDigest.slice(0, 12)}… · {result.elapsedMs} ms
            <div>Command: {result.argv.join(' ')}</div>
          </div>
          {result.warnings.length > 0 && <ul className="issues" data-testid="blast-warnings">{result.warnings.map((w, i) => <li key={i} className="warn">{w}</li>)}</ul>}
          {result.noHits.length > 0 && <div className="sub" data-testid="blast-nohits">No hit under these settings: {result.noHits.join(', ')}</div>}
          {result.hits.length === 0
            ? <div className="notice" data-testid="blast-empty">No hits.</div>
            : (
              <div style={{ overflow: 'auto', maxHeight: '16rem' }}>
                <table className="t" data-testid="blast-table">
                  <thead><tr><th>Query</th><th>Subject</th><th>Identity %</th><th>Length</th><th>Mismatches</th><th>Gap opens</th><th>Query</th><th>Subject</th><th>E-value</th><th>Bit score</th><th>Columns</th></tr></thead>
                  <tbody>
                    {result.hits.slice(0, ROW_LIMIT).map((h, i) => (
                      <tr key={i} className={pick === i ? 'sel' : ''} aria-selected={pick === i} onClick={() => setPick(i)} data-testid={`blast-row-${i}`} style={{ cursor: 'pointer' }}>
                        <td>{h.queryName}</td><td title={h.subjectName}>{h.subjectName}</td><td>{h.identityPct.toFixed(2)}</td><td>{h.alignLength}</td><td>{h.mismatches}</td><td>{h.gapOpens}</td>
                        <td>{h.qStart}–{h.qEnd}</td><td>{h.sStart}–{h.sEnd}</td><td>{fmtE(h.evalue)}</td><td>{h.bitScore.toFixed(1)}</td>
                        <td>{h.columns ? `${h.columns.start + 1}–${h.columns.end}` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {(result.hits.length > ROW_LIMIT || result.hitsTotal > result.hits.length) && <div className="sub">{`Showing ${Math.min(ROW_LIMIT, result.hits.length).toLocaleString()} of ${result.hitsTotal.toLocaleString()} hits. Save the hit table to get all that were kept.`}</div>}
              </div>
            )}
          {hit && (
            <div className="stack" data-testid="blast-detail">
              <div className="row">
                <span className="sub">Query {hit.qStart}–{hit.qEnd} (residues without gaps) against {hit.subjectName} {hit.sStart}–{hit.sEnd}{hit.queryFrame || hit.subjectFrame ? ` · frames ${hit.queryFrame}/${hit.subjectFrame}` : ''}</span>
                <button type="button" disabled={!hit.columns} title={hit.columns ? '' : 'The columns of this hit cannot be named in this case.'} onClick={() => go(hit)} data-testid="blast-goto">Go to this hit</button>
              </div>
              <pre className="seqtext" data-testid="blast-align">{`Query  ${hit.qseq}\n       ${hit.midline}\nSbjct  ${hit.hseq}`}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
