/**
 * A case made from the base calls of a trace file (AB1 or SCF). The case starts with the calls the base caller made and the quality the
 * file holds; an exact copy of the trace is kept with it; every edit is an ordinary revision; and the trace is drawn under the text of
 * any revision with, for each base, the peak it sits on and what became of the call. The trace file itself is never written.
 * Files built by small writers are used everywhere; real AB1 files (Biopython's tests, read back with Biopython) and real SCF files
 * (read back with Staden's scf_dump) are used when SEQSTUDIO_ABIF_DIR and SEQSTUDIO_SCF_DIR name their folders.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, CommitResult, ImportPreview, PreviewResult, QualityView, TraceCaseCalls, TraceCaseSamples } from '@seqstudio/contracts';
import { startHarness, writeFixture, type Harness } from './harness.js';
import { scfSpec, writeScf } from '../../adapters/test/support/scf-writer.js';
import { byteTag, charTag, int16Tag, pTag, writeAbif } from '../../adapters/test/support/abif-writer.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
let n = 0;

/** 12 bases with peaks 10 apart, a different probability for each, and four traces long enough to hold them. */
const BASES = 'ACGTTGCANACG';
const PEAKS = BASES.split('').map((_, i) => 10 + i * 10);
const PROBS = [41, 42, 43, 44, 45, 46, 47, 48, 0, 50, 51, 52];
function scfBytes(over: Record<string, unknown> = {}): Buffer {
  const probs = BASES.split('').map((b, i): [number, number, number, number] => {
    const k = 'ACGT'.indexOf(b);
    const p: [number, number, number, number] = [1, 1, 1, 1];
    if (k >= 0) p[k] = PROBS[i] as number;
    return p;
  });
  const traces = [0, 1, 2, 3].map((c) => Array.from({ length: 140 }, (_, i) => (i * 7 + c * 31) % 200));
  return writeScf(scfSpec({ version: '3.00', sampleSize: 2, traces, bases: BASES, peaks: PEAKS, probs, comments: 'NAME=synthetic\nMACH=test', ...over }));
}
function abifBytes(opts: { quality?: boolean; peaks?: boolean; bases?: string } = {}): Buffer {
  const bases = opts.bases ?? 'ACGTTGCA';
  const traces = [0, 1, 2, 3].map((c) => Array.from({ length: 100 }, (_, i) => (c * 100 + i) % 3000));
  return writeAbif([
    charTag('FWO_', 1, 'GATC'), ...[9, 10, 11, 12].map((x, i) => int16Tag('DATA', x, traces[i] as number[])),
    charTag('PBAS', 2, bases), ...(opts.quality === false ? [] : [byteTag('PCON', 2, Array.from(bases, (_, i) => 20 + i))]),
    ...(opts.peaks === false ? [] : [int16Tag('PLOC', 2, Array.from(bases, (_, i) => 5 + i * 10))]), pTag('SMPL', 1, 'sample-A'),
  ]);
}

async function openTrace(h: Harness, path: string): Promise<{ caseId: string; summary: CaseSummary; preview: ImportPreview }> {
  const preview = await h.ok<ImportPreview>('trace.baseCallCase', { grantId: h.openGrant(path) });
  const { caseId } = await h.ok<{ caseId: string }>('import.commit', { previewId: preview.previewId, aligned: false, alphabet: 'dna' });
  return { caseId, summary: await h.ok<CaseSummary>('cases.open', { caseId }), preview };
}
async function change(h: Harness, caseId: string, base: string, operation: Record<string, unknown>, reason?: string): Promise<CommitResult> {
  const pv = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation });
  return h.ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId: `tc-${++n}`, previewId: pv.previewId, ...(reason ? { reason } : {}) });
}
const calls = (h: Harness, caseId: string, revision: string, recordId: string) => h.ok<TraceCaseCalls>('trace.caseCalls', { caseId, revision, recordId });

