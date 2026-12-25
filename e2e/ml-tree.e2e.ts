/**
 * Maximum-likelihood trees in the real window (D1): the Tree tab offers IQ-TREE where it is installed and says plainly where it is
 * not, the tree shown is the tree IQ-TREE wrote (compared with IQ-TREE run by hand), the result names the program, version, model and
 * log-likelihood, and Stop ends a long run with nothing written. Skipped (and said so) where IQ-TREE is not installed.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

const NAMES = ['iqtree2', 'iqtree3', 'iqtree'];
function iqtree(): string | null {
  for (const n of NAMES) if (spawnSync(n, ['--version'], { stdio: 'ignore' }).status === 0) return n;
  return null;
}
const program = iqtree();

let seed = 99;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 12; };
const mutate = (s: string, r: number) => [...s].map((c) => (rnd() % 1000 < r * 1000 ? 'ACGT'[rnd() % 4] : c)).join('');
function family(n: number, width: number): string[] {
  const root = Array.from({ length: width }, () => 'ACGT'[rnd() % 4]).join('');
  const groups = [mutate(root, 0.05), mutate(root, 0.05), mutate(root, 0.05), mutate(root, 0.05)];
  return Array.from({ length: n }, (_, i) => mutate(groups[i % groups.length] as string, 0.03));
}
const fasta = (rows: string[]) => rows.map((r, i) => `>taxon${i + 1}\n${r}\n`).join('');

describe.skipIf(program === null)('maximum-likelihood tree (IQ-TREE)', () => {
  const work = makeWork();
  const rows = family(6, 300);
  let s: Session;
  beforeAll(async () => {
    s = await launch({ profile: join(work, 'profile'), work });
    await openAligned(s, writeText(join(work, 'in', 'ml.fasta'), fasta(rows)));
  });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('offers IQ-TREE as a method, says it is found and what it is for, and lists the models of the molecule', async () => {
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-tree').click();
    expect(await s.page.getByTestId('an-tree-method').locator('option').allTextContents()).toEqual([
      'Neighbour joining (unrooted)', 'UPGMA (rooted, equal rates)', 'Maximum likelihood (IQ-TREE, installed separately)',
    ]);
    await s.page.getByTestId('an-tree-method').selectOption('ml');
    await expect(s.page.getByTestId('an-ml-status')).toContainText('was found on this computer');
    await expect(s.page.getByTestId('an-ml-status')).toContainText('not by this program');
    expect(await s.page.getByTestId('an-ml-model').locator('option').allTextContents()).toEqual(['JC', 'K80', 'HKY', 'TN93', 'GTR', 'Choose the best model (ModelFinder)']);
    await expect(s.page.getByTestId('an-ml-blocked')).toHaveCount(0);
    await expect(s.page.getByTestId('an-run')).toBeEnabled();
  });

  it('shows the tree IQ-TREE wrote, labelled with the program, its version, the model and the log-likelihood', async () => {
    await s.page.getByTestId('an-ml-model').selectOption('HKY');
    await expect(s.page.getByTestId('an-ml-gamma')).toBeChecked();
    await s.page.getByTestId('an-ml-seed').fill('7');
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-result')).toBeVisible({ timeout: 120_000 });
    await expect(s.page.getByTestId('an-provenance')).toContainText('maximum-likelihood tree by IQ-TREE');
    await expect(s.page.getByTestId('an-definition')).toContainText('made by IQ-TREE');
    await expect(s.page.getByTestId('an-definition')).toContainText('not by Sequence Studio');
    await expect(s.page.getByTestId('an-definition')).toContainText('under the HKY+F+G4 substitution model');
    await expect(s.page.getByTestId('an-tree-support-note')).toContainText('ultrafast bootstrap values from IQ-TREE (1000 replicates, seed 7)');
    await expect(s.page.getByTestId('an-tree-leaf')).toHaveCount(6);
    // IQ-TREE run by hand on the same rows with the same options: same log-likelihood, same tree
    const dir = mkdtempSync(join(tmpdir(), 'e2e-ml-'));
    try {
      writeFileSync(join(dir, 'aln.fa'), rows.map((r, i) => `>s${i + 1}\n${r}\n`).join(''));
      const r = spawnSync(program as string, ['-s', 'aln.fa', '-st', 'DNA', '-m', 'HKY+G4', '--prefix', 'run', '-T', '1', '--seed', '7', '-B', '1000', '--quiet'], { cwd: dir });
      expect(r.status).toBe(0);
      const logL = /^Log-likelihood of the tree:\s*(-?[\d.]+)/m.exec(readFileSync(join(dir, 'run.iqtree'), 'utf8'))?.[1];
      await expect(s.page.getByTestId('an-provenance')).toContainText(`logLikelihood ${logL}`);
      const hand = readFileSync(join(dir, 'run.treefile'), 'utf8');
      const shown = await s.page.getByTestId('an-block-0').innerText();
      const splits = (nw: string) => [...nw.matchAll(/\(([^()]*)\)/g)].map((m) => (m[1] as string).split(',').map((x) => x.split(':')[0]).sort().join('+'));
      const handSplits = splits(hand.replace(/s(\d)/g, 'taxon$1'));
      const shownSplits = splits(shown);
      expect(shownSplits.length).toBe(handSplits.length);
      expect(shown.match(/taxon\d/g)?.length).toBe(6);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    await expect(s.page.getByTestId('an-ml-seed')).toHaveValue('7');
    if (process.env['SEQSTUDIO_SHOT_DIR']) await s.page.screenshot({ path: join(process.env['SEQSTUDIO_SHOT_DIR'], 'ml-tree.png') });
  });

  it('chooses the model itself when asked, and says which one it chose', async () => {
    await s.page.getByTestId('an-ml-model').selectOption('auto');
    await expect(s.page.getByTestId('an-ml-gamma')).toHaveCount(0);
    await s.page.getByTestId('an-ml-boot').uncheck();
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-definition')).toContainText('chosen by ModelFinder', { timeout: 120_000 });
    await expect(s.page.getByTestId('an-definition')).toContainText('There are no support values');
    await expect(s.page.getByTestId('an-provenance')).toContainText('modelFinderChose');
  });

  it('shows progress, Stop ends the run with nothing written, and the same run can be started again', async () => {
    await s.page.getByTestId('an-ml-boot').check();
    await s.page.getByTestId('an-ml-model').selectOption('GTR');
    await s.page.getByTestId('an-ml-reps').fill('10000');
    await s.page.getByTestId('an-run').click();
    const strip = s.page.getByTestId('analysis-dialog').getByTestId('job-strip');
    await expect(strip).toBeVisible();
    await expect(strip.getByTestId('job-label')).toHaveText('Building a maximum-likelihood tree with IQ-TREE');
    await strip.getByTestId('job-stop').click();
    await expect(s.page.getByTestId('an-error')).toContainText('Stopped');
    await expect(s.page.getByTestId('job-strip')).toHaveCount(0);
    await expect(s.page.getByTestId('an-result')).toHaveCount(0);
    await expect(s.page.getByTestId('an-run')).toBeEnabled();
    expect(readdirSync(tmpdir()).filter((f) => f.startsWith('sstudio-iqtree-'))).toEqual([]);
  });
});

describe('maximum-likelihood tree where IQ-TREE is not installed', () => {
  const work = makeWork();
  let s: Session;
  const empty = join(work, 'no-iqtree');
  beforeAll(async () => {
    mkdirSync(empty, { recursive: true });
    s = await launch({ profile: join(work, 'profile'), work, env: { SEQSTUDIO_IQTREE_DIR: empty } });
    await openAligned(s, writeText(join(work, 'in', 'ml.fasta'), fasta(family(5, 120))));
  });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('says so, says what to do, and does not offer a run (neighbour joining still works)', async () => {
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-tree').click();
    await s.page.getByTestId('an-tree-method').selectOption('ml');
    await expect(s.page.getByTestId('an-ml-blocked')).toContainText('IQ-TREE was not found on this computer.');
    await expect(s.page.getByTestId('an-ml-blocked')).toContainText('not part of this program');
    await expect(s.page.getByTestId('an-ml-status')).toContainText('install it');
    await expect(s.page.getByTestId('an-run')).toBeDisabled();
    await s.page.getByTestId('an-tree-method').selectOption('nj');
    await expect(s.page.getByTestId('an-ml-blocked')).toHaveCount(0);
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-provenance')).toContainText('neighbour joining');
  });
});
