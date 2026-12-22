/**
 * Paired FASTQ files, kept in step. Two files are a pair only when the n-th read of one is the mate of the n-th read of the other;
 * anything else is refused with the first read where it stops being true and nothing is done. A pair is trimmed as one thing (a read
 * whose mate is dropped is dropped too) and written as two files that are read back and must again be a pair. The files written are
 * compared, byte for byte, with what cutadapt 5.2 writes in paired-end mode for the same settings, and read with Biopython.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { sha256 } from '@seqstudio/adapters';
import type { PairSaveResult, PairTrimReport } from '@seqstudio/contracts';
import { startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const R1 = '@p1/1\nACGTACGTAA\n+\nIIII5555##\n@p2/1\nACGT\n+\nIIII\n@p3/1\nTTGCATTGCA\n+\nIIIIIIIIII\n@p4/1\nGGGG\n+\n####\n';
const R2 = '@p1/2\nTTTTACGTAC\n+\nIIIIIIII55\n@p2/2\nACGTAC\n+\nIIIII#\n@p3/2\nCC\n+\nII\n@p4/2\nAAAA\n+\nIIII\n';
const P = { cut5: 0, cut3: 20, window: null, minLength: 3, maxN: null };

describe('trimming a pair', () => {
  it('keeps a pair only when both reads are kept, and says which read cost each lost pair', async () => {
    h = await startHarness();
    const a = writeFixture(h.work, 'x_R1.fastq', R1);
    const b = writeFixture(h.work, 'x_R2.fastq', R2);
    const r = await h.ok<PairTrimReport>('trace.pairTrim', { grantId: h.openGrant(a), mateGrantId: h.openGrant(b), params: P });
    // p1: both kept; p2: both kept; p3: read 2 is 2 bases, dropped, so read 1 goes too; p4: read 1 is all low quality, dropped, so read 2 goes too
    expect(r).toMatchObject({ naming: 'slash', pairs: 4, pairsKept: 2, lost: { first: 1, second: 1, both: 0 } });
    expect(r.first.summary).toMatchObject({ readsIn: 4, readsKept: 2, droppedByMate: 1, dropped: { short: 1, 'too-many-n': 0 } });
    expect(r.second.summary).toMatchObject({ readsIn: 4, readsKept: 2, droppedByMate: 1, dropped: { short: 1, 'too-many-n': 0 } });
    expect(r.first.after.reads).toBe(2);
    expect(r.second.after.reads).toBe(2);
    expect(r.first.changes.find((c) => c.id === 'p3/1')).toMatchObject({ kept: false, reason: 'mate' });
    expect(r.first.changes.find((c) => c.id === 'p4/1')).toMatchObject({ kept: false, reason: 'short' });
    expect(r.second.changes.find((c) => c.id === 'p4/2')).toMatchObject({ kept: false, reason: 'mate' });
    expect(readFileSync(a, 'latin1')).toBe(R1);
    expect(readFileSync(b, 'latin1')).toBe(R2);
  });

  it('refuses what is not a pair, says where it stops, and does nothing', async () => {
    h = await startHarness();
    const a = writeFixture(h.work, 'a.fastq', R1);
    const b = writeFixture(h.work, 'b.fastq', R2);
    const ask = async (x: string, y: string) => {
      const out = await h!.call('trace.pairTrim', { grantId: h!.openGrant(x), mateGrantId: h!.openGrant(y), params: P });
      expect(out).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      return (out as { error: { message: string } }).error.message;
    };
    // fewer reads
    const short = writeFixture(h.work, 'short.fastq', R2.split('\n').slice(0, 12).join('\n') + '\n');
    expect(await ask(a, short)).toMatch(/not a pair: The first file has 4 reads and the second 3\. The first 3 reads match; the first file has 1 more/);
    // a different order
    const swapped = writeFixture(h.work, 'swapped.fastq', '@p2/2\nACGTAC\n+\nIIIII#\n@p1/2\nTTTTACGTAC\n+\nIIIIIIII55\n@p3/2\nCC\n+\nII\n@p4/2\nAAAA\n+\nIIII\n');
    expect(await ask(a, swapped)).toMatch(/Read 1 is "p1\/1" in the first file and "p2\/2" in the second/);
    // the files the wrong way round
    expect(await ask(b, a)).toMatch(/the other way round/);
    // the same file twice, and the same reads in a compressed copy
    expect(await ask(a, a)).toMatch(/same file was chosen twice/);
    const copy = writeFixture(h.work, 'copy.fastq.gz', gzipSync(Buffer.from(R1, 'latin1')));
    expect(await ask(a, copy)).toMatch(/exactly the same reads/);
    // a file that is not FASTQ at all is refused as such
    const text = writeFixture(h.work, 'x.fastq', 'hello\n');
    expect(await h.call('trace.pairTrim', { grantId: h.openGrant(a), mateGrantId: h.openGrant(text), params: P })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    // saving checks the same things and writes nothing
    const o1 = join(h.work, 'o1.fastq'), o2 = join(h.work, 'o2.fastq');
    expect(await h.call('trace.pairSave', { grantId: h.openGrant(a), mateGrantId: h.openGrant(short), saveGrantId: h.saveGrant(o1), mateSaveGrantId: h.saveGrant(o2), params: P })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(existsSync(o1) || existsSync(o2)).toBe(false);
  });
});

describe('writing a pair', () => {
  it('writes two files with the same pairs in the same order, plain or compressed, and checks them by reading them back', async () => {
    h = await startHarness();
    const a = writeFixture(h.work, 'x_R1.fastq', R1);
    const b = writeFixture(h.work, 'x_R2.fastq.gz', gzipSync(Buffer.from(R2, 'latin1')));
    const o1 = join(h.work, 'o_R1.fastq'), o2 = join(h.work, 'o_R2.fastq.gz');
    const before = [sha256(readFileSync(a)), sha256(readFileSync(b))];
    const r = await h.ok<PairSaveResult>('trace.pairSave', { grantId: h.openGrant(a), mateGrantId: h.openGrant(b), saveGrantId: h.saveGrant(o1), mateSaveGrantId: h.saveGrant(o2), params: P });
    expect(r).toMatchObject({ pairs: 2, verified: true, sourceUnchanged: true });
    expect(r.files.map((f) => f.fileName)).toEqual(['o_R1.fastq', 'o_R2.fastq.gz']);
    expect(r.files.map((f) => f.reads)).toEqual([2, 2]);
    expect(r.files[0]!.digest).toBe(sha256(readFileSync(o1)));
    expect(r.files[1]!.digest).toBe(sha256(readFileSync(o2)));
    expect(r.checks.map((c) => c.name)).toContain('The two written files are a pair: the same reads in the same order');
    expect(r.checks.map((c) => c.name)).toContain('Second file: The compressed file expands to the FASTQ text that was meant');
    expect(readFileSync(o1, 'latin1')).toBe('@p1/1\nACGTACGT\n+\nIIII5555\n@p2/1\nACGT\n+\nIIII\n');
    expect(gunzipSync(readFileSync(o2)).toString('latin1')).toBe('@p1/2\nTTTTACGTAC\n+\nIIIIIIII55\n@p2/2\nACGTA\n+\nIIIII\n');
    expect([sha256(readFileSync(a)), sha256(readFileSync(b))]).toEqual(before);
  });

  it('never writes over a file, and writes a pair whole or not at all', async () => {
    h = await startHarness();
    const a = writeFixture(h.work, 'x_R1.fastq', R1);
    const b = writeFixture(h.work, 'x_R2.fastq', R2);
    const o1 = join(h.work, 'o1.fastq'), o2 = join(h.work, 'o2.fastq');
    const go = (d1: string, d2: string) => h!.call('trace.pairSave', { grantId: h!.openGrant(a), mateGrantId: h!.openGrant(b), saveGrantId: h!.saveGrant(d1), mateSaveGrantId: h!.saveGrant(d2), params: P });
    // one of the two names is in use: nothing is written, not even the other file
    const used = writeFixture(h.work, 'used.fastq', 'keep me\n');
    expect(await go(o1, used)).toMatchObject({ ok: false, error: { code: 'IO_ERROR' } });
    expect(await go(used, o2)).toMatchObject({ ok: false, error: { code: 'IO_ERROR' } });
    expect(existsSync(o1) || existsSync(o2)).toBe(false);
    expect(readFileSync(used, 'latin1')).toBe('keep me\n');
    // the same name twice, or a file that was read
    expect(await go(o1, o1)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await go(o1, a)).toMatchObject({ ok: false });
    expect(readFileSync(a, 'latin1')).toBe(R1);
    // the second file cannot be written (its folder does not exist): the first is taken away again
    const r = await go(o1, join(h.work, 'no-such-folder', 'o2.fastq'));
    expect(r).toMatchObject({ ok: false });
    expect(existsSync(o1)).toBe(false);
    expect(readdirSync(h.work).filter((n) => n.startsWith('o1'))).toEqual([]);
    // when nothing is left after trimming, nothing is written
    expect(await h.call('trace.pairSave', { grantId: h.openGrant(a), mateGrantId: h.openGrant(b), saveGrantId: h.saveGrant(o1), mateSaveGrantId: h.saveGrant(o2), params: { ...P, minLength: 50 } })).toMatchObject({ ok: false, error: { code: 'OUT_OF_RANGE' } });
    expect(existsSync(o1) || existsSync(o2)).toBe(false);
  });
});

// cutadapt 5.2 paired-end output for random pairs (both naming styles) against the files this program writes, and Biopython reading them.
const haveBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;
interface Oracle { data: Record<string, { first: string[][]; second: string[][] }>; cases: { style: string; cut5: number; cut3: number; minLength: number; maxN: number | null; first: string[][]; second: string[][] }[] }
const oracle = JSON.parse(readFileSync(new URL('../../adapters/test/oracle/fastq_pair_oracle.json', import.meta.url), 'utf8')) as Oracle;
const text = (rs: string[][]) => rs.map(([hd, s, qu]) => `@${hd}\n${s}\n+\n${qu}\n`).join('');

describe('pairs written by this program equal what cutadapt writes in paired-end mode', () => {
  const picks = [0, 2, 3, 4, 6, 8, 9, 11].map((i) => oracle.cases[i]!);
  for (const c of picks) {
    it(`${c.style} names, 5' Q${c.cut5}, 3' Q${c.cut3}, shortest ${c.minLength}${c.maxN === null ? '' : `, at most ${c.maxN} N`}: ${c.first.length} pairs`, async () => {
      h = await startHarness();
      const data = oracle.data[c.style]!;
      const a = writeFixture(h.work, 'a.fastq', text(data.first));
      const b = writeFixture(h.work, 'b.fastq', text(data.second));
      const o1 = join(h.work, 'o1.fastq'), o2 = join(h.work, 'o2.fastq');
      const params = { cut5: c.cut5, cut3: c.cut3, window: null, minLength: c.minLength, maxN: c.maxN };
      const r = await h.ok<PairSaveResult>('trace.pairSave', { grantId: h.openGrant(a), mateGrantId: h.openGrant(b), saveGrantId: h.saveGrant(o1), mateSaveGrantId: h.saveGrant(o2), params });
      expect(r.verified).toBe(true);
      expect(r.pairs).toBe(c.first.length);
      expect(readFileSync(o1, 'latin1')).toBe(text(c.first));
      expect(readFileSync(o2, 'latin1')).toBe(text(c.second));
      if (haveBio) {
        const py = spawnSync('python3', ['-I', '-c', `
import json, sys
from Bio import SeqIO
one = list(SeqIO.parse(sys.argv[1], 'fastq'))
two = list(SeqIO.parse(sys.argv[2], 'fastq'))
key = lambda r: r.id[:-2] if r.id.endswith(('/1', '/2')) else r.id
print(json.dumps({'n': [len(one), len(two)], 'pair': all(key(a) == key(b) for a, b in zip(one, two))}))
`, o1, o2]);
        expect(py.status, py.stderr?.toString()).toBe(0);
        expect(JSON.parse(py.stdout.toString())).toEqual({ n: [c.first.length, c.first.length], pair: true });
      }
    });
  }
});
