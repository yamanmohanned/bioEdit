/**
 * C3: the XML (`-outfmt 5`) of a BLAST+ search run elsewhere, read into a case. The oracles are BLAST+ run by hand on the same files
 * (its XML is what is imported), Biopython's reading of that XML and BLAST+'s own tabular output (`oracle/blast_oracle.json`, the
 * five cases of the adapter test: 88 queries, 79 alignments, blastn with two tasks, blastp, blastx, tblastn). Damaged files (an
 * alignment changed, a range changed, a file cut short, a record that was edited since the search, a query that is not in the case)
 * must be refused or listed, never shown. Skipped, with the reason, when BLAST+ is not installed.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { findBlast } from '@seqstudio/adapters';
import type { BlastHitCaseResult, BlastLocated, BlastResult, BlastSaveResult, CommitResult, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const here = dirname(fileURLToPath(import.meta.url));
const inst = findBlast();
const have = inst.dir !== null && inst.problems.length === 0;
const d = have ? describe : describe.skip;
const tool = (name: string) => inst.tools[name as 'blastn']!.path;
const close = (a: number, b: number, rel: number) => Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b), 1e-300);

interface OHsp { score: number; bits: number; evalue: number; qstart: number; qend: number; sstart: number; send: number; identities: number; positives: number; gaps: number; length: number; qseq: string; sseq: string; match: string }
interface OCase {
  program: 'blastn' | 'blastp' | 'blastx' | 'tblastn'; molecule: 'nucleotide' | 'protein';
  params: { program: string; task?: string; evalue: number; maxTargets: number; filter: boolean; strand?: string; geneticCode?: number; wordSize?: number };
  queries: { name: string; seq: string }[]; subjects: { name: string; seq: string }[];
  expected: { query: number; hits: { subject: number; hit_def: string; length: number; hsps: OHsp[] }[] }[];
  tabular: { q: number; s: number; pident: number; length: number; mismatch: number; gapopen: number; qstart: number; qend: number; sstart: number; send: number; evalue: number; bits: number }[];
}
const oracle = JSON.parse(readFileSync(join(here, '..', '..', 'adapters', 'test', 'oracle', 'blast_oracle.json'), 'utf8')) as { blast: string; biopython: string; cases: OCase[] };

/** The command line of BLAST+ written out by hand from the settings (not through the program's own code). */
function handArgs(c: OCase, db: string, extra: string[] = []): string[] {
  const p = c.params;
  const a = ['-query', 'q.fa', '-db', db, '-outfmt', '5', '-evalue', String(p.evalue), '-max_target_seqs', String(p.maxTargets), '-num_threads', '1', ...extra];
  if (c.program === 'blastn') a.push('-task', p.task as string, '-strand', p.strand as string, '-dust', p.filter ? 'yes' : 'no');
  else a.push('-seg', p.filter ? 'yes' : 'no');
  if (c.program === 'blastx') a.push('-query_gencode', String(p.geneticCode));
  if (c.program === 'tblastn') a.push('-db_gencode', String(p.geneticCode));
  return a;
}
/** Run makeblastdb and the search by hand on files in a folder; returns the XML text. */
function byHand(dir: string, program: string, queries: { name: string; seq: string }[], subjects: { name: string; seq: string }[], molecule: string, args: (db: string) => string[]): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'q.fa'), queries.map((q) => `>${q.name}\n${q.seq}\n`).join(''));
  writeFileSync(join(dir, 's.fa'), subjects.map((s, i) => `>s${i + 1} ${s.name}\n${s.seq}\n`).join(''));
  const mk = spawnSync(tool('makeblastdb'), ['-in', 's.fa', '-dbtype', molecule === 'nucleotide' ? 'nucl' : 'prot', '-out', 'db', '-parse_seqids'], { cwd: dir });
  expect(mk.status).toBe(0);
  const r = spawnSync(tool(program), args('db'), { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 });
  expect(r.status).toBe(0);
  return r.stdout;
}
const queryAlphabet = (p: string) => (p === 'blastn' || p === 'blastx' ? 'dna' : 'protein') as 'dna' | 'protein';

