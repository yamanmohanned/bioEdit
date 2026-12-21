/** Distance tree in the real window: the Analyse dialog builds a Newick tree from an alignment and says what it is not. */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

describe('distance tree', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => {
    s = await launch({ profile: join(work, 'profile'), work });
    await openAligned(s, writeText(join(work, 'in', 'tree.fasta'), '>seq1\nACGT-A\n>seq2\nACGAGA\n>seq3\nACGA-A\n'));
  });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('builds neighbour joining and UPGMA trees from the distances and shows their definition', async () => {
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-tree').click();
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-block-0')).toHaveText('(seq1:0.2,seq2:0,seq3:0);');
    await expect(s.page.getByTestId('an-provenance')).toContainText('neighbour joining');
    await s.page.getByTestId('an-tree-method').selectOption('upgma');
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-block-0')).toHaveText('((seq3:0,seq2:0):0.1,seq1:0.1);');
    await expect(s.page.getByTestId('an-provenance')).toContainText('UPGMA');
  });
});
