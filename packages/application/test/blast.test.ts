/**
 * The local BLAST+ search through the application: queries from the records of a case (gaps removed, columns mapped back), a subject
 * from a FASTA file, a database or the other records, refusals with reasons, Stop, the saved hit table with its provenance, and
 * the guarantee that the case itself is never changed. Skipped, with the reason, when BLAST+ is not installed.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { findBlast } from '@seqstudio/adapters';
import type { BlastResult, BlastSaveResult, BlastStatus, CaseSummary, ImportPreview } from '@seqstudio/contracts';
import { startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const inst = findBlast();
const have = inst.dir !== null && inst.problems.length === 0;
const d = have ? describe : describe.skip;

let seed = 4242;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 12; };
const dna = (n: number) => Array.from({ length: n }, () => 'ACGT'[rnd() % 4]).join('');
const rc = (s: string) => [...s].reverse().map((c) => ({ A: 'T', C: 'G', G: 'C', T: 'A' }[c] as string)).join('');
// A private temporary folder for this file: other test files that run in parallel (the BLAST locate, hit-case, database and import tests)
// also make "sstudio-blast-" working folders in the shared one while they search, which changed the leftover count below under a correct
// run (seen on the Windows runner). The adapter test does the same.
const sharedTmp = tmpdir();
const privateTmp = mkdtempSync(join(sharedTmp, 'sstudio-blasttest-'));
for (const k of ['TMPDIR', 'TEMP', 'TMP']) process.env[k] = privateTmp;
afterAll(() => { for (const k of ['TMPDIR', 'TEMP', 'TMP']) process.env[k] = sharedTmp; rmSync(privateTmp, { recursive: true, force: true }); });
const leftovers = () => readdirSync(tmpdir()).filter((f) => f.startsWith('sstudio-blast-')).length;

async function open(harness: Harness, name: string, text: string, aligned: boolean, alphabet: 'dna' | 'rna' | 'protein' = 'dna'): Promise<{ caseId: string; summary: CaseSummary }> {
  const p = await harness.ok<ImportPreview>('import.preview', { grantId: harness.openGrant(writeFixture(harness.work, name, text)) });
  const { caseId } = await harness.ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned, alphabet });
  return { caseId, summary: await harness.ok<CaseSummary>('cases.open', { caseId }) };
}

const params = { program: 'blastn' as const, task: 'blastn' as const, evalue: 1e-3, maxTargets: 20, filter: false };

d('BLAST+ search from a case', () => {
  const subject = dna(500);
  const other = dna(500);
  const fastaFile = (dir: string) => writeFixture(dir, 'subjects.fasta', `>target one\n${subject}\n>other\n${other}\n`);

  it('searches with gapped alignment rows and says which alignment columns each hit covers', async () => {
    h = await startHarness();
    expect(await h.ok<BlastStatus>('analysis.blastStatus')).toMatchObject({ available: true, programs: ['blastn', 'blastp', 'blastx', 'tblastn'] });
    // a query row: residues 101-160 of the subject, with gaps put in at row positions 0, 7, 8 and 30
    const piece = subject.slice(100, 160);
    let row = '';
    let k = 0;
    for (let i = 0; i < piece.length + 4; i++) row += [0, 7, 8, 30].includes(i) ? '-' : piece[k++];
    expect(row).toHaveLength(64);
    const pad = '-'.repeat(64);
    const { caseId, summary } = await open(h, 'q.fasta', `>gapped query\n${row}\n>other row\n${dna(64)}\n>empty\n${pad}\n`, true);
    const ids = summary.records.map((r) => r.id);
    const before = JSON.stringify(await h.ok('cases.open', { caseId }));
    const r = await h.ok<BlastResult>('analysis.blast', { caseId, revision: summary.revision, recordIds: [ids[0]], subject: { kind: 'fasta', grantId: h.openGrant(fastaFile(h.work)) }, params });
    expect(r.hits).toHaveLength(1);
    const hit = r.hits[0]!;
    expect(hit).toMatchObject({ queryName: 'gapped query', subjectId: 's1', subjectName: 'target one', subjectLength: 500, qStart: 1, qEnd: 60, sStart: 101, sEnd: 160, identityPct: 100, mismatches: 0, gapOpens: 0, alignLength: 60 });
    // by hand: the first residue is in column 1 (column 0 is a gap), the 60th in column 63
    expect(hit.columns).toEqual({ start: 1, end: 64 });
    expect(r.queries[0]).toMatchObject({ residues: 60, gapsRemoved: 4 });
    expect(r.warnings.join(' ')).toMatch(/Gaps were removed/);
    expect(r.database).toMatchObject({ kind: 'fasta', name: 'subjects.fasta', molecule: 'nucleotide', sequences: 2, letters: 1000 });
    expect(r.database.sha256).toMatch(/^[0-9a-f]{64}$/);
    // the case was only read
    expect(JSON.stringify(await h.ok('cases.open', { caseId }))).toBe(before);
    // a query made only of gaps is refused by name
    expect(await h.call('analysis.blast', { caseId, revision: summary.revision, recordIds: [ids[2]], subject: { kind: 'fasta', grantId: h.openGrant(fastaFile(h.work)) }, params })).toMatchObject({ ok: false, error: { code: 'OUT_OF_RANGE', message: expect.stringContaining('only gaps') } });
  }, 60_000);

  it('maps a hit on the minus strand, and a hit in the middle of a row, to the right columns', async () => {
    h = await startHarness();
    const piece = subject.slice(300, 380);
    // 10 gaps, then the reverse complement of the piece, then 5 gaps: the hit covers columns 10 to 89
    const row = `${'-'.repeat(10)}${rc(piece)}${'-'.repeat(5)}`;
    const { caseId, summary } = await open(h, 'minus.fasta', `>minus query\n${row}\n>second\n${dna(row.length)}\n`, true);
    const r = await h.ok<BlastResult>('analysis.blast', { caseId, revision: summary.revision, recordIds: [summary.records[0]!.id], subject: { kind: 'fasta', grantId: h.openGrant(fastaFile(h.work)) }, params });
    expect(r.hits[0]).toMatchObject({ subjectId: 's1', qStart: 1, qEnd: 80, sStart: 380, sEnd: 301, queryFrame: 1, subjectFrame: -1 });
    expect(r.hits[0]!.columns).toEqual({ start: 10, end: 90 });
  }, 60_000);

  it('refuses a program that does not fit the records or the subject, naming what each holds', async () => {
    h = await startHarness();
    const { caseId, summary } = await open(h, 'q2.fasta', `>q\n${dna(80)}\n`, false);
    const ids = summary.records.map((r) => r.id);
    const base = { caseId, revision: summary.revision, recordIds: ids };
    const fasta = { kind: 'fasta', grantId: h.openGrant(fastaFile(h.work)) };
    const prot = writeFixture(h.work, 'prot.fasta', '>p1\nMKVLAAGIVGLLLAQPSTEW\n>p2\nMKTAYIAKQRQISFVKSHFSRQ\n');
    expect(await h.call('analysis.blast', { ...base, subject: fasta, params: { program: 'blastp', evalue: 1e-3, maxTargets: 5, filter: false } })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED', message: expect.stringContaining('blastp searches with protein queries') } });
    expect(await h.call('analysis.blast', { ...base, subject: { kind: 'fasta', grantId: h.openGrant(prot) }, params })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED', message: expect.stringContaining('blastn searches nucleotide subjects, and “prot.fasta” holds protein sequences') } });
    expect(await h.call('analysis.blast', { ...base, subject: { kind: 'records', recordIds: ids }, params: { program: 'blastx', evalue: 1e-3, maxTargets: 5, filter: false } })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect(await h.call('analysis.blast', { ...base, subject: fasta, params: { ...params, evalue: 0 } })).toMatchObject({ ok: false });
    // blastx with a protein FASTA is allowed for a DNA case
    const ok = await h.call<BlastResult>('analysis.blast', { ...base, subject: { kind: 'fasta', grantId: h.openGrant(prot) }, params: { program: 'blastx', evalue: 10, maxTargets: 5, filter: true } });
    expect(ok.ok).toBe(true);
  }, 60_000);

  it('searches a protein case with blastp and tblastn, and reads RNA as DNA with a note', async () => {
    h = await startHarness();
    const prot = 'MKVLAAGIVGLLLAQPSTEWRHNDCFYIKMLPQRSTVWYACDEFGHIKLMNPQ';
    const { caseId, summary } = await open(h, 'p.fasta', `>query protein\n${prot.slice(5, 45)}\n`, false, 'protein');
    const subj = writeFixture(h.work, 'prot2.fasta', `>wanted\n${prot}\n>noise\nMMMMKKKKLLLLEEEEDDDD\n`);
    const r = await h.ok<BlastResult>('analysis.blast', { caseId, revision: summary.revision, recordIds: [summary.records[0]!.id], subject: { kind: 'fasta', grantId: h.openGrant(subj) }, params: { program: 'blastp', evalue: 1e-3, maxTargets: 5, filter: false } });
    expect(r.hits[0]).toMatchObject({ subjectName: 'wanted', qStart: 1, qEnd: 40, sStart: 6, sEnd: 45, identityPct: 100 });
    expect(r.hits[0]!.columns).toEqual({ start: 0, end: 40 });
    const rna = await open(h, 'r.fasta', `>rna query\n${subject.slice(50, 130).replace(/T/g, 'U')}\n`, false, 'rna');
    const rr = await h.ok<BlastResult>('analysis.blast', { caseId: rna.caseId, revision: rna.summary.revision, recordIds: [rna.summary.records[0]!.id], subject: { kind: 'fasta', grantId: h.openGrant(fastaFile(h.work)) }, params });
    expect(rr.hits[0]).toMatchObject({ subjectId: 's1', sStart: 51, sEnd: 130, identityPct: 100 });
    expect(rr.warnings.join(' ')).toMatch(/U read as T/);
    expect(rr.queries[0]!.uracilsRead).toBeGreaterThan(0);
  }, 60_000);

  it('searches a database that was built before and refuses one of the wrong kind or a damaged one', async () => {
    h = await startHarness();
    const dbdir = join(h.work, 'dbs');
    writeFixture(dbdir, 'sub.fa', `>s1 target\n${subject}\n>s2 other\n${other}\n`);
    const mk = (type: string, input: string, out: string) => spawnSync(inst.tools.makeblastdb!.path, ['-in', input, '-dbtype', type, '-out', out, '-parse_seqids'], { cwd: dbdir });
    expect(mk('nucl', 'sub.fa', 'nucdb').status).toBe(0);
    writeFixture(dbdir, 'pro.fa', '>p1 x\nMKVLAAGIVGLLLAQPSTEW\n');
    expect(mk('prot', 'pro.fa', 'prodb').status).toBe(0);
    const piece = subject.slice(10, 90);
    const { caseId, summary } = await open(h, 'q3.fasta', `>dbq\n${piece}\n`, false);
    const base = { caseId, revision: summary.revision, recordIds: [summary.records[0]!.id], params };
    const r = await h.ok<BlastResult>('analysis.blast', { ...base, subject: { kind: 'database', grantId: h.openGrant(join(dbdir, 'nucdb.nin')) } });
    expect(r.hits[0]).toMatchObject({ subjectId: 's1', subjectName: 'target', sStart: 11, sEnd: 90 });
    expect(r.database).toMatchObject({ kind: 'database', name: 'nucdb', molecule: 'nucleotide', sequences: 2, letters: 1000, integrity: 'size-checked' });
    expect(r.argv).toContain('<database>');
    expect(r.argv.join(' ')).not.toContain(dbdir);
    expect(await h.call('analysis.blast', { ...base, subject: { kind: 'database', grantId: h.openGrant(join(dbdir, 'prodb.pin')) } })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED', message: expect.stringContaining('holds protein sequences') } });
    expect(await h.call('analysis.blast', { ...base, subject: { kind: 'database', grantId: h.openGrant(join(dbdir, 'sub.fa')) } })).toMatchObject({ ok: false, error: { message: expect.stringContaining('not part of a BLAST database') } });
    const nsq = join(dbdir, 'nucdb.nsq');
    writeFileSync(nsq, readFileSync(nsq).subarray(0, 30));
    expect(await h.call('analysis.blast', { ...base, subject: { kind: 'database', grantId: h.openGrant(join(dbdir, 'nucdb.nin')) } })).toMatchObject({ ok: false, error: { code: 'IO_ERROR', message: expect.stringContaining('damaged') } });
  }, 60_000);

  it('searches the other records of the same case', async () => {
    h = await startHarness();
    const { caseId, summary } = await open(h, 'same.fasta', `>a\n${subject.slice(0, 200)}\n>b\n${subject.slice(120, 320)}\n>c\n${other.slice(0, 200)}\n`, false);
    const ids = summary.records.map((r) => r.id);
    const r = await h.ok<BlastResult>('analysis.blast', { caseId, revision: summary.revision, recordIds: [ids[0]], subject: { kind: 'records', recordIds: [ids[1], ids[2]] }, params });
    expect(r.hits[0]).toMatchObject({ subjectName: 'b', qStart: 121, qEnd: 200, sStart: 1, sEnd: 80 });
    expect(r.database).toMatchObject({ kind: 'records', sequences: 2 });
  }, 60_000);

  it('gives the same hits, digest and arguments when the search is repeated, and states them', async () => {
    h = await startHarness();
    const { caseId, summary } = await open(h, 'rep.fasta', `>r1\n${subject.slice(30, 150)}\n>r2\n${other.slice(40, 120)}\n`, false);
    const req = { caseId, revision: summary.revision, recordIds: summary.records.map((r) => r.id), subject: { kind: 'fasta', grantId: h.openGrant(fastaFile(h.work)) }, params };
    const a = await h.ok<BlastResult>('analysis.blast', req);
    const b = await h.ok<BlastResult>('analysis.blast', { ...req, subject: { kind: 'fasta', grantId: h.openGrant(fastaFile(h.work)) } });
    const strip = (r: BlastResult) => ({ ...r, resultId: '', elapsedMs: 0, createdAt: '' });
    expect(strip(b)).toEqual(strip(a));
    expect(a.queryDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(a.blastVersion).toBe(inst.version);
    expect(a.argv.slice(0, 2)).toEqual(['-query', 'query.fa']);
    expect(a.argv).toEqual(expect.arrayContaining(['-evalue', '0.001', '-max_target_seqs', '20', '-task', 'blastn', '-dust', 'no']));
    expect(a.parameters).toMatchObject({ program: 'blastn', evalue: 0.001 });
  }, 60_000);

  it('saves the hit table with its provenance, and the saved text holds every hit exactly', async () => {
    h = await startHarness();
    const { caseId, summary } = await open(h, 'tab.fasta', `>t1\n${subject.slice(10, 120)}\n>t2\n${rc(other.slice(200, 300))}\n`, false);
    const r = await h.ok<BlastResult>('analysis.blast', { caseId, revision: summary.revision, recordIds: summary.records.map((x) => x.id), subject: { kind: 'fasta', grantId: h.openGrant(fastaFile(h.work)) }, params });
    const out = join(h.work, 'hits.tsv');
    const saved = await h.ok<BlastSaveResult>('analysis.blastSave', { resultId: r.resultId, saveGrantId: h.saveGrant(out) });
    expect(saved.bytes).toBe(readFileSync(out).length);
    const lines = readFileSync(out, 'utf8').trimEnd().split('\n');
    expect(lines[0]).toBe('# Sequence Studio: BLAST+ hit table');
    expect(lines.find((l) => l.startsWith('# BLAST+ version'))).toBe(`# BLAST+ version\t${inst.version}`);
    expect(lines.find((l) => l.startsWith('# arguments'))).toContain('-outfmt 5');
    expect(lines.find((l) => l.startsWith('# query digest'))).toContain(r.queryDigest);
    const head = lines.findIndex((l) => l.startsWith('query_record'));
    const rows = lines.slice(head + 1).map((l) => l.split('\t'));
    expect(rows).toHaveLength(r.hits.length);
    rows.forEach((f, i) => {
      const x = r.hits[i]!;
      expect([f[2], Number(f[10]), Number(f[11]), Number(f[12]), Number(f[13]), Number(f[16]), f[21], f[22]]).toEqual([x.subjectId, x.qStart, x.qEnd, x.sStart, x.sEnd, x.evalue, x.qseq, x.hseq]);
    });
    // the minus-strand query is written with its start after its end
    expect(r.hits.some((x) => x.sStart > x.sEnd)).toBe(true);
    // a second save to the same file is refused unless the person agreed to replace it; an unknown result is refused
    expect(await h.call('analysis.blastSave', { resultId: r.resultId, saveGrantId: h.saveGrant(out) })).toMatchObject({ ok: false });
    expect(await h.call('analysis.blastSave', { resultId: 'blast-0-none', saveGrantId: h.saveGrant(join(h.work, 'x.tsv')) })).toMatchObject({ ok: false, error: { message: expect.stringContaining('no longer available') } });
  }, 60_000);

  it('stops on request: no result, no working folder left, and the same request can be made again', async () => {
    h = await startHarness();
    const big = Array.from({ length: 300 }, (_, i) => `>big ${i}\n${subject}${other}\n`).join('');
    const bigFile = writeFixture(h.work, 'big.fasta', big);
    const { caseId, summary } = await open(h, 'many.fasta', Array.from({ length: 400 }, (_, i) => `>m${i}\n${(i % 2 ? subject : other).slice(0, 300)}\n`).join(''), false);
    const before = leftovers();
    const req = { caseId, revision: summary.revision, recordIds: summary.records.map((x) => x.id), subject: { kind: 'fasta', grantId: h.openGrant(bigFile) }, params: { ...params, evalue: 10, maxTargets: 500 } };
    const running = h.call('analysis.blast', { ...req, jobId: 'job-blast-stop' });
    await new Promise((r) => setTimeout(r, 600));
    expect(await h.call('job.cancel', { jobId: 'job-blast-stop' })).toMatchObject({ ok: true });
    expect(await running).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(leftovers()).toBe(before);
    const again = await h.ok<BlastResult>('analysis.blast', { ...req, recordIds: req.recordIds.slice(0, 2), subject: { kind: 'fasta', grantId: h.openGrant(fastaFile(h.work)) }, params });
    expect(again.hits.length).toBeGreaterThan(0);
    expect(existsSync(h.work)).toBe(true);
  }, 120_000);

  it.skipIf(process.platform === 'win32')('refuses a hit whose aligned query text is not the query at the reported place (BLAST+ output that cannot be trusted)', async () => {
    const wrapper = mkdtempSync(join(tmpdir(), 'blast-wrap-'));
    const saved = process.env['SEQSTUDIO_BLAST_DIR'];
    try {
      for (const tool of ['makeblastdb', 'blastdbcmd', 'blastp', 'blastx', 'tblastn']) symlinkSync(join(inst.dir as string, tool), join(wrapper, tool));
      // blastn answers as the real program but changes the first aligned query residue of every hit to N
      writeFileSync(join(wrapper, 'blastn'), `#!/bin/sh\nif [ "$1" = "-version" ]; then exec "${join(inst.dir as string, 'blastn')}" "$@"; fi\n"${join(inst.dir as string, 'blastn')}" "$@" | sed 's#<Hsp_qseq>.#<Hsp_qseq>N#'\n`, { mode: 0o755 });
      process.env['SEQSTUDIO_BLAST_DIR'] = wrapper;
      h = await startHarness();
      const { caseId, summary } = await open(h, 'tamper.fasta', `>q\n${subject.slice(100, 180)}\n`, false);
      const r = await h.call('analysis.blast', { caseId, revision: summary.revision, recordIds: [summary.records[0]!.id], subject: { kind: 'fasta', grantId: h.openGrant(fastaFile(h.work)) }, params });
      expect(r).toMatchObject({ ok: false, error: { code: 'ENGINE_FAILED' } });
      expect(JSON.stringify(r)).toMatch(/aligned query text/);
      // the real program is accepted again once the wrapper is gone
      process.env['SEQSTUDIO_BLAST_DIR'] = saved ?? '';
      if (saved === undefined) delete process.env['SEQSTUDIO_BLAST_DIR'];
      const ok = await h.call<BlastResult>('analysis.blast', { caseId, revision: summary.revision, recordIds: [summary.records[0]!.id], subject: { kind: 'fasta', grantId: h.openGrant(fastaFile(h.work)) }, params });
      expect(ok.ok).toBe(true);
    } finally {
      if (saved === undefined) delete process.env['SEQSTUDIO_BLAST_DIR']; else process.env['SEQSTUDIO_BLAST_DIR'] = saved;
      rmSync(wrapper, { recursive: true, force: true });
    }
  }, 60_000);
});
