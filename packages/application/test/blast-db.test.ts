/**
 * C2: BLAST databases built inside the program with makeblastdb. The oracles are BLAST+ run by hand: what blastdbcmd prints for the
 * database the program built must be the records it was built from; a search of that database must give the hits that blastn and
 * blastp print when run directly on the same database, and the hits of a database made by hand from the same file. Damage is made on
 * purpose (a cut-off file, a missing file, an added file, a missing description) and must be found; only folders the program built
 * are ever listed or removed. Skipped, with the reason, when BLAST+ is not installed.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findBlast } from '@seqstudio/adapters';
import type { BlastDbBuilt, BlastDbView, BlastResult } from '@seqstudio/contracts';
import { importText, startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const inst = findBlast();
const have = inst.dir !== null && inst.problems.length === 0;
const d = have ? describe : describe.skip;

let seed = 2024;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 12; };
const dna = (n: number) => Array.from({ length: n }, () => 'ACGT'[rnd() % 4]).join('');
const aa = (n: number) => Array.from({ length: n }, () => 'ACDEFGHIKLMNPQRSTVWY'[rnd() % 20]).join('');
const params = { program: 'blastn' as const, task: 'blastn' as const, evalue: 1e-10, maxTargets: 20, filter: false };

let rid = 0;
const request = () => `c2-${++rid}-${Date.now()}`;
const dbRoot = (harness: Harness) => join(harness.profile, 'blast-databases');
const prefixOf = (harness: Harness, id: string) => join(dbRoot(harness), id, 'db');
const tool = (name: string) => inst.tools[name as 'blastn']!.path;
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

const list = (harness: Harness) => harness.ok<BlastDbView[]>('analysis.blastDbList');
async function buildFrom(harness: Harness, caseId: string, revision: string, recordIds: string[], name: string, requestId = request()): Promise<BlastDbBuilt> {
  return harness.ok<BlastDbBuilt>('analysis.blastDbBuild', { requestId, name, source: { kind: 'records', caseId, revision, recordIds } });
}
/** The sequences of a database as BLAST+ itself prints them: [id, description, residues]. */
function dump(prefix: string): string[][] {
  const r = spawnSync(tool('blastdbcmd'), ['-db', prefix, '-entry', 'all', '-outfmt', '%a\t%t\t%s'], { encoding: 'utf8' });
  expect(r.status).toBe(0);
  return r.stdout.trim().split(/\r?\n/).filter(Boolean).map((l) => l.split('\t'));
}
/** blastn or blastp run by hand on a database prefix. */
function direct(program: 'blastn' | 'blastp', prefix: string, queryFile: string, extra: string[]): string[][] {
  const r = spawnSync(tool(program), ['-db', prefix, '-query', queryFile, '-outfmt', '6 sseqid qstart qend sstart send evalue bitscore', '-evalue', '1e-10', ...extra], { encoding: 'utf8' });
  expect(r.status).toBe(0);
  return r.stdout.trim().split(/\r?\n/).filter(Boolean).map((l) => l.split('\t'));
}
const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-300, 0.01 * Math.max(Math.abs(a), Math.abs(b)));

