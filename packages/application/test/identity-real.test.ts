/**
 * Milestone 3, F1: the identity matrix of the job (small integers, one pass per pair) equals the plain `identityMatrix` on real
 * alignments: the Biopython 1.89 test alignments (SEQSTUDIO_ALIGNMENT_DIR, the files of the alignment oracle that this program
 * reads without error) and the real KAT alignment (SEQSTUDIO_KAT_FASTA). Neither folder is stored in the repository.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseFasta } from '@seqstudio/adapters';
import { identityMatrix, identityMatrixJob } from '@seqstudio/domain';

const DIR = process.env['SEQSTUDIO_ALIGNMENT_DIR'];
const KAT = process.env['SEQSTUDIO_KAT_FASTA'];
const ORACLE = join(__dirname, '..', '..', 'adapters', 'test', 'oracle', 'alignment_oracle.json');

async function sameEverywhere(rows: string[]): Promise<void> {
  for (const denominator of ['compared', 'shorter', 'alignment'] as const) for (const caseSensitive of [false, true]) {
    expect(await identityMatrixJob(rows, { denominator, caseSensitive })).toEqual(identityMatrix(rows, { denominator, caseSensitive }));
  }
}

describe.skipIf(!DIR || !existsSync(ORACLE))('identity matrix of the job on the Biopython test alignments', () => {
  const names = Object.keys((JSON.parse(readFileSync(ORACLE, 'utf8')) as { files: Record<string, unknown> }).files);
  it('equals identityMatrix on every alignment this program reads, for every denominator and both case settings', async () => {
    let compared = 0, cells = 0;
    for (const name of names) {
      const p = parseFasta(readFileSync(join(DIR as string, name)));
      if (p.issues.some((i) => i.severity === 'error') || p.records.length < 2) continue;
      const rows = p.records.map((r) => r.seq);
      if (rows.some((r) => r.length !== rows[0]!.length)) continue;
      await sameEverywhere(rows);
      compared++;
      cells += rows.length * rows.length * rows[0]!.length;
    }
    expect(compared).toBeGreaterThanOrEqual(30);
    expect(cells).toBeGreaterThan(1_000_000);
  }, 120_000);
});

describe.skipIf(!KAT)('identity matrix of the job on the real KAT alignment', () => {
  it('equals identityMatrix on 53 rows of 4,343 columns, mixed case and gaps, for every denominator and both case settings', async () => {
    const blocks = readFileSync(KAT as string, 'utf8').split('>').slice(1);
    const rows = blocks.map((b) => b.split('\n').slice(1).join(''));
    expect(rows).toHaveLength(53);
    expect(rows.every((r) => r.length === 4343)).toBe(true);
    expect(rows.some((r) => /[a-z]/.test(r)) && rows.some((r) => r.includes('-'))).toBe(true);
    await sameEverywhere(rows);
  }, 120_000);
});
