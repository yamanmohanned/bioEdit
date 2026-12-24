/**
 * G5: projects (named sets of cases kept at profile level), the Cases list narrowed by name, project, state and pin, and saved filters.
 * The expected sets are written in the test from what it did to the cases, never from what the program lists.
 */
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import type { BackupResult, CaseSummary, CopyResult, FoundCase, ProjectDetail, ProjectSummary, SavedFilterView, CaseQueryView, ExportResult } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const ANY: CaseQueryView = { text: '', projectId: null, state: 'any', pinned: null };
const q = (over: Partial<CaseQueryView>): CaseQueryView => ({ ...ANY, ...over });
const FASTA = (tag: string) => `>${tag}1\nACGTACGTAC\n>${tag}2\nACGTACGAAC\n`;
const GAPPED = '>a\nAC--GT-A\n>b\nAC--GTCA\n';
let n = 0;

async function make(harness: Harness, name: string, text = FASTA(name)): Promise<string> {
  return (await importText(harness, `${name}.fasta`, text, { aligned: true, alphabet: 'dna' })).caseId;
}
const find = (harness: Harness, query: CaseQueryView) => harness.ok<FoundCase[]>('cases.find', { query });
const names = (rows: FoundCase[]) => rows.map((r) => r.alias).sort();
const detail = (harness: Harness, projectId: string) => harness.ok<ProjectDetail>('projects.get', { projectId });
const create = (harness: Harness, name: string) => harness.ok<ProjectSummary>('projects.create', { name });

async function world() {
  h = await startHarness();
  const ids = {
    alpha: await make(h, 'alpha reads'), beta: await make(h, 'Beta reference'), gamma: await make(h, 'gamma trace'), delta: await make(h, 'delta'),
  };
  return { harness: h, ids };
}

