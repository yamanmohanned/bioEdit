/** Distance tree in the real window: the Analyse dialog builds a Newick tree from an alignment and says what it is not. */
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, launch, makeWork, openAligned, queueOpen, queueSave, writeText } from './launch.js';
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
    await expect(s.page.getByTestId('an-tree-scale')).toContainText('substitutions per site');
    if (process.env['SEQSTUDIO_SHOT_DIR']) await s.page.screenshot({ path: join(process.env['SEQSTUDIO_SHOT_DIR'], 'tree.png') });
    await s.page.getByTestId('an-tree-copy-svg').click();
    await expect(s.page.getByTestId('an-tree-copied')).toBeVisible();
    const text = await s.app.evaluate(({ clipboard }) => clipboard.readText());
    expect(text).toContain('<svg');
    expect(text).toContain('seq3');
  });
});

function family(n: number, width: number): string {
  let x = 12345;
  const rnd = () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x >> 12; };
  const base = Array.from({ length: width }, () => 'ACGT'[rnd() % 4]).join('');
  return Array.from({ length: n }, (_, k) => `>taxon${k + 1}\n${[...base].map((c, i) => (rnd() % 14 === 0 || (i % (k + 3) === 0 && rnd() % 3 === 0) ? 'ACGT'[rnd() % 4] : c)).join('')}\n`).join('');
}

describe('distance models, bootstrap and Newick files', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => {
    s = await launch({ profile: join(work, 'profile'), work });
    await openAligned(s, writeText(join(work, 'in', 'family.fasta'), family(7, 160)));
  });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('offers the models for nucleotides only, names the model in the result, and runs a bootstrap with progress', async () => {
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-tree').click();
    expect(await s.page.getByTestId('an-tree-model').locator('option').allTextContents()).toEqual(['p-distance (proportion of differences)', 'Jukes-Cantor', 'Kimura two-parameter']);
    await s.page.getByTestId('an-tree-model').selectOption('jc');
    await s.page.getByTestId('an-bootreps').fill('100');
    await s.page.getByTestId('an-bootseed').fill('5');
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-tree-svg')).toBeVisible({ timeout: 30_000 });
    await expect(s.page.getByTestId('an-definition')).toContainText('Jukes-Cantor (1969)');
    await expect(s.page.getByTestId('an-definition')).toContainText('seed 5');
    expect(await s.page.getByTestId('an-tree-support').count()).toBeGreaterThan(0);
    for (const v of await s.page.getByTestId('an-tree-support').allTextContents()) { expect(Number(v)).toBeGreaterThanOrEqual(0); expect(Number(v)).toBeLessThanOrEqual(100); }
    await expect(s.page.getByTestId('an-tree-support-note')).toContainText('bootstrap percentages');
    await expect(s.page.getByTestId('an-block-0')).toHaveText(/\)\d+(\.\d)?:/);
  });

  it('the same seed gives the same tree; a different seed is a different bootstrap', async () => {
    const first = await s.page.getByTestId('an-block-0').textContent();
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-block-0')).toHaveText(first as string);
    await s.page.getByTestId('an-bootseed').fill('6');
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-definition')).toContainText('seed 6');
  });

  it('saves the tree as Newick, reads the saved file back as a tree, and a click on a leaf goes to that sequence', async () => {
    mkdirSync(join(work, 'out'), { recursive: true });
    const out = join(work, 'out', 'family.nwk');
    await s.page.getByTestId('an-bootseed').fill('5');
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-tree-svg')).toBeVisible({ timeout: 30_000 });
    const newick = (await s.page.getByTestId('an-block-0').textContent()) as string;
    await queueSave(s, out);
    await s.page.getByTestId('tree-save').click();
    await expect(s.page.getByTestId('tree-saved')).toContainText('family.nwk');
    expect(readFileSync(out, 'utf8').trim()).toBe(newick);
    // open the file we wrote: every leaf is a record of the case, and the support numbers come back as written
    await queueOpen(s, [out]);
    await s.page.getByTestId('tree-import-open').click();
    await expect(s.page.getByTestId('tree-import-result')).toBeVisible();
    await expect(s.page.getByTestId('tree-import-info')).toContainText('7 leaves (7 are records of this case)');
    await expect(s.page.getByTestId('tree-import-warnings')).toContainText('as written');
    await expect(s.page.getByTestId('tree-import-unmatched')).toHaveCount(0);
    const drawing = s.page.getByTestId('tree-import-result').getByTestId('an-tree-leaf');
    await expect(drawing).toHaveCount(7);
    await drawing.filter({ hasText: 'taxon4' }).click();
    await expect(s.page.getByTestId('analysis-dialog')).toHaveCount(0);
    await expect(s.page.getByTestId('status-bar')).toContainText('Row 4 of 7');
  });

  it('refuses a file that is not a tree, naming the place, and draws nothing from it', async () => {
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-tree').click();
    await queueOpen(s, [writeText(join(work, 'in', 'broken.nwk'), '((taxon1,taxon2),(taxon3,);\n')]);
    await s.page.getByTestId('tree-import-open').click();
    await expect(s.page.getByTestId('tree-import-error')).toContainText('a leaf has no name');
    await expect(s.page.getByTestId('tree-import-error')).toContainText('line 1');
    await expect(s.page.getByTestId('tree-import-result')).toHaveCount(0);
  });
});
