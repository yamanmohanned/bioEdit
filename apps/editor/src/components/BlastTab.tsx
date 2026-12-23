import { useEffect, useMemo, useState } from 'react';
import type { AppError, BlastDbView, BlastHitCaseResult, BlastHitPlace, BlastLocated, BlastResult, BlastStatus, FileGrant, PickOpenResult, PickSaveResult, BlastSaveResult } from '@seqstudio/contracts';
import { api, ApiError } from '../api';
import { gotoRange, openCase, refreshCases, requestId, runJob, selectionRows, store } from '../store';
import type { Session } from '../store';
import { JobStrip } from './Shell';
import { BlastDatabases } from './BlastDatabases';

type Program = 'blastn' | 'blastp' | 'blastx' | 'tblastn';
type SubjectKind = 'records' | 'fasta' | 'database' | 'built';
const ROW_LIMIT = 500;

const asError = (e: unknown): AppError =>
  e instanceof ApiError && e.error.code === 'CANCELLED' ? { code: 'CANCELLED', message: 'Stopped. Nothing was changed and no file was written.' }
    : e instanceof ApiError ? e.error : { code: 'INTERNAL', message: e instanceof Error ? e.message : String(e) };

/**
 * The last search of each open tab, kept while the dialog is closed so its hits can be followed through later edits. A tab that is
 * closed and opened again has a new generation, so its old result is never shown. The program keeps only the latest few results;
 * when it no longer has this one, the tab says so and drops it.
 */
const remembered = new Map<string, { generation: number; result: BlastResult }>();

