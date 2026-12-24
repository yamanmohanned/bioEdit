import { TreeDrawing } from './TreeDrawing';
import { BlastTab } from './BlastTab';
import { TreeImportPanel, TreeSave, goToRecord, treeLinks } from './TreeTools';
import { ComparePanel, RootPanel, type KeptTree } from './TreeOps';
import { useEffect, useMemo, useState } from 'react';
import type { AlignResult, AnalysisResult, AppError, EngineInfo, MlStatus } from '@seqstudio/contracts';
import { api, ApiError } from '../api';
import { copyText } from '../clipboard';
import { displayName } from '../alias';
import { openCase, refreshCases, requestId, runJob, store } from '../store';
import { JobStrip } from './Shell';
import type { Session } from '../store';
import { Modal } from './Dialogs';
import { SavedRuns } from './SavedRuns';

type Tab = 'composition' | 'identity' | 'columns' | 'translate' | 'codons' | 'orfs' | 'pairwise' | 'align' | 'tree' | 'blast' | 'runs';
const TABS: { id: Tab; label: string; needsAligned?: boolean }[] = [
  { id: 'composition', label: 'Composition' },
  { id: 'identity', label: 'Identity', needsAligned: true },
  { id: 'columns', label: 'Conservation and consensus', needsAligned: true },
  { id: 'tree', label: 'Tree', needsAligned: true },
  { id: 'translate', label: 'Translate' },
  { id: 'codons', label: 'Codon usage' },
  { id: 'orfs', label: 'Open reading frames' },
  { id: 'pairwise', label: 'Pairwise alignment' },
  { id: 'align', label: 'Align records' },
  { id: 'blast', label: 'BLAST+' },
  { id: 'runs', label: 'Saved runs' },
];
const ROW_LIMIT = 500;
const asError = (e: unknown): AppError => (e instanceof ApiError && e.error.code === 'CANCELLED' ? { code: 'CANCELLED', message: 'Stopped. Nothing was changed and no case was created.' } : e instanceof ApiError ? e.error : { code: 'INTERNAL', message: 'The analysis could not run.' });

function tsv(r: AnalysisResult): string {
  const lines: string[] = [];
  if (r.table) {
    lines.push(r.table.columns.join('\t'));
    for (const row of r.table.rows) lines.push(row.map((v) => (v === null ? '' : String(v))).join('\t'));
  }
  for (const b of r.blocks) lines.push('', b.title, b.text);
  return lines.join('\n');
}

/**
 * Read-only analysis of the open case at its current revision, and the entry to automatic alignment. Results say what they define,
 * which revision and input they belong to, and are marked stale when the case changes. Nothing here edits the case.
 */
