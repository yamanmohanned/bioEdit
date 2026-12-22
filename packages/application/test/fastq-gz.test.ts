/**
 * Compressed FASTQ (.fastq.gz). The reads of a gzip file are the reads of the text it holds: the viewer, trimming, the edit save and
 * the case made from the reads give the same results as for the plain file, a file whose name ends in .gz is written compressed and
 * is checked by expanding it again, and a damaged, truncated or oversized file is refused with nothing created. Real files from
 * Biopython's tests are compressed with Python's gzip (a different compressor, with the name stored in the header) and read back
 * with Biopython.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { sha256 } from '@seqstudio/adapters';
import type { CaseSummary, ExportResult, FastqEditSaveResult, FastqSaveResult, ImportPreview, QualityView, TraceFastq } from '@seqstudio/contracts';
import { startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const FQ = '@r1 first read\nACGTACGTAA\n+\nIIII5555##\n@r2\nACGT\n+\nIIII\n@r3 third\nTTGCA\n+\n#5I5#\n';
const WHOLE = { cut5: 0, cut3: 0, window: null, minLength: 1, maxN: null };
const q = (s: string) => [...s].map((c) => c.charCodeAt(0) - 33);

describe('compressed FASTQ files', () => {
  it('opens in the viewer with the reads of the text it holds, and says that it is compressed', async () => {
    h = await startHarness();
    const plain = writeFixture(h.work, 'in.fastq', FQ);
    const gz = writeFixture(h.work, 'in.fastq.gz', gzipSync(Buffer.from(FQ, 'latin1')));
    const a = await h.ok<TraceFastq>('trace.open', { grantId: h.openGrant(plain) });
    const b = await h.ok<TraceFastq>('trace.open', { grantId: h.openGrant(gz) });
    expect(a.compressed).toBe(false);
    expect(b.compressed).toBe(true);
    expect(b.size).toBe(statSync(gz).size);
    expect(b.sha256).toBe(sha256(readFileSync(gz)));
    expect(b.sha256).not.toBe(a.sha256);
    expect(b.uncompressedSize).toBe(Buffer.byteLength(FQ, 'latin1'));
    expect(a.uncompressedSize).toBe(a.size);
    const { fileName: _f, size: _s, sha256: _h, compressed: _c, uncompressedSize: _u, ...restA } = a;
    const { fileName: _f2, size: _s2, sha256: _h2, compressed: _c2, uncompressedSize: _u2, ...restB } = b;
    expect(restB).toEqual(restA);
  });

  it('trims and saves like the plain file, and a name ending in .gz is written compressed and checked by expanding it', async () => {
    h = await startHarness();
    const plain = writeFixture(h.work, 'in.fastq', FQ);
    const gz = writeFixture(h.work, 'in.fastq.gz', gzipSync(Buffer.from(FQ, 'latin1')));
    const params = { cut5: 0, cut3: 20, window: null, minLength: 3, maxN: null };
    const ref = join(h.work, 'ref.fastq');
    await h.ok('trace.fastqSave', { grantId: h.openGrant(plain), saveGrantId: h.saveGrant(ref), params });
    // compressed in, plain out
    const o1 = join(h.work, 'o1.fastq');
    const r1 = await h.ok<FastqSaveResult>('trace.fastqSave', { grantId: h.openGrant(gz), saveGrantId: h.saveGrant(o1), params });
    expect(r1.verified).toBe(true);
    expect(readFileSync(o1)).toEqual(readFileSync(ref));
    // plain in, compressed out
    const o2 = join(h.work, 'o2.fastq.gz');
    const r2 = await h.ok<FastqSaveResult>('trace.fastqSave', { grantId: h.openGrant(plain), saveGrantId: h.saveGrant(o2), params });
    expect(r2.verified).toBe(true);
    expect(r2.checks.map((c) => c.name)).toContain('The compressed file expands to the FASTQ text that was meant');
    expect(r2.bytes).toBe(statSync(o2).size);
    expect(r2.digest).toBe(sha256(readFileSync(o2)));
    expect(readFileSync(o2).subarray(0, 3)).toEqual(Buffer.from([0x1f, 0x8b, 0x08]));
    expect(gunzipSync(readFileSync(o2))).toEqual(readFileSync(ref));
    // compressed in and out, and the file that was read is unchanged
    const o3 = join(h.work, 'o3.fastq.gz');
    const before = sha256(readFileSync(gz));
    const r3 = await h.ok<FastqSaveResult>('trace.fastqSave', { grantId: h.openGrant(gz), saveGrantId: h.saveGrant(o3), params });
    expect(r3.verified && r3.sourceUnchanged).toBe(true);
    expect(gunzipSync(readFileSync(o3))).toEqual(readFileSync(ref));
    expect(sha256(readFileSync(gz))).toBe(before);
    // the compressed file that was read is never the file written
    const again = await h.call('trace.fastqSave', { grantId: h.openGrant(gz), saveGrantId: h.saveGrant(gz), params, overwrite: true });
    expect(again).toMatchObject({ ok: false });
    expect(sha256(readFileSync(gz))).toBe(before);
  });

  it('writes the edited reads compressed, equal to the plain edit save once expanded', async () => {
    h = await startHarness();
    const plain = writeFixture(h.work, 'in.fastq', FQ);
    const gz = writeFixture(h.work, 'in.fastq.gz', gzipSync(Buffer.from(FQ, 'latin1')));
    const edits = [{ readIndex: 0, ops: [{ kind: 'substitute' as const, at: 2, base: 'T' }, { kind: 'insert' as const, at: 5, bases: 'NN' }] }];
    const ref = join(h.work, 'ref.fastq');
    await h.ok('trace.fastqEditSave', { grantId: h.openGrant(plain), saveGrantId: h.saveGrant(ref), edits, declaredQuality: 11 });
    const out = join(h.work, 'edited.fastq.gz');
    const r = await h.ok<FastqEditSaveResult>('trace.fastqEditSave', { grantId: h.openGrant(gz), saveGrantId: h.saveGrant(out), edits, declaredQuality: 11 });
    expect(r.verified && r.sourceUnchanged).toBe(true);
    expect(gunzipSync(readFileSync(out))).toEqual(readFileSync(ref));
  });

  it('opens the reads as a case with their quality, remembers the compressed file, and writes the case back compressed', async () => {
    h = await startHarness();
    const plain = writeFixture(h.work, 'in.fastq', FQ);
    const gz = writeFixture(h.work, 'sample_R1.fastq.gz', gzipSync(Buffer.from(FQ, 'latin1')));
    const p = await h.ok<ImportPreview>('trace.fastqCase', { grantId: h.openGrant(gz), params: WHOLE });
    expect(p.fileName).toBe('sample_R1.fasta');
    const { caseId } = await h.ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: false, alphabet: 'dna' });
    const sum = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(sum.quality).toMatchObject({ fileName: 'sample_R1.fastq.gz', digest: sha256(readFileSync(gz)), path: gz, readsInFile: 3, readsInCase: 3 });
    const first = await h.ok<QualityView>('case.quality', { caseId, revision: sum.revision, recordId: sum.records[0]!.id, start: 0, end: 100 });
    expect(first.values).toEqual(q('IIII5555##'));
    // the same reads in the plain file are the same case content but a different file: not mistaken for each other
    const again = await h.ok<ImportPreview>('trace.fastqCase', { grantId: h.openGrant(gz), params: WHOLE });
    expect(again.existingCaseId).toBe(caseId);
    expect((await h.ok<ImportPreview>('trace.fastqCase', { grantId: h.openGrant(plain), params: WHOLE })).existingCaseId).toBeUndefined();
    // export: compressed and plain give the same text, and the compressed file the reads came from is not overwritten
    const refOut = join(h.work, 'case.fastq');
    await h.ok('export.run', { caseId, requestId: 'gz-1', grantId: h.saveGrant(refOut), kind: 'fastq' });
    const gzOut = join(h.work, 'case.fastq.gz');
    const x = await h.ok<ExportResult>('export.run', { caseId, requestId: 'gz-2', grantId: h.saveGrant(gzOut), kind: 'fastq' });
    expect(x.verified).toBe(true);
    expect(x.checks.map((c) => c.name)).toContain('The compressed file expands to the FASTQ text that was meant');
    expect(gunzipSync(readFileSync(gzOut)).toString('latin1')).toBe(FQ);
    expect(gunzipSync(readFileSync(gzOut))).toEqual(readFileSync(refOut));
    const before = sha256(readFileSync(gz));
    expect(await h.call('export.run', { caseId, requestId: 'gz-3', grantId: h.saveGrant(gz), kind: 'fastq', overwrite: true })).toMatchObject({ ok: false });
    expect(sha256(readFileSync(gz))).toBe(before);
  });

  it('refuses a damaged, truncated, mislabelled or empty compressed file, everywhere, and creates nothing', async () => {
    h = await startHarness();
    const good = gzipSync(Buffer.from(FQ, 'latin1'));
    const flipped = Buffer.from(good); flipped[flipped.length - 6] = (flipped[flipped.length - 6] as number) ^ 0xff;
    const bad: Record<string, Buffer> = {
      truncated: good.subarray(0, good.length - 9),
      checksum: flipped,
      trailing: Buffer.concat([good, Buffer.from('some trailing text')]),
      fasta: gzipSync(Buffer.from('>a\nACGT\n', 'latin1')),
      abif: gzipSync(Buffer.from('ABIF....', 'latin1')),
      empty: gzipSync(Buffer.alloc(0)),
    };
    for (const [label, bytes] of Object.entries(bad)) {
      const path = writeFixture(h.work, `${label}.fastq.gz`, bytes);
      const before = sha256(readFileSync(path));
      for (const [channel, extra] of [['trace.open', {}], ['trace.fastqTrim', { params: WHOLE }], ['trace.fastqCase', { params: WHOLE }]] as const) {
        const r = await h.call(channel, { grantId: h.openGrant(path), ...extra });
        expect(r, `${label} ${channel}`).toMatchObject({ ok: false });
        const e = (r as { error: { code: string; message: string } }).error;
        expect(['PARSE_ERROR', 'UNSUPPORTED'], `${label} ${channel} ${e.code}`).toContain(e.code);
        if (label === 'fasta' || label === 'abif') expect(e.message).toMatch(/does not hold FASTQ reads/);
        if (label === 'truncated') expect(e.message).toMatch(/ends too early/);
        if (label === 'checksum') expect(e.message).toMatch(/checksum/);
      }
      expect(sha256(readFileSync(path))).toBe(before);
    }
    expect(await h.ok<unknown[]>('cases.list')).toHaveLength(0);
  });

  it('refuses a small file that would expand beyond the limit, without reading it into memory', async () => {
    h = await startHarness();
    const bomb = gzipSync(Buffer.alloc(256 * 1024 * 1024 + 1));
    expect(bomb.length).toBeLessThan(1_000_000);
    const path = writeFixture(h.work, 'bomb.fastq.gz', bomb);
    const r = await h.call('trace.open', { grantId: h.openGrant(path) });
    expect(r).toMatchObject({ ok: false, error: { code: 'TOO_LARGE' } });
    expect((r as { error: { message: string } }).error.message).toMatch(/expands to more than 256 MB/);
  }, 120_000);
});

// Real files from Biopython's tests, compressed by Python's gzip (name stored in the header) and checked with Biopython.
const dir = process.env['SEQSTUDIO_FASTQ_DIR'];
const haveBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;
const REAL: [string, 'phred33' | 'phred64'][] = [
  ['example.fastq', 'phred33'], ['sanger_full_range_original_sanger.fastq', 'phred33'], ['longreads_original_sanger.fastq', 'phred33'],
  ['misc_dna_original_sanger.fastq', 'phred33'], ['misc_rna_original_sanger.fastq', 'phred33'], ['wrapping_original_sanger.fastq', 'phred33'],
  ['tricky.fastq', 'phred33'], ['illumina_full_range_original_illumina.fastq', 'phred64'], ['solexa_example.fastq', 'phred64'],
];

describe.skipIf(!dir || !haveBio)('real FASTQ files, compressed by Python gzip, read and written compressed', () => {
  for (const [name, enc] of REAL) {
    it(name, async () => {
      h = await startHarness();
      const src = join(dir as string, name);
      const gz = join(h.work, `${name}.gz`);
      const py = spawnSync('python3', ['-I', '-c', `
import gzip, sys
data = open(sys.argv[1], 'rb').read()
with open(sys.argv[2], 'wb') as raw:
    with gzip.GzipFile(filename=sys.argv[3], mode='wb', fileobj=raw, mtime=1234567890, compresslevel=9) as f:
        f.write(data)
`, src, gz, name]);
      expect(py.status, py.stderr?.toString()).toBe(0);
      expect(statSync(gz).size).toBeGreaterThan(20);
      const plainView = await h.ok<TraceFastq>('trace.open', { grantId: h.openGrant(src), encoding: enc });
      const gzView = await h.ok<TraceFastq>('trace.open', { grantId: h.openGrant(gz), encoding: enc });
      expect(gzView.compressed).toBe(true);
      expect(gzView.sha256).toBe(sha256(readFileSync(gz)));
      expect(gzView.reads).toBe(plainView.reads);
      expect(gzView.bases).toBe(plainView.bases);
      expect(gzView.histogram).toEqual(plainView.histogram);
      expect(gzView.sample).toEqual(plainView.sample);
      // saving the whole file from the compressed one equals saving it from the plain one, and the compressed output is read by Biopython
      const refOut = join(h.work, 'ref.fastq');
      await h.ok('trace.fastqSave', { grantId: h.openGrant(src), saveGrantId: h.saveGrant(refOut), encoding: enc, params: WHOLE });
      const out = join(h.work, `out-${name}.gz`);
      const saved = await h.ok<FastqSaveResult>('trace.fastqSave', { grantId: h.openGrant(gz), saveGrantId: h.saveGrant(out), encoding: enc, params: WHOLE });
      expect(saved.verified && saved.sourceUnchanged).toBe(true);
      expect(gunzipSync(readFileSync(out))).toEqual(readFileSync(refOut));
      const res = spawnSync('python3', ['-I', '-c', `
import gzip, json, sys
from Bio import SeqIO
fmt = 'fastq-illumina' if sys.argv[3] == 'phred64' else 'fastq'
want = list(SeqIO.parse(sys.argv[1], fmt))
with gzip.open(sys.argv[2], 'rt', encoding='latin-1') as f:
    got = list(SeqIO.parse(f, fmt))
ok = len(want) == len(got) and all(a.id == b.id and a.description == b.description and str(a.seq) == str(b.seq) and a.letter_annotations['phred_quality'] == b.letter_annotations['phred_quality'] for a, b in zip(want, got))
print(json.dumps({'ok': ok, 'reads': len(got)}))
`, refOut, out, enc]);
      expect(res.status, res.stderr?.toString()).toBe(0);
      expect(JSON.parse(res.stdout.toString())).toEqual({ ok: true, reads: plainView.reads });
      expect(existsSync(out)).toBe(true);
    });
  }
});
