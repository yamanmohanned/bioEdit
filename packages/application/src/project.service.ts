import { Inject, Injectable } from '@nestjs/common';
import { CaseStore, PROJECT_ROLES, type ProjectRole } from '@seqstudio/adapters';
import type { CaseListItem, CaseQueryView, FoundCase, ProjectDetail, ProjectMemberView, ProjectSummary, SavedFilterView } from '@seqstudio/contracts';
import { CaseManager } from './case-manager.service.js';
import { AppFailure } from './errors.js';
import { ViewService } from './view.service.js';
import { CLOCK, IDS, type Clock, type IdSource } from './tokens.js';

/** The most projects, members of one project and saved filters a profile keeps; a limit that is reached is said, not worked around. */
export const MAX_PROJECTS = 200;
export const MAX_MEMBERS = 1000;
export const MAX_FILTERS = 20;

const STATES = new Set(['any', 'needs-recovery', 'original-missing', 'places-to-review']);

/** The text of a name as it is compared: case folded and with runs of white space made one space. */
const fold = (s: string): string => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Projects (Milestone 3, G5, E01): named sets of cases kept in the profile's `index.db`, a role for each member and, where the person
 * says so, the other member it is associated with. Nothing is inferred: a member is there because the person added it, an association
 * exists because the person made it, and the recorded origin of a case (`derivedFrom`) is shown beside them as a fact of the case.
 * Nothing here opens, changes or removes a case, and nothing of a project is written into a case, a backup or an export.
 */
