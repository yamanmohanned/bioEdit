/**
 * G3: reports of a case. The same case, revision and options give the same bytes (twice, after a restart, on a clock that has moved on);
 * by default no record name, no row text and no file location is in any file; every number is read back by a reader that shares no code
 * with the program (Python's csv and html.parser); the file is written like every export.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { AnalysisResult, CommitResult, ExportResult, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

const here = dirname(fileURLToPath(import.meta.url));
const READER = join(here, 'oracle', 'report_readback.py');
let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

// distinctive names and rows: none of them may appear in a default report
const NAMES = ['Zq-Marker-Alpha 17', 'Zq-Marker-Beta, "quoted"', '=SUM(Zq-Gamma)', 'Zq-<b>Delta</b> & co'];
const ROWS = ['ATGAAATTTGGGCCCAAATAGCCA', 'ATGAAATTCGGGCCCNAATAGCCA', 'ATGAAGTTTGGGCCTAAA-AGCCA', 'atgaaattTGGACCCAAATAACCA'];
const fasta = (names: string[], rows: string[]) => names.map((n, i) => `>${n}\n${rows[i]}\n`).join('');
let n = 0;
async function setup(opts: { aligned?: boolean; names?: string[]; rows?: string[]; alphabet?: 'dna' | 'protein' } = {}) {
  const harness = await startHarness();
  h = harness;
  const names = opts.names ?? NAMES, rows = opts.rows ?? ROWS;
  const text = fasta(names, rows);
  const made = await importText(harness, 'zq-secret-input.fasta', text, { aligned: opts.aligned ?? true, ...(opts.alphabet ? { alphabet: opts.alphabet } : {}) });
  return { harness, ...made, text, names, rows };
}
async function report(harness: Harness, caseId: string, name: string, format: string, extra: Record<string, unknown> = {}): Promise<{ path: string; result: ExportResult }> {
  const path = join(harness.work, name);
  const result = await harness.ok<ExportResult>('report.write', { caseId, requestId: `rp-${++n}`, grantId: harness.saveGrant(path), format, ...extra });
  return { path, result };
}
const read = (p: string) => readFileSync(p);

describe('reports: the same bytes every time', () => {
  it('HTML and every CSV are byte-identical when written twice, after a restart, and when the clock has moved on', async () => {
    const { harness, caseId, summary } = await setup();
    await harness.ok('analysis.run', { caseId, revision: summary.revision, request: { task: 'composition' } });
    const files = ['html', 'records-csv', 'identity-csv', 'runs-csv'];
    const first = await Promise.all(files.map((f, i) => report(harness, caseId, `a${i}.out`, f)));
    const second = await Promise.all(files.map((f, i) => report(harness, caseId, `b${i}.out`, f)));
    files.forEach((f, i) => expect(read((second[i] as { path: string }).path).equals(read((first[i] as { path: string }).path)), f).toBe(true));
    for (const x of [...first, ...second]) expect(x.result.verified, x.result.checks.filter((c) => !c.passed).map((c) => c.detail).join(' ')).toBe(true);
    await harness.restart();
    const third = await Promise.all(files.map((f, i) => report(harness, caseId, `c${i}.out`, f)));
    files.forEach((f, i) => expect(read((third[i] as { path: string }).path).equals(read((first[i] as { path: string }).path)), f).toBe(true));
    // the digest in the result is the digest of the file
    expect(third[0]?.result.digest).toBe(first[0]?.result.digest);
  });

  it('holds no time of writing unless one is asked for, and then says so', async () => {
    const { harness, caseId } = await setup();
    const plain = await report(harness, caseId, 'plain.html', 'html');
    const text = read(plain.path).toString('utf8');
    expect(text).toContain('Time of writing: not included.');
    expect(text).not.toMatch(/20\d\d-\d\d-\d\dT\d\d:\d\d/);
    const timed = await report(harness, caseId, 'timed.html', 'html', { includeTime: true });
    const t = read(timed.path).toString('utf8');
    expect(t).toMatch(/Time of writing: 20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+Z\./);
    expect(timed.result.notes?.join(' ')).toContain('other bytes');
    expect(plain.result.notes?.join(' ')).toContain('same bytes');
  });

  it('a clock that has moved on does not change a report of a case with no saved runs', async () => {
    const early = await startHarness({ extra: { clock: { now: () => '2026-01-01T00:00:00.000Z' } } });
    h = early;
    const a = await importText(early, 'x.fasta', fasta(NAMES, ROWS), { aligned: true });
    const one = await report(early, a.caseId, 'one.html', 'html');
    const bytes = read(one.path);
    await early.close();
    const late = await startHarness({ extra: { clock: { now: () => '2031-09-09T09:09:09.000Z' } } });
    h = late;
    const b = await importText(late, 'x.fasta', fasta(NAMES, ROWS), { aligned: true });
    const two = await report(late, b.caseId, 'two.html', 'html');
    // another profile, so another case id and another time of import: the report holds neither
    expect(read(two.path).equals(bytes)).toBe(true);
  });
});

describe('reports: what is left out by default', () => {
  it('no record name, no row text, no file name and no folder is in any file, and the options put them in', async () => {
    const { harness, caseId, rows, names } = await setup();
    const out = ['html', 'records-csv', 'identity-csv'];
    const files = await Promise.all(out.map((f, i) => report(harness, caseId, `d${i}.out`, f)));
    for (const f of files) {
      const text = read(f.path).toString('utf8');
      for (const nm of names) expect(text, `name ${nm}`).not.toContain(nm);
      for (const nm of ['Zq-', 'Marker', 'Gamma', 'Delta', 'zq-secret']) expect(text, nm).not.toContain(nm);
      for (const r of rows) expect(text.toUpperCase()).not.toContain(r.toUpperCase().slice(0, 12));
      expect(text).not.toContain(harness.work);
      expect(text).not.toContain(harness.profile);
      expect(text).toContain('R001');
    }
    const html = read(files[0]?.path as string).toString('utf8');
    expect(html).toContain('Record names: not included');
    expect(html).toContain('Sequence text: not included');
    // names: in the CSV and the HTML (escaped), never the folder
    const withNames = await report(harness, caseId, 'names.html', 'html', { includeNames: true });
    const csvNames = await report(harness, caseId, 'names.csv', 'records-csv', { includeNames: true });
    const t = read(withNames.path).toString('utf8');
    expect(t).toContain('Zq-Marker-Alpha 17');
    expect(t).toContain('Zq-&lt;b&gt;Delta&lt;/b&gt; &amp; co');
    expect(t).not.toContain('<b>Delta');
    expect(t).toContain('zq-secret-input.fasta');
    expect(t).not.toContain(harness.work);
    expect(t).toContain('Record names: included');
    const c = read(csvNames.path).toString('utf8');
    expect(c).toContain('"Zq-Marker-Beta, ""quoted"""');
    expect(c).toContain("'=SUM(Zq-Gamma)"); // a name that starts with = is guarded
    // sequence text: only when asked
    const withSeq = await report(harness, caseId, 'seq.html', 'html', { includeSequences: true });
    const s = read(withSeq.path).toString('utf8');
    expect(s).toContain(rows[0]);
    expect(s).toContain('Sequence text: included');
    expect(s).not.toContain('Zq-Marker');
    // the result of the write says it
    expect(files[0]?.result.notes).toContain('No sequence text is in the file.');
    expect(withSeq.result.notes).toContain('Sequence text is in the file.');
  });

  it('a report holds the digests that identify the content without giving it', async () => {
    const { harness, caseId } = await setup();
    const f = await report(harness, caseId, 'dig.html', 'html');
    const t = read(f.path).toString('utf8');
    expect(t.match(/[0-9a-f]{64}/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(t).toContain('Content (SHA-256)');
    expect(t).toContain('Written by');
  });
});

describe('reports: written like every export', () => {
  it('is never written over an existing file, and a failed write leaves that file as it was', async () => {
    const { harness, caseId } = await setup();
    const path = join(harness.work, 'exists.html');
    writeFileSync(path, 'keep me');
    const r = await harness.call('report.write', { caseId, requestId: 'rp-x1', grantId: harness.saveGrant(path), format: 'html' });
    expect(r.ok).toBe(false);
    expect(readFileSync(path, 'utf8')).toBe('keep me');
  });

  it('is refused over the file the case was made from, which is not touched', async () => {
    const { harness, caseId } = await setup();
    const origin = join(harness.work, 'zq-secret-input.fasta');
    const before = readFileSync(origin);
    expect(existsSync(origin)).toBe(true);
    expect(await harness.call('report.write', { caseId, requestId: 'rp-orig', grantId: harness.saveGrant(origin), format: 'html' })).toMatchObject({ ok: false });
    expect(readFileSync(origin).equals(before)).toBe(true);
  });

  it('the same request again gives the same answer without writing, and the same request with other options is refused', async () => {
    const { harness, caseId } = await setup();
    const a = await report(harness, caseId, 'idem.html', 'html');
    // the same request id again: the answer of the first, no second file
    const path2 = join(harness.work, 'idem.html');
    const grant = harness.saveGrant(join(harness.work, 'idem2.html'));
    const again = await harness.ok<ExportResult>('report.write', { caseId, requestId: 'rp-fixed', grantId: grant, format: 'html' });
    const replay = await harness.ok<ExportResult>('report.write', { caseId, requestId: 'rp-fixed', grantId: grant, format: 'html' });
    expect(replay).toEqual(again);
    expect(await harness.call('report.write', { caseId, requestId: 'rp-fixed', grantId: harness.saveGrant(join(harness.work, 'idem3.html')), format: 'html', includeNames: true })).toMatchObject({ ok: false, error: { code: 'REQUEST_REUSED' } });
    expect(existsSync(join(harness.work, 'idem3.html'))).toBe(false);
    expect(existsSync(path2)).toBe(true);
    expect(a.result.verified).toBe(true);
  });

  it('is logged with the revision it was made from, and it reports its own checks', async () => {
    const { harness, caseId } = await setup();
    const f = await report(harness, caseId, 'chk.html', 'html');
    expect(f.result.checks.map((c) => c.name)).toEqual(['Built twice with the same bytes', 'Nothing left out is in the report', 'Destination digest', 'Read back', 'Original snapshot still verifies']);
    expect(f.result.checks.every((c) => c.passed)).toBe(true);
    const sum = await harness.ok<{ revision: string }>('cases.open', { caseId });
    expect(f.result.revision).toBe(sum.revision);
    expect(f.result.bytes).toBe(read(f.path).length);
  });

  it('says what it cannot do: no identity table for an unaligned case, no runs table with no runs, and too many records for the identity table', async () => {
    const un = await setup({ aligned: false, rows: ['ACGTACGT', 'ACGTACGA', 'ACGAACGT', 'TTGTACGT'] });
    expect(await un.harness.call('report.write', { caseId: un.caseId, requestId: 'rp-u1', grantId: un.harness.saveGrant(join(un.harness.work, 'u.csv')), format: 'identity-csv' })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect(await un.harness.call('report.write', { caseId: un.caseId, requestId: 'rp-u2', grantId: un.harness.saveGrant(join(un.harness.work, 'u2.csv')), format: 'runs-csv' })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect(existsSync(join(un.harness.work, 'u.csv'))).toBe(false);
    await un.harness.close(); h = undefined;
    const many = Array.from({ length: 101 }, (_, i) => `rec ${i}`);
    const rows = many.map((_, i) => `ACGTACGTAC${'ACGT'[i % 4]}`);
    const big = await setup({ names: many, rows });
    const f = await report(big.harness, big.caseId, 'big.html', 'html');
    const t = read(f.path).toString('utf8');
    expect(t).not.toContain('data-table="identity"');
    expect(t).toContain('The identity table is left out because the case has more than 100 records (101)');
    expect(await big.harness.call('report.write', { caseId: big.caseId, requestId: 'rp-b1', grantId: big.harness.saveGrant(join(big.harness.work, 'b.csv')), format: 'identity-csv' })).toMatchObject({ ok: false });
  });
});

describe('reports: saved runs', () => {
  it('lists every run with the stored values, labels a stale one and says which records changed, by alias', async () => {
    const { harness, caseId, summary } = await setup();
    const ids = summary.records.map((r) => r.id);
    const comp = await harness.ok<AnalysisResult>('analysis.run', { caseId, revision: summary.revision, request: { task: 'composition' } });
    const tr = await harness.ok<AnalysisResult>('analysis.run', { caseId, revision: summary.revision, request: { task: 'translate', recordId: ids[0], code: 1, frame: 1, strand: '+' } });
    const pv = await harness.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: ids[2], start: 0, text: 'C' } });
    await harness.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'rp-edit', previewId: pv.previewId });
    const f = await report(harness, caseId, 'runs.csv', 'runs-csv');
    const csv = read(f.path).toString('utf8').split('\r\n').filter(Boolean).map((l) => l.split(','));
    expect(csv[0]).toEqual(['Run', 'Task', 'Run at (UTC)', 'Program', 'Settings', 'State', 'Changed since', 'Rows read (SHA-256)', 'Result (SHA-256)', 'Warnings']);
    expect(csv).toHaveLength(3);
    const runs = await harness.ok<{ id: string; createdAt: string; inputDigest: string; resultDigest: string }[]>('analysis.runs', { caseId });
    const byId = (id: string) => runs.find((r) => r.id === id) as (typeof runs)[number];
    const c = csv[1] as string[], t = csv[2] as string[];
    expect(c.slice(0, 2)).toEqual(['run-1', 'composition']);
    expect(c[2]).toBe(byId(comp.runId as string).createdAt.slice(0, 19).replace('T', ' '));
    expect(c).toContain('Stale');
    expect(c).toContain('changed: R003');
    expect(c).toContain(byId(comp.runId as string).inputDigest);
    expect(c).toContain(byId(comp.runId as string).resultDigest);
    expect(t.slice(0, 2)).toEqual(['run-2', 'translate']);
    expect(t).toContain('Current');
    expect(t).toContain(byId(tr.runId as string).resultDigest);
    // the names of the records are in no cell of the runs table
    expect(read(f.path).toString('utf8')).not.toContain('Zq-');
    const html = read((await report(harness, caseId, 'runs.html', 'html')).path).toString('utf8');
    expect(html).toContain('At least one saved run is stale');
    expect(html).toContain('data-table="runs"');
  });
});

const py = spawnSync('python3', ['-I', '-c', 'import csv, html.parser, json']);
describe.skipIf(py.status !== 0)('reports: read back by an independent reader (Python csv and html.parser, none of the program\'s code)', () => {
  const run = (args: string[]) => spawnSync('python3', ['-I', READER, ...args], { encoding: 'utf8' });

  it('recomputes the record count, residues, gaps, composition, GC %, ambiguity and the identity matrix from the FASTA file, and they equal the report', async () => {
    const { harness, caseId, text } = await setup();
    const input = join(harness.work, 'truth.fasta');
    writeFileSync(input, text);
    const rec = await report(harness, caseId, 'p-records.csv', 'records-csv');
    const idt = await report(harness, caseId, 'p-identity.csv', 'identity-csv');
    const html = await report(harness, caseId, 'p-report.html', 'html');
    const r = run([input, rec.path, '--identity-csv', idt.path, '--html', html.path]);
    expect(r.stdout + r.stderr, 'reader').toContain('"ok": true');
    expect(r.status).toBe(0);
    const out = JSON.parse(r.stdout) as { records: number; identityCells: number; htmlTables: string[] };
    expect(out.records).toBe(4);
    expect(out.identityCells).toBe(16);
    expect(out.htmlTables).toEqual(['identity', 'records']);
  });

  it('also with names and sequence text asked for (the reader checks the names and the rows too)', async () => {
    const { harness, caseId, text } = await setup();
    const input = join(harness.work, 'truth2.fasta');
    writeFileSync(input, text);
    const rec = await report(harness, caseId, 'q-records.csv', 'records-csv', { includeNames: true, includeSequences: true });
    const html = await report(harness, caseId, 'q-report.html', 'html', { includeNames: true, includeSequences: true });
    const r = run([input, rec.path, '--html', html.path, '--names', '--sequences']);
    expect(r.stdout + r.stderr).toContain('"ok": true');
    expect(r.status).toBe(0);
  });

  it('a report of a protein case holds no nucleotide columns, and the reader agrees on the counts', async () => {
    const { harness, caseId, text } = await setup({ alphabet: 'protein', names: ['p1', 'p2', 'p3'], rows: ['MKT-AYIAK', 'MKTLAYIAK', 'MKS-AYIEK'] });
    const input = join(harness.work, 'truth3.fasta');
    writeFileSync(input, text);
    const rec = await report(harness, caseId, 'r-records.csv', 'records-csv');
    const head = read(rec.path).toString('utf8').split('\r\n')[0];
    expect(head).toBe('Record,Residues,Gaps');
    const r = run([input, rec.path]);
    expect(r.stdout + r.stderr).toContain('"ok": true');
  });

  it('the reader fails on a report that was changed by one number (the check is real)', async () => {
    const { harness, caseId, text } = await setup();
    const input = join(harness.work, 'truth4.fasta');
    writeFileSync(input, text);
    const rec = await report(harness, caseId, 's-records.csv', 'records-csv');
    const lines = read(rec.path).toString('utf8').split('\r\n');
    lines[1] = (lines[1] as string).replace(/,(\d+),(\d+),/, (_m, a: string, b: string) => `,${Number(a) + 1},${b},`);
    mkdirSync(join(harness.work, 'bad'), { recursive: true });
    const bad = join(harness.work, 'bad', 'records.csv');
    writeFileSync(bad, lines.join('\r\n'));
    const r = run([input, bad]);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('record 0');
  });
});
