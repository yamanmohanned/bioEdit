import { useCallback, useEffect, useState } from 'react';
import type { ProjectDetail, ProjectMemberView, ProjectRole, ProjectSummary } from '@seqstudio/contracts';
import { ApiError, api } from '../api';
import { openCase, refreshCases, useStore } from '../store';
import { Modal } from './Dialogs';
import { Name } from './Name';

const ROLES: { id: ProjectRole; label: string }[] = [
  { id: 'input', label: 'Input' }, { id: 'reference', label: 'Reference' }, { id: 'trace', label: 'Trace' }, { id: 'derived', label: 'Derived' }, { id: 'other', label: 'Other' },
];
const STATUS_WORDS: Record<ProjectMemberView['status'], string> = {
  ok: '', 'source-missing': 'The original snapshot is missing.', damaged: 'Needs recovery. The case data was not found.', 'not-found': 'This case is no longer in the list of cases.',
};
const KIND_WORDS: Record<string, string> = { 'aligned-copy': 'an aligned copy', 'unaligned-copy': 'an unaligned copy', 'blast-hit': 'a BLAST hit', 'trace-case': 'a trace' };

const message = (e: unknown): string => (e instanceof ApiError ? `${e.error.message}${e.error.action ? ` ${e.error.action}` : ''}` : e instanceof Error ? e.message : 'That did not work.');

/**
 * Projects (Milestone 3, G5): named sets of cases. A person makes a project, adds cases, gives each a role and, if they wish, says which
 * other member it goes with. Nothing here is guessed, nothing changes a case, and a project is kept in the profile and in no case.
 */