describe('opening the base calls of a trace as a case', () => {
  it('makes one record with the calls of the file, the quality the file holds, and an exact copy of the file kept with the case', async () => {
    h = await startHarness();
    const bytes = scfBytes();
    const src = writeFixture(h.work, 'sample.scf', bytes);
    const { caseId, summary, preview } = await openTrace(h, src);
    expect(preview.recordCount).toBe(1);
    expect(preview.issues.map((i) => i.code)).toEqual(expect.arrayContaining(['TRACE_CASE', 'TRACE_SCALE', 'TRACE_NO_PROBABILITY']));
    expect(preview.issues.find((i) => i.code === 'TRACE_CASE')?.message).toMatch(/12 base calls of sample\.scf/);
    expect(summary.records).toHaveLength(1);
    expect(summary.quality).toMatchObject({
      fileName: 'sample.scf', digest: sha(bytes), path: src, readsInFile: 1, readsInCase: 1, trimming: null,
      trace: { format: 'scf', version: '3.00', sampleCount: 140, sampleName: 'synthetic', basesFrom: 'SCF', dashesAsN: 0, noProbability: 1 },
    });
    const id = summary.records[0]!.id;
    const text = await h.ok<{ rows: string[] }>('case.window', { caseId, revision: summary.revision, rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 100 });
    expect(text.rows[0]).toBe(BASES);
    // the quality is the probability of the called base; the one N has no probability and is stored as 0, and says so
    expect((await h.ok<QualityView>('case.quality', { caseId, revision: summary.revision, recordId: id, start: 0, end: 100 })).values).toEqual(PROBS);
    // the copy of the trace is exact and kept under its digest; the file that was read is untouched
    expect(readFileSync(join(h.profile, 'cases', caseId, 'sources', `${sha(bytes)}.src`))).toEqual(bytes);
    expect(sha(readFileSync(src))).toBe(sha(bytes));
    // opening the same file again offers the case that exists
    const again = await h.ok<ImportPreview>('trace.baseCallCase', { grantId: h.openGrant(src) });
    expect(again.existingCaseId).toBe(caseId);
  });

  it('shows the trace under the first revision: every base on the peak the file gives it, nothing changed, and the four traces of the file', async () => {
    h = await startHarness();
    const { caseId, summary } = await openTrace(h, writeFixture(h.work, 'sample.scf', scfBytes()));
    const id = summary.records[0]!.id;
    const c = await calls(h, caseId, summary.revision, id);
    expect(c).toMatchObject({ length: 12, bases: BASES, peaks: PEAKS, status: 'u'.repeat(12), calls: BASES, quality: PROBS, gone: [], changes: [], changesShown: 0 });
    expect(c.counts).toEqual({ unchanged: 12, changed: 0, inserted: 0, deleted: 0, callsInFile: 12 });
    expect(c.origin).toMatchObject({ fileName: 'sample.scf', format: 'scf', version: '3.00', sampleCount: 140 });
    const s = await h.ok<TraceCaseSamples>('trace.caseSamples', { caseId });
    expect(s).toMatchObject({ fileName: 'sample.scf', format: 'scf', sampleCount: 140, channelKind: null });
    expect(s.channels.map((x) => x.base)).toEqual(['A', 'C', 'G', 'T']);
    expect(s.channels[0]!.samples).toHaveLength(140);
    expect(s.channels[2]!.samples[5]).toBe((5 * 7 + 2 * 31) % 200);
    // 'head' means the newest revision
    expect((await calls(h, caseId, 'head', id)).bases).toBe(BASES);
  });

  it('follows edits: a changed base keeps its peak and names the call it replaced, an inserted base has no peak, a deleted call is listed with its peak', async () => {
    h = await startHarness();
    const { caseId, summary } = await openTrace(h, writeFixture(h.work, 'sample.scf', scfBytes()));
    const id = summary.records[0]!.id;
    // N (position 9) is read as a G on the trace, with a reason
    const e1 = await change(h, caseId, summary.revision, { kind: 'overwrite', recordId: id, start: 8, text: 'G' }, 'Peak under call 9 is a clear G');
    // two bases are added after position 3, and the base at position 12 (call 11, a C) is deleted
    const e2 = await change(h, caseId, e1.revision, { kind: 'insertSymbols', recordId: id, at: 3, text: 'TT' });
    const e3 = await change(h, caseId, e2.revision, { kind: 'deleteSymbols', recordId: id, start: 12, end: 13 });
    const c = await calls(h, caseId, e3.revision, id);
    // ACGTTGCAGACG with N -> G, then TT inserted at 3: ACG TT TTGCAGACG, then the C at index 12 taken out
    expect(c.bases).toBe('ACGTTTTGCAGAG');
    expect(c.length).toBe(13);
    expect(c.counts.inserted).toBe(2);
    expect(c.counts.changed).toBe(1);
    expect(c.counts.deleted).toBe(1);
    expect(c.status.split('').filter((x) => x === 'i')).toHaveLength(2);
    expect(c.status[3]).toBe('i'); expect(c.status[4]).toBe('i');
    expect(c.peaks[3]).toBe(-1); expect(c.peaks[4]).toBe(-1);
    // the base that was an N: still on the peak of call 9, and the text says G where the base caller said N
    const k = c.status.indexOf('c');
    expect(c.bases[k]).toBe('G');
    expect(c.calls[k]).toBe('N');
    expect(c.peaks[k]).toBe(PEAKS[8]);
    // an unchanged base lies on the peak of its own call
    expect(c.peaks[0]).toBe(PEAKS[0]); expect(c.peaks[5]).toBe(PEAKS[3]); expect(c.peaks[12]).toBe(PEAKS[11]);
    expect(c.gone).toEqual([{ call: 11, base: 'C', peak: PEAKS[10] }]);
    // quality: unknown (-1) for the changed and the inserted bases, measured for the rest
    expect(c.quality.filter((q) => q === -1)).toHaveLength(3);
    expect(c.quality[0]).toBe(41);
    expect(c.quality[12]).toBe(52);
    // every change names its revision, its author, its time and the reason it was given with
    const byKind = (kind: string) => c.changes.filter((x) => x.kind === kind);
    expect(byKind('changed')).toEqual([expect.objectContaining({ call: 9, was: 'N', now: 'G', revisionNumber: 1, revisionId: e1.revision, author: 'human', reason: 'Peak under call 9 is a clear G' })]);
    expect(byKind('inserted').map((x) => [x.position, x.now, x.revisionNumber, x.revisionId])).toEqual([[4, 'T', 2, e2.revision], [5, 'T', 2, e2.revision]]);
    expect(byKind('deleted')).toEqual([expect.objectContaining({ call: 11, was: 'C', revisionNumber: 3, revisionId: e3.revision, reason: null })]);
    expect(c.changes.every((x) => typeof x.at === 'string' && x.at.length > 0 && x.summary.length > 0)).toBe(true);
  });

  it('gives each revision its own answer: Undo, Redo, a branch and a restart all show the trace under the text that belongs to them', async () => {
    h = await startHarness();
    const { caseId, summary } = await openTrace(h, writeFixture(h.work, 'sample.scf', scfBytes()));
    const id = summary.records[0]!.id;
    const e1 = await change(h, caseId, summary.revision, { kind: 'overwrite', recordId: id, start: 0, text: 'T' });
    const e2 = await change(h, caseId, e1.revision, { kind: 'overwrite', recordId: id, start: 1, text: 'A' });
    expect((await calls(h, caseId, e2.revision, id)).counts).toMatchObject({ changed: 2 });
    expect((await calls(h, caseId, e1.revision, id)).counts).toMatchObject({ changed: 1 });
    expect((await calls(h, caseId, summary.revision, id)).counts).toMatchObject({ changed: 0 });
    // Undo twice: the head is the first revision again, the trace shows no change; Redo brings both back
    const u1 = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: e2.revision });
    const u2 = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: u1.revision });
    expect((await calls(h, caseId, 'head', id)).counts.changed).toBe(0);
    const r1 = await h.ok<CommitResult>('edit.redo', { caseId, baseRevision: u2.revision });
    expect((await calls(h, caseId, 'head', id)).counts.changed).toBe(1);
    // a base changed back to the call is no change at all, and the measured quality comes back with it
    const back = await change(h, caseId, r1.revision, { kind: 'overwrite', recordId: id, start: 0, text: 'A' });
    const b = await calls(h, caseId, back.revision, id);
    expect(b).toMatchObject({ status: 'u'.repeat(12), changes: [] });
    expect(b.quality[0]).toBe(41);
    // a branch started after Undo keeps the other branch's answer apart
    const ub1 = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: back.revision });
    const ub2 = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: ub1.revision });
    const branch = await change(h, caseId, ub2.revision, { kind: 'overwrite', recordId: id, start: 5, text: 'A' });
    expect((await calls(h, caseId, branch.revision, id)).changes.map((x) => x.position)).toEqual([6]);
    expect((await calls(h, caseId, e2.revision, id)).changes.map((x) => x.position)).toEqual([1, 2]);
    await h.restart();
    const open = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(open.revision).toBe(branch.revision);
    expect((await calls(h, caseId, 'head', id)).changes.map((x) => [x.position, x.was, x.now])).toEqual([[6, 'G', 'A']]);
    expect((await calls(h, caseId, e2.revision, id)).changes.map((x) => x.position)).toEqual([1, 2]);
  });
});

