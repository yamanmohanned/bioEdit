/**
 * Every FASTQ file that the program writes is read back by Biopython (Milestone 3, B4). Four writers are covered: the trimming save, the
 * paired save, the edit save of the viewer, and the export of a case (each plain or gzip), on the 9 real files of Biopython's tests and
 * on real Illumina reads (MiSeq, 96,255 pairs, Zenodo record 8303276, CC-BY 4.0; and a NextSeq pair from the nf-core test data, MIT).
 * For each written file the read-back
 *   - reads the bytes without Biopython: LF only, four lines to a read, a bare "+", equal lengths, a final newline, Phred range;
 *   - reads them with Biopython (SeqIO) and compares every read with a file that was made another way: the source itself, cutadapt's
 *     output, or the source with the edits worked out by index arithmetic;
 * and the check itself is proven able to fail on a file damaged in eight ways. The files that were read are proven unchanged.
 * The folders are given by SEQSTUDIO_FASTQ_DIR (Biopython's Tests/Quality) and SEQSTUDIO_ILLUMINA_DIR (see real-data-validation.md).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { sha256 } from '@seqstudio/adapters';
import type { CaseSummary, ExportResult, FastqEditOp, FastqEditSaveResult, FastqEditView, FastqSaveResult, ImportPreview, PairSaveResult, PreviewResult, TraceFastq } from '@seqstudio/contracts';
import { startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });
const H = () => h as Harness;

const ORACLE = fileURLToPath(new URL('./oracle/fastq_readback.py', import.meta.url));
const haveBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;
const haveCut = spawnSync('cutadapt', ['--version']).status === 0;
const bioDir = process.env['SEQSTUDIO_FASTQ_DIR'];
const illDir = process.env['SEQSTUDIO_ILLUMINA_DIR'];

const WHOLE = { cut5: 0, cut3: 0, window: null, minLength: 1, maxN: null };
type Fmt = 'fastq-sanger' | 'fastq-illumina';
interface Verdict { ok: boolean; reads: number; problems: string[] }
let counter = 0;

/** Run one mode of the Python read-back and return its standard output. */
function oracle(...args: string[]): string {
  const r = spawnSync('python3', ['-I', ORACLE, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout;
}
/** Biopython reads `written`; the result says whether it holds the reads of `expect`, and whether its bytes are a strict FASTQ file. */
function readBack(written: string, fmt: Fmt, want: { kind: 'file'; path: string } | { kind: 'keep'; path: string; keep: Record<string, number[]> }, compressed: boolean): Verdict {
  const spec = join(H().work, `spec-${++counter}.json`);
  writeFileSync(spec, JSON.stringify({ written, format: fmt, compressed, expect: want }));
  const v = JSON.parse(oracle('check', spec)) as Verdict;
  rmSync(spec);
  return v;
}
function cutadapt(args: string[]): void {
  const r = spawnSync('cutadapt', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  expect(r.status, r.stderr).toBe(0);
}
const sound = (v: Verdict): string[] => v.problems; // an empty list says what was found
const gone = (...paths: string[]) => { for (const p of paths) rmSync(p, { force: true }); };

/** A small file of reads, for the proof that the read-back can fail. */
const SMALL = Array.from({ length: 12 }, (_, i) => `@read${i + 1} lane:1:${i}\n${'ACGTTGCA'.repeat(2 + (i % 3))}\n+\n${'IIII5555'.repeat(2 + (i % 3))}\n`).join('');

describe.skipIf(!haveBio)('the read-back can fail: a damaged file is found', () => {
  it('an untouched copy passes, and each of eight kinds of damage is named', async () => {
    h = await startHarness();
    const src = writeFixture(H().work, 'small.fastq', SMALL);
    expect(sound(readBack(src, 'fastq-sanger', { kind: 'file', path: src }, false))).toEqual([]);
    const found: Record<string, string[]> = {};
    for (const how of ['quality', 'base', 'name', 'drop', 'swap', 'crlf', 'nofinalnewline', 'repeat']) {
      const bad = join(H().work, `bad-${how}.fastq`);
      oracle('tamper', src, bad, how);
      let v: Verdict | undefined;
      try { v = readBack(bad, 'fastq-sanger', { kind: 'file', path: src }, false); } catch { found[how] = ['Biopython refused the file']; continue; }
      found[how] = v.problems;
      expect(v.ok, `${how} is found`).toBe(false);
    }
    expect(found['quality']?.[0]).toMatch(/quality differs/);
    expect(found['base']?.[0]).toMatch(/sequence differs/);
    expect(found['name']?.[0]).toMatch(/name/);
    expect(found['drop']?.[0]).toMatch(/11 reads written, 12 expected/);
    expect(found['swap']?.[0]).toMatch(/read 0/);
    expect(found['crlf']?.join(' ')).toMatch(/carriage return/);
    expect(found['nofinalnewline']?.join(' ')).toMatch(/final newline|does not end with a newline/);
    // a "+" that repeats the name is valid FASTQ for Biopython, and not what this program writes: the strict check says so
    expect(found['repeat']?.join(' ')).toMatch(/not a bare \+/);
    // the file may be named compressed and not be: found
    expect(readBack(src, 'fastq-sanger', { kind: 'file', path: src }, true).problems.join(' ')).toMatch(/not gzip/);
  });
});

/** A FASTQ text of `n` reads of 60 bases, made without any data file (a fixed pseudo-random sequence). */
function generated(n: number): string {
  let x = 12345;
  const rnd = () => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return x >>> 16; };
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    let s = '';
    let q = '';
    for (let j = 0; j < 60; j++) { s += 'ACGT'[rnd() & 3]; q += String.fromCharCode(33 + 2 + (rnd() % 38)); }
    parts.push(`@g${i + 1} lane:1:${i}\n${s}\n+\n${q}\n`);
  }
  return parts.join('');
}

describe('writing a case as FASTQ takes time in proportion to its reads', () => {
  it('80,000 reads take about four times as long as 20,000, not sixteen times (it once took most of a minute for 96,000)', async () => {
    h = await startHarness();
    const seconds: number[] = [];
    for (const n of [20_000, 80_000]) {
      const text = generated(n);
      const src = writeFixture(H().work, `gen-${n}.fastq`, text);
      const p = await H().ok<ImportPreview>('trace.fastqCase', { grantId: H().openGrant(src), params: WHOLE });
      const { caseId } = await H().ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: false, alphabet: p.suggested.alphabet });
      const out = join(H().work, `gen-out-${n}.fastq`);
      const t0 = performance.now();
      const x = await H().ok<ExportResult>('export.run', { caseId, requestId: `rb-${++counter}`, grantId: H().saveGrant(out), kind: 'fastq' });
      seconds.push((performance.now() - t0) / 1000);
      expect(x.verified).toBe(true);
      expect(readFileSync(out, 'latin1')).toBe(text);
      gone(out, src);
    }
    expect(seconds[1] as number / (seconds[0] as number), `seconds: ${seconds.map((v) => v.toFixed(2)).join(', ')}`).toBeLessThan(9);
  }, 300_000);
});

