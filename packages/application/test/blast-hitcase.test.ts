/**
 * C1: a BLAST+ hit opened as a new case. The oracle is BLAST+ run by hand on the same files (tabular output with the aligned
 * rows) and the sequences the test made itself: the two rows of the new case must be the rows BLAST+ printed, their residues must
 * be the query and subject text at the reported places (reverse complement on the minus strand), the provenance must name the search,
 * and the searched case must be untouched. Skipped, with the reason, when BLAST+ is not installed.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findBlast } from '@seqstudio/adapters';
import type { BlastHitCaseResult, BlastResult, CaseSummary, CommitResult, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const inst = findBlast();
const have = inst.dir !== null && inst.problems.length === 0;
const d = have ? describe : describe.skip;

let seed = 31337;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 12; };
const dna = (n: number) => Array.from({ length: n }, () => 'ACGT'[rnd() % 4]).join('');
const aa = (n: number) => Array.from({ length: n }, () => 'ACDEFGHIKLMNPQRSTVWY'[rnd() % 20]).join('');
const rc = (s: string) => [...s].reverse().map((c) => ({ A: 'T', C: 'G', G: 'C', T: 'A' }[c] as string)).join('');
const params = { program: 'blastn' as const, task: 'blastn' as const, evalue: 1e-10, maxTargets: 20, filter: false };

let rid = 0;
const request = () => `c1b-${++rid}-${Date.now()}`;
async function commit(harness: Harness, caseId: string, base: string, operation: Record<string, unknown>): Promise<CommitResult> {
  const p = await harness.ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation });
  return harness.ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId: request(), previewId: p.previewId });
}
async function rowsOf(harness: Harness, caseId: string): Promise<string[]> {
  const sum = await harness.ok<CaseSummary>('cases.open', { caseId });
  return (await harness.ok<{ rows: string[] }>('case.window', { caseId, revision: sum.revision, rowStart: 0, rowEnd: sum.records.length, colStart: 0, colEnd: sum.width })).rows;
}
/** BLAST+ run by hand, with the aligned rows in its own tabular output. */
function direct(program: string, query: string, subjectFile: string, extra: string[]): string[][] {
  const out = spawnSync(inst.tools[program as 'blastn']!.path, ['-query', query, '-subject', subjectFile, '-outfmt', '6 qstart qend sstart send qseq sseq', '-evalue', '1e-10', ...extra], { encoding: 'utf8' });
  expect(out.status).toBe(0);
  return out.stdout.trim().split(/\r?\n/).filter(Boolean).map((l) => l.split('\t'));
}

