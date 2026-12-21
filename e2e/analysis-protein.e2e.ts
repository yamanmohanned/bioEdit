/** Pairwise alignment of protein records in the real window: the matrix is offered instead of match and mismatch, with the usual gap costs. */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, launch, makeWork, queueOpen, writeText } from './launch.js';
import type { Session } from './launch.js';

describe('protein pairwise alignment', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => {
    s = await launch({ profile: join(work, 'profile'), work });
    await queueOpen(s, [writeText(join(work, 'in', 'p.fasta'), '>x\nHEAGAWGHEE\n>y\nPAWHEAE\n')]);
    await s.page.getByTestId('empty-open').click();
    await s.page.getByTestId('alpha-protein').check();
    await s.page.getByTestId('import-confirm').click();
    await s.page.getByTestId('sequence-grid').waitFor();
  });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('offers a matrix and the BLAST gap costs for protein, scores the textbook pair 17, and names the matrix in the provenance', async () => {
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-pairwise').click();
    await expect(s.page.getByTestId('an-matrix')).toHaveValue('BLOSUM62');
    await expect(s.page.getByTestId('an-match')).toHaveCount(0);
    await expect(s.page.getByTestId('an-gapopen')).toHaveValue('11');
    await expect(s.page.getByTestId('an-gapextend')).toHaveValue('1');
    await s.page.getByTestId('an-mode').selectOption('local');
    await s.page.getByTestId('an-record').selectOption({ index: 0 });
    await s.page.getByTestId('an-recordb').selectOption({ index: 1 });
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-table')).toContainText('17');
    await expect(s.page.getByTestId('an-table')).toContainText('Similar %');
    await expect(s.page.getByTestId('an-provenance')).toContainText('BLOSUM62');
  });
});
