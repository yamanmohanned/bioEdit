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

  it('draws the tree: one name per sequence, drawn ink, a scale bar, and the picture can be copied', async () => {
    await expect(s.page.getByTestId('an-tree-svg')).toBeVisible();
    await expect(s.page.getByTestId('an-tree-leaf')).toHaveText(['seq3', 'seq2', 'seq1']);
    const box = await s.page.getByTestId('an-tree-svg').boundingBox();
    expect(box!.width).toBeGreaterThan(400);
    await expect(s.page.getByTestId('an-tree-scale')).toContainText('substitutions per compared column');
    if (process.env['SEQSTUDIO_SHOT_DIR']) await s.page.screenshot({ path: join(process.env['SEQSTUDIO_SHOT_DIR'], 'tree.png') });
    await s.page.getByTestId('an-tree-copy-svg').click();
    await expect(s.page.getByTestId('an-tree-copied')).toBeVisible();
    const text = await s.app.evaluate(({ clipboard }) => clipboard.readText());
    expect(text).toContain('<svg');
    expect(text).toContain('seq3');
  });
});