d('a BLAST hit opened as a case', () => {
  const work = mkdtempSync(join(tmpdir(), 'blast-hitcase-'));
  const subject = dna(700);
  const other = dna(700);
  const fasta = writeFixture(work, 'subjects.fasta', `>target one the first\n${subject}\n>other\n${other}\n`);

  it('holds the two rows BLAST+ printed, the residues of the query and the subject at the reported places, and the provenance of the search', async () => {
    h = await startHarness();
    // the query has an insertion of 4 residues relative to the subject, so the alignment has gaps in the subject row
    const piece = subject.slice(200, 330);
    const q = `${dna(25)}${piece.slice(0, 60)}ACGT${piece.slice(60)}${dna(25)}`;
    const { caseId, summary } = await importText(h, 'hit1.fasta', `>query one\n${q}\n>noise\n${dna(80)}\n`, { aligned: false });
    const before = JSON.stringify(await h.ok('cases.open', { caseId }));
    const r = await h.ok<BlastResult>('analysis.blast', { caseId, revision: summary.revision, recordIds: [summary.records[0]!.id], subject: { kind: 'fasta', grantId: h.openGrant(fasta) }, params });
    expect(r.hits).toHaveLength(1);
    const x = r.hits[0]!;
    expect(x.gapOpens).toBeGreaterThan(0);
    const made = await h.ok<BlastHitCaseResult>('analysis.blastHitCase', { resultId: r.resultId, hit: 0, requestId: request() });
    expect(made).toMatchObject({ records: 2, program: 'blastn', hit: 0, parentCaseId: caseId, parentRevision: summary.revision, warnings: [] });
    expect(made.columns).toBe(x.alignLength);

    // 1. the rows are the rows BLAST+ printed when run by hand on the same two files
    const qf = writeFixture(work, 'q1.fa', `>query one\n${q}\n`);
    const sf = writeFixture(work, 's1.fa', `>target\n${subject}\n`);
    const hand = direct('blastn', qf, sf, ['-task', 'blastn', '-dust', 'no']);
    expect(hand).toHaveLength(1);
    const [hq0, hq1, hs0, hs1, hqseq, hsseq] = hand[0] as string[];
    const rows = await rowsOf(h, made.caseId);
    expect(rows).toEqual([hqseq, hsseq]);
    expect([x.qStart, x.qEnd, x.sStart, x.sEnd]).toEqual([hq0, hq1, hs0, hs1].map(Number));

    // 2. the residues are the text the test made, at the places BLAST+ gave (nothing here comes from BLAST+ output)
    expect(rows[0]!.replace(/-/g, '')).toBe(q.slice(x.qStart - 1, x.qEnd));
    expect(rows[1]!.replace(/-/g, '')).toBe(subject.slice(x.sStart - 1, x.sEnd));
    // the identity and mismatch counts of the hit are what these two rows show
    let matches = 0, mism = 0;
    for (let i = 0; i < rows[0]!.length; i++) { const a = rows[0]![i]!, b = rows[1]![i]!; if (a !== '-' && b !== '-') { if (a === b) matches++; else mism++; } }
    expect(mism).toBe(x.mismatches);
    expect(Math.round((10000 * matches) / x.alignLength) / 100).toBe(x.identityPct);

    // 3. the new case: an aligned case of two named rows that knows where it came from; the searched case did not change
    const child = await h.ok<CaseSummary>('cases.open', { caseId: made.caseId });
    expect(child).toMatchObject({ aligned: true, alphabet: 'dna', width: x.alignLength });
    expect(child.records.map((rec) => rec.header)).toEqual([`query one [query ${x.qStart}-${x.qEnd}]`, `target one the first [subject ${x.sStart}-${x.sEnd}]`]);
    expect(child.alias).toBe(`${summary.alias} (BLAST hit: target one the first ${x.sStart}-${x.sEnd})`);
    expect(child.derivedFrom).toMatchObject({ parentCaseId: caseId, parentRevision: summary.revision, kind: 'blast-hit' });
    const prov = JSON.parse(child.derivedFrom!.provenance!) as Record<string, any>;
    expect(prov).toMatchObject({
      source: 'BLAST+ hit', program: 'blastn', blastVersion: inst.version, queryDigest: r.queryDigest, parentCaseId: caseId, parentRevision: summary.revision,
      query: { recordId: summary.records[0]!.id, name: 'query one', from: x.qStart, to: x.qEnd }, subject: { id: 's1', name: 'target one the first', length: 700, from: x.sStart, to: x.sEnd },
      hit: { index: 0, evalue: x.evalue, bitScore: x.bitScore, alignLength: x.alignLength, gapOpens: x.gapOpens, midline: x.midline },
      database: { kind: 'fasta', name: 'subjects.fasta', sequences: 2 },
    });
    expect(prov['argv']).toEqual(r.argv);
    expect(prov['outputDigest']).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(await h.ok('cases.open', { caseId }))).toBe(before);
    expect((await h.ok<{ caseId: string }[]>('cases.list')).map((c) => c.caseId).sort()).toEqual([caseId, made.caseId].sort());

    // 4. the same request again names the same case and makes no second one; the same request for another action is refused
    const rq = request();
    const a = await h.ok<BlastHitCaseResult>('analysis.blastHitCase', { resultId: r.resultId, hit: 0, requestId: rq, alias: 'my hit' });
    const b = await h.ok<BlastHitCaseResult>('analysis.blastHitCase', { resultId: r.resultId, hit: 0, requestId: rq, alias: 'my hit' });
    expect(b).toEqual(a);
    expect(a.alias).toBe('my hit');
    expect(await h.call('analysis.blastHitCase', { resultId: r.resultId, hit: 0, requestId: rq, alias: 'another' })).toMatchObject({ ok: false, error: { code: 'REQUEST_REUSED' } });
    expect((await h.ok<{ caseId: string }[]>('cases.list')).length).toBe(3);

    // 5. refusals
    expect(await h.call('analysis.blastHitCase', { resultId: 'blast-0-none', hit: 0, requestId: request() })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await h.call('analysis.blastHitCase', { resultId: r.resultId, hit: 5, requestId: request() })).toMatchObject({ ok: false, error: { code: 'OUT_OF_RANGE' } });
  }, 120_000);

  it('opens a minus-strand hit with the reverse complement of the subject, and a hit of an alignment with gaps', async () => {
    h = await startHarness();
    const piece = subject.slice(400, 480);
    const row = `${'-'.repeat(7)}${rc(piece)}${'-'.repeat(3)}`;
    const { caseId, summary } = await importText(h, 'hit2.fasta', `>minus row\n${row}\n>pad\n${dna(row.length)}\n`, { aligned: true });
    const r = await h.ok<BlastResult>('analysis.blast', { caseId, revision: summary.revision, recordIds: [summary.records[0]!.id], subject: { kind: 'fasta', grantId: h.openGrant(fasta) }, params });
    const x = r.hits[0]!;
    expect(x).toMatchObject({ sStart: 480, sEnd: 401, subjectFrame: -1 });
    const made = await h.ok<BlastHitCaseResult>('analysis.blastHitCase', { resultId: r.resultId, hit: 0, requestId: request() });
    const rows = await rowsOf(h, made.caseId);
    // the query is as it is in the case (plus strand of the query); the subject row is the minus strand of the subject
    expect(rows[0]!.replace(/-/g, '')).toBe(rc(piece));
    expect(rows[1]!.replace(/-/g, '')).toBe(rc(subject.slice(400, 480)));
    expect(rows[0]).toBe(rows[1]);
    const child = await h.ok<CaseSummary>('cases.open', { caseId: made.caseId });
    expect(child.records[1]!.header).toBe('target one the first [subject 480-401, reverse complement]');
    const hand = direct('blastn', writeFixture(work, 'q2.fa', `>m\n${row.replace(/-/g, '')}\n`), writeFixture(work, 's2.fa', `>t\n${subject}\n`), ['-task', 'blastn', '-dust', 'no']);
    expect([rows[0], rows[1]]).toEqual([hand[0]![4], hand[0]![5]]);
  }, 60_000);

  it('opens protein hits (blastp) and translated hits (blastx) as protein rows', async () => {
    h = await startHarness();
    const prot = aa(180);
    const protFile = writeFixture(work, 'prot.fasta', `>wanted protein\n${prot}\n>noise protein\n${aa(180)}\n`);
    const pq = `${aa(12)}${prot.slice(40, 120)}${aa(12)}`;
    const p = await importText(h, 'hit3.fasta', `>protein query\n${pq}\n`, { aligned: false, alphabet: 'protein' });
    const r = await h.ok<BlastResult>('analysis.blast', { caseId: p.caseId, revision: p.summary.revision, recordIds: [p.summary.records[0]!.id], subject: { kind: 'fasta', grantId: h.openGrant(protFile) }, params: { program: 'blastp', evalue: 1e-10, maxTargets: 5, filter: false } });
    expect(r.hits).toHaveLength(1);
    const made = await h.ok<BlastHitCaseResult>('analysis.blastHitCase', { resultId: r.resultId, hit: 0, requestId: request() });
    const rows = await rowsOf(h, made.caseId);
    expect(rows[0]!.replace(/-/g, '')).toBe(pq.slice(r.hits[0]!.qStart - 1, r.hits[0]!.qEnd));
    expect(rows[1]!.replace(/-/g, '')).toBe(prot.slice(r.hits[0]!.sStart - 1, r.hits[0]!.sEnd));
    expect(await h.ok<CaseSummary>('cases.open', { caseId: made.caseId })).toMatchObject({ alphabet: 'protein', aligned: true });
    // blastx: a DNA query that codes for the protein, searched against the protein
    const codon: Record<string, string> = { A: 'GCT', C: 'TGT', D: 'GAT', E: 'GAA', F: 'TTT', G: 'GGT', H: 'CAT', I: 'ATT', K: 'AAA', L: 'CTG', M: 'ATG', N: 'AAT', P: 'CCT', Q: 'CAA', R: 'CGT', S: 'TCT', T: 'ACT', V: 'GTT', W: 'TGG', Y: 'TAT' };
    const coding = [...prot.slice(30, 110)].map((c) => codon[c]).join('');
    const n = await importText(h, 'hit4.fasta', `>coding query\n${dna(9)}${coding}${dna(9)}\n`, { aligned: false });
    const rx = await h.ok<BlastResult>('analysis.blast', { caseId: n.caseId, revision: n.summary.revision, recordIds: [n.summary.records[0]!.id], subject: { kind: 'fasta', grantId: h.openGrant(protFile) }, params: { program: 'blastx', evalue: 1e-10, maxTargets: 5, filter: false } });
    expect(rx.hits).toHaveLength(1);
    const mx = await h.ok<BlastHitCaseResult>('analysis.blastHitCase', { resultId: rx.resultId, hit: 0, requestId: request() });
    const rowsX = await rowsOf(h, mx.caseId);
    expect(rowsX[0]!.replace(/-/g, '')).toBe(prot.slice(30, 110));
    expect(rowsX[1]!.replace(/-/g, '')).toBe(prot.slice(rx.hits[0]!.sStart - 1, rx.hits[0]!.sEnd));
    expect(mx.warnings.join(' ')).toMatch(/translat/);
    expect((await h.ok<CaseSummary>('cases.open', { caseId: mx.caseId })).records[0]!.header).toMatch(/\[query \d+-\d+, translated, frame \+\d\]/);
  }, 120_000);

  it('keeps the text that was searched when the case is edited afterwards, and says so', async () => {
    h = await startHarness();
    const q = `${dna(20)}${subject.slice(50, 170)}${dna(20)}`;
    const { caseId, summary } = await importText(h, 'hit5.fasta', `>edited later\n${q}\n`, { aligned: false });
    const r = await h.ok<BlastResult>('analysis.blast', { caseId, revision: summary.revision, recordIds: [summary.records[0]!.id], subject: { kind: 'fasta', grantId: h.openGrant(fasta) }, params });
    const x = r.hits[0]!;
    const mid = x.qStart - 1 + 50;
    const cur = (await rowsOf(h, caseId))[0]![mid]!;
    await commit(h, caseId, summary.revision, { kind: 'overwrite', recordId: summary.records[0]!.id, start: mid, text: cur === 'A' ? 'C' : 'A' });
    const made = await h.ok<BlastHitCaseResult>('analysis.blastHitCase', { resultId: r.resultId, hit: 0, requestId: request() });
    expect(made.parentRevision).toBe(summary.revision);
    expect(made.warnings.join(' ')).toMatch(/has changed since the search \(this hit is now edited inside\)/);
    // the new case says it comes from the revision that was searched, not from the revision the case is at now
    const child = await h.ok<CaseSummary>('cases.open', { caseId: made.caseId });
    expect(child.derivedFrom).toMatchObject({ parentCaseId: caseId, parentRevision: summary.revision });
    expect(JSON.parse(child.derivedFrom!.provenance!)).toMatchObject({ parentRevision: summary.revision });
    expect(JSON.parse(child.derivedFrom!.provenance!).parentRevision).not.toBe((await h.ok<CaseSummary>('cases.open', { caseId })).revision);
    // the rows are the searched text, not the edited text
    expect((await rowsOf(h, made.caseId))[0]!.replace(/-/g, '')).toBe(q.slice(x.qStart - 1, x.qEnd));
    expect((await rowsOf(h, caseId))[0]![mid]).toBe(cur === 'A' ? 'C' : 'A');
    rmSync(work, { recursive: true, force: true });
  }, 120_000);
});
