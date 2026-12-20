/** Attaching a GFF3 file to an open case through the real window: the file is chosen, its names are tied to records and checked, the features appear, follow an edit, and detaching removes them. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, launch, makeWork, openAligned, queueOpen, writeText } from './launch.js';
import type { Session } from './launch.js';

const T = '\t';
const row = (...c: (string | number)[]) => c.join(T);
const SEQ = 'ACGTACGTACGTACGTACGTACGTACGTACGTACGTACGT'; // 40
const GFF = (region = '##sequence-region chr1 1 40') => ['##gff-version 3', region, row('chr1', 'src', 'gene', 5, 20, '.', '+', '.', 'ID=g1;Name=aaa'), row('chr1', 'src', 'CDS', 25, 40, '.', '-', '0', 'ID=c1;Parent=g1;product=rev%20product'), row('nowhere', 'src', 'gene', 1, 5, '.', '+', '.', 'ID=z'), ''].join('\n');

describe('Attach a GFF3 file to a case', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'case.fasta'), `>chr1 first\n${SEQ}\n>other\nTTTTGGGGCCCCAAAATTTT\n`)); });
  afterAll(async () => { await s?.close(); cleanup(work); });

  it('refuses a file whose length disagrees, and shows why in the table', async () => {
    const bad = writeText(join(work, 'in', 'bad.gff3'), GFF('##sequence-region chr1 1 41'));
    await s.page.keyboard.press('Control+Alt+g');
    await expect(s.page.getByTestId('features-panel')).toBeVisible();
    await expect(s.page.getByTestId('features-none')).toContainText('Attach a GFF3 file');
    await queueOpen(s, [bad]);
    await s.page.getByTestId('attach-annotation').click();
    const dlg = s.page.getByTestId('attach-dialog');
    await expect(dlg).toBeVisible();
    await expect(s.page.getByTestId('attach-confirm')).toBeDisabled();
    await expect(s.page.locator('[data-testid="attach-row"][data-seqid="chr1"]')).toContainText('runs 1..41');
    await expect(s.page.getByTestId('attach-issues')).toContainText('Tie it to another record or leave it out');
    await s.page.getByTestId('attach-cancel').click();
    await expect(dlg).toHaveCount(0);
  });

  it('attaches a file whose length matches, shows its features, and leaves the file and the sequences as they were', async () => {
    const text = GFF();
    const path = writeText(join(work, 'in', 'ok.gff3'), text);
    await queueOpen(s, [path]);
    await s.page.getByTestId('attach-annotation').click();
    const r = s.page.locator('[data-testid="attach-row"][data-seqid="chr1"]');
    await expect(r).toContainText('same name');
    await expect(r).toContainText('checked: the file\'s length equals this record');
    await expect(s.page.locator('[data-testid="attach-row"][data-seqid="nowhere"]')).toContainText('not attached');
    await expect(s.page.getByTestId('attach-issues')).toContainText('will not be attached');
    await s.page.getByTestId('attach-confirm').click();
    await expect(s.page.getByTestId('attach-dialog')).toHaveCount(0);
    await expect(s.page.getByTestId('attachment')).toContainText('ok.gff3');
    await expect(s.page.getByTestId('attachment')).toContainText('2 features on 1 record');
    await expect(s.page.getByTestId('features-counts')).toContainText('2 in place');
    // the attached features can be shown as a track above the grid, for the selected record
    await s.page.getByTestId('features-track-toggle').check();
    await expect(s.page.getByTestId('feature-track')).toHaveAttribute('data-features', '2');
    await expect(s.page.getByTestId('feature-track')).toContainText('first');
    await expect(s.page.getByTestId('feature-item').nth(1)).toContainText('complement(25..40)');
    await s.page.getByTestId('features-filter').fill('rev product');
    await expect(s.page.getByTestId('feature-item')).toHaveCount(1);
    await s.page.getByTestId('features-filter').fill('');
    await s.page.getByTestId('feature-item').first().locator('button').first().click();
    await expect(s.page.getByTestId('status-bar')).toContainText('Columns 5–20');
    expect(readFileSync(path, 'utf8')).toBe(text);
    expect(await activeRows(s)).toEqual([SEQ, 'TTTTGGGGCCCCAAAATTTT']);
  });

  it('refuses the same file again, and detaching removes the features but keeps the case', async () => {
    const same = writeText(join(work, 'in', 'again.gff3'), GFF());
    await queueOpen(s, [same]);
    await s.page.getByTestId('attach-annotation').click();
    await expect(s.page.getByTestId('attach-issues')).toContainText('already attached');
    await expect(s.page.getByTestId('attach-confirm')).toBeDisabled();
    await s.page.getByTestId('attach-cancel').click();
    await s.page.getByTestId('attachment-remove').click();
    await s.page.getByTestId('attachment-remove-confirm').click();
    await expect(s.page.getByTestId('attachment')).toHaveCount(0);
    await expect(s.page.getByTestId('features-none')).toBeVisible();
    await expect(s.page.getByTestId('track-note')).toContainText('has no annotation of its own');
    expect(await activeRows(s)).toEqual([SEQ, 'TTTTGGGGCCCCAAAATTTT']);
  });

  it('lets the person tie a name to a record that has a different name, and attaches it', async () => {
    const odd = writeText(join(work, 'in', 'odd.gff3'), ['##gff-version 3', row('contig_7', 's', 'gene', 3, 9, '.', '+', '.', 'ID=a;Name=tied'), ''].join('\n'));
    await queueOpen(s, [odd]);
    await s.page.getByTestId('attach-annotation').click();
    const r = s.page.locator('[data-testid="attach-row"][data-seqid="contig_7"]');
    await expect(r).toContainText('not attached');
    await expect(s.page.getByTestId('attach-confirm')).toBeDisabled();
    await r.getByTestId('attach-record').selectOption('r2');
    await expect(r).toContainText('your choice');
    await expect(r).toContainText('not checked');
    await expect(s.page.getByTestId('attach-issues')).toContainText('positions are taken as written');
    await s.page.getByTestId('attach-confirm').click();
    await expect(s.page.getByTestId('attachment')).toContainText('odd.gff3');
    await expect(s.page.getByTestId('attachment')).toContainText('contig_7 → other');
    await expect(s.page.getByTestId('feature-item')).toHaveCount(1);
    // the track follows the selected record: the first record has no features, the second has one
    await expect(s.page.getByTestId('track-note')).toContainText('This record has no features');
  });
});