describe('projects: sets of cases the person makes', () => {
  it('starts with none; a project has a trimmed name, no two share a name (case ignored), and the list is in name order', async () => {
    const { harness } = await world();
    expect(await harness.ok<ProjectSummary[]>('projects.list')).toEqual([]);
    const b = await create(harness, '  Second   run ');
    expect(b).toMatchObject({ name: 'Second run', members: 0 });
    await create(harness, 'First run');
    expect((await harness.ok<ProjectSummary[]>('projects.list')).map((p) => p.name)).toEqual(['First run', 'Second run']);
    expect(await harness.call('projects.create', { name: 'second RUN' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await harness.call('projects.create', { name: '   ' })).toMatchObject({ ok: false });
    expect(await harness.call('projects.create', { name: 'a\nb' })).toMatchObject({ ok: false });
    const renamed = await harness.ok<ProjectSummary>('projects.rename', { projectId: b.id, name: 'Third run' });
    expect(renamed.name).toBe('Third run');
    expect(await harness.call('projects.rename', { projectId: b.id, name: 'first run' })).toMatchObject({ ok: false });
    // a rename to the same name with other letters is the same project, not a clash
    expect(await harness.ok<ProjectSummary>('projects.rename', { projectId: b.id, name: 'THIRD RUN' })).toMatchObject({ id: b.id, name: 'THIRD RUN' });
    expect(await harness.call('projects.rename', { projectId: 'prj-none', name: 'x' })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('adds cases with a role from the fixed list, in the order added, and one case can be in any number of projects', async () => {
    const { harness, ids } = await world();
    const a = await create(harness, 'A');
    const b = await create(harness, 'B');
    await harness.ok('projects.addCase', { projectId: a.id, caseId: ids.alpha, role: 'input' });
    const d = await harness.ok<ProjectDetail>('projects.addCase', { projectId: a.id, caseId: ids.beta, role: 'reference' });
    expect(d.members.map((m) => [m.alias, m.role, m.status, m.associatedWith])).toEqual([['alpha reads', 'input', 'ok', null], ['Beta reference', 'reference', 'ok', null]]);
    await harness.ok('projects.addCase', { projectId: b.id, caseId: ids.alpha, role: 'other' });
    expect((await detail(harness, b.id)).members.map((m) => m.role)).toEqual(['other']);
    expect((await harness.ok<ProjectSummary[]>('projects.list')).map((p) => [p.name, p.members])).toEqual([['A', 2], ['B', 1]]);
    // refused, and nothing changed
    expect(await harness.call('projects.addCase', { projectId: a.id, caseId: ids.alpha, role: 'input' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await harness.call('projects.addCase', { projectId: a.id, caseId: ids.gamma, role: 'friend' })).toMatchObject({ ok: false });
    expect(await harness.call('projects.addCase', { projectId: a.id, caseId: 'no-such-case', role: 'input' })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await harness.call('projects.addCase', { projectId: 'prj-none', caseId: ids.gamma, role: 'input' })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect((await detail(harness, a.id)).members).toHaveLength(2);
    // the role can be changed
    const changed = await harness.ok<ProjectDetail>('projects.setMember', { projectId: a.id, caseId: ids.alpha, role: 'trace', associatedWith: null });
    expect(changed.members[0]).toMatchObject({ caseId: ids.alpha, role: 'trace' });
  });

  it('an association is the person\'s own: it joins two members of one project, is refused for itself or a stranger, and goes when that member is taken out', async () => {
    const { harness, ids } = await world();
    const p = await create(harness, 'P');
    for (const [c, role] of [[ids.alpha, 'input'], [ids.beta, 'reference'], [ids.gamma, 'trace']] as const) await harness.ok('projects.addCase', { projectId: p.id, caseId: c, role });
    // nothing is joined by itself, whatever the names look like
    expect((await detail(harness, p.id)).members.every((m) => m.associatedWith === null)).toBe(true);
    const d = await harness.ok<ProjectDetail>('projects.setMember', { projectId: p.id, caseId: ids.alpha, role: 'input', associatedWith: ids.beta });
    expect(d.members.find((m) => m.caseId === ids.alpha)?.associatedWith).toEqual({ caseId: ids.beta, alias: 'Beta reference' });
    expect(d.members.find((m) => m.caseId === ids.beta)?.associatedWith).toBeNull();
    expect(await harness.call('projects.setMember', { projectId: p.id, caseId: ids.alpha, role: 'input', associatedWith: ids.alpha })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await harness.call('projects.setMember', { projectId: p.id, caseId: ids.alpha, role: 'input', associatedWith: ids.delta })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await harness.call('projects.setMember', { projectId: p.id, caseId: ids.delta, role: 'input', associatedWith: null })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    // taking the associated member out takes the association away, and the other members stay
    const after = await harness.ok<ProjectDetail>('projects.removeCase', { projectId: p.id, caseId: ids.beta });
    expect(after.members.map((m) => [m.caseId, m.associatedWith])).toEqual([[ids.alpha, null], [ids.gamma, null]]);
    expect(await harness.call('projects.removeCase', { projectId: p.id, caseId: ids.beta })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('shows what a case records about where it was made from beside its members, and does not add the parent or join the two', async () => {
    const { harness, ids } = await world();
    const gapped = (await importText(harness, 'gapped.fasta', GAPPED)).caseId;
    const summary = await harness.ok<CaseSummary>('cases.open', { caseId: gapped });
    const copy = await harness.ok<CopyResult>('copy.removeGaps', { caseId: gapped, revision: summary.revision, requestId: `p-${++n}`, scope: { kind: 'file' } });
    const p = await create(harness, 'Derived');
    await harness.ok('projects.addCase', { projectId: p.id, caseId: copy.caseId, role: 'derived' });
    let d = await detail(harness, p.id);
    expect(d.members).toHaveLength(1);
    expect(d.members[0]?.associatedWith).toBeNull();
    expect(d.members[0]?.derivedFrom).toMatchObject({ parentCaseId: gapped, parentAlias: 'gapped', parentRevision: summary.revision, parentIsMember: false });
    // a case made by importing a file records nothing
    await harness.ok('projects.addCase', { projectId: p.id, caseId: ids.delta, role: 'other' });
    d = await detail(harness, p.id);
    expect(d.members.find((m) => m.caseId === ids.delta)?.derivedFrom).toBeNull();
    // when the person adds the parent, the fact says so, and still nothing is associated
    await harness.ok('projects.addCase', { projectId: p.id, caseId: gapped, role: 'input' });
    d = await detail(harness, p.id);
    expect(d.members.find((m) => m.caseId === copy.caseId)?.derivedFrom?.parentIsMember).toBe(true);
    expect(d.members.every((m) => m.associatedWith === null)).toBe(true);
  });

  it('taking a case out of a project and deleting a project change no case: the same revisions, the same list, the same files', async () => {
    const { harness, ids } = await world();
    const p = await create(harness, 'Keep');
    await harness.ok('projects.addCase', { projectId: p.id, caseId: ids.alpha, role: 'input' });
    const before = JSON.stringify(await harness.ok<CaseSummary>('cases.open', { caseId: ids.alpha }));
    const list = JSON.stringify((await harness.ok<{ caseId: string }[]>('cases.list')).map((c) => c.caseId));
    const files = (dir: string) => readdirSync(dir, { recursive: true }).map(String).sort();
    const dir = join(harness.profile, 'cases', ids.alpha);
    const tree = files(dir);
    await harness.ok('projects.removeCase', { projectId: p.id, caseId: ids.alpha });
    await harness.ok('projects.addCase', { projectId: p.id, caseId: ids.alpha, role: 'input' });
    await harness.ok('projects.delete', { projectId: p.id });
    expect(await harness.ok<ProjectSummary[]>('projects.list')).toEqual([]);
    expect(await harness.call('projects.get', { projectId: p.id })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(JSON.stringify(await harness.ok<CaseSummary>('cases.open', { caseId: ids.alpha }))).toBe(before);
    expect(JSON.stringify((await harness.ok<{ caseId: string }[]>('cases.list')).map((c) => c.caseId))).toBe(list);
    expect(files(dir)).toEqual(tree);
  });

  it('nothing of a project is in the case, its backup or an export, and a restored case is in no project', async () => {
    const { harness, ids } = await world();
    const p = await create(harness, 'Zebra-Quasar-7731');
    await harness.ok('projects.addCase', { projectId: p.id, caseId: ids.alpha, role: 'input' });
    await harness.ok('projects.setMember', { projectId: p.id, caseId: ids.alpha, role: 'input', associatedWith: null });
    const s = await harness.ok<CaseSummary>('cases.open', { caseId: ids.alpha });
    const backup = join(harness.work, 'p.ssbackup');
    const made = await harness.ok<BackupResult>('backup.create', { caseId: ids.alpha, grantId: harness.saveGrant(backup) });
    expect(made.verified).toBe(true);
    const fasta = join(harness.work, 'p.fasta');
    await harness.ok<ExportResult>('export.run', { caseId: ids.alpha, revision: s.revision, requestId: `p-${++n}`, grantId: harness.saveGrant(fasta), kind: 'aligned-fasta' });
    const needle = Buffer.from('Zebra-Quasar-7731');
    expect(readFileSync(backup).includes(needle)).toBe(false);
    expect(readFileSync(fasta).includes(needle)).toBe(false);
    const restored = await harness.ok<{ caseId: string }>('backup.restore', { grantId: harness.openGrant(backup) });
    expect((await detail(harness, p.id)).members.map((m) => m.caseId)).toEqual([ids.alpha]);
    expect((await find(harness, q({ projectId: p.id }))).map((c) => c.caseId)).toEqual([ids.alpha]);
    expect((await find(harness, ANY)).find((c) => c.caseId === restored.caseId)?.projects).toEqual([]);
    // the files of the case hold no table of projects
    await harness.close();
    const raw = new DatabaseSync(join(harness.profile, 'cases', ids.alpha, 'case.db'), { readOnly: true });
    try {
      const tables = (raw.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name);
      expect(tables.filter((t) => /project|filter/.test(t))).toEqual([]);
    } finally { raw.close(); }
    // and no file of the case holds the name of the project
    let scanned = 0;
    for (const f of readdirSync(join(harness.profile, 'cases', ids.alpha), { recursive: true, withFileTypes: true })) {
      if (!f.isFile()) continue;
      scanned++;
      expect(readFileSync(join(f.parentPath, f.name)).includes(needle), f.name).toBe(false);
    }
    expect(scanned).toBeGreaterThan(1);
    await harness.restart();
  });
});

describe('projects: they outlive a closed program and a removed case, and belong to one profile', () => {
  it('are the same after the program is closed and opened, with the roles, associations, saved filters and the order', async () => {
    const { harness, ids } = await world();
    const p = await create(harness, 'Kept');
    await harness.ok('projects.addCase', { projectId: p.id, caseId: ids.alpha, role: 'input' });
    await harness.ok('projects.addCase', { projectId: p.id, caseId: ids.beta, role: 'reference' });
    await harness.ok('projects.setMember', { projectId: p.id, caseId: ids.alpha, role: 'input', associatedWith: ids.beta });
    await harness.ok('filters.save', { name: 'Mine', query: q({ text: 'alpha', projectId: p.id, pinned: false }) });
    const before = await detail(harness, p.id);
    await harness.restart();
    expect(await detail(harness, p.id)).toEqual(before);
    expect((await harness.ok<SavedFilterView[]>('filters.list')).map((f) => [f.name, f.query])).toEqual([['Mine', q({ text: 'alpha', projectId: p.id, pinned: false })]]);
  });

  it('another profile sees none of it', async () => {
    const { harness, ids } = await world();
    const p = await create(harness, 'Mine alone');
    await harness.ok('projects.addCase', { projectId: p.id, caseId: ids.alpha, role: 'input' });
    await harness.ok('filters.save', { name: 'Mine', query: ANY });
    const other = await startHarness();
    try {
      expect(await other.ok<ProjectSummary[]>('projects.list')).toEqual([]);
      expect(await other.ok<SavedFilterView[]>('filters.list')).toEqual([]);
      expect(await other.call('projects.get', { projectId: p.id })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    } finally { await other.close(); }
  });

  it('a member whose case is gone is shown as such and can be taken out; the rest of the project is intact', async () => {
    const { harness, ids } = await world();
    const p = await create(harness, 'Survivor');
    for (const c of [ids.alpha, ids.beta, ids.gamma]) await harness.ok('projects.addCase', { projectId: p.id, caseId: c, role: 'other' });
    await harness.ok('projects.setMember', { projectId: p.id, caseId: ids.alpha, role: 'other', associatedWith: ids.gamma });
    // the folder of one case is removed by hand: it is still in the list and needs recovery
    await harness.close();
    rmSync(join(harness.profile, 'cases', ids.beta), { recursive: true, force: true });
    // the row of another is gone from the list of cases
    const raw = new DatabaseSync(join(harness.profile, 'index.db'));
    try { raw.prepare('DELETE FROM cases WHERE case_id=?').run(ids.gamma); } finally { raw.close(); }
    await harness.restart();
    const d = await detail(harness, p.id);
    expect(d.members.map((m) => [m.caseId, m.alias, m.status])).toEqual([[ids.alpha, 'alpha reads', 'ok'], [ids.beta, 'Beta reference', 'damaged'], [ids.gamma, null, 'not-found']]);
    expect(d.members[2]?.stateText).toBe('This case is no longer in the list of cases.');
    // the association to the missing case is still the person's, and is shown with no name
    expect(d.members[0]?.associatedWith).toEqual({ caseId: ids.gamma, alias: null });
    // the list of cases never lists the one that is not in it, and says the other needs recovery
    expect((await find(harness, q({ projectId: p.id }))).map((c) => [c.alias, c.status]).sort()).toEqual([['Beta reference', 'damaged'], ['alpha reads', 'ok']].sort());
    const left = await harness.ok<ProjectDetail>('projects.removeCase', { projectId: p.id, caseId: ids.gamma });
    expect(left.members.map((m) => m.caseId)).toEqual([ids.alpha, ids.beta]);
    expect(left.members[0]?.associatedWith).toBeNull();
    // the project can still be changed and a case added
    await harness.ok('projects.addCase', { projectId: p.id, caseId: ids.delta, role: 'other' });
    expect((await detail(harness, p.id)).members).toHaveLength(3);
  });
});

describe('the Cases list narrowed by a query', () => {
  it('finds a case by the text of its name, ignoring case and extra spaces, and by nothing else in it', async () => {
    const { harness, ids } = await world();
    expect(names(await find(harness, q({ text: 'BETA' })))).toEqual(['Beta reference']);
    expect(names(await find(harness, q({ text: '  alpha   READS ' })))).toEqual(['alpha reads']);
    expect(names(await find(harness, q({ text: 'a' })))).toEqual(['Beta reference', 'alpha reads', 'delta', 'gamma trace'].sort());
    expect(await find(harness, q({ text: 'alpha1' }))).toEqual([]); // a record name is not a case name
    expect(names(await find(harness, ANY))).toEqual(['Beta reference', 'alpha reads', 'delta', 'gamma trace'].sort());
    expect(ids.alpha).toBeTruthy();
  });

  it('finds by project, by pin, and by the three states, and the combination of them is their intersection', async () => {
    const { harness, ids } = await world();
    const p = await create(harness, 'Group');
    for (const c of [ids.alpha, ids.beta, ids.gamma]) await harness.ok('projects.addCase', { projectId: p.id, caseId: c, role: 'other' });
    await harness.ok('cases.pin', { caseId: ids.beta, pinned: true });
    await harness.ok('cases.pin', { caseId: ids.delta, pinned: true });
    // places to review: a check on alpha finds the N
    await harness.close();
    await harness.restart();
    const withN = await make(harness, 'with n', '>x\nACGTNACGTA\n>y\nACGTACGTAA\n');
    const s = await harness.ok<CaseSummary>('cases.open', { caseId: withN });
    await harness.ok('review.run', { caseId: withN, revision: s.revision, provider: 'deterministic', checks: ['ambiguous-symbols'] });
    // an original that is missing: its snapshot file is removed from the folder
    const sourceDir = join(harness.profile, 'cases', ids.delta, 'sources');
    for (const f of readdirSync(sourceDir).filter((x) => x.endsWith('.src'))) rmSync(join(sourceDir, f), { force: true });
    // a folder that is gone
    rmSync(join(harness.profile, 'cases', ids.gamma), { recursive: true, force: true });
    expect(names(await find(harness, q({ projectId: p.id })))).toEqual(['Beta reference', 'alpha reads', 'gamma trace'].sort());
    expect(names(await find(harness, q({ pinned: true })))).toEqual(['Beta reference', 'delta']);
    expect(names(await find(harness, q({ pinned: false })))).toEqual(['alpha reads', 'gamma trace', 'with n']);
    expect(names(await find(harness, q({ state: 'needs-recovery' })))).toEqual(['gamma trace']);
    expect(names(await find(harness, q({ state: 'original-missing' })))).toEqual(['delta']);
    expect(names(await find(harness, q({ state: 'places-to-review' })))).toEqual(['with n']);
    expect(names(await find(harness, q({ projectId: p.id, pinned: true })))).toEqual(['Beta reference']);
    expect(names(await find(harness, q({ projectId: p.id, state: 'needs-recovery' })))).toEqual(['gamma trace']);
    expect(names(await find(harness, q({ projectId: p.id, text: 'reference', pinned: false })))).toEqual([]);
    expect(await harness.call('cases.find', { query: q({ projectId: 'prj-none' }) })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await harness.call('cases.find', { query: { ...ANY, state: 'stale' } })).toMatchObject({ ok: false });
    // each result says which projects it is in
    const second = await create(harness, 'Another');
    await harness.ok('projects.addCase', { projectId: second.id, caseId: ids.beta, role: 'other' });
    const rows = await find(harness, q({ text: 'beta' }));
    // in the order of the names of the projects, whatever their ids are
    expect(rows[0]?.projects).toEqual([{ id: second.id, name: 'Another' }, { id: p.id, name: 'Group' }]);
    expect((await find(harness, q({ text: 'delta' })))[0]?.projects).toEqual([]);
  });

  it('gives for a hundred cases what a plain count of them gives, and is no different for three', async () => {
    h = await startHarness();
    const harness = h;
    const wanted: string[] = [];
    const all: string[] = [];
    for (let i = 0; i < 100; i++) {
      const name = `run ${String(i).padStart(3, '0')} ${i % 7 === 0 ? 'blue' : 'red'}`;
      all.push(name);
      if (i % 7 === 0 && i % 2 === 0) wanted.push(name);
      await make(harness, name, `>r\n${'ACGT'.repeat(3)}\n`);
    }
    const rows = await find(harness, ANY);
    expect(rows).toHaveLength(100);
    expect(names(await find(harness, q({ text: 'BLUE' })))).toEqual(all.filter((x) => x.endsWith('blue')).sort());
    const blueEven = (await find(harness, q({ text: 'blue' }))).filter((c) => Number(/run (\d+)/.exec(c.alias)?.[1]) % 2 === 0);
    expect(names(blueEven)).toEqual(wanted.sort());
    const pick = rows.find((c) => c.alias === 'run 042 blue');
    expect(pick).toBeDefined();
    const p = await create(harness, 'Picked');
    await harness.ok('projects.addCase', { projectId: p.id, caseId: pick?.caseId, role: 'input' });
    expect(names(await find(harness, q({ projectId: p.id })))).toEqual(['run 042 blue']);
  }, 180_000);
});

describe('saved filters', () => {
  it('are kept under a name, run again as the same query, replaced when the name is used again (case ignored), and deleted', async () => {
    const { harness, ids } = await world();
    const p = await create(harness, 'Group');
    await harness.ok('projects.addCase', { projectId: p.id, caseId: ids.alpha, role: 'input' });
    const query = q({ text: 'a', projectId: p.id, pinned: false });
    const saved = await harness.ok<SavedFilterView[]>('filters.save', { name: '  My   filter ', query });
    expect(saved.map((f) => [f.name, f.query])).toEqual([['My filter', query]]);
    // the saved query gives the same cases as the same words typed again
    expect(names(await find(harness, saved[0]?.query as CaseQueryView))).toEqual(names(await find(harness, query)));
    expect(names(await find(harness, query))).toEqual(['alpha reads']);
    const again = await harness.ok<SavedFilterView[]>('filters.save', { name: 'MY FILTER', query: q({ state: 'needs-recovery' }) });
    expect(again).toHaveLength(1);
    expect(again[0]?.query).toEqual(q({ state: 'needs-recovery' }));
    await harness.ok('filters.save', { name: 'Other', query: ANY });
    expect((await harness.ok<SavedFilterView[]>('filters.list')).map((f) => f.name)).toEqual(['My filter', 'Other']); // the name it was first saved under is kept
    const left = await harness.ok<SavedFilterView[]>('filters.delete', { filterId: again[0]?.id });
    expect(left.map((f) => f.name)).toEqual(['Other']);
    expect(await harness.ok<SavedFilterView[]>('filters.delete', { filterId: 'flt-none' })).toHaveLength(1);
  });

  it('are at most twenty, said plainly when the twenty-first is asked for, and a name in use can still be replaced then', async () => {
    const { harness } = await world();
    for (let i = 1; i <= 20; i++) await harness.ok('filters.save', { name: `f${i}`, query: q({ text: String(i) }) });
    const refused = await harness.call('filters.save', { name: 'f21', query: ANY });
    expect(refused).toMatchObject({ ok: false, error: { code: 'TOO_LARGE' } });
    expect(await harness.ok<SavedFilterView[]>('filters.list')).toHaveLength(20);
    const replaced = await harness.ok<SavedFilterView[]>('filters.save', { name: 'F7', query: q({ text: 'seven' }) });
    expect(replaced).toHaveLength(20);
    expect(replaced.find((f) => f.name === 'f7')?.query.text).toBe('seven');
  });

  it('a stored query that cannot be read lists everything and does not hide the other filters', async () => {
    const { harness } = await world();
    await harness.ok('filters.save', { name: 'Good', query: q({ text: 'alpha' }) });
    await harness.ok('filters.save', { name: 'Broken', query: ANY });
    await harness.close();
    const raw = new DatabaseSync(join(harness.profile, 'index.db'));
    try { raw.prepare("UPDATE saved_filter SET query_json='{not json' WHERE name='Broken'").run(); } finally { raw.close(); }
    await harness.restart();
    const list = await harness.ok<SavedFilterView[]>('filters.list');
    expect(list.map((f) => [f.name, f.query.text])).toEqual([['Broken', ''], ['Good', 'alpha']]);
    expect(list.find((f) => f.name === 'Broken')?.query).toEqual(ANY);
  });
});
