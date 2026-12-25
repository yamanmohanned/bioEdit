import { useState } from 'react';
import type { AppError, BlastDbBuilt, BlastDbView, FileGrant, PickOpenResult } from '@seqstudio/contracts';
import { api, ApiError } from '../api';
import { requestId, runJob, selectionRows } from '../store';
import type { Session } from '../store';
import { JobStrip } from './Shell';

const asError = (e: unknown): AppError =>
  e instanceof ApiError && e.error.code === 'CANCELLED' ? { code: 'CANCELLED', message: 'Stopped. Nothing was kept.' }
    : e instanceof ApiError ? e.error : { code: 'INTERNAL', message: e instanceof Error ? e.message : String(e) };

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} bytes`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / 1048576).toFixed(1)} MiB`;
}

/**
 * The BLAST databases this program built: make one from records of the open case or from a FASTA file, see what each is made of and
 * whether its files are still intact, and remove it. Only databases built here are listed or removed; a database that was made
 * elsewhere is searched with "A BLAST database" and is never touched.
 */
export function BlastDatabases({ s, dbs, available, onChange }: { s: Session; dbs: BlastDbView[]; available: boolean; onChange: (l: BlastDbView[]) => void }) {
  const recs = s.summary.records;
  const sel = selectionRows(s);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<'selected' | 'all' | 'fasta'>(sel ? 'selected' : 'all');
  const [grant, setGrant] = useState<FileGrant | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const [made, setMade] = useState<BlastDbBuilt | null>(null);
  const [ask, setAsk] = useState<string | null>(null);

  const ids = scope === 'selected' && sel ? recs.slice(sel.first, sel.last + 1).map((r) => r.id) : recs.map((r) => r.id);
  const ready = available && !busy && name.trim() !== '' && (scope === 'fasta' ? grant !== null : ids.length > 0);

  const choose = async () => {
    setError(null);
    try {
      const r = await api<PickOpenResult>('files.pickOpen', { multiple: false, kind: 'fasta' });
      if (!r.cancelled && r.grants[0]) setGrant(r.grants[0]);
    } catch (e) { setError(asError(e)); }
  };
  const build = async () => {
    setBusy(true); setError(null); setMade(null);
    try {
      const source = scope === 'fasta' ? { kind: 'fasta' as const, grantId: (grant as FileGrant).grantId } : { kind: 'records' as const, caseId: s.caseId, revision: s.summary.revision, recordIds: ids };
      const r = await runJob('Building a BLAST database', (jobId) => api<BlastDbBuilt>('analysis.blastDbBuild', { jobId, requestId: requestId(), name: name.trim(), source }));
      setMade(r);
      setName('');
      onChange(await api<BlastDbView[]>('analysis.blastDbList'));
    } catch (e) { setError(asError(e)); } finally { setBusy(false); }
  };
  const remove = async (id: string) => {
    setError(null); setAsk(null);
    try { onChange(await api<BlastDbView[]>('analysis.blastDbRemove', { dbId: id })); setMade(null); } catch (e) { setError(asError(e)); }
  };

  return (
    <details data-testid="blast-dbs" style={{ border: '1px solid var(--line, #888)', borderRadius: 6, padding: '0.4rem 0.6rem' }}>
      <summary>Databases built here ({dbs.length})</summary>
      <div className="stack">
        <p className="sub" style={{ margin: 0 }}>A database is made once and searched many times. It is built on this computer with makeblastdb and kept in the program’s own folder; nothing is sent anywhere. Only databases listed here can be removed from here.</p>
        {dbs.length === 0
          ? <div className="sub" data-testid="blast-dbs-empty">No database has been built yet.</div>
          : (
            <table className="t" data-testid="blast-dbs-table">
              <thead><tr><th>Name</th><th>Kind</th><th>Sequences</th><th>Letters</th><th>Size</th><th>Made from</th><th>Built with</th><th>Files</th><th /></tr></thead>
              <tbody>
                {dbs.map((d) => (
                  <tr key={d.id} data-testid={`blast-db-${d.id}`} data-state={d.state}>
                    <td>{d.state === 'incomplete' ? <em>unfinished build</em> : d.name}</td>
                    <td>{d.state === 'incomplete' ? '' : d.molecule}</td>
                    <td>{d.state === 'incomplete' ? '' : d.sequences.toLocaleString('en-US')}</td>
                    <td>{d.state === 'incomplete' ? '' : d.letters.toLocaleString('en-US')}</td>
                    <td>{fmtBytes(d.bytes)}</td>
                    <td>{d.source}</td>
                    <td>{d.builtWith ? `BLAST+ ${d.builtWith}` : ''}</td>
                    <td title={d.problem ?? ''} data-testid={`blast-db-state-${d.id}`}>{d.state === 'ok' ? 'checked' : d.state}{d.problem ? `: ${d.problem}` : ''}</td>
                    <td>
                      {ask === d.id
                        ? <span className="row"><button type="button" onClick={() => void remove(d.id)} data-testid={`blast-db-remove-yes-${d.id}`}>Remove it</button><button type="button" onClick={() => setAsk(null)}>Keep it</button></span>
                        : <button type="button" onClick={() => setAsk(d.id)} data-testid={`blast-db-remove-${d.id}`}>Remove…</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        <div className="row">
          <div className="field"><label htmlFor="blast-db-name">Name of the new database</label>
            <input id="blast-db-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="blast-db-name" /></div>
          <div className="field"><label htmlFor="blast-db-scope">Make it from</label>
            <select id="blast-db-scope" value={scope} onChange={(e) => { setScope(e.target.value as typeof scope); setGrant(null); }} data-testid="blast-db-scope">
              <option value="selected" disabled={!sel}>the selected record{sel && sel.last > sel.first ? 's' : ''} ({sel ? sel.last - sel.first + 1 : 0})</option>
              <option value="all">all {recs.length} records of this case</option>
              <option value="fasta">a FASTA file</option>
            </select></div>
          {scope === 'fasta' && (
            <div className="field"><label>FASTA file</label>
              <div className="row"><button type="button" onClick={() => void choose()} data-testid="blast-db-choose">Choose…</button><span className="sub" data-testid="blast-db-file">{grant ? grant.name : 'none chosen'}</span></div></div>
          )}
          <button type="button" className="primary" disabled={!ready} onClick={() => void build()} data-testid="blast-db-build">{busy ? 'Building…' : 'Build database'}</button>
        </div>
        {busy && <JobStrip inline />}
        {error && <div className={error.code === 'CANCELLED' ? 'notice' : 'notice error'} role={error.code === 'CANCELLED' ? 'status' : 'alert'} data-testid="blast-db-error"><strong>{error.message}</strong>{error.action && <div className="sub">{error.action}</div>}</div>}
        {made && (
          <div className="notice" role="status" data-testid="blast-db-made">
            Built “{made.db.name}”: {made.db.sequences.toLocaleString('en-US')} sequences, {made.db.letters.toLocaleString('en-US')} letters, read back with blastdbcmd.
            {made.warnings.map((w, i) => <div key={i} className="sub">{w}</div>)}
          </div>
        )}
      </div>
    </details>
  );
}
