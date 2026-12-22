/**
 * The export reads its own MSF file again and compares every sequence checksum. This file proves that comparison can fail: the
 * writer is replaced by one that records a wrong checksum for the first sequence, and the export must say so and not call the
 * file verified. (A separate file, because the replacement applies to everything the file imports.)
 */
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExportResult } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

vi.mock('@seqstudio/adapters', async (original) => {
  const real = await original<typeof import('@seqstudio/adapters')>();
  return {
    ...real,
    serializeMsf: (names: readonly string[], rows: readonly string[], type: 'N' | 'P') =>
      Buffer.from(real.serializeMsf(names, rows, type).toString().replace(/Check: *\d+  Weight/, 'Check: 1234  Weight'), 'utf8'),
  };
});

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

describe('MSF export checksum comparison', () => {
  it('reports a wrong checksum as a failed check, with the sequence named, and does not call the export verified', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'a.fasta', '>one\nACGT-A\n>two\nACGTTA\n');
    const out = join(h.work, 'bad.msf');
    const r = await h.ok<ExportResult>('export.run', { caseId, requestId: 'mc-1', grantId: h.saveGrant(out), kind: 'msf' });
    expect(r.verified).toBe(false);
    const c = r.checks.find((x) => x.name === 'Sequence checksums verified on re-reading');
    expect(c?.passed).toBe(false);
    expect(c?.detail).toMatch(/1 of 2 sequence checksums in the file do not match the sequences \(first: “one”\)/);
    expect(r.checks.filter((x) => !x.passed).map((x) => x.name)).toEqual(['Sequence checksums verified on re-reading']);
  });
});