@Injectable()
export class ProjectService {
  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(ViewService) private readonly views: ViewService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(IDS) private readonly ids: IdSource,
  ) {}

  list(): ProjectSummary[] {
    return this.cases.index.projects().map((p) => ({ id: p.id, name: p.name, members: p.members, createdAt: p.createdAt, updatedAt: p.updatedAt }));
  }

  get(projectId: string): ProjectDetail {
    const p = this.must(projectId);
    const rows = this.cases.index.members(projectId);
    const known = new Map(this.views.list().map((c) => [c.caseId, c]));
    const memberIds = new Set(rows.map((r) => r.caseId));
    const members: ProjectMemberView[] = rows.map((r) => {
      const c = known.get(r.caseId);
      const assoc = r.associatedWith ? { caseId: r.associatedWith, alias: known.get(r.associatedWith)?.alias ?? null } : null;
      const d = c && c.status !== 'damaged' ? CaseStore.peekDerivation(this.cases.paths.caseDir(r.caseId)) : null;
      return {
        caseId: r.caseId, alias: c?.alias ?? null, role: r.role, status: c ? c.status : 'not-found',
        stateText: c ? c.stateText : 'This case is no longer in the list of cases.', associatedWith: assoc,
        derivedFrom: d ? { parentCaseId: d.parentCaseId, parentAlias: known.get(d.parentCaseId)?.alias ?? null, parentRevision: d.parentRevision, kind: d.kind, parentIsMember: memberIds.has(d.parentCaseId) } : null,
        addedAt: r.addedAt,
      };
    });
    return { id: p.id, name: p.name, members, createdAt: p.createdAt, updatedAt: p.updatedAt };
  }

  create(name: string): ProjectSummary {
    const clean = this.name(name);
    const index = this.cases.index;
    if (index.projects().length >= MAX_PROJECTS) throw new AppFailure('TOO_LARGE', `A profile keeps at most ${MAX_PROJECTS} projects.`, 'Delete a project that is no longer needed. Its cases are not touched.');
    this.uniqueName(clean, null);
    const id = `prj-${this.ids.next()}`;
    index.createProject(id, clean, this.clock.now());
    return this.summary(id);
  }

  rename(projectId: string, name: string): ProjectSummary {
    this.must(projectId);
    const clean = this.name(name);
    this.uniqueName(clean, projectId);
    this.cases.index.renameProject(projectId, clean, this.clock.now());
    return this.summary(projectId);
  }

  delete(projectId: string): void {
    this.must(projectId);
    this.cases.index.deleteProject(projectId);
  }

  addCase(projectId: string, caseId: string, role: ProjectRole): ProjectDetail {
    this.must(projectId);
    this.role(role);
    const index = this.cases.index;
    if (!index.list().some((r) => r.caseId === caseId)) throw new AppFailure('NOT_FOUND', 'That case is not in the list of cases.', 'Choose a case from the list.');
    const members = index.members(projectId);
    if (members.some((m) => m.caseId === caseId)) throw new AppFailure('BAD_REQUEST', 'That case is already in this project.');
    if (members.length >= MAX_MEMBERS) throw new AppFailure('TOO_LARGE', `A project keeps at most ${MAX_MEMBERS} cases.`);
    index.addMember(projectId, caseId, role, this.clock.now());
    return this.get(projectId);
  }

  setMember(projectId: string, caseId: string, role: ProjectRole, associatedWith: string | null): ProjectDetail {
    this.must(projectId);
    this.role(role);
    const members = this.cases.index.members(projectId);
    if (!members.some((m) => m.caseId === caseId)) throw new AppFailure('NOT_FOUND', 'That case is not in this project.');
    if (associatedWith !== null) {
      if (associatedWith === caseId) throw new AppFailure('BAD_REQUEST', 'A case cannot be associated with itself.');
      if (!members.some((m) => m.caseId === associatedWith)) throw new AppFailure('BAD_REQUEST', 'A case can only be associated with another case of the same project.', 'Add that case to the project first.');
    }
    this.cases.index.setMember(projectId, caseId, role, associatedWith, this.clock.now());
    return this.get(projectId);
  }

  removeCase(projectId: string, caseId: string): ProjectDetail {
    this.must(projectId);
    if (!this.cases.index.members(projectId).some((m) => m.caseId === caseId)) throw new AppFailure('NOT_FOUND', 'That case is not in this project.');
    this.cases.index.removeMember(projectId, caseId, this.clock.now());
    return this.get(projectId);
  }

  /** The Cases list narrowed by a query. It is run here on the stored index: the same for three cases and for a thousand. */
  find(query: CaseQueryView): FoundCase[] {
    const q = this.checked(query);
    const names = new Map(this.cases.index.projects().map((p) => [p.id, p.name]));
    const of = this.cases.index.memberships();
    const wanted = q.projectId ? new Set(this.cases.index.members(q.projectId).map((m) => m.caseId)) : null;
    if (q.projectId && !names.has(q.projectId)) throw new AppFailure('NOT_FOUND', 'That project does not exist.');
    const text = fold(q.text);
    const out: FoundCase[] = [];
    for (const c of this.views.list()) {
      if (text && !fold(c.alias).includes(text)) continue;
      if (wanted && !wanted.has(c.caseId)) continue;
      if (q.pinned !== null && c.pinned !== q.pinned) continue;
      if (!this.stateMatches(c, q.state)) continue;
      // in the order of their names, so that the same case reads the same way every time
      const mine = (of.get(c.caseId) ?? []).map((id) => ({ id, name: names.get(id) ?? '' })).filter((p) => p.name !== '').sort((x, y) => (fold(x.name) < fold(y.name) ? -1 : fold(x.name) > fold(y.name) ? 1 : x.id < y.id ? -1 : 1));
      out.push({ ...c, projects: mine });
    }
    return out;
  }

  filters(): SavedFilterView[] {
    return this.cases.index.savedFilters().map((f) => ({ id: f.id, name: f.name, query: this.read(f.queryJson), createdAt: f.createdAt }));
  }

  saveFilter(name: string, query: CaseQueryView): SavedFilterView[] {
    const clean = this.name(name);
    const q = this.checked(query);
    const index = this.cases.index;
    const same = index.savedFilters().some((f) => fold(f.name) === fold(clean));
    if (!same && index.savedFilters().length >= MAX_FILTERS) throw new AppFailure('TOO_LARGE', `A profile keeps at most ${MAX_FILTERS} saved filters.`, 'Delete one that is no longer needed.');
    index.saveFilter(`flt-${this.ids.next()}`, clean, JSON.stringify(q), this.clock.now());
    return this.filters();
  }

  deleteFilter(filterId: string): SavedFilterView[] {
    this.cases.index.deleteFilter(filterId);
    return this.filters();
  }

  // ---- helpers ----
  private stateMatches(c: CaseListItem, state: CaseQueryView['state']): boolean {
    switch (state) {
      case 'any': return true;
      case 'needs-recovery': return c.status === 'damaged';
      case 'original-missing': return c.status === 'source-missing';
      case 'places-to-review': return c.status === 'ok' && c.reviewMarks > 0;
    }
  }
  private summary(id: string): ProjectSummary {
    const p = this.must(id);
    return { id: p.id, name: p.name, members: p.members, createdAt: p.createdAt, updatedAt: p.updatedAt };
  }
  private must(projectId: string) {
    const p = this.cases.index.project(projectId);
    if (!p) throw new AppFailure('NOT_FOUND', 'That project does not exist.');
    return p;
  }
  private name(raw: string): string {
    const n = raw.replace(/\s+/g, ' ').trim();
    if (n === '') throw new AppFailure('BAD_REQUEST', 'A name cannot be empty.');
    return n;
  }
  private uniqueName(name: string, exceptId: string | null): void {
    if (this.cases.index.projects().some((p) => p.id !== exceptId && fold(p.name) === fold(name))) throw new AppFailure('BAD_REQUEST', 'A project with that name exists.', 'Choose another name.');
  }
  private role(role: string): asserts role is ProjectRole {
    if (!(PROJECT_ROLES as readonly string[]).includes(role)) throw new AppFailure('BAD_REQUEST', 'That role is not one of the roles of a project.');
  }
  private checked(q: CaseQueryView): CaseQueryView {
    if (!STATES.has(q.state)) throw new AppFailure('BAD_REQUEST', 'That state is not one a case can be searched by.');
    return { text: q.text.slice(0, 200), projectId: q.projectId, state: q.state, pinned: q.pinned };
  }
  /** A saved filter that cannot be read is treated as the query that lists everything, never as an error that hides the others. */
  private read(json: string): CaseQueryView {
    try {
      const v = JSON.parse(json) as Partial<CaseQueryView>;
      return {
        text: typeof v.text === 'string' ? v.text.slice(0, 200) : '', projectId: typeof v.projectId === 'string' ? v.projectId : null,
        state: typeof v.state === 'string' && STATES.has(v.state) ? v.state : 'any', pinned: typeof v.pinned === 'boolean' ? v.pinned : null,
      };
    } catch {
      return { text: '', projectId: null, state: 'any', pinned: null };
    }
  }
}