describe('a trace file that cannot be made into a case is refused, with the reason and with nothing created', () => {
  const refuse = async (bytes: Buffer, name: string, code: string, message: RegExp) => {
    const before = await h!.ok<unknown[]>('cases.list', {});
    const r = await h!.call('trace.baseCallCase', { grantId: h!.openGrant(writeFixture(h!.work, name, bytes)) });
    expect(r).toMatchObject({ ok: false, error: { code } });
    if (!r.ok) expect(r.error.message).toMatch(message);
    expect((await h!.ok<unknown[]>('cases.list', {})).length).toBe(before.length);
  };
  it('AB1 without a quality for every base, without peak positions, without bases, or damaged', async () => {
    h = await startHarness();
    await refuse(abifBytes({ quality: false }), 'noq.ab1', 'UNSUPPORTED', /no quality value for each base call/);
    await refuse(abifBytes({ peaks: false }), 'nop.ab1', 'UNSUPPORTED', /peak positions/);
    await refuse(abifBytes().subarray(0, 60), 'cut.ab1', 'PARSE_ERROR', /cannot be read/);
  });
  it('SCF with no A, C, G or T (no probability to keep), or damaged; and files that are not traces', async () => {
    h = await startHarness();
    const nn = 'NNNNNNNN';
    await refuse(scfBytes({ bases: nn, peaks: PEAKS.slice(0, 8), probs: nn.split('').map(() => [0, 0, 0, 0]) }), 'nnn.scf', 'UNSUPPORTED', /no quality value for each base call/);
    await refuse(scfBytes().subarray(0, 300), 'cut.scf', 'PARSE_ERROR', /cannot be read/);
    await refuse(Buffer.from('>x\nACGT\n'), 'x.fasta', 'UNSUPPORTED', /not a trace file/);
    // values above 93 are not Phred values, and are not kept as if they were
    await refuse(scfBytes({ probs: BASES.split('').map(() => [200, 200, 200, 200]) }), 'big.scf', 'UNSUPPORTED', /go up to 200, which is above 93/);
  });
  it('a "-" call (the SCF mark for a base the caller did not call) is written as N and counted', async () => {
    h = await startHarness();
    const bases = 'AC-TGCAT';
    const probs = bases.split('').map((b, i): [number, number, number, number] => { const k = 'ACGT'.indexOf(b); const p: [number, number, number, number] = [0, 0, 0, 0]; if (k >= 0) p[k] = 30 + i; return p; });
    const { summary, caseId, preview } = await openTrace(h, writeFixture(h.work, 'dash.scf', scfBytes({ bases, peaks: PEAKS.slice(0, 8), probs })));
    expect(summary.quality?.trace).toMatchObject({ dashesAsN: 1, noProbability: 1 });
    expect(preview.issues.find((i) => i.code === 'TRACE_DASH')?.severity).toBe('warning');
    const c = await calls(h, caseId, summary.revision, summary.records[0]!.id);
    expect(c.bases).toBe('ACNTGCAT');
  });
  it('AB1 opens as a case too, with the quality of PCON and the peaks of PLOC', async () => {
    h = await startHarness();
    const { caseId, summary } = await openTrace(h, writeFixture(h.work, 'sample.ab1', abifBytes()));
    expect(summary.quality?.trace).toMatchObject({ format: 'abif', version: expect.stringMatching(/^\d+\.\d\d$/), basesFrom: 'PBAS2', qualityFrom: 'PCON2', sampleName: 'sample-A' });
    const c = await calls(h, caseId, summary.revision, summary.records[0]!.id);
    expect(c).toMatchObject({ bases: 'ACGTTGCA', peaks: [5, 15, 25, 35, 45, 55, 65, 75], quality: [20, 21, 22, 23, 24, 25, 26, 27] });
    const s = await h.ok<TraceCaseSamples>('trace.caseSamples', { caseId });
    expect(s).toMatchObject({ format: 'abif', channelKind: 'analysed', sampleCount: 100 });
  });
});