const REAL: [string, 'phred33' | 'phred64'][] = [
  ['example.fastq', 'phred33'], ['sanger_full_range_original_sanger.fastq', 'phred33'], ['longreads_original_sanger.fastq', 'phred33'],
  ['misc_dna_original_sanger.fastq', 'phred33'], ['misc_rna_original_sanger.fastq', 'phred33'], ['wrapping_original_sanger.fastq', 'phred33'],
  ['tricky.fastq', 'phred33'], ['illumina_full_range_original_illumina.fastq', 'phred64'], ['solexa_example.fastq', 'phred64'],
];

describe.skipIf(!bioDir || !haveBio || !haveCut)('every writer, on the 9 real files of Biopython, read back by Biopython', () => {
  for (const [name, enc] of REAL) {
    it(name, async () => {
      h = await startHarness();
      const src = join(bioDir as string, name);
      const before = sha256(readFileSync(src));
      const fmt: Fmt = enc === 'phred33' ? 'fastq-sanger' : 'fastq-illumina';
      const g = () => H().openGrant(src);
      const w = H().work;
      let files = 0;
      const verify = (out: string, want: Parameters<typeof readBack>[2], compressed: boolean, what: string) => {
        const v = readBack(out, fmt, want, compressed);
        expect(sound(v), `${name}: ${what}`).toEqual([]);
        expect(v.reads).toBeGreaterThan(0);
        files++;
        return v;
      };

      // 1. the trimming save with nothing trimmed: the reads of the source, plain and compressed
      for (const ext of ['fastq', 'fastq.gz']) {
        const out = join(w, `whole.${ext}`);
        const r = await H().ok<FastqSaveResult>('trace.fastqSave', { grantId: g(), saveGrantId: H().saveGrant(out), encoding: enc, params: WHOLE });
        expect(r.verified && r.sourceUnchanged).toBe(true);
        verify(out, { kind: 'file', path: src }, ext.endsWith('.gz'), `trimming save, whole file, ${ext}`);
      }

      // 2. the trimming save with cut ends: what cutadapt writes for the same settings
      const canon = join(w, 'canon.fq');
      oracle('canon', src, canon);
      const ref = join(w, 'cutadapt.fq');
      cutadapt(['-q', '5,10', '--quality-base', enc === 'phred33' ? '33' : '64', '-m', '1', '-o', ref, canon]);
      for (const ext of ['fastq', 'fastq.gz']) {
        const out = join(w, `cut.${ext}`);
        const r = await H().ok<FastqSaveResult>('trace.fastqSave', { grantId: g(), saveGrantId: H().saveGrant(out), encoding: enc, params: { cut5: 5, cut3: 10, window: null, minLength: 1, maxN: null } });
        expect(r.verified && r.sourceUnchanged).toBe(true);
        verify(out, { kind: 'file', path: ref }, ext.endsWith('.gz'), `trimming save, Q5 and Q10, ${ext}`);
      }

      // 3. the edit save of the viewer: the bases kept, worked out here by index arithmetic
      const first = await H().ok<FastqEditView>('trace.fastqEditView', { grantId: g(), readIndex: 0, ops: [] });
      const second = await H().call<FastqEditView>('trace.fastqEditView', { grantId: g(), readIndex: 1, ops: [] });
      const edits: { readIndex: number; ops: FastqEditOp[] }[] = [];
      const keep: Record<string, number[]> = {};
      const n0 = first.originalLength;
      if (n0 >= 6) { edits.push({ readIndex: 0, ops: [{ kind: 'trim5', count: 2 }, { kind: 'trim3', count: 1 }, { kind: 'delete', at: 1, count: 1 }] }); const k = Array.from({ length: n0 }, (_, i) => i).slice(2, n0 - 1); k.splice(1, 1); keep['0'] = k; }
      if (second.ok && second.data.originalLength >= 4) { edits.push({ readIndex: 1, ops: [{ kind: 'delete', at: 0, count: 2 }] }); keep['1'] = Array.from({ length: second.data.originalLength }, (_, i) => i).slice(2); }
      expect(edits.length, `${name} has a read long enough to edit`).toBeGreaterThan(0);
      for (const ext of ['fastq', 'fastq.gz']) {
        const out = join(w, `edited.${ext}`);
        const r = await H().ok<FastqEditSaveResult>('trace.fastqEditSave', { grantId: g(), saveGrantId: H().saveGrant(out), encoding: enc, edits });
        expect(r.verified).toBe(true);
        verify(out, { kind: 'keep', path: src, keep }, ext.endsWith('.gz'), `edit save, ${ext}`);
      }

      // 4. a case made from the reads, written back as it is: the reads of the source, plain and compressed
      const p = await H().ok<ImportPreview>('trace.fastqCase', { grantId: g(), encoding: enc, params: WHOLE });
      const { caseId } = await H().ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: false, alphabet: p.suggested.alphabet });
      for (const ext of ['fastq', 'fastq.gz']) {
        const out = join(w, `case.${ext}`);
        const x = await H().ok<ExportResult>('export.run', { caseId, requestId: `rb-${++counter}`, grantId: H().saveGrant(out), kind: 'fastq' });
        expect(x.verified).toBe(true);
        verify(out, { kind: 'file', path: src }, ext.endsWith('.gz'), `case export, ${ext}`);
      }
      expect(files).toBe(8);
      expect(sha256(readFileSync(src))).toBe(before);
    }, 120_000);
  }
});

