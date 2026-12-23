/**
 * Protein distances under JTT and WAG in the real window (D4): the choice is offered for protein only, the table shows the distances
 * that SciPy's maximisation of the same likelihood gives for the same rows (to the four decimals the table shows), and the result
 * names the model and where it comes from. The agreement with IQ-TREE is checked in the unit tests.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, launch, makeWork, queueOpen, writeText } from './launch.js';
import type { Session } from './launch.js';

const oracle = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'packages', 'domain', 'test', 'oracle', 'protein_distance_oracle.json'), 'utf8')) as {
  cases: { model: 'jtt' | 'wag'; seed: number; rows: string[]; scipy: number[][] }[];
};

describe('JTT and WAG distance trees', () => {
  const work = makeWork();
  let s: Session;
  const pick = (model: 'jtt' | 'wag') => oracle.cases.find((c) => c.model === model && c.seed % 10 === 3) as (typeof oracle.cases)[number];
  const cells = async () => s.page.getByTestId('an-table').locator('tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent ?? '')));
  beforeAll(async () => {
    const c = pick('wag');
    s = await launch({ profile: join(work, 'profile'), work });
    await queueOpen(s, [writeText(join(work, 'in', 'prot.fasta'), c.rows.map((r, i) => `>r${i + 1}\n${r}\n`).join(''))]);
    await s.page.getByTestId('empty-open').click();
    await s.page.getByTestId('alpha-protein').check();
    await s.page.getByTestId('import-confirm').click();
    await s.page.getByTestId('sequence-grid').waitFor();
  });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('offers the two models for protein, and the table equals the SciPy distances for the same rows', async () => {
    await s.page.getByTestId('open-analysis').click();
    await s.page.getByTestId('an-tab-tree').click();
    expect(await s.page.getByTestId('an-tree-model').locator('option').allTextContents()).toEqual([
      'p-distance (proportion of differences)', 'Poisson correction',
      'JTT maximum-likelihood distance (Jones, Taylor and Thornton 1992)', 'WAG maximum-likelihood distance (Whelan and Goldman 2001)',
    ]);
    const c = pick('wag');
    await s.page.getByTestId('an-tree-model').selectOption('wag');
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-table')).toBeVisible();
    await expect(s.page.getByTestId('an-definition')).toContainText('WAG substitution model (Whelan and Goldman 2001)');
    await expect(s.page.getByTestId('an-definition')).toContainText('the same rate at every site');
    const rows = await cells();
    expect(rows).toHaveLength(c.rows.length);
    for (let i = 0; i < c.rows.length; i++) for (let j = 0; j < c.rows.length; j++) {
      expect(Number((rows[i] as string[])[j + 1]), `wag ${i},${j}`).toBeCloseTo(c.scipy[i]![j] as number, 4);
    }
    // the same rows under JTT give different numbers, and say JTT
    await s.page.getByTestId('an-tree-model').selectOption('jtt');
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-definition')).toContainText('JTT substitution model (Jones, Taylor and Thornton 1992)');
    const jtt = await cells();
    expect(jtt).not.toEqual(rows);
    // the tree is drawn and says it is a distance tree
    await expect(s.page.getByTestId('an-tree-svg')).toBeVisible();
    await expect(s.page.getByTestId('an-definition')).toContainText('This is a distance tree, not a maximum-likelihood or Bayesian tree');
  });
});
