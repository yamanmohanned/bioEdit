/**
 * Rooting and comparing trees in the real window (D2): a root on an outgroup the person chooses or at the midpoint (both say what they
 * assume), a refusal that names the reason, and the Robinson-Foulds comparison of two kept trees, one of them read from a Newick file.
 * The numbers are checked against Biopython and dendropy in the unit tests; here the window is checked against values worked out by hand.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, launch, makeWork, openAligned, queueOpen, writeText } from './launch.js';
import type { Session } from './launch.js';

const ALN = '>a\nACGTACGTAC\n>b\nACGTACGTAA\n>c\nACGAACGTAC\n>d\nTCGAACGTAC\n>e\nTCGAACCTAC\n';
// neighbour joining on these rows (p-distance): (((a:0,b:0.1):0.1,c:0):0.1,d:0,e:0.1);

describe('rooting and comparing trees', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => {
    s = await launch({ profile: join(work, 'profile'), work });
    await openAligned(s, writeText(join(work, 'in', 'ops.fasta'), ALN));
  });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('offers rooting under a tree, roots on the branch of an outgroup, and says what that assumes', async () => {
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-tree').click();
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-block-0')).toHaveText('(((a:0,b:0.1):0.1,c:0):0.1,d:0,e:0.1);');
    await expect(s.page.getByTestId('tree-root')).toContainText('This tree has no root: it is drawn with a three-way split at the top.');
    await expect(s.page.getByTestId('tree-root-run')).toBeDisabled(); // no outgroup chosen yet
    const group = s.page.getByTestId('tree-root-outgroup');
    await group.getByLabel('d', { exact: true }).check();
    await group.getByLabel('e', { exact: true }).check();
    await s.page.getByTestId('tree-root-run').click();
    await expect(s.page.getByTestId('tree-rooted-newick')).toHaveText('((d:0,e:0.1):0.05,((a:0,b:0.1):0.1,c:0):0.05);');
    await expect(s.page.getByTestId('tree-rooted-definition')).toContainText('Rooted on the branch that separates the outgroup (“d”, “e”) from the other 3 leaves');
    await expect(s.page.getByTestId('tree-rooted-definition')).toContainText('The data do not show where the root is');
    await expect(s.page.getByTestId('rooted-tree-leaf')).toHaveText(['d', 'e', 'a', 'b', 'c']);
    await expect(s.page.getByTestId('rooted-tree-svg')).toBeVisible();
  });

  it('refuses leaves that are not one clade and names the reason', async () => {
    const group = s.page.getByTestId('tree-root-outgroup');
    await group.getByLabel('e', { exact: true }).uncheck();
    await group.getByLabel('a', { exact: true }).check();
    await s.page.getByTestId('tree-root-run').click();
    await expect(s.page.getByTestId('tree-root-error')).toContainText('These leaves are not one clade of this tree: no single branch separates them from all the other leaves.');
    await expect(s.page.getByTestId('tree-rooted')).toHaveCount(0);
  });

  it('roots at the midpoint and says that this assumes equal rates', async () => {
    await s.page.getByTestId('tree-root-mode').selectOption('midpoint');
    await expect(s.page.getByTestId('tree-root-outgroup')).toHaveCount(0);
    await s.page.getByTestId('tree-root-run').click();
    // the longest path is b to e (0.4); its midpoint is the node above (a,b) and c, which becomes the root
    await expect(s.page.getByTestId('tree-rooted-newick')).toHaveText('((d:0,e:0.1):0.1,(a:0,b:0.1):0.1,c:0);');
    await expect(s.page.getByTestId('tree-rooted-definition')).toContainText('This ASSUMES that the rate of change was about the same along every lineage');
    await expect(s.page.getByTestId('tree-rooted-definition')).toContainText('0.4 long');
  });

  it('compares kept trees: the same unrooted tree has distance 0, a tree from a Newick file differs by the splits that are not shared', async () => {
    await expect(s.page.getByTestId('tree-compare-hint')).toContainText('No tree is kept yet.');
    await s.page.getByTestId('tree-keep-result').click();
    await expect(s.page.getByTestId('tree-compare-hint')).toContainText('One tree is kept.');
    await s.page.getByTestId('tree-keep-rooted').click();
    await expect(s.page.getByTestId('tree-kept').locator('li')).toHaveCount(2);
    await s.page.getByTestId('tree-compare-run').click();
    await expect(s.page.getByTestId('tree-compare-summary')).toContainText('Robinson-Foulds distance 0 of at most 4');
    await expect(s.page.getByTestId('tree-compare-identical')).toBeVisible();

    await queueOpen(s, [writeText(join(work, 'in', 'other.nwk'), '((a,c),b,(d,e));\n')]);
    await s.page.getByTestId('tree-import-open').click();
    await expect(s.page.getByTestId('tree-import-info')).toContainText('other.nwk');
    await s.page.getByTestId('tree-keep-imported').click();
    await expect(s.page.getByTestId('tree-kept').locator('li')).toHaveCount(3);
    await s.page.getByTestId('tree-compare-a').selectOption({ index: 0 });
    await s.page.getByTestId('tree-compare-b').selectOption({ index: 2 });
    await s.page.getByTestId('tree-compare-run').click();
    await expect(s.page.getByTestId('tree-compare-summary')).toContainText('Robinson-Foulds distance 2 of at most 4 (50.0%)');
    await expect(s.page.getByTestId('tree-compare-summary')).toContainText('1 splits in both trees, 1 only in the first, 1 only in the second');
    await expect(s.page.getByTestId('tree-compare-only-a')).toHaveText('c, d, e');
    await expect(s.page.getByTestId('tree-compare-only-b')).toHaveText('b, d, e');
    await expect(s.page.getByTestId('tree-compare-definition')).toContainText('compared as unrooted trees');
    if (process.env['SEQSTUDIO_SHOT_DIR']) await s.page.screenshot({ path: join(process.env['SEQSTUDIO_SHOT_DIR'], 'tree-ops.png') });
  });

  it('refuses two trees with different leaves and names them', async () => {
    await queueOpen(s, [writeText(join(work, 'in', 'bad.nwk'), '((a,b),c,(d,x));\n')]);
    await s.page.getByTestId('tree-import-open').click();
    await expect(s.page.getByTestId('tree-import-info')).toContainText('bad.nwk');
    await s.page.getByTestId('tree-keep-imported').click();
    await s.page.getByTestId('tree-compare-a').selectOption({ index: 0 });
    await s.page.getByTestId('tree-compare-b').selectOption({ index: 3 });
    await s.page.getByTestId('tree-compare-run').click();
    await expect(s.page.getByTestId('tree-compare-error')).toContainText('The trees do not have the same leaves: only the first tree has “e”; only the second tree has “x”.');
    await expect(s.page.getByTestId('tree-compare-result')).toHaveCount(0);
  });
});