d('BLAST databases built in the program', () => {
  const work = mkdtempSync(join(tmpdir(), 'blast-db-'));
  const seqA = dna(500), seqB = dna(420), seqC = dna(380);

  it('builds a nucleotide database from records, and BLAST+ itself reads back exactly those records', async () => {
    h = await startHarness();
    expect(await list(h)).toEqual([]);
    // an alignment of three rows, 423 columns wide: row B has three gap columns, row C is lower case; names with spaces and punctuation
    const rowA = seqA.slice(0, 423);
    const rowB = `${seqB.slice(0, 100)}--${seqB.slice(100, 300)}-${seqB.slice(300)}`;
    const rowC = `${seqC.toLowerCase()}${'n'.repeat(43)}`;
    expect([rowA.length, rowB.length, rowC.length]).toEqual([423, 423, 423]);
    const text = `>rec A | first, 100%\n${rowA}\n>rec B\n${rowB}\n>rec c lower\n${rowC}\n`;
    const { caseId, summary } = await importText(h, 'db1.fasta', text, { aligned: true });
    const ids = summary.records.map((r) => r.id);
    const before = JSON.stringify(await h.ok('cases.open', { caseId }));
    const made = await buildFrom(h, caseId, summary.revision, ids, 'My first database');
    const ungapped = [rowA, rowB, rowC].map((r) => r.replace(/-/g, ''));
    expect(made.db).toMatchObject({ name: 'My first database', molecule: 'nucleotide', sequences: 3, letters: ungapped.reduce((n, s) => n + s.length, 0), state: 'ok', problem: null, builtWith: inst.version, installed: inst.version, sourceKind: 'records' });
    expect(made.db.source).toMatch(/^3 records of “/);
    expect(made.db.bytes).toBeGreaterThan(0);
    expect(made.warnings.join(' ')).toMatch(/Gaps were removed/);
    // BLAST+ run by hand on the database prints the records: ids s1..s3, the names as descriptions, the residues (upper case)
    const rows = dump(prefixOf(h, made.db.id));
    expect(rows).toEqual(summary.records.map((r, i) => [`s${i + 1}`, r.header, ungapped[i]!.toUpperCase()]));
    // listed, and the searched case is untouched
    expect(await list(h)).toEqual([made.db]);
    expect(JSON.stringify(await h.ok('cases.open', { caseId }))).toBe(before);
    // the folder holds the database files and its description, and nothing is left from the build
    const names = readdirSync(join(dbRoot(h), made.db.id)).sort();
    expect(names).toContain('manifest.json');
    expect(names.filter((n) => n.startsWith('db.')).length).toBeGreaterThanOrEqual(3);
    expect(readdirSync(dbRoot(h)).filter((n) => n.startsWith('.building-'))).toEqual([]);
    const manifest = JSON.parse(readFileSync(join(dbRoot(h), made.db.id, 'manifest.json'), 'utf8')) as Record<string, any>;
    expect(manifest).toMatchObject({ format: 1, name: 'My first database', molecule: 'nucleotide', sequences: 3, blastVersion: inst.version, source: { kind: 'records', caseId, revision: summary.revision } });
    expect(manifest['argv']).toEqual(expect.arrayContaining(['-dbtype', 'nucl', '-parse_seqids']));
    expect(manifest['files'].map((f: { name: string }) => f.name)).toEqual(names.filter((n) => n.startsWith('db.')));
  }, 120_000);

  it('searches a database it built and gets the hits blastn prints on that database, and those of a database made by hand from the same file', async () => {
    h = await startHarness();
    const fa = writeFixture(work, 'ref.fasta', `>chrA first\n${seqA}\n>chrB second\n${seqB}\n>chrC third\n${seqC}\n`);
    const made = await h.ok<BlastDbBuilt>('analysis.blastDbBuild', { requestId: request(), name: 'ref set', source: { kind: 'fasta', grantId: h.openGrant(fa) } });
    expect(made.db).toMatchObject({ sequences: 3, letters: 500 + 420 + 380, sourceKind: 'fasta', source: 'FASTA file “ref.fasta”', state: 'ok' });
    const manifest = JSON.parse(readFileSync(join(dbRoot(h), made.db.id, 'manifest.json'), 'utf8')) as { source: { sha256: string; bytes: number } };
    expect(manifest.source).toMatchObject({ kind: 'fasta', fileName: 'ref.fasta', sha256: sha(readFileSync(fa)), bytes: readFileSync(fa).length });

    const q1 = seqA.slice(120, 260), q2 = seqC.slice(10, 90);
    const { caseId, summary } = await importText(h, 'q.fasta', `>query one\n${dna(15)}${q1}${dna(15)}\n>query two\n${q2}\n>query none\n${dna(70)}\n`, { aligned: false });
    const qids = summary.records.map((r) => r.id);
    const viaBuilt = await h.ok<BlastResult>('analysis.blast', { caseId, revision: summary.revision, recordIds: qids, subject: { kind: 'built', dbId: made.db.id }, params });
    expect(viaBuilt.database).toMatchObject({ kind: 'database', name: 'ref set', molecule: 'nucleotide', sequences: 3, letters: 1300, sha256: sha(readFileSync(fa)) });
    expect(viaBuilt.database.integrity).toMatch(/size-checked.*sizes they had when it was built/);
    expect(viaBuilt.argv).toContain('<database>');
    expect(JSON.stringify(viaBuilt)).not.toContain(h.profile);

    // 1. blastn run by hand on the same database, with the same settings
    const qf = writeFixture(work, 'q.fa', `>q1\n${dna(0)}${(await rowsOfQuery(h, caseId, qids[0]!))}\n>q2\n${q2}\n>q3\n${(await rowsOfQuery(h, caseId, qids[2]!))}\n`);
    const hand = direct('blastn', prefixOf(h, made.db.id), qf, ['-task', 'blastn', '-dust', 'no']);
    expect(hand).toHaveLength(viaBuilt.hits.length);
    viaBuilt.hits.forEach((x, i) => {
      const [sid, qs, qe, ss, se, ev, bs] = hand[i] as string[];
      expect([x.subjectId, x.qStart, x.qEnd, x.sStart, x.sEnd]).toEqual([sid, Number(qs), Number(qe), Number(ss), Number(se)]);
      expect(close(x.evalue, Number(ev))).toBe(true);
      expect(close(x.bitScore, Number(bs))).toBe(true);
    });
    expect(viaBuilt.hits.map((x) => x.subjectName)).toEqual(['chrA first', 'chrC third']);

    // 2. a database made by hand with makeblastdb from the same file, searched through the program as "a BLAST database"
    const mine = join(work, 'byhand');
    mkdirSync(mine, { recursive: true });
    writeFileSync(join(mine, 'ref.fa'), readFileSync(fa));
    const mk = spawnSync(tool('makeblastdb'), ['-in', 'ref.fa', '-dbtype', 'nucl', '-out', 'hand', '-parse_seqids'], { cwd: mine });
    expect(mk.status).toBe(0);
    const viaHand = await h.ok<BlastResult>('analysis.blast', { caseId, revision: summary.revision, recordIds: qids, subject: { kind: 'database', grantId: h.openGrant(join(mine, 'hand.nin')) }, params });
    // the program names its subjects s1, s2 ... and keeps the whole header as the description; a database made by hand from the same
    // file keeps the file's own first word as the id: the full header is the same, and so is every number and every aligned text
    const key = (r: BlastResult, header: (x: BlastResult['hits'][number]) => string) => r.hits.map((x) => [header(x), x.qStart, x.qEnd, x.sStart, x.sEnd, x.evalue, x.bitScore, x.score, x.identityPct, x.qseq, x.hseq, x.midline]);
    const whole = (x: BlastResult['hits'][number]) => x.subjectName;
    const handHeader = (x: BlastResult['hits'][number]) => `${x.subjectId} ${x.subjectName}`;
    expect(key(viaHand, handHeader)).toEqual(key(viaBuilt, whole));
    expect(viaHand.hits.map((x) => x.subjectId)).toEqual(['chrA', 'chrC']);
    // and both equal a search of the FASTA file itself
    const viaFasta = await h.ok<BlastResult>('analysis.blast', { caseId, revision: summary.revision, recordIds: qids, subject: { kind: 'fasta', grantId: h.openGrant(fa) }, params });
    expect(key(viaFasta, whole)).toEqual(key(viaBuilt, whole));
    // a program that does not fit the database is refused, naming it
    expect(await h.call('analysis.blast', { caseId, revision: summary.revision, recordIds: qids, subject: { kind: 'built', dbId: made.db.id }, params: { program: 'blastx', evalue: 1, maxTargets: 5, filter: false } })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED', message: expect.stringContaining('ref set') } });
  }, 120_000);

  it('builds a protein database from records and gives the hits blastp prints', async () => {
    h = await startHarness();
    const p1 = aa(240), p2 = aa(200);
    const { caseId, summary } = await importText(h, 'prot.fasta', `>protein one\n${p1}\n>protein two\n${p2}\n`, { aligned: false, alphabet: 'protein' });
    const made = await buildFrom(h, caseId, summary.revision, summary.records.map((r) => r.id), 'proteins');
    expect(made.db).toMatchObject({ molecule: 'protein', sequences: 2, letters: 440, state: 'ok' });
    expect(dump(prefixOf(h, made.db.id))).toEqual([['s1', 'protein one', p1], ['s2', 'protein two', p2]]);
    const qtext = `${aa(8)}${p2.slice(30, 150)}${aa(8)}`;
    const q = await importText(h, 'pq.fasta', `>protein query\n${qtext}\n`, { aligned: false, alphabet: 'protein' });
    const r = await h.ok<BlastResult>('analysis.blast', { caseId: q.caseId, revision: q.summary.revision, recordIds: [q.summary.records[0]!.id], subject: { kind: 'built', dbId: made.db.id }, params: { program: 'blastp', evalue: 1e-10, maxTargets: 5, filter: false } });
    const hand = direct('blastp', prefixOf(h, made.db.id), writeFixture(work, 'pq.fa', `>q1\n${qtext}\n`), ['-seg', 'no']);
    expect(hand).toHaveLength(1);
    expect(r.hits).toHaveLength(1);
    const [sid, qs, qe, ss, se, ev, bs] = hand[0] as string[];
    expect([r.hits[0]!.subjectId, r.hits[0]!.qStart, r.hits[0]!.qEnd, r.hits[0]!.sStart, r.hits[0]!.sEnd]).toEqual([sid, Number(qs), Number(qe), Number(ss), Number(se)]);
    expect(close(r.hits[0]!.evalue, Number(ev)) && close(r.hits[0]!.bitScore, Number(bs))).toBe(true);
    expect(r.hits[0]!.subjectName).toBe('protein two');
    // a protein database cannot be searched with blastn
    expect(await h.call('analysis.blast', { caseId: q.caseId, revision: q.summary.revision, recordIds: [q.summary.records[0]!.id], subject: { kind: 'built', dbId: made.db.id }, params })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
  }, 120_000);

  it('stores RNA records as DNA and says so, and refuses a case whose kind of sequence is not known', async () => {
    h = await startHarness();
    const rna = seqA.slice(0, 200).replace(/T/g, 'U');
    const { caseId, summary } = await importText(h, 'rna.fasta', `>an rna\n${rna}\n`, { aligned: false, alphabet: 'rna' });
    const made = await buildFrom(h, caseId, summary.revision, [summary.records[0]!.id], 'rna set');
    expect(made.warnings).toEqual(['RNA records were stored as DNA (U read as T).']);
    expect(dump(prefixOf(h, made.db.id))).toEqual([['s1', 'an rna', seqA.slice(0, 200)]]);
    const unknown = await importText(h, 'unk.fasta', `>who knows\n${seqA.slice(0, 50)}\n`, { aligned: false, alphabet: 'unknown' });
    expect(await h.call('analysis.blastDbBuild', { requestId: request(), name: 'unknown kind', source: { kind: 'records', caseId: unknown.caseId, revision: unknown.summary.revision, recordIds: [unknown.summary.records[0]!.id] } })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect((await list(h)).length).toBe(1);
  }, 60_000);

  it('finds a cut-off file, a missing file, an added file and a missing description, refuses to search them, and removes only what it built', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'dmg.fasta', `>d1\n${seqA}\n>d2\n${seqB}\n`, { aligned: false });
    const ids = summary.records.map((r) => r.id);
    const mk = async (name: string) => (await buildFrom(h!, caseId, summary.revision, ids, name)).db;
    const a = await mk('cut off'), b = await mk('missing file'), c = await mk('added file'), e = await mk('no description'), good = await mk('good one');
    const f = (db: BlastDbView, file: string) => join(dbRoot(h!), db.id, file);
    writeFileSync(f(a, 'db.nsq'), readFileSync(f(a, 'db.nsq')).subarray(0, 40));
    rmSync(f(b, 'db.nhr'));
    writeFileSync(f(c, 'db.extra'), 'x');
    rmSync(f(e, 'manifest.json'));
    const views = new Map((await list(h)).map((v) => [v.name === e.id ? 'no description' : v.name, v] as const));
    expect(views.get('cut off')).toMatchObject({ state: 'damaged', problem: expect.stringMatching(/^db\.nsq has 40 bytes; it had \d[\d,]* when the database was built\. It is not used\.$/) });
    expect(views.get('missing file')).toMatchObject({ state: 'damaged', problem: 'db.nhr is missing. It is not used.' });
    expect(views.get('added file')).toMatchObject({ state: 'damaged', problem: 'db.extra is not one of the files the database was built with. It is not used.' });
    expect(views.get('no description')).toMatchObject({ id: e.id, state: 'incomplete' });
    expect(views.get('good one')).toMatchObject({ state: 'ok', problem: null });
    // a description that says something else than the files hold: the sizes agree, but BLAST+ reads another number of sequences
    const odd = await mk('odd description');
    const mp = f(odd, 'manifest.json');
    writeFileSync(mp, readFileSync(mp, 'utf8').replace('"sequences": 2', '"sequences": 3'));
    expect((await list(h)).find((v) => v.id === odd.id)).toMatchObject({ state: 'ok', sequences: 3 });
    // each damaged one is refused before BLAST+ runs, and the good one still searches
    const q = await importText(h, 'dq.fasta', `>q\n${seqA.slice(40, 140)}\n`, { aligned: false });
    const search = (db: BlastDbView) => h!.call<BlastResult>('analysis.blast', { caseId: q.caseId, revision: q.summary.revision, recordIds: [q.summary.records[0]!.id], subject: { kind: 'built', dbId: db.id }, params });
    for (const bad of [a, b, c, e]) expect(await search(bad)).toMatchObject({ ok: false, error: { code: expect.stringMatching(/IO_ERROR|NOT_FOUND/) } });
    expect(await search(a)).toMatchObject({ error: { message: expect.stringContaining('damaged') } });
    expect((await search(good)).ok).toBe(true);
    expect(await search(odd)).toMatchObject({ ok: false, error: { code: 'IO_ERROR', message: expect.stringContaining('reads the database “odd description” differently') } });
    await h.ok('analysis.blastDbRemove', { dbId: odd.id });

    // a folder this program did not build is not listed and is never touched; removing needs the name of a database it built
    const foreign = join(dbRoot(h), 'my-own-databases');
    mkdirSync(foreign);
    writeFileSync(join(foreign, 'keep.txt'), 'keep');
    expect((await list(h)).map((v) => v.name).sort()).toEqual(['added file', 'cut off', 'good one', 'missing file', e.id].sort());
    expect(await h.call('analysis.blastDbRemove', { dbId: '../cases' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await h.call('analysis.blastDbRemove', { dbId: 'my-own-databases' })).toMatchObject({ ok: false });
    expect(await h.call('analysis.blastDbRemove', { dbId: 'db-000000000000' })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(existsSync(join(foreign, 'keep.txt'))).toBe(true);
    for (const bad of [a, b, c, e]) await h.ok('analysis.blastDbRemove', { dbId: bad.id });
    const left = await h.ok<BlastDbView[]>('analysis.blastDbRemove', { dbId: good.id });
    expect(left).toEqual([]);
    expect(readdirSync(dbRoot(h)).sort()).toEqual(['my-own-databases']);
    expect(readFileSync(join(foreign, 'keep.txt'), 'utf8')).toBe('keep');
  }, 180_000);

  it('refuses a duplicate name, repeats a request without a second database, refuses a request reused for another, and clears what an interrupted build left', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'dup.fasta', `>d1\n${seqA}\n>d2\n${seqB}\n`, { aligned: false });
    const ids = summary.records.map((r) => r.id);
    const rq = request();
    const a = await buildFrom(h, caseId, summary.revision, ids, 'Same Name', rq);
    expect((await buildFrom(h, caseId, summary.revision, ids, 'Same Name', rq)).db).toEqual(a.db);
    expect((await list(h)).length).toBe(1);
    expect(await h.call('analysis.blastDbBuild', { requestId: rq, name: 'Same Name', source: { kind: 'records', caseId, revision: summary.revision, recordIds: [ids[0]] } })).toMatchObject({ ok: false, error: { code: 'REQUEST_REUSED' } });
    expect(await h.call('analysis.blastDbBuild', { requestId: request(), name: '  same   NAME ', source: { kind: 'records', caseId, revision: summary.revision, recordIds: ids } })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST', message: expect.stringContaining('already exists') } });
    // refusals before anything is built
    expect(await h.call('analysis.blastDbBuild', { requestId: request(), name: 'x', source: { kind: 'records', caseId, revision: summary.revision, recordIds: [ids[0], ids[0]] } })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await h.call('analysis.blastDbBuild', { requestId: request(), name: 'x', source: { kind: 'records', caseId, revision: summary.revision, recordIds: ['nope'] } })).toMatchObject({ ok: false, error: { code: 'UNKNOWN_RECORD' } });
    expect(await h.call('analysis.blastDbBuild', { requestId: request(), name: '   ', source: { kind: 'records', caseId, revision: summary.revision, recordIds: ids } })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    const gaps = await importText(h, 'gaps.fasta', `>only gaps\n${'-'.repeat(20)}\n>ok\n${dna(20)}\n`, { aligned: true });
    expect(await h.call('analysis.blastDbBuild', { requestId: request(), name: 'gaps', source: { kind: 'records', caseId: gaps.caseId, revision: gaps.summary.revision, recordIds: [gaps.summary.records[0]!.id] } })).toMatchObject({ ok: false, error: { code: 'OUT_OF_RANGE' } });
    expect(await h.call('analysis.blastDbBuild', { requestId: request(), name: 'nofasta', source: { kind: 'fasta', grantId: h.openGrant(writeFixture(work, 'not.txt', 'hello there\n')) } })).toMatchObject({ ok: false });
    expect((await list(h)).length).toBe(1);
    // an interrupted build leaves a folder with a dot name: listing clears it, and does not touch the finished database
    const stale = join(dbRoot(h), '.building-db-123456789abc');
    mkdirSync(stale);
    writeFileSync(join(stale, 'db.nsq'), 'half');
    expect((await list(h)).length).toBe(1);
    expect(existsSync(stale)).toBe(false);
  }, 120_000);

  it.skipIf(process.platform === 'win32')('stops on request: no database, no working folder, and the same request can be made again', async () => {
    const wrapper = mkdtempSync(join(tmpdir(), 'blast-wrap-'));
    const saved = process.env['SEQSTUDIO_BLAST_DIR'];
    try {
      for (const t of ['blastn', 'blastp', 'blastx', 'tblastn', 'blastdbcmd']) symlinkSync(join(inst.dir as string, t), join(wrapper, t));
      // makeblastdb answers `-version` as the real program, but a build hangs (the wrapper becomes a `sleep`, which a stop ends at once)
      writeFileSync(join(wrapper, 'makeblastdb'), `#!/bin/sh\nif [ "$1" = "-version" ]; then exec "${join(inst.dir as string, 'makeblastdb')}" "$@"; fi\nexec sleep 20\n`);
      chmodSync(join(wrapper, 'makeblastdb'), 0o755);
      process.env['SEQSTUDIO_BLAST_DIR'] = wrapper;
      h = await startHarness();
      const { caseId, summary } = await importText(h, 'stop.fasta', `>s1\n${seqA}\n>s2\n${seqB}\n`, { aligned: false });
      const ids = summary.records.map((r) => r.id);
      const rq = request();
      const running = h.call('analysis.blastDbBuild', { jobId: 'job-db-stop', requestId: rq, name: 'to stop', source: { kind: 'records', caseId, revision: summary.revision, recordIds: ids } });
      await new Promise((r) => setTimeout(r, 800));
      expect(await h.call('job.cancel', { jobId: 'job-db-stop' })).toMatchObject({ ok: true });
      expect(await running).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
      // nothing is left in the databases folder (looked at before listing, because listing also clears what a crash left)
      expect(readdirSync(dbRoot(h))).toEqual([]);
      expect(await list(h)).toEqual([]);
      // the real program is accepted again, and the same request ID works
      process.env['SEQSTUDIO_BLAST_DIR'] = saved ?? '';
      if (saved === undefined) delete process.env['SEQSTUDIO_BLAST_DIR'];
      const again = await buildFrom(h, caseId, summary.revision, ids, 'to stop', rq);
      expect(again.db).toMatchObject({ state: 'ok', sequences: 2 });
    } finally {
      if (saved === undefined) delete process.env['SEQSTUDIO_BLAST_DIR']; else process.env['SEQSTUDIO_BLAST_DIR'] = saved;
      rmSync(wrapper, { recursive: true, force: true });
      rmSync(work, { recursive: true, force: true });
    }
  }, 120_000);
});

/** The residues of a record of a case, read through the program (no gaps in these unaligned test cases). */
async function rowsOfQuery(harness: Harness, caseId: string, recordId: string): Promise<string> {
  const sum = await harness.ok<{ revision: string; width: number; records: { id: string }[] }>('cases.open', { caseId });
  const i = sum.records.findIndex((r) => r.id === recordId);
  return (await harness.ok<{ rows: string[] }>('case.window', { caseId, revision: sum.revision, rowStart: i, rowEnd: i + 1, colStart: 0, colEnd: sum.width })).rows[0]!.replace(/-/g, '');
}