// Real Illumina reads. The digests pin the bytes that were read: the result is about these files and no others.
const PINS: Record<string, string> = {
  'MFU-52193-1445-d1_S200_L001_R1_001.fastq.gz': '4333cc8606125a0c32b05ed9427c205213aacecbd9f5c8a54dd2301280c43918',
  'MFU-52193-1445-d1_S200_L001_R2_001.fastq.gz': '628be89098b9a3bd4f92cc2ef1fa42354eeb67d7bae8f79f0ba899adb6930db5',
  'sarscov2_illumina_test_1.fastq.gz': '0515ba304cb1bf7abcdd9c156b6affad7e580273f983dfed2e8fe2d918e800ff',
  'sarscov2_illumina_test_2.fastq.gz': '0080f40cab58c7e7b85443e37de22775e3ed6b7afdef9a3271ac3147576f3027',
};
const PAIRS: { label: string; r1: string; r2: string; reads: number; q: string; minLength: number }[] = [
  { label: 'MiSeq 96,255 pairs (Zenodo 8303276, CC-BY 4.0)', r1: 'MFU-52193-1445-d1_S200_L001_R1_001.fastq.gz', r2: 'MFU-52193-1445-d1_S200_L001_R2_001.fastq.gz', reads: 96_255, q: '10,20', minLength: 80 },
  { label: 'NextSeq 100 pairs (nf-core test data, MIT)', r1: 'sarscov2_illumina_test_1.fastq.gz', r2: 'sarscov2_illumina_test_2.fastq.gz', reads: 100, q: '15,25', minLength: 100 },
];
const haveIll = !!illDir && Object.keys(PINS).every((f) => existsSync(join(illDir, f)));