const PLACE_TEXT: Record<BlastHitPlace, string> = { unchanged: '', moved: 'moved', edited: 'edited', lost: 'lost', 'record-removed': 'record removed' };
const PLACE_HELP: Record<BlastHitPlace, string> = {
  unchanged: 'The hit is where it was found and nothing inside it changed.',
  moved: 'The hit has the same residues; edits before it moved it.',
  edited: 'Residues inside this hit were replaced, added or removed after the search, so the alignment below describes the text that was searched, not the text now.',
  lost: 'An end residue of this hit was removed or replaced after the search, so the place cannot be named without a guess.',
  'record-removed': 'The record of this hit is no longer in the case.',
};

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
  const [dbs, setDbs] = useState<BlastDbView[]>([]);
  const [builtId, setBuiltId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const [result, setResultState] = useState<BlastResult | null>(() => { const m = remembered.get(s.caseId); return m && m.generation === s.generation ? m.result : null; });
  const [located, setLocated] = useState<BlastLocated | null>(null);
  const setResult = (r: BlastResult | null) => { if (r) remembered.set(s.caseId, { generation: s.generation, result: r }); else remembered.delete(s.caseId); setResultState(r); };
  const [pick, setPick] = useState<number | null>(() => { const m = remembered.get(s.caseId); return m && m.generation === s.generation && m.result.hits.length > 0 ? 0 : null; });
  const [saved, setSaved] = useState<BlastSaveResult | null>(null);

  useEffect(() => { void api<BlastStatus>('analysis.blastStatus').then(setStatus).catch((e) => setError(asError(e))); }, []);
  useEffect(() => { void api<BlastDbView[]>('analysis.blastDbList').then(setDbs).catch(() => setDbs([])); }, []);
  const usable = useMemo(() => dbs.filter((d) => d.state === 'ok'), [dbs]);
  // the database chosen to search is always one that exists and is intact
  useEffect(() => { if (!usable.some((d) => d.id === builtId)) setBuiltId(usable[0]?.id ?? ''); }, [usable, builtId]);
  useEffect(() => { setGrant(null); }, [kind]);
  // A hit follows the edits of the case: when the case is not at the revision that was searched, ask where each hit is now.
  const searchedRevision = result?.revision ?? null;
  const resultId = result?.resultId ?? null;
  useEffect(() => {
    setLocated(null);
    if (!resultId || searchedRevision === null || searchedRevision === s.summary.revision) return;
    let live = true;
    void api<BlastLocated>('analysis.blastLocate', { resultId, revision: s.summary.revision })
      .then((l) => { if (live) setLocated(l); })
      .catch((e) => { if (live) { setResult(null); setPick(null); setError(asError(e)); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resultId, searchedRevision, s.summary.revision]);

  const sel = selectionRows(s);
  const queryIds = useMemo(() => {
    if (queryScope === 'all' || !sel) return recs.map((r) => r.id);
    return recs.slice(sel.first, sel.last + 1).map((r) => r.id);
  }, [queryScope, sel?.first, sel?.last, recs]);
  const subjectRecordIds = useMemo(() => recs.filter((r) => !queryIds.includes(r.id)).map((r) => r.id), [recs, queryIds]);

  const stale = result !== null && result.revision !== s.summary.revision;
  const unavailable = status !== null && !status.available;
  const subjectReady = kind === 'records' ? subjectRecordIds.length > 0 : kind === 'built' ? builtId !== '' : grant !== null;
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
      const subject = kind === 'records' ? { kind: 'records' as const, recordIds: subjectRecordIds } : kind === 'built' ? { kind: 'built' as const, dbId: builtId } : { kind, grantId: (grant as FileGrant).grantId };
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

  // A search that was run elsewhere: its XML (-outfmt 5) is read, tied to the records of this case and kept like a search made here.
  const importFile = async () => {
    setError(null);
    try {
      const picked = await api<PickOpenResult>('files.pickOpen', { multiple: false, kind: 'blast-xml' });
      if (picked.cancelled || !picked.grants[0]) return;
      const grantId = picked.grants[0].grantId;
      setBusy(true); setResult(null); setPick(null); setSaved(null);
      const r = await runJob('Reading a BLAST+ result', (jobId) => api<BlastResult>('analysis.blastImport', { caseId: s.caseId, revision: s.summary.revision, jobId, grantId }));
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

  /** Where the columns of hit i are in the case as it is now: the searched place while the case is unchanged, else the carried place. */
  const colsOf = (i: number): { start: number; end: number } | null => {
    if (!result) return null;
    if (searchedRevision === s.summary.revision) return result.hits[i]?.columns ?? null;
    return located?.places[i]?.columns ?? null;
  };
  const placeOf = (i: number): BlastHitPlace | null => (located ? located.places[i]?.place ?? null : null);
  /** The hit as a new case of two aligned rows (the query segment and the subject segment); this case is not changed. */
  const openAsCase = async (i: number) => {
    if (!result) return;
    setError(null); setBusy(true);
    try {
      const r = await api<BlastHitCaseResult>('analysis.blastHitCase', { resultId: result.resultId, hit: i, requestId: requestId() });
      await refreshCases();
      await openCase(r.caseId);
      store.toast('info', `Opened the hit as a new case. "${s.summary.alias}" was not changed.`, r.warnings[0]);
      onClose();
    } catch (e) { setError(asError(e)); } finally { setBusy(false); }
  };
  const go = (i: number) => {
    const h = result?.hits[i];
    const c = colsOf(i);
    if (!h || !c) return;
    gotoRange(s.caseId, { recordId: h.queryRecordId, col: c.start, colEnd: c.end - 1 });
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
            <option value="fasta">a FASTA file</option><option value="database">a BLAST database (made elsewhere)</option><option value="built" disabled={usable.length === 0}>a database built here ({usable.length})</option><option value="records" disabled={recs.length < 2}>the other records of this case</option>
          </select></div>
        {kind === 'built' && (
          <div className="field"><label htmlFor="blast-built">Database</label>
            <select id="blast-built" value={builtId} onChange={(e) => setBuiltId(e.target.value)} data-testid="blast-built">
              {usable.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.molecule}, {d.sequences.toLocaleString('en-US')} sequences)</option>)}
            </select></div>
        )}
        {kind !== 'records' && kind !== 'built' && (
          <div className="field"><label>{kind === 'fasta' ? 'FASTA file' : 'Database file (any of its files)'}</label>
            <div className="row"><button type="button" onClick={() => void choose()} data-testid="blast-choose">Choose…</button><span className="sub" data-testid="blast-subject">{grant ? grant.name : 'none chosen'}</span></div></div>
        )}
        {kind === 'records' && <span className="sub" data-testid="blast-subject">{subjectRecordIds.length} other record{subjectRecordIds.length === 1 ? '' : 's'}</span>}
      </div>
      <BlastDatabases s={s} dbs={dbs} available={status?.available === true} onChange={setDbs} />
      <div className="row">
        <button type="button" className="primary" disabled={!canRun} onClick={() => void run()} data-testid="blast-run">{busy ? 'Searching…' : 'Search'}</button>
        <button type="button" disabled={busy} onClick={() => void importFile()} data-testid="blast-import" title="Read the XML (-outfmt 5) of a BLAST+ search that was run elsewhere on the records of this case">Read a result file…</button>
        {result && <button type="button" onClick={() => void save()} data-testid="blast-save">Save hit table (tab-separated)</button>}
      </div>
      {busy && <JobStrip inline />}
      {error && <div className={error.code === 'CANCELLED' ? 'notice' : 'notice error'} role={error.code === 'CANCELLED' ? 'status' : 'alert'} data-testid="blast-error"><strong>{error.message}</strong>{error.action && <div className="sub">{error.action}</div>}</div>}
      {saved && <div className="notice" role="status" data-testid="blast-saved">Saved {saved.fileName} ({saved.bytes.toLocaleString()} bytes), checked by reading it back. sha-256 {saved.sha256.slice(0, 16)}…</div>}
      {result && (
        <div className="stack" data-testid="blast-result">
          {stale && (
            <div className="notice" role="status" data-testid="blast-stale">
              The case has changed since this search. The places below were carried through the edits, the way feature positions are; the alignments shown are of the text that was searched.
              {located
                ? <span data-testid="blast-places"> {([['unchanged', 'where they were'], ['moved', 'moved'], ['edited', 'edited inside'], ['lost', 'lost'], ['record-removed', 'record removed']] as const).filter(([k]) => located.counts[k] > 0).map(([k, t]) => `${located.counts[k]} ${t}`).join(', ')}.</span>
                : ' Working out the places…'}
              {' '}Search again to align the text as it is now.
            </div>
          )}
          <div className="sub" data-testid="blast-provenance">
            {result.program} · BLAST+ {result.blastVersion} · {result.database.name} ({result.database.sequences.toLocaleString()} sequences, {result.database.letters.toLocaleString()} letters{result.database.date ? `, ${result.database.date}` : ''}) · {result.queries.length} {result.queries.length === 1 ? 'query' : 'queries'}, digest {result.queryDigest.slice(0, 12)}… · {result.elapsedMs} ms
            {result.imported
              ? <div data-testid="blast-imported">Read from the file {result.imported.fileName} ({result.imported.bytes.toLocaleString()} bytes, sha-256 {result.imported.sha256.slice(0, 16)}…): {result.imported.matched} of {result.imported.queries} queries tied to records of this case. Sequence Studio did not run this search, so the command is not known.</div>
              : <div>Command: {result.argv.join(' ')}</div>}
          </div>
          {result.warnings.length > 0 && <ul className="issues" data-testid="blast-warnings">{result.warnings.map((w, i) => <li key={i} className="warn">{w}</li>)}</ul>}
          {result.noHits.length > 0 && <div className="sub" data-testid="blast-nohits">No hit under these settings: {result.noHits.join(', ')}</div>}
          {result.hits.length === 0
            ? <div className="notice" data-testid="blast-empty">No hits.</div>
            : (
              <div style={{ overflow: 'auto', maxHeight: '16rem' }}>
                <table className="t" data-testid="blast-table">
                  <thead><tr><th>Query</th><th>Subject</th><th>Identity %</th><th>Length</th><th>Mismatches</th><th>Gap opens</th><th>Query</th><th>Subject</th><th>E-value</th><th>Bit score</th><th>Columns</th>{stale && <th>Now</th>}</tr></thead>
                  <tbody>
                    {result.hits.slice(0, ROW_LIMIT).map((h, i) => (
                      <tr key={i} className={pick === i ? 'sel' : ''} aria-selected={pick === i} onClick={() => setPick(i)} data-testid={`blast-row-${i}`} style={{ cursor: 'pointer' }}>
                        <td>{h.queryName}</td><td title={h.subjectName}>{h.subjectName}</td><td>{h.identityPct.toFixed(2)}</td><td>{h.alignLength}</td><td>{h.mismatches}</td><td>{h.gapOpens}</td>
                        <td>{h.qStart}–{h.qEnd}</td><td>{h.sStart}–{h.sEnd}</td><td>{fmtE(h.evalue)}</td><td>{h.bitScore.toFixed(1)}</td>
                        <td>{colsOf(i) ? `${(colsOf(i) as { start: number }).start + 1}–${(colsOf(i) as { end: number }).end}` : ''}</td>
                        {stale && <td data-testid={`blast-place-${i}`} title={placeOf(i) ? PLACE_HELP[placeOf(i) as BlastHitPlace] : ''}>{placeOf(i) ? PLACE_TEXT[placeOf(i) as BlastHitPlace] || 'same place' : ''}</td>}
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
                <button type="button" disabled={!colsOf(pick as number)} title={colsOf(pick as number) ? '' : 'The columns of this hit cannot be named in this case.'} onClick={() => go(pick as number)} data-testid="blast-goto">Go to this hit</button>
              </div>
              <div className="row"><button type="button" disabled={busy || pick === null} onClick={() => pick !== null && void openAsCase(pick)} title="Makes a new case of two aligned rows, the query segment and the subject segment, with the search recorded in it." data-testid="blast-open-hit">Open this hit as a new case</button></div>
              {pick !== null && placeOf(pick) && placeOf(pick) !== 'unchanged' && <div className="sub" data-testid="blast-place-note">{PLACE_HELP[placeOf(pick) as BlastHitPlace]}</div>}
              <pre className="seqtext" data-testid="blast-align">{`Query  ${hit.qseq}\n       ${hit.midline}\nSbjct  ${hit.hseq}`}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
