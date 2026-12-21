/**
 * Trimming FASTQ reads through the application: the report, the new file and the new case. The file that is read is never written, a
 * file that cannot be trimmed completely is refused, and nothing is left behind by a refusal.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, FastqSaveResult, FastqTrimReport, ImportPreview } from '@seqstudio/contracts';
import { startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

// qualities: I = 40, # = 2, 5 = 20
const FQ = '@r1 first read\nACGTACGTAA\n+\nIIIIIIII##\n@r2\nACGT\n+\nIIII\n@r3\nNNNN\n+\nIIII\n@r4\nAC\n+\n##\n';
const params = { cut5: 0, cut3: 20, window: null, minLength: 3, maxN: 2 };

describe('FASTQ trimming', () => {
  it('reports what trimming would do and changes nothing', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'in.fastq', FQ);
    const before = readFileSync(src);
    const r = await h.ok<FastqTrimReport>('trace.fastqTrim', { grantId: h.openGrant(src), params });
    expect(r.summary).toMatchObject({ readsIn: 4, readsKept: 2, readsTrimmed: 1, dropped: { short: 1, 'too-many-n': 1 }, basesIn: 20, basesKept: 12, basesCut3: 4 });
    expect(r.before.reads).toBe(4);
    expect(r.after.reads).toBe(2);
    expect(r.changes.map((c) => [c.id, c.kept, c.reason, c.start, c.end])).toEqual([['r1', true, null, 0, 8], ['r3', false, 'too-many-n', 0, 4], ['r4', false, 'short', 0, 0]]);
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(src).equals(before)).toBe(true);
  });

  it('writes a new FASTQ file, reads it back, and never overwrites the file it read or an existing file', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'in.fastq', FQ);
    const out = join(h.work, 'out.fastq');
    const r = await h.ok<FastqSaveResult>('trace.fastqSave', { grantId: h.openGrant(src), saveGrantId: h.saveGrant(out), params });
    expect(r).toMatchObject({ reads: 2, verified: true, sourceUnchanged: true });
    expect(readFileSync(out, 'latin1')).toBe('@r1 first read\nACGTACGT\n+\nIIIIIIII\n@r2\nACGT\n+\nIIII\n');
    expect(readFileSync(src, 'latin1')).toBe(FQ);
    // the same destination again: refused, and the file is as it was
    const again = await h.call('trace.fastqSave', { grantId: h.openGrant(src), saveGrantId: h.saveGrant(out), params });
    expect(again).toMatchObject({ ok: false, error: { code: 'DESTINATION_EXISTS' } });
    expect(readFileSync(out, 'latin1')).toContain('@r1 first read');
    // the source file as the destination: refused
    const self = await h.call('trace.fastqSave', { grantId: h.openGrant(src), saveGrantId: h.saveGrant(src), params, overwrite: true });
    expect(self).toMatchObject({ ok: false, error: { code: 'IO_ERROR', message: expect.stringContaining('original source file') } });
    expect(readFileSync(src, 'latin1')).toBe(FQ);
  });

  it('writes Phred+64 files in Phred+64', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'in64.fastq', '@a\nACGT\n+\nhhhh\n');
    const out = join(h.work, 'out64.fastq');
    await h.ok('trace.fastqSave', { grantId: h.openGrant(src), saveGrantId: h.saveGrant(out), encoding: 'phred64', params });
    expect(readFileSync(out, 'latin1')).toBe('@a\nACGT\n+\nhhhh\n');
  });

  it('offers the trimmed reads as a case through the import preview, and a cut read says so', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'in.fastq', FQ);
    const p = await h.ok<ImportPreview>('trace.fastqCase', { grantId: h.openGrant(src), params });
    expect(p).toMatchObject({ recordCount: 2, fileName: 'in (trimmed).fasta', canOpen: true });
    expect(p.records.map((r) => [r.header, r.length])).toEqual([['r1 first read [trimmed to bases 1-8 of 10]', 8], ['r2', 4]]);
    expect(await h.ok<unknown[]>('cases.list')).toHaveLength(0); // nothing is stored by the preview
    const { caseId } = await h.ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: false, alphabet: 'dna' });
    const s = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(s.records.map((r) => r.symbols)).toEqual([8, 4]);
    // the same trimmed reads again are recognised as the case that already exists
    const p2 = await h.ok<ImportPreview>('trace.fastqCase', { grantId: h.openGrant(src), params });
    expect(p2.existingCaseId).toBe(caseId);
  });

  it('refuses what cannot be done, and leaves nothing behind', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'in.fastq', FQ);
    const g = h.openGrant(src);
    // nothing left
    const out = join(h.work, 'none.fastq');
    expect(await h.call('trace.fastqSave', { grantId: g, saveGrantId: h.saveGrant(out), params: { ...params, minLength: 50 } })).toMatchObject({ ok: false, error: { code: 'OUT_OF_RANGE' } });
    expect(existsSync(out)).toBe(false);
    expect(await h.call('trace.fastqCase', { grantId: g, params: { ...params, minLength: 50 } })).toMatchObject({ ok: false, error: { code: 'OUT_OF_RANGE' } });
    // settings that make no sense are refused before anything is read
    expect(await h.call('trace.fastqTrim', { grantId: g, params: { ...params, cut3: -1 } })).toMatchObject({ ok: false });
    expect(await h.call('trace.fastqTrim', { grantId: g, params: { ...params, minLength: 0 } })).toMatchObject({ ok: false });
    // not FASTQ, and damaged FASTQ
    const fa = writeFixture(h.work, 'a.fasta', '>a\nACGT\n');
    expect(await h.call('trace.fastqTrim', { grantId: h.openGrant(fa), params })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    const bad = writeFixture(h.work, 'bad.fastq', '@a\nACGT\n+\nII\n');
    expect(await h.call('trace.fastqTrim', { grantId: h.openGrant(bad), params })).toMatchObject({ ok: false, error: { code: 'PARSE_ERROR' } });
  });

  it('refuses a file with more reads than it can trim completely instead of trimming part of it', async () => {
    h = await startHarness();
    const big = join(h.work, 'big.fastq');
    writeFileSync(big, '@r\nACGT\n+\nIIII\n'.repeat(200_001));
    const out = join(h.work, 'big-out.fastq');
    expect(await h.call('trace.fastqTrim', { grantId: h.openGrant(big), params })).toMatchObject({ ok: false, error: { code: 'TOO_LARGE' } });
    expect(await h.call('trace.fastqSave', { grantId: h.openGrant(big), saveGrantId: h.saveGrant(out), params })).toMatchObject({ ok: false, error: { code: 'TOO_LARGE' } });
    expect(existsSync(out)).toBe(false);
  });
});