export function ProjectsDialog({ onClose }: { onClose: () => void }) {
  const cases = useStore((x) => x.cases);
  const privacy = useStore((x) => x.settings.privacy);
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState('');
  const [newName, setNewName] = useState('');
  const [rename, setRename] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [addCaseId, setAddCaseId] = useState('');
  const [addRole, setAddRole] = useState<ProjectRole>('input');
  const fail = (e: unknown) => setError(message(e));

  const reload = useCallback(async (keep?: string | null) => {
    const list = await api<ProjectSummary[]>('projects.list');
    setProjects(list);
    const want = keep === undefined ? selected : keep;
    const id = list.some((p) => p.id === want) ? want : null;
    setSelected(id);
    setDetail(id ? await api<ProjectDetail>('projects.get', { projectId: id }) : null);
    setRename(list.find((p) => p.id === id)?.name ?? '');
    setConfirmDelete(false);
  }, [selected]);
  useEffect(() => { void refreshCases().then(() => reload(selected)).catch(fail); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const run = (what: () => Promise<unknown>, keep?: string | null) => { setError(''); what().then(() => reload(keep)).catch(fail); };
  const shown = (m: { caseId: string; alias: string | null }, i: number) => (privacy ? `Case ${i + 1}` : m.alias);
  const label = (caseId: string, alias: string | null) => (alias === null ? 'A case that is not in the list' : privacy ? `Case ${Math.max(1, cases.findIndex((c) => c.caseId === caseId) + 1)}` : alias);
  const inProject = new Set(detail?.members.map((m) => m.caseId) ?? []);
  const addable = cases.filter((c) => !inProject.has(c.caseId));
  const openable = detail?.members.filter((m) => m.status === 'ok' || m.status === 'source-missing') ?? [];
  const openAll = async () => {
    onClose();
    for (const m of openable) await openCase(m.caseId, m.caseId === openable[0]?.caseId);
  };

  return (
    <Modal title="Projects" onClose={onClose} testid="projects-dialog" wide>
      <p className="sub">A project is a set of cases that you choose. A case can be in several projects. Taking a case out of a project, or deleting a project, never changes a case. Nothing is added or joined by itself.</p>
      {error && <div className="note error" role="alert" data-testid="projects-error">{error}</div>}
      <div className="row" style={{ alignItems: 'flex-start', gap: '1rem', flexWrap: 'wrap' }}>
        <div className="stack" style={{ minWidth: '14rem', flex: '0 0 15rem' }}>
          <ul className="recent" data-testid="project-list" aria-label="Projects">
            {(projects ?? []).map((p) => (
              <li key={p.id}>
                <button type="button" aria-pressed={p.id === selected} onClick={() => run(async () => undefined, p.id)} data-testid="project-item" data-project={p.id}>
                  <span><Name text={p.name} /></span><span className="sub">{p.members} {p.members === 1 ? 'case' : 'cases'}</span>
                </button>
              </li>
            ))}
            {projects && projects.length === 0 && <li className="sub" data-testid="projects-empty">No projects yet.</li>}
          </ul>
          <form className="row" onSubmit={(e) => { e.preventDefault(); if (newName.trim()) { const n = newName; setNewName(''); setError(''); api<ProjectSummary>('projects.create', { name: n }).then((p) => reload(p.id)).catch(fail); } }}>
            <input type="text" maxLength={80} value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="Name of a new project" placeholder="New project" data-testid="project-new-name" style={{ flex: 1, minWidth: 0 }} />
            <button type="submit" disabled={!newName.trim()} data-testid="project-create">Create</button>
          </form>
        </div>
        <div className="stack" style={{ flex: 1, minWidth: '18rem' }} data-testid="project-detail">
          {!detail && <div className="sub">Choose a project, or make one.</div>}
          {detail && (
            <>
              <form className="row" onSubmit={(e) => { e.preventDefault(); if (rename.trim() && rename.trim() !== detail.name) run(() => api('projects.rename', { projectId: detail.id, name: rename })); }}>
                <input type="text" maxLength={80} value={rename} onChange={(e) => setRename(e.target.value)} aria-label="Name of this project" data-testid="project-rename-name" style={{ flex: 1, minWidth: 0 }} />
                <button type="submit" disabled={!rename.trim() || rename.trim() === detail.name} data-testid="project-rename">Rename</button>
                {!confirmDelete && <button type="button" className="quiet" onClick={() => setConfirmDelete(true)} data-testid="project-delete">Delete this project…</button>}
                {confirmDelete && (
                  <>
                    <span className="sub" role="status">The cases stay.</span>
                    <button type="button" onClick={() => run(() => api('projects.delete', { projectId: detail.id }), null)} data-testid="project-delete-confirm">Delete the project</button>
                    <button type="button" className="quiet" onClick={() => setConfirmDelete(false)}>Keep it</button>
                  </>
                )}
              </form>
              <table className="t" data-testid="project-members" aria-label={`Cases of ${detail.name}`}>
                <thead><tr><th scope="col">Case</th><th scope="col">Role</th><th scope="col">Goes with</th><th scope="col"><span className="sr">Remove</span></th></tr></thead>
                <tbody>
                  {detail.members.map((m, i) => (
                    <tr key={m.caseId} data-testid="member-row" data-case={m.caseId} data-status={m.status}>
                      <td>
                        <button type="button" className="quiet" disabled={m.status === 'damaged' || m.status === 'not-found'} onClick={() => { onClose(); void openCase(m.caseId); }} data-testid="member-open">
                          {m.alias === null ? 'A case that is not in the list' : <Name text={shown(m, i) ?? ''} />}
                        </button>
                        {STATUS_WORDS[m.status] && <div className="sub" data-testid="member-status">{STATUS_WORDS[m.status]}</div>}
                        {m.status === 'ok' && <div className="sub">{m.stateText}</div>}
                        {m.derivedFrom && (
                          <div className="sub" data-testid="member-derived">
                            Recorded by the case: made from {m.derivedFrom.parentAlias === null ? 'a case that is not in the list' : label(m.derivedFrom.parentCaseId, m.derivedFrom.parentAlias)}
                            {KIND_WORDS[m.derivedFrom.kind] ? `, as ${KIND_WORDS[m.derivedFrom.kind]}` : ''}{m.derivedFrom.parentIsMember ? ' (it is in this project)' : ' (it is not in this project)'}.
                          </div>
                        )}
                      </td>
                      <td>
                        <select value={m.role} aria-label={`Role of ${label(m.caseId, m.alias)}`} onChange={(e) => run(() => api('projects.setMember', { projectId: detail.id, caseId: m.caseId, role: e.target.value, associatedWith: m.associatedWith?.caseId ?? null }))} data-testid="member-role">
                          {ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                        </select>
                      </td>
                      <td>
                        <select value={m.associatedWith?.caseId ?? ''} aria-label={`The case that ${label(m.caseId, m.alias)} goes with`} onChange={(e) => run(() => api('projects.setMember', { projectId: detail.id, caseId: m.caseId, role: m.role, associatedWith: e.target.value || null }))} data-testid="member-assoc">
                          <option value="">No case</option>
                          {m.associatedWith && !detail.members.some((o) => o.caseId === m.associatedWith?.caseId) && <option value={m.associatedWith.caseId}>Not in this project</option>}
                          {detail.members.filter((o) => o.caseId !== m.caseId).map((o, k) => <option key={o.caseId} value={o.caseId}>{o.alias === null ? 'A case that is not in the list' : privacy ? `Case ${k + 1}` : o.alias}</option>)}
                        </select>
                      </td>
                      <td><button type="button" className="quiet" onClick={() => run(() => api('projects.removeCase', { projectId: detail.id, caseId: m.caseId }))} data-testid="member-remove">Remove</button></td>
                    </tr>
                  ))}
                  {detail.members.length === 0 && <tr><td colSpan={4} className="sub" data-testid="members-empty">No cases in this project yet.</td></tr>}
                </tbody>
              </table>
              <form className="row" onSubmit={(e) => { e.preventDefault(); if (addCaseId) run(() => api('projects.addCase', { projectId: detail.id, caseId: addCaseId, role: addRole }).then(() => setAddCaseId(''))); }}>
                <select value={addCaseId} onChange={(e) => setAddCaseId(e.target.value)} aria-label="A case to add" data-testid="add-case" style={{ flex: 1, minWidth: 0 }}>
                  <option value="">Add a case…</option>
                  {addable.map((c, i) => <option key={c.caseId} value={c.caseId}>{privacy ? `Case ${i + 1}` : c.alias}</option>)}
                </select>
                <select value={addRole} onChange={(e) => setAddRole(e.target.value as ProjectRole)} aria-label="Role of the case to add" data-testid="add-role">
                  {ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                </select>
                <button type="submit" disabled={!addCaseId} data-testid="add-go">Add</button>
              </form>
              <div className="row">
                <button type="button" disabled={openable.length === 0} onClick={() => void openAll()} data-testid="project-open-all">Open every case that can be opened ({openable.length})</button>
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
