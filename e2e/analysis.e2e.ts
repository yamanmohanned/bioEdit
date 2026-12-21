/** The Analyse dialog in the real window: read-only results with hand-computed values, and alignment into a new case. */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeCaseId, activeRows, cleanup, invoke, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

const SEQS = ['ATGAAACCCGGGTTTTAA', 'ATGAAACCCCGGGTTTTAA', 'ATGAAACCGGGTTTTAA', 'ATGAAGCCCGGGTTTTAA'];
const FASTA = SEQS.map((q, i) => `>r${i + 1}\n${q}\n`).join('');

describe('Analyse and align', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => {
    s = await launch({ profile: join(work, 'profile'), work });
    await openAligned(s, writeText(join(work, 'in', 'dna.fasta'), FASTA));
  });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const cells = async (row: number) => s.page.getByTestId('an-table').locator('tbody tr').nth(row).locator('td').allTextContents();

  it('opens from the toolbar and runs composition with hand-computed counts', async () => {
    await s.page.getByTestId('open-analysis').click();
    await expect(s.page.getByTestId('analysis-dialog')).toBeVisible();
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-table')).toBeVisible();
    // r1: A 6, C 3, G 4, T 5 of 18; GC = 7/18
    expect(await cells(0)).toEqual(['r1', '18', '0', '6', '3', '4', '5', '38.89', '0']);
    await expect(s.page.getByTestId('an-provenance')).toContainText('input');
    await expect(s.page.getByTestId('an-definition')).not.toBeEmpty();
  });

  it('refuses alignment-only analyses on an unaligned case, with the reason', async () => {
    await s.page.getByTestId('an-tab-identity').click();
    await expect(s.page.getByTestId('an-blocked')).toContainText('aligned case');
    await expect(s.page.getByTestId('an-run')).toBeDisabled();
  });

  it('translates in frame 1 and finds the ORF', async () => {
    await s.page.getByTestId('an-tab-translate').click();
    await s.page.getByTestId('an-record').selectOption({ index: 0 });
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-block-0')).toHaveText('MKPGF*');
    await s.page.getByTestId('an-tab-orfs').click();
    await s.page.getByTestId('an-minaa').fill('5');
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-table')).toBeVisible();
    expect(await cells(0)).toEqual(['+', '1', '1', '18', '5', 'yes']);
  });

  it('codon usage lists the 64 codons; r1 = ATG AAA CCC GGG TTT TAA gives one of each, RSCU of the one-codon families 1', async () => {
    await s.page.getByTestId('an-tab-codons').click();
    await s.page.getByTestId('an-record').selectOption({ index: 0 });
    await expect(s.page.getByTestId('an-strand')).toHaveCount(0);
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-table')).toBeVisible();
    const rows = await s.page.getByTestId('an-table').locator('tbody tr').allTextContents();
    expect(rows).toHaveLength(64);
    const atg = (await s.page.getByTestId('an-table').locator('tbody tr', { hasText: /^ATG/ }).first().locator('td').allTextContents());
    expect(atg).toEqual(['ATG', 'M', '1', '166.67', '1']); // Met has a single codon: RSCU 1
    const aaa = (await s.page.getByTestId('an-table').locator('tbody tr', { hasText: /^AAA/ }).first().locator('td').allTextContents());
    expect(aaa).toEqual(['AAA', 'K', '1', '166.67', '2']); // Lys: two codons, one counted, mean 0.5
    await expect(s.page.getByTestId('an-provenance')).toContainText('codon usage');
  });

  it('pairwise global alignment matches the hand-computed score and identity', async () => {
    await s.page.getByTestId('an-tab-pairwise').click();
    await s.page.getByTestId('an-record').selectOption({ index: 0 });
    await s.page.getByTestId('an-recordb').selectOption({ index: 2 });
    await s.page.getByTestId('an-run').click();
    await expect(s.page.getByTestId('an-table')).toContainText('29');       // 17 x 2 - 5
    await expect(s.page.getByTestId('an-table')).toContainText('94.44');    // 17 / 18 columns
    await expect(s.page.getByTestId('an-block-0')).toContainText('ATGAAACCCGGGTTTTAA');
  });

  it('copies a result as tab-separated text', async () => {
    await s.page.getByTestId('an-copy').click();
    await expect(s.page.getByTestId('an-copy')).toHaveText('Copied');
    const text = await s.app.evaluate(({ clipboard }) => clipboard.readText()).then((t) => t.replace(/\r\n/g, '\n'));
    expect(text.split('\n')[0]).toBe('\tRecord\tFrom\tTo');
    expect(text).toContain('Score\t29');
  });

  it('aligns into a NEW case whose rows reproduce every input, and leaves the original unchanged', async () => {
    const parent = await activeCaseId(s.page);
    const before = await activeRows(s);
    await s.page.getByTestId('an-tab-align').click();
    await expect(s.page.getByTestId('an-engine-centre-star')).toBeEnabled();
    await s.page.getByTestId('an-engine-centre-star').check();
    await s.page.getByTestId('an-alias').fill('Aligned copy');
    await s.page.getByTestId('an-align-run').click();
    await expect(s.page.getByTestId('an-error')).toHaveCount(0);
    // the new case opens in its own tab and the dialog closes behind it
    await expect.poll(() => activeCaseId(s.page), { timeout: 20_000 }).not.toBe(parent);
    await expect(s.page.getByTestId('analysis-dialog')).toHaveCount(0);
    const child = await activeCaseId(s.page);
    expect(child).not.toBe(parent);
    const rows = await activeRows(s);
    expect(rows.map((r) => r.replace(/-/g, ''))).toEqual(SEQS);
    expect(new Set(rows.map((r) => r.length)).size).toBe(1);
    const sum = await invoke<{ derivedFrom: { parentCaseId: string; kind: string; provenance: string | null } | null }>(s, 'cases.open', { caseId: child });
    expect(sum.derivedFrom).toMatchObject({ parentCaseId: parent, kind: 'aligned-copy' });
    expect(JSON.parse(sum.derivedFrom!.provenance!)).toMatchObject({ engine: 'centre-star (built in)' });
    // the parent is exactly as it was
    await s.page.locator(`[role=tab][data-tab="${parent}"]`).click();
    expect(await activeRows(s)).toEqual(before);
  });

  it('opens from the command palette, and Escape closes it', async () => {
    await s.page.keyboard.press('Control+k');
    await s.page.keyboard.type('Analyse');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('analysis-dialog')).toBeVisible();
    await s.page.keyboard.press('Escape');
    await expect(s.page.getByTestId('analysis-dialog')).toHaveCount(0);
  });
});