export function AnalysisDialog({ s, onClose }: { s: Session; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('composition');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [copied, setCopied] = useState(false);
  const recs = s.summary.records;
  const selected = s.sel?.recordId ?? recs[0]?.id ?? '';
  const [recordId, setRecordId] = useState(selected);
  const [bId, setBId] = useState(recs[1]?.id ?? recs[0]?.id ?? '');
  const [denominator, setDenominator] = useState<'compared' | 'shorter' | 'alignment'>('compared');
  const [threshold, setThreshold] = useState(0.5);
  const [gapShare, setGapShare] = useState(0.5);
  const [code, setCode] = useState<1 | 2 | 4 | 11>(1);
  const [frame, setFrame] = useState<1 | 2 | 3>(1);
  const [strand, setStrand] = useState<'+' | '-'>('+');
  const [minAa, setMinAa] = useState(30);
  const [openEnd, setOpenEnd] = useState(false);
  const [mode, setMode] = useState<'global' | 'local'>('global');
  const [match, setMatch] = useState(2);
  const [mismatch, setMismatch] = useState(-3);
  const protein = s.summary.alphabet === 'protein';
  // BLAST's usual protein scheme: BLOSUM62, a gap costs 11 for its first position and 1 for each further one
  const [gapOpen, setGapOpen] = useState(protein ? 11 : 5);
  const [gapExtend, setGapExtend] = useState(protein ? 1 : 2);
  const [matrix, setMatrix] = useState<'BLOSUM62' | 'BLOSUM45' | 'BLOSUM80' | 'PAM250'>('BLOSUM62');
  const [treeMethod, setTreeMethod] = useState<'nj' | 'upgma' | 'ml'>('nj');
  const [treeModel, setTreeModel] = useState<'p' | 'jc' | 'k2p' | 'poisson' | 'jtt' | 'wag'>('p');
  const [deletion, setDeletion] = useState<'pairwise' | 'complete'>('pairwise');
  const [bootReps, setBootReps] = useState(0);
  const [bootSeed, setBootSeed] = useState(1);
  // maximum likelihood by an installed IQ-TREE
  const [ml, setMl] = useState<MlStatus | null>(null);
  const [mlAuto, setMlAuto] = useState(false);
  const [mlName, setMlName] = useState('');
  const [mlGamma, setMlGamma] = useState(true);
  const [mlInvariant, setMlInvariant] = useState(false);
  const [mlBoot, setMlBoot] = useState(true);
  const [mlReps, setMlReps] = useState(1000);
  const [mlSeed, setMlSeed] = useState(1);
  const [kept, setKept] = useState<KeptTree[]>([]);
  const keep = (label: string, newick: string) => setKept((k) => (k.some((x) => x.newick === newick && x.label === label) ? k : [...k, { id: (k.at(-1)?.id ?? 0) + 1, label, newick }]));
  const [engines, setEngines] = useState<EngineInfo[]>([]);
  const [engine, setEngine] = useState<'centre-star' | 'mafft'>('centre-star');
  const [alias, setAlias] = useState('');
  const [aligned, setAligned] = useState<AlignResult | null>(null);

  useEffect(() => { void api<EngineInfo[]>('analysis.engines').then((e) => { setEngines(e); const m = e.find((x) => x.id === 'mafft'); if (m?.available) setEngine('mafft'); }).catch(() => undefined); }, []);
  useEffect(() => { void api<MlStatus>('analysis.mlStatus').then(setMl).catch(() => undefined); }, []);
  useEffect(() => { setResult(null); setError(null); setAligned(null); }, [tab]);

  const stale = result !== null && result.revision !== s.summary.revision;
  const nucleotide = s.summary.alphabet === 'dna' || s.summary.alphabet === 'rna';
  const tabInfo = TABS.find((t) => t.id === tab) as (typeof TABS)[number];
  const blocked = tabInfo.needsAligned && !s.summary.aligned ? 'This needs an aligned case (all rows the same length).' : null;
  const mlModels = ml ? (protein ? ml.proteinModels : ml.nucleotideModels) : [];
  const mlModel = mlModels.includes(mlName) ? mlName : (protein ? 'LG' : 'GTR');
  const mlBlocked = tab === 'tree' && treeMethod === 'ml' ? (ml === null ? 'Looking for IQ-TREE…' : !ml.available ? `${ml.problems[0] ?? 'IQ-TREE is not available.'} Maximum likelihood needs IQ-TREE ${ml.minVersion} or newer, which is not part of this program.` : recs.length < 3 ? 'A maximum-likelihood tree needs at least three records.' : null) : null;
  const recordOptions = useMemo(() => recs.map((r, i) => <option key={r.id} value={r.id}>{`${i + 1}. ${displayName(r.header)}`}</option>), [recs]);

  const run = async () => {
    if (tab === 'tree' && treeMethod !== 'ml' && bootReps > 0 && bootReps < 10) { setError({ code: 'BAD_REQUEST', message: 'A bootstrap needs at least 10 replicates.' }); return; }
    setBusy(true); setError(null); setResult(null);
    try {
      const request =
        tab === 'composition' ? { task: 'composition' } :
        tab === 'identity' ? { task: 'identity', denominator } :
        tab === 'columns' ? { task: 'columns', threshold, gapShare } :
        tab === 'tree' ? { task: 'tree', method: treeMethod, model: treeModel, deletion, ...(bootReps > 0 ? { bootstrap: { replicates: bootReps, seed: bootSeed } } : {}) } :
        tab === 'translate' ? { task: 'translate', recordId, code, frame, strand } :
        tab === 'codons' ? { task: 'codons', recordId, code, frame } :
        tab === 'orfs' ? { task: 'orfs', recordId, code, minAminoAcids: minAa, strands: ['+', '-'], allowOpenEnd: openEnd } :
        { task: 'pairwise', aRecordId: recordId, bRecordId: bId, mode, match, mismatch, gapOpen, gapExtend, ...(protein ? { matrix } : {}) };
      if (tab === 'tree' && treeMethod === 'ml') {
        const model = mlAuto ? { kind: 'auto' } : { kind: 'fixed', name: mlModel, gamma: mlGamma, invariant: mlInvariant };
        setResult(await runJob('Building a maximum-likelihood tree with IQ-TREE', (jobId) => api<AnalysisResult>('analysis.mlTree', { caseId: s.caseId, revision: s.summary.revision, jobId, model, seed: mlSeed, ...(mlBoot ? { bootstrap: { replicates: mlReps } } : {}) })));
        return;
      }
      setResult(await runJob('Analysing', (jobId) => api<AnalysisResult>('analysis.run', { caseId: s.caseId, revision: s.summary.revision, request, jobId })));
    } catch (e) {
      setError(asError(e));
    } finally {
      setBusy(false);
    }
  };

  const align = async () => {
    setBusy(true); setError(null); setAligned(null);
    try {
      const r = await runJob('Aligning', (jobId) => api<AlignResult>('analysis.align', { caseId: s.caseId, revision: s.summary.revision, requestId: requestId(), jobId, engine, ...(alias.trim() ? { alias: alias.trim() } : {}) }));
      setAligned(r);
      await refreshCases();
      await openCase(r.caseId);
      store.toast('info', `Opened the alignment as a new case. "${s.summary.alias}" was not changed.`);
    } catch (e) {
      setError(asError(e));
    } finally {
      setBusy(false);
    }
  };

  const num = (label: string, value: number, set: (n: number) => void, min: number, max: number, step = 1, id = label) => (
    <div className="field"><label htmlFor={`an-${id}`}>{label}</label><input id={`an-${id}`} type="number" min={min} max={max} step={step} value={value} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) set(v); }} data-testid={`an-${id}`} style={{ width: '6rem' }} /></div>
  );
  const recSel = (label: string, value: string, set: (v: string) => void, id: string) => (
    <div className="field"><label htmlFor={`an-${id}`}>{label}</label><select id={`an-${id}`} value={value} onChange={(e) => set(e.target.value)} data-testid={`an-${id}`}>{recordOptions}</select></div>
  );

  return (
    <Modal title={`Analyse · ${s.summary.alias}`} onClose={onClose} testid="analysis-dialog" wide footer={<button type="button" className="primary" onClick={onClose} data-testid="analysis-close">Close</button>}>
      <p className="sub" style={{ marginTop: 0 }}>Analyses read this case at revision {s.summary.revisionNumber} and never change it. Results name their definitions and inputs.</p>
      <div className="row" role="tablist" aria-label="Analysis" data-testid="analysis-tabs">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'primary' : ''} onClick={() => setTab(t.id)} data-testid={`an-tab-${t.id}`}>{t.label}</button>
        ))}
      </div>
      <div className="stack" style={{ marginTop: 'var(--sp-3)' }}>
        {blocked && <div className="notice" data-testid="an-blocked">{blocked}</div>}
        {tab === 'blast' && <BlastTab s={s} onClose={onClose} />}
        {tab === 'runs' && <SavedRuns s={s} busy={busy} setBusy={setBusy} onResult={setResult} onError={setError} />}
        {tab === 'identity' && (
          <div className="field"><label htmlFor="an-denominator">Percent identity is counted over</label>
            <select id="an-denominator" value={denominator} onChange={(e) => setDenominator(e.target.value as typeof denominator)} data-testid="an-denominator">
              <option value="compared">columns where both rows have a residue</option>
              <option value="shorter">the residues of the shorter row</option>
              <option value="alignment">columns where at least one row has a residue</option>
            </select></div>
        )}
        {tab === 'tree' && (
          <div className="stack">
            <div className="row">
              <div className="field"><label htmlFor="an-tree-method">Method</label>
                <select id="an-tree-method" value={treeMethod} onChange={(e) => setTreeMethod(e.target.value as typeof treeMethod)} data-testid="an-tree-method">
                  <option value="nj">Neighbour joining (unrooted)</option>
                  <option value="upgma">UPGMA (rooted, equal rates)</option>
                  <option value="ml">Maximum likelihood (IQ-TREE, installed separately)</option>
                </select></div>
              {treeMethod === 'ml' ? (
                <>
                  <div className="field"><label htmlFor="an-ml-model">Substitution model</label>
                    <select id="an-ml-model" value={mlAuto ? 'auto' : mlModel} onChange={(e) => { if (e.target.value === 'auto') setMlAuto(true); else { setMlAuto(false); setMlName(e.target.value); } }} data-testid="an-ml-model">
                      {mlModels.map((m) => <option key={m} value={m}>{m}</option>)}
                      <option value="auto">Choose the best model (ModelFinder)</option>
                    </select></div>
                  {!mlAuto && <label className="row"><input type="checkbox" checked={mlGamma} onChange={(e) => setMlGamma(e.target.checked)} data-testid="an-ml-gamma" /> +G4 (rates differ between sites)</label>}
                  {!mlAuto && <label className="row"><input type="checkbox" checked={mlInvariant} onChange={(e) => setMlInvariant(e.target.checked)} data-testid="an-ml-invariant" /> +I (some sites never change)</label>}
                  <label className="row"><input type="checkbox" checked={mlBoot} onChange={(e) => setMlBoot(e.target.checked)} data-testid="an-ml-boot" /> Ultrafast bootstrap</label>
                  {mlBoot && num('Replicates (1,000 to 10,000)', mlReps, (n) => setMlReps(Math.max(1000, Math.min(10000, Math.trunc(n)))), 1000, 10000, 500, 'ml-reps')}
                  {num('Seed', mlSeed, (n) => setMlSeed(Math.max(0, Math.min(2147483647, Math.trunc(n)))), 0, 2147483647, 1, 'ml-seed')}
                </>
              ) : (<>
              <div className="field"><label htmlFor="an-tree-model">Distance</label>
                <select id="an-tree-model" value={(protein ? ['p', 'poisson', 'jtt', 'wag'] : ['p', 'jc', 'k2p']).includes(treeModel) ? treeModel : 'p'} onChange={(e) => setTreeModel(e.target.value as typeof treeModel)} data-testid="an-tree-model">
                  <option value="p">p-distance (proportion of differences)</option>
                  {!protein && <option value="jc">Jukes-Cantor</option>}
                  {!protein && <option value="k2p">Kimura two-parameter</option>}
                  {protein && <option value="poisson">Poisson correction</option>}
                  {protein && <option value="jtt">JTT maximum-likelihood distance (Jones, Taylor and Thornton 1992)</option>}
                  {protein && <option value="wag">WAG maximum-likelihood distance (Whelan and Goldman 2001)</option>}
                </select></div>
              <div className="field"><label htmlFor="an-tree-deletion">Gaps and ambiguity codes</label>
                <select id="an-tree-deletion" value={deletion} onChange={(e) => setDeletion(e.target.value as typeof deletion)} data-testid="an-tree-deletion">
                  <option value="pairwise">leave the site out for that pair (pairwise)</option>
                  <option value="complete">leave the column out for every pair (complete)</option>
                </select></div>
              {num('Bootstrap replicates (0 = none)', bootReps, (n) => setBootReps(Math.max(0, Math.min(1000, Math.trunc(n)))), 0, 1000, 10, 'bootreps')}
              {bootReps > 0 && num('Bootstrap seed', bootSeed, (n) => setBootSeed(Math.max(0, Math.min(2147483647, Math.trunc(n)))), 0, 2147483647, 1, 'bootseed')}
              </>)}
            </div>
            {treeMethod === 'ml' && (
              <div className="sub" data-testid="an-ml-status">
                {ml?.available ? `IQ-TREE ${ml.version ?? ''} was found on this computer. The tree is made by IQ-TREE, not by this program; the result says which version, which model and which log-likelihood.` : 'IQ-TREE is not part of this program: install it (https://iqtree.github.io/) and start the program again.'}
              </div>
            )}
            {mlBlocked && <div className="notice" data-testid="an-ml-blocked">{mlBlocked}</div>}
            {treeMethod !== 'ml' && bootReps > 0 && bootReps < 10 && <div className="notice" data-testid="an-boot-note">A bootstrap needs at least 10 replicates; use 100 or more for support values worth reading.</div>}
          </div>
        )}
        {tab === 'columns' && <div className="row">{num('Consensus threshold', threshold, setThreshold, 0.3, 1, 0.05, 'threshold')}{num('Gap share', gapShare, setGapShare, 0, 1, 0.05, 'gapshare')}</div>}
        {(tab === 'translate' || tab === 'codons' || tab === 'orfs') && (
          <div className="row">
            {recSel('Record', recordId, setRecordId, 'record')}
            <div className="field"><label htmlFor="an-code">Genetic code</label>
              <select id="an-code" value={code} onChange={(e) => setCode(Number(e.target.value) as typeof code)} data-testid="an-code">
                <option value={1}>1 Standard</option><option value={2}>2 Vertebrate mitochondrial</option><option value={4}>4 Mold, protozoan, mycoplasma</option><option value={11}>11 Bacterial, archaeal, plant plastid</option>
              </select></div>
            {(tab === 'translate' || tab === 'codons') && (
              <>
                <div className="field"><label htmlFor="an-frame">Frame</label><select id="an-frame" value={frame} onChange={(e) => setFrame(Number(e.target.value) as typeof frame)} data-testid="an-frame"><option value={1}>1</option><option value={2}>2</option><option value={3}>3</option></select></div>
                {tab === 'translate' && (<div className="field"><label htmlFor="an-strand">Strand</label><select id="an-strand" value={strand} onChange={(e) => setStrand(e.target.value as typeof strand)} data-testid="an-strand"><option value="+">Forward</option><option value="-">Reverse complement</option></select></div>)}
              </>
            )}
            {tab === 'orfs' && <>{num('Minimum amino acids', minAa, setMinAa, 1, 10000, 1, 'minaa')}<label className="row"><input type="checkbox" checked={openEnd} onChange={(e) => setOpenEnd(e.target.checked)} data-testid="an-openend" /> Allow ORFs that run off the end</label></>}
          </div>
        )}
        {tab === 'pairwise' && (
          <div className="row">
            {recSel('Sequence A', recordId, setRecordId, 'record')}
            {recSel('Sequence B', bId, setBId, 'recordb')}
            <div className="field"><label htmlFor="an-mode">Mode</label><select id="an-mode" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} data-testid="an-mode"><option value="global">Global (Needleman–Wunsch)</option><option value="local">Local (Smith–Waterman)</option></select></div>
            {protein
              ? <div className="field"><label htmlFor="an-matrix">Substitution matrix</label><select id="an-matrix" value={matrix} onChange={(e) => setMatrix(e.target.value as typeof matrix)} data-testid="an-matrix"><option value="BLOSUM62">BLOSUM62</option><option value="BLOSUM45">BLOSUM45 (distant)</option><option value="BLOSUM80">BLOSUM80 (close)</option><option value="PAM250">PAM250</option></select></div>
              : <>{num('Match', match, setMatch, 0, 100, 1, 'match')}{num('Mismatch', mismatch, setMismatch, -100, 0, 1, 'mismatch')}</>}
            {num('Gap open', gapOpen, setGapOpen, 0, 100, 1, 'gapopen')}{num('Gap extend', gapExtend, setGapExtend, 0, 100, 1, 'gapextend')}
          </div>
        )}
        {tab === 'align' && (
          <div className="stack" data-testid="an-align">
            <p className="sub" style={{ margin: 0 }}>Aligns all {recs.length} records into a <strong>new case</strong>. The sequences are taken without gaps; the result must reproduce each one exactly or it is refused. This case stays as it is.</p>
            {!nucleotide && <div className="notice" data-testid="an-blocked">Automatic alignment is offered for DNA and RNA records in this release.</div>}
            <fieldset className="stack" style={{ border: 'none', padding: 0, margin: 0 }}>
              <legend className="sub">Engine</legend>
              {engines.map((e) => (
                <label key={e.id} className="row" style={{ alignItems: 'flex-start' }}>
                  <input type="radio" name="engine" disabled={!e.available} checked={engine === e.id} onChange={() => setEngine(e.id)} data-testid={`an-engine-${e.id}`} />
                  <span><strong>{e.name}</strong>{e.available && e.version ? ` · version ${e.version}` : ''}{!e.available ? ' · not available' : ''}<br /><span className="sub">{e.note}</span></span>
                </label>
              ))}
            </fieldset>
            <div className="field"><label htmlFor="an-alias">Name of the new case (optional)</label><input id="an-alias" value={alias} maxLength={120} onChange={(e) => setAlias(e.target.value)} data-testid="an-alias" /></div>
          </div>
        )}
        {tab !== 'blast' && tab !== 'runs' && <div className="row">
          {tab === 'align'
            ? <button type="button" className="primary" disabled={busy || !nucleotide || recs.length < 2 || engines.find((e) => e.id === engine)?.available === false} onClick={() => void align()} data-testid="an-align-run">{busy ? 'Aligning…' : 'Align into a new case'}</button>
            : <button type="button" className="primary" disabled={busy || !!blocked || !!mlBlocked || (!nucleotide && (tab === 'translate' || tab === 'codons' || tab === 'orfs'))} onClick={() => void run()} data-testid="an-run">{busy ? 'Working…' : 'Run'}</button>}
          {result && <button type="button" onClick={() => void copyText(tsv(result)).then((ok) => { setCopied(ok); setTimeout(() => setCopied(false), 1500); })} data-testid="an-copy">{copied ? 'Copied' : 'Copy as tab-separated text'}</button>}
        </div>}
        {busy && tab !== 'blast' && <JobStrip inline />}
        {error && <div className={error.code === 'CANCELLED' ? 'notice' : 'notice error'} role={error.code === 'CANCELLED' ? 'status' : 'alert'} data-testid="an-error"><strong>{error.message}</strong>{error.action && <div className="sub">{error.action}</div>}</div>}
        {aligned && (
          <div className="notice" role="status" data-testid="an-aligned">
            Aligned {aligned.records} records into {aligned.columns} columns with {aligned.engine} {aligned.engineVersion} in {aligned.elapsedMs} ms. Opened as a new case.
            {aligned.warnings.map((w, i) => <div key={i} className="sub">{w}</div>)}
            <div className="sub">Input digest {aligned.inputDigest.slice(0, 16)}… · derived from revision {aligned.parentRevision.slice(0, 8)}</div>
          </div>
        )}
        {result && (
          <div className="stack" data-testid="an-result">
            {stale && <div className="notice" role="status" data-testid="an-stale">This result belongs to an earlier revision; the case has changed. Run it again.</div>}
            <div className="sub" data-testid="an-provenance">{result.algorithm} · {Object.entries(result.parameters).map(([k, v]) => `${k} ${String(v)}`).join(', ') || 'no parameters'} · input {result.inputDigest.slice(0, 12)}… · {result.elapsedMs} ms{result.runId ? ' · kept with the case as a saved run' : ''}</div>
            <div className="sub" data-testid="an-definition">{result.definition}</div>
            {result.warnings.length > 0 && <ul className="issues" data-testid="an-warnings">{result.warnings.map((w, i) => <li key={i} className="warn">{w}</li>)}</ul>}
            {result.table && (
              <div style={{ overflow: 'auto', maxHeight: '22rem' }}>
                <table className="t" data-testid="an-table">
                  <thead><tr>{result.table.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
                  <tbody>{result.table.rows.slice(0, ROW_LIMIT).map((row, i) => <tr key={i}>{row.map((v, j) => <td key={j}>{v === null ? '' : String(v)}</td>)}</tr>)}</tbody>
                </table>
                {(result.table.rows.length > ROW_LIMIT || result.table.truncated) && <div className="sub">{`Showing the first ${ROW_LIMIT} rows${result.table.truncated ? ' of the first 20,000 computed' : ''}. Copy as tab-separated text to get every row${result.table.truncated ? ' that was computed' : ''}.`}</div>}
              </div>
            )}
            {result.tree && <TreeDrawing tree={result.tree} links={treeLinks(s)} fileBase={s.summary.alias.replace(/[^A-Za-z0-9._-]+/g, '-')} onLeaf={(id) => { goToRecord(s.caseId, id); onClose(); }} supportNote={result.task === 'mltree' ? `Numbers on inner nodes are ultrafast bootstrap values from IQ-TREE (${String(result.parameters['ultrafastBootstrapReplicates'] ?? '')} replicates, seed ${String(result.parameters['seed'] ?? '')}): not the standard bootstrap; 95 or more is read as reliable.` : `Numbers on inner nodes are bootstrap percentages (${String(result.parameters['bootstrapValid'] ?? '')} valid replicates, seed ${String(result.parameters['bootstrapSeed'] ?? '')}): the share of resamplings of the alignment columns that give the same split.`} />}
            {result.tree && result.blocks[0] && <div className="row"><TreeSave newick={result.blocks[0].text} suggested={`${s.summary.alias.replace(/[^A-Za-z0-9._-]+/g, '-')}.tree.nwk`} /><button type="button" onClick={() => keep(result.algorithm, (result.blocks[0] as { text: string }).text)} data-testid="tree-keep-result">Keep for comparison</button></div>}
            {result.tree && result.blocks[0] && !stale && <RootPanel key={result.blocks[0].text} s={s} onClose={onClose} result={result} onKeep={keep} />}
            {result.blocks.map((b, i) => (<div key={i}><div className="lbl sub">{b.title}</div><pre className="seqtext" data-testid={`an-block-${i}`}>{b.text}</pre></div>))}
          </div>
        )}
        {tab === 'tree' && (
          <div className="stack" data-testid="tree-others">
            <TreeImportPanel s={s} onClose={onClose} onKeep={keep} />
            <ComparePanel kept={kept} onRemove={(id) => setKept((k) => k.filter((x) => x.id !== id))} />
          </div>
        )}
      </div>
    </Modal>
  );
}