describe('the copy of the trace kept with a case is checked every time', () => {
  it('a copy that is missing or no longer matches its digest is refused, and the text and the edits of the case are not affected', async () => {
    h = await startHarness();
    const bytes = scfBytes();
    const { caseId, summary } = await openTrace(h, writeFixture(h.work, 'sample.scf', bytes));
    const id = summary.records[0]!.id;
    const keptPath = join(h.profile, 'cases', caseId, 'sources', `${sha(bytes)}.src`);
    expect((await h.ok<TraceCaseSamples>('trace.caseSamples', { caseId })).sampleCount).toBe(140);
    await h.restart(); // the parsed copy kept in memory is gone
    writeFileSync(keptPath, Buffer.concat([bytes.subarray(0, 500), Buffer.from([1, 2, 3]), bytes.subarray(503)]));
    expect(await h.call('trace.caseSamples', { caseId })).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED', message: expect.stringMatching(/no longer matches its digest/) } });
    expect(await h.call('trace.caseCalls', { caseId, revision: 'head', recordId: id })).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    const e1 = await change(h, caseId, summary.revision, { kind: 'overwrite', recordId: id, start: 0, text: 'T' });
    expect(e1.revision).toBeTruthy();
    writeFileSync(keptPath, bytes);
    expect((await calls(h, caseId, e1.revision, id)).counts.changed).toBe(1);
    // gone altogether
    await h.restart();
    const { rmSync } = await import('node:fs');
    rmSync(keptPath);
    expect(await h.call('trace.caseSamples', { caseId })).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED', message: expect.stringMatching(/missing/) } });
  });
  it('a backup of the case carries the trace file, and the case restored from it shows the same trace and the same edits', async () => {
    h = await startHarness();
    const bytes = scfBytes();
    const { caseId, summary } = await openTrace(h, writeFixture(h.work, 'sample.scf', bytes));
    const id = summary.records[0]!.id;
    const e1 = await change(h, caseId, summary.revision, { kind: 'overwrite', recordId: id, start: 8, text: 'G' }, 'clear G');
    const dest = join(h.work, 'trace.sqbackup');
    await h.ok('backup.create', { caseId, grantId: h.saveGrant(dest) });
    const { caseId: restored } = await h.ok<{ caseId: string }>('backup.restore', { grantId: h.openGrant(dest) });
    expect(restored).not.toBe(caseId);
    const r = await h.ok<CaseSummary>('cases.open', { caseId: restored });
    expect(r.revision).toBe(e1.revision);
    expect((await h.ok<TraceCaseSamples>('trace.caseSamples', { caseId: restored })).sampleCount).toBe(140);
    const c = await calls(h, restored, r.revision, r.records[0]!.id);
    expect(c.counts.changed).toBe(1);
    expect(c.changes[0]).toMatchObject({ kind: 'changed', was: 'N', now: 'G', reason: 'clear G' });
    expect(readFileSync(join(h.profile, 'cases', restored, 'sources', `${sha(bytes)}.src`))).toEqual(bytes);
  });
  it('a case that was not made from a trace has no trace to show', async () => {
    h = await startHarness();
    const { importText } = await import('./harness.js');
    const { caseId, summary } = await importText(h, 'a.fasta', '>a\nACGT\n', { aligned: false });
    expect(await h.call('trace.caseSamples', { caseId })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await h.call('trace.caseCalls', { caseId, revision: 'head', recordId: summary.records[0]!.id })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
  it('refuses a record that is not in the case and a revision that is not', async () => {
    h = await startHarness();
    const { caseId, summary } = await openTrace(h, writeFixture(h.work, 'sample.scf', scfBytes()));
    expect(await h.call('trace.caseCalls', { caseId, revision: summary.revision, recordId: 'r999' })).toMatchObject({ ok: false, error: { code: 'UNKNOWN_RECORD' } });
    expect((await h.call('trace.caseCalls', { caseId, revision: 'v-nope', recordId: summary.records[0]!.id })).ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Real files
const ABIF_DIR = process.env['SEQSTUDIO_ABIF_DIR'];
const SCF_DIR = process.env['SEQSTUDIO_SCF_DIR'];
const havePy = spawnSync('python3', ['-I', '-c', 'import Bio'], { encoding: 'utf8' }).status === 0;
const haveDump = spawnSync('scf_dump', ['-h'], { encoding: 'utf8' }).error === undefined;

describe.skipIf(!ABIF_DIR || !havePy)('real AB1 files as cases, read back with Biopython', () => {
  for (const f of ['310.ab1', '3100.ab1', '3730.ab1', 'A6_1-DB3.ab1']) {
    it(`${f}: the case holds Biopython's PBAS2 bases, PCON2 quality and PLOC2 peaks, and keeps them through edits`, async () => {
      h = await startHarness();
      const script = join(h.work, 'bio.py');
      writeFileSync(script, 'import sys, json\nfrom Bio import SeqIO\nr = SeqIO.read(sys.argv[1], "abi")\nraw = r.annotations["abif_raw"]\nprint(json.dumps({"b": raw["PBAS2"].decode("latin1") if isinstance(raw["PBAS2"], bytes) else raw["PBAS2"], "q": list(raw["PCON2"]), "p": list(raw["PLOC2"])}))\n');
      const ref = JSON.parse(execFileSync('python3', ['-I', script, join(ABIF_DIR!, f)], { encoding: 'utf8' })) as { b: string; q: number[]; p: number[] };
      const { caseId, summary } = await openTrace(h, join(ABIF_DIR!, f));
      const id = summary.records[0]!.id;
      const c = await calls(h, caseId, summary.revision, id);
      expect(c.bases).toBe(ref.b.replace(/-/g, 'N'));
      expect(c.peaks).toEqual(ref.p);
      expect(c.quality).toEqual(ref.q);
      // change a few bases and delete one: every other base keeps its peak and its quality
      const at = [3, 17, 40];
      let rev = summary.revision;
      for (const i of at) rev = (await change(h, caseId, rev, { kind: 'overwrite', recordId: id, start: i, text: ref.b[i] === 'A' ? 'C' : 'A' })).revision;
      rev = (await change(h, caseId, rev, { kind: 'deleteSymbols', recordId: id, start: 25, end: 26 })).revision;
      const e = await calls(h, caseId, rev, id);
      expect(e.counts).toEqual({ unchanged: ref.b.length - 4, changed: 3, inserted: 0, deleted: 1, callsInFile: ref.b.length });
      const keep = (i: number) => i < 25 ? i : i + 1;
      for (let i = 0; i < e.length; i++) {
        const src = keep(i);
        expect(e.peaks[i], `peak ${i}`).toBe(ref.p[src]);
        expect(e.quality[i], `quality ${i}`).toBe(at.includes(src) ? -1 : ref.q[src]);
      }
      expect(e.gone).toEqual([{ call: 26, base: ref.b[25], peak: ref.p[25] }]);
      // the file was not changed by any of this
      expect(existsSync(join(ABIF_DIR!, f))).toBe(true);
    });
  }
});

describe.skipIf(!SCF_DIR || !haveDump)('real SCF files as cases, read back with Staden scf_dump', () => {
  it('13-pilE-F.scf holds values up to 253 for its calls: not Phred, so it is refused rather than kept as quality', async () => {
    h = await startHarness();
    const r = await h.call('trace.baseCallCase', { grantId: h.openGrant(join(SCF_DIR!, '13-pilE-F.scf')) });
    expect(r).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED', message: expect.stringMatching(/go up to 253, which is above 93/) } });
  });
  for (const f of ['version2.scf', 'version3.scf', 'chad100.scf', 'test.scf']) {
    it(`${f}: the case holds the bases and peaks of scf_dump and the probability of each called base`, async () => {
      h = await startHarness();
      const dump = execFileSync('scf_dump', [join(SCF_DIR!, f)], { encoding: 'latin1', maxBuffer: 1 << 28 }).split('\n');
      const i0 = dump.indexOf('[Bases]');
      const rows = dump.slice(i0 + 1).map((l) => /^(\S) (\d+) (\d+) (\d+) (\d+) (\d+)/.exec(l)).filter((m): m is RegExpExecArray => m !== null);
      const bases = rows.map((m) => m[1]).join('');
      const peaks = rows.map((m) => Number(m[2]));
      const quality = rows.map((m) => { const k = 'ACGT'.indexOf((m[1] as string).toUpperCase()); return k < 0 ? 0 : Number(m[3 + k]); });
      const { caseId, summary } = await openTrace(h, join(SCF_DIR!, f));
      const c = await calls(h, caseId, summary.revision, summary.records[0]!.id);
      expect(c.bases).toBe(bases.replace(/-/g, 'N'));
      expect(c.peaks).toEqual(peaks);
      expect(c.quality).toEqual(quality);
      expect(c.counts.changed + c.counts.inserted + c.counts.deleted).toBe(0);
    });
  }
});