describe.skipIf(!haveIll || !haveBio || !haveCut)('every writer, on real Illumina reads, read back by Biopython', () => {
  it('the files are the ones that were meant, and are never changed by anything below', () => {
    for (const [f, digest] of Object.entries(PINS)) expect(sha256(readFileSync(join(illDir as string, f))), f).toBe(digest);
  });

  for (const pair of PAIRS) {
    const path = (f: string) => join(illDir as string, f);
    describe(pair.label, () => {
      it('the viewer reports what Biopython computes: reads, bases, lengths, every score, Q20 and Q30', async () => {
        h = await startHarness();
        for (const f of [pair.r1, pair.r2]) {
          const v = await H().ok<TraceFastq>('trace.open', { grantId: H().openGrant(path(f)) });
          const want = JSON.parse(oracle('stats', path(f), 'phred33')) as { reads: number; bases: number; minLength: number; maxLength: number; histogram: number[]; meanQuality: number; q20: number; q30: number };
          expect(v.compressed).toBe(true);
          expect(v.reads).toBe(pair.reads);
          expect({ reads: v.reads, bases: v.bases, minLength: v.minLength, maxLength: v.maxLength, histogram: v.histogram }).toEqual({ reads: want.reads, bases: want.bases, minLength: want.minLength, maxLength: want.maxLength, histogram: want.histogram });
          expect(v.meanQuality).toBeCloseTo(want.meanQuality, 9);
          expect(v.q20).toBeCloseTo(want.q20, 12);
          expect(v.q30).toBeCloseTo(want.q30, 12);
        }
      }, 120_000);

      it('the trimming save of one file, whole and cut, plain and compressed', async () => {
        h = await startHarness();
        const w = H().work;
        const src = path(pair.r1);
        const ref = join(w, 'cutadapt.fq');
        cutadapt(['-q', pair.q, '-m', String(pair.minLength), '-o', ref, src]);
        for (const ext of ['fastq', 'fastq.gz']) {
          const whole = join(w, `whole.${ext}`);
          const a = await H().ok<FastqSaveResult>('trace.fastqSave', { grantId: H().openGrant(src), saveGrantId: H().saveGrant(whole), params: WHOLE });
          expect(a.verified && a.sourceUnchanged && a.reads).toBe(pair.reads);
          expect(sound(readBack(whole, 'fastq-sanger', { kind: 'file', path: src }, ext.endsWith('.gz')))).toEqual([]);
          gone(whole);
          const [c5, c3] = pair.q.split(',').map(Number) as [number, number];
          const cut = join(w, `cut.${ext}`);
          const b = await H().ok<FastqSaveResult>('trace.fastqSave', { grantId: H().openGrant(src), saveGrantId: H().saveGrant(cut), params: { cut5: c5, cut3: c3, window: null, minLength: pair.minLength, maxN: null } });
          expect(b.verified && b.sourceUnchanged).toBe(true);
          const v = readBack(cut, 'fastq-sanger', { kind: 'file', path: ref }, ext.endsWith('.gz'));
          expect(sound(v)).toEqual([]);
          expect(v.reads).toBe(b.reads);
          expect(v.reads).toBeLessThan(pair.reads); // the trimming did change the file
          gone(cut);
        }
        expect(sha256(readFileSync(src))).toBe(PINS[pair.r1]);
      }, 300_000);

      it('the paired save: both files, plain and compressed, equal cutadapt in paired mode, in step', async () => {
        h = await startHarness();
        const w = H().work;
        const o1 = join(w, 'cut_R1.fq');
        const o2 = join(w, 'cut_R2.fq');
        cutadapt(['-q', pair.q, '-m', String(pair.minLength), '-o', o1, '-p', o2, path(pair.r1), path(pair.r2)]);
        const [c5, c3] = pair.q.split(',').map(Number) as [number, number];
        for (const ext of ['fastq', 'fastq.gz']) {
          const a = join(w, `a.${ext}`);
          const b = join(w, `b.${ext}`);
          const r = await H().ok<PairSaveResult>('trace.pairSave', { grantId: H().openGrant(path(pair.r1)), mateGrantId: H().openGrant(path(pair.r2)), saveGrantId: H().saveGrant(a), mateSaveGrantId: H().saveGrant(b), params: { cut5: c5, cut3: c3, window: null, minLength: pair.minLength, maxN: null } });
          expect(r.verified && r.sourceUnchanged).toBe(true);
          const va = readBack(a, 'fastq-sanger', { kind: 'file', path: o1 }, ext.endsWith('.gz'));
          const vb = readBack(b, 'fastq-sanger', { kind: 'file', path: o2 }, ext.endsWith('.gz'));
          expect(sound(va)).toEqual([]);
          expect(sound(vb)).toEqual([]);
          expect(va.reads).toBe(r.pairs);
          expect(vb.reads).toBe(r.pairs);
          expect(r.pairs).toBeGreaterThan(0);
          expect(r.pairs).toBeLessThan(pair.reads);
          gone(a, b);
        }
        for (const f of [pair.r1, pair.r2]) expect(sha256(readFileSync(path(f)))).toBe(PINS[f]);
      }, 300_000);
    });
  }

  it('a case made from the MiSeq reads: written back whole, and written after a trim by quality, plain and compressed', async () => {
    h = await startHarness();
    const w = H().work;
    const pair = PAIRS[0] as (typeof PAIRS)[number];
    const src = join(illDir as string, pair.r1);
    const p = await H().ok<ImportPreview>('trace.fastqCase', { grantId: H().openGrant(src), params: WHOLE });
    const { caseId } = await H().ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: false, alphabet: p.suggested.alphabet });
    const summary = await H().ok<CaseSummary>('cases.open', { caseId });
    expect(summary.records).toHaveLength(pair.reads);
    for (const ext of ['fastq', 'fastq.gz']) {
      const out = join(w, `case.${ext}`);
      const x = await H().ok<ExportResult>('export.run', { caseId, requestId: `rb-${++counter}`, grantId: H().saveGrant(out), kind: 'fastq' });
      expect(x.verified).toBe(true);
      expect(sound(readBack(out, 'fastq-sanger', { kind: 'file', path: src }, ext.endsWith('.gz')))).toEqual([]);
      gone(out);
    }
    // trim by quality (B3): cutadapt cuts the same bases; a read that it would empty is left as it was in the case
    const cut = join(w, 'cutadapt.fq');
    cutadapt(['-q', '10,20', '-m', '1', '-o', cut, src]);
    const expected = join(w, 'expected.fq');
    oracle('leave-emptied', src, cut, expected);
    const prev = await H().ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'qualityTrim', cut5: 10, cut3: 20, window: null } });
    expect(prev.qualityReport?.judged).toBe(pair.reads);
    await H().ok('edit.commit', { caseId, baseRevision: summary.revision, requestId: `rb-${++counter}`, previewId: prev.previewId });
    for (const ext of ['fastq', 'fastq.gz']) {
      const out = join(w, `trimmed.${ext}`);
      const x = await H().ok<ExportResult>('export.run', { caseId, requestId: `rb-${++counter}`, grantId: H().saveGrant(out), kind: 'fastq' });
      expect(x.verified).toBe(true);
      const v = readBack(out, 'fastq-sanger', { kind: 'file', path: expected }, ext.endsWith('.gz'));
      expect(sound(v)).toEqual([]);
      expect(v.reads).toBe(pair.reads);
      expect(statSync(out).size).toBeGreaterThan(1_000_000);
      gone(out);
    }
    expect(sha256(readFileSync(src))).toBe(PINS[pair.r1]);
  }, 300_000);
});