let rid = 0;
async function commit(harness: Harness, caseId: string, base: string, operation: Record<string, unknown>): Promise<CommitResult> {
  const p = await harness.ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation });
  return harness.ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId: `c3-${++rid}`, previewId: p.previewId });
}

d('BLAST+ results read from a file', () => {
  const work = mkdtempSync(join(tmpdir(), 'blast-import-'));

  for (const [ci, c] of oracle.cases.entries()) {
    it(`${c.program}${c.params.task ? ` (${c.params.task})` : ''}: the XML of a search run by hand gives every alignment of Biopython's reading and every coordinate of BLAST+'s tabular output`, async () => {
      h = await startHarness();
      const xml = byHand(join(work, `case${ci}`), c.program, c.queries, c.subjects, c.molecule, (db) => handArgs(c, db));
      const file = writeFixture(join(work, `case${ci}`), 'result.xml', xml);
      const text = c.queries.map((q) => `>${q.name}\n${q.seq}\n`).join('');
      const { caseId, summary } = await importText(h, `q${ci}.fasta`, text, { aligned: false, alphabet: queryAlphabet(c.program) });
      const before = JSON.stringify(await h.ok('cases.open', { caseId }));
      const r = await h.ok<BlastResult>('analysis.blastImport', { caseId, revision: summary.revision, grantId: h.openGrant(file) });
      expect(JSON.stringify(await h.ok('cases.open', { caseId }))).toBe(before);
      expect(r).toMatchObject({ program: c.program, blastVersion: inst.version, caseId, revision: summary.revision, argv: [], hitsTotal: c.tabular.length });
      expect(r.imported).toMatchObject({ fileName: 'result.xml', bytes: Buffer.byteLength(xml), queries: c.queries.length, matched: c.queries.length, skipped: [] });
      expect(r.imported!.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(r.database.sha256).toBe(r.imported!.sha256);
      expect(r.queries.map((q) => q.name)).toEqual(c.queries.map((q) => q.name));
      expect(r.queries.map((q) => q.recordId)).toEqual(summary.records.map((x) => x.id));
      let k = 0;
      c.expected.forEach((e, qi) => {
        e.hits.forEach((wh, hi) => {
          wh.hsps.forEach((w, si) => {
            const x = r.hits[k++]!;
            const ctx = `query ${qi + 1} hit ${hi + 1} hsp ${si + 1}`;
            // Biopython's reading of the same XML
            expect(x.query, ctx).toBe(qi);
            expect(x.queryName).toBe(c.queries[qi]!.name);
            expect(x.subjectId).toBe(`s${wh.subject + 1}`);
            expect(x.subjectName).toBe(c.subjects[wh.subject]!.name);
            expect(x.subjectLength).toBe(wh.length);
            expect([x.qseq, x.hseq, x.midline], ctx).toEqual([w.qseq, w.sseq, w.match]);
            expect(x.alignLength).toBe(w.length);
            expect(x.score).toBe(w.score);
            expect(close(x.bitScore, w.bits, 1e-9) && close(x.evalue, w.evalue, 1e-9), ctx).toBe(true);
            // BLAST+'s tabular output, run by hand
            const t = c.tabular.find((y) => y.q === qi && y.s === wh.subject && y.length === x.alignLength && y.qstart === x.qStart && y.sstart === x.sStart);
            expect(t, `${ctx}: tabular row`).toBeDefined();
            expect([x.qEnd, x.sEnd, x.mismatches, x.gapOpens]).toEqual([t!.qend, t!.send, t!.mismatch, t!.gapopen]);
            expect(Math.abs(x.identityPct - t!.pident)).toBeLessThan(0.006);
          });
        });
      });
      expect(k).toBe(c.tabular.length);
      // the queries with no alignment are named
      expect(r.noHits).toEqual(c.expected.filter((e) => e.hits.length === 0).map((e) => c.queries[e.query]!.name));
      expect(r.warnings[0]).toMatch(/read from a file; Sequence Studio did not run the search/);
    }, 120_000);
  }

  it('ties queries by the header BLAST+ was told to parse, lists the queries it cannot tie, and shows none of their alignments', async () => {
    h = await startHarness();
    const seqs = [dna(300, 1), dna(250, 2), dna(200, 3)];
    const subj = [{ name: 'chr one', seq: seqs[0]!.slice(40, 200) + dna(100, 9) }, { name: 'chr two', seq: dna(100, 8) + seqs[1]!.slice(20, 170) }, { name: 'chr three', seq: seqs[2]!.slice(10, 150) }];
    const names = ['alpha with words', 'beta', 'gamma ray'];
    const queries = seqs.map((seq, i) => ({ name: names[i]!, seq }));
    const args = (db: string) => ['-query', 'q.fa', '-db', db, '-outfmt', '5', '-evalue', '1e-10', '-task', 'blastn', '-dust', 'no', '-parse_deflines'];
    const xml = byHand(join(work, 'parse'), 'blastn', queries, subj, 'nucleotide', args);
    expect(xml).toContain('<Iteration_query-ID>alpha</Iteration_query-ID>');
    expect(xml).toContain('<Iteration_query-def>with words</Iteration_query-def>');
    // the case holds alpha and gamma, and beta with another length (a different record), and one more that the file does not know
    const { caseId, summary } = await importText(h, 'p.fasta', `>alpha with words\n${seqs[0]}\n>beta\n${seqs[1]!.slice(0, 240)}\n>gamma ray\n${seqs[2]}\n>not searched\n${dna(80, 4)}\n`, { aligned: false });
    const r = await h.ok<BlastResult>('analysis.blastImport', { caseId, revision: summary.revision, grantId: h.openGrant(writeFixture(work, 'parse.xml', xml)) });
    expect(r.queries.map((q) => q.name)).toEqual(['alpha with words', 'gamma ray']);
    expect(r.imported).toMatchObject({ queries: 3, matched: 2, skipped: ['beta: the record has 240 residues and the file says 250'] });
    expect(r.hits.map((x) => x.queryName)).toEqual(['alpha with words', 'gamma ray']);
    expect(r.hits.map((x) => x.subjectName)).toEqual(['chr one', 'chr three']);
    expect(r.warnings.join(' ')).toMatch(/1 of 3 queries in the file could not be tied to a record of this case, so 1 alignment is not shown: beta: the record has 240 residues and the file says 250/);
    // a file none of whose queries is in the case is refused, with the reason
    const other = await importText(h, 'other.fasta', `>unrelated\n${dna(90, 5)}\n`, { aligned: false });
    expect(await h.call('analysis.blastImport', { caseId: other.caseId, revision: other.summary.revision, grantId: h.openGrant(join(work, 'parse.xml')) })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST', message: expect.stringContaining('None of the 3 queries') } });
  }, 120_000);

  it('refuses a result of the wrong kind of program, files that are not BLAST+ XML, and files that were damaged after BLAST+ wrote them', async () => {
    h = await startHarness();
    const seq = dna(300, 11);
    const queries = [{ name: 'q one', seq }];
    const subj = [{ name: 'target', seq: seq.slice(30, 250) }];
    const xml = byHand(join(work, 'bad'), 'blastn', queries, subj, 'nucleotide', (db) => ['-query', 'q.fa', '-db', db, '-outfmt', '5', '-evalue', '1e-10', '-task', 'blastn', '-dust', 'no']);
    const { caseId, summary } = await importText(h, 'b.fasta', `>q one\n${seq}\n`, { aligned: false });
    const imp = (text: string | Buffer, name = 'x.xml') => h!.call<BlastResult>('analysis.blastImport', { caseId, revision: summary.revision, grantId: h!.openGrant(writeFixture(work, name, text)) });
    expect((await imp(xml)).ok).toBe(true);
    // not BLAST+ XML at all, cut short, not UTF-8
    expect(await imp('>q\nACGT\n', 'a.fa')).toMatchObject({ ok: false, error: { code: 'PARSE_ERROR', message: expect.stringContaining('not BLAST+ XML') } });
    expect(await imp(xml.slice(0, Math.floor(xml.length / 2)), 'cut.xml')).toMatchObject({ ok: false, error: { code: 'PARSE_ERROR' } });
    expect(await imp(Buffer.from([0xff, 0xfe, 0x00, 0x3c, 0x42]), 'bin.xml')).toMatchObject({ ok: false, error: { code: 'PARSE_ERROR', message: expect.stringContaining('not text in UTF-8') } });
    // an alignment changed: one residue of the aligned query text, the end of a range, the length it reports, a count that cannot be
    const tamper = (from: RegExp | string, to: string) => { expect(xml).toMatch(from instanceof RegExp ? from : new RegExp(from)); return xml.replace(from, to); };
    const qseq = /<Hsp_qseq>([ACGT])/.exec(xml)![1]!;
    expect(await imp(tamper(/<Hsp_qseq>[ACGT]/, `<Hsp_qseq>${qseq === 'A' ? 'C' : 'A'}`), 't1.xml')).toMatchObject({ ok: false, error: { code: 'PARSE_ERROR', message: expect.stringContaining('not the text of the record “q one” at the place it names') } });
    expect(await imp(tamper(/<Hsp_query-to>\d+/, '<Hsp_query-to>999'), 't2.xml')).toMatchObject({ ok: false, error: { code: 'PARSE_ERROR', message: expect.stringContaining('not consistent') } });
    expect(await imp(tamper(/<Hsp_align-len>\d+/, '<Hsp_align-len>5'), 't3.xml')).toMatchObject({ ok: false, error: { code: 'PARSE_ERROR' } });
    expect(await imp(tamper(/<Hsp_identity>\d+/, '<Hsp_identity>99999'), 't4.xml')).toMatchObject({ ok: false, error: { code: 'PARSE_ERROR', message: expect.stringContaining('not possible') } });
    expect(await imp(tamper(/<Hsp_hit-to>\d+/, '<Hsp_hit-to>1'), 't5.xml')).toMatchObject({ ok: false, error: { code: 'PARSE_ERROR' } });
    expect(await imp(tamper(/<Hit_len>\d+/, '<Hit_len>10'), 't6.xml')).toMatchObject({ ok: false, error: { code: 'PARSE_ERROR', message: expect.stringContaining('beyond the end of the subject') } });
    expect(await imp(tamper(/<Hsp_midline>[^<]*/, '<Hsp_midline>|||'), 't7.xml')).toMatchObject({ ok: false, error: { code: 'PARSE_ERROR' } });
    // another program: a blastp file for a DNA case, and a program that is not read
    expect(await imp(tamper('<BlastOutput_program>blastn', '<BlastOutput_program>blastp'), 't8.xml')).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED', message: expect.stringContaining('blastp result') } });
    expect(await imp(tamper('<BlastOutput_program>blastn', '<BlastOutput_program>psiblast'), 't9.xml')).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED', message: expect.stringContaining('psiblast') } });
    // nothing was added to the case by any of them
    expect(JSON.stringify(await h.ok('cases.list'))).toContain(caseId);
    expect((await h.ok<unknown[]>('cases.list')).length).toBe(1);
  }, 120_000);

  it('checks the alignments against the revision named: an edited record is refused at the head and accepted at the revision that was searched, and the result then follows the edits', async () => {
    h = await startHarness();
    const seq = dna(400, 21);
    const subj = [{ name: 'ref', seq: seq.slice(60, 330) }];
    const xml = byHand(join(work, 'rev'), 'blastn', [{ name: 'edit me', seq }], subj, 'nucleotide', (db) => ['-query', 'q.fa', '-db', db, '-outfmt', '5', '-evalue', '1e-10', '-task', 'blastn', '-dust', 'no']);
    const file = writeFixture(work, 'rev.xml', xml);
    const { caseId, summary } = await importText(h, 'rev.fasta', `>edit me\n${seq}\n`, { aligned: false });
    const rec = summary.records[0]!.id;
    // a substitution of the same length is caught by the text check
    const e1 = await commit(h, caseId, summary.revision, { kind: 'overwrite', recordId: rec, start: 100, text: seq[100] === 'A' ? 'C' : 'A' });
    expect(await h.call('analysis.blastImport', { caseId, revision: e1.revision, grantId: h.openGrant(file) })).toMatchObject({ ok: false, error: { code: 'PARSE_ERROR', message: expect.stringContaining('may have been edited since the search') } });
    // and at the head, with 5 more residues than the search saw, the record is not the query of that file
    const e2 = await commit(h, caseId, e1.revision, { kind: 'insertSymbols', recordId: rec, at: 0, text: 'GGGGG', strategy: 'add-columns' });
    expect(await h.call('analysis.blastImport', { caseId, revision: e2.revision, grantId: h.openGrant(file) })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST', message: expect.stringContaining('405 residues and the file says 400') } });
    // at the revision that was searched it is accepted, and the head is a different revision, so the result follows the edits
    const r = await h.ok<BlastResult>('analysis.blastImport', { caseId, revision: summary.revision, grantId: h.openGrant(file) });
    expect(r.revision).toBe(summary.revision);
    const x = r.hits[0]!;
    expect([x.qStart, x.qEnd, x.sStart, x.sEnd]).toEqual([61, 330, 1, 270]);
    const at = await h.ok<BlastLocated>('analysis.blastLocate', { resultId: r.resultId });
    expect(at.revision).toBe(e2.revision);
    expect(at.places[0]).toMatchObject({ place: 'edited', first: 65, last: 334 });
    // a hit of an imported result opens as a case, with the file named in its provenance
    const made = await h.ok<BlastHitCaseResult>('analysis.blastHitCase', { resultId: r.resultId, hit: 0, requestId: 'c3-hit-1' });
    const child = await h.ok<{ derivedFrom: { provenance: string } }>('cases.open', { caseId: made.caseId });
    const prov = JSON.parse(child.derivedFrom.provenance) as Record<string, any>;
    expect(prov['source']).toBe('BLAST+ hit (result read from a file)');
    expect(prov['imported']).toMatchObject({ fileName: 'rev.xml', sha256: r.imported!.sha256, queries: 1, matched: 1 });
    // the saved table says the command line is not known and names the file
    const out = join(work, 'imported.tsv');
    const saved = await h.ok<BlastSaveResult>('analysis.blastSave', { resultId: r.resultId, saveGrantId: h.saveGrant(out) });
    expect(saved.bytes).toBe(readFileSync(out).length);
    const lines = readFileSync(out, 'utf8').split('\n');
    expect(lines.find((l) => l.startsWith('# arguments'))).toBe(`# arguments\t(not known: the result was read from the file rev.xml, sha256 ${r.imported!.sha256}, 1 of 1 queries tied to records)`);
    expect(lines.find((l) => l.startsWith('# database'))).toContain(`sha256 ${r.imported!.sha256}`);
    rmSync(work, { recursive: true, force: true });
  }, 120_000);
});

let seedBase = 99;
function dna(n: number, salt: number): string {
  let x = (seedBase * 7919 + salt * 104729) & 0x7fffffff;
  let s = '';
  for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; s += 'ACGT'[(x >> 12) % 4]; }
  seedBase++;
  return s;
}
