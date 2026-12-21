/**
 * Editing the annotation in the real window: a feature is added over the selected columns, one of the file is changed and put
 * back, another deleted and put back, a wrong location is refused in words, Undo and Redo move each step, the feature at the
 * selection is found from the keyboard, and the GenBank file written afterwards carries the edits while the file that was opened
 * stays byte for byte as it was.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import type { FeatureList } from '@seqstudio/contracts';
import { activeCaseId, activeRows, cleanup, clickCell, invoke, launch, makeWork, openAligned, queueSave, settled, writeText } from './launch.js';
import type { Session } from './launch.js';

const seq = 'acgtacgtacgtacgtacgtacgtacgtacgtacgtacgt';
const gb = `LOCUS       EDITTEST                 40 bp    DNA     linear   SYN 05-DEC-2026
DEFINITION  Annotation edit test.
ACCESSION   E00001
VERSION     E00001.1
FEATURES             Location/Qualifiers
     source          1..40
                     /organism="synthetic"
     gene            5..20
                     /gene="aaa"
     CDS             complement(join(25..30,35..40))
                     /gene="aaa"
                     /product="a product"
ORIGIN
        1 ${seq.slice(0, 10)} ${seq.slice(10, 20)} ${seq.slice(20, 30)} ${seq.slice(30, 40)}
//
`;

describe('Annotation editing', () => {
  const work = makeWork();
  let s: Session;
  let path: string;
  beforeAll(async () => {
    s = await launch({ profile: join(work, 'profile'), work });
    mkdirSync(join(work, 'out'), { recursive: true });
    path = writeText(join(work, 'in', 'edit.gb'), gb);
    await openAligned(s, path);
  });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const palette = async (text: string) => { await s.page.keyboard.press('Control+k'); await s.page.keyboard.type(text); await s.page.keyboard.press('Enter'); };
  const list = async (): Promise<FeatureList> => {
    const caseId = await activeCaseId(s.page);
    const sum = await invoke<{ revision: string }>(s, 'cases.open', { caseId });
    return invoke<FeatureList>(s, 'features.list', { caseId, revision: sum.revision });
  };
  const all = async () => (await list()).records.flatMap((r) => r.features.map((f) => ({ ...f, set: r.annotationId })));
  const item = (key: string) => s.page.locator(`[data-testid="feature-item"][data-key="${key}"]`);

  it('adds a feature over the selected columns, shows what saving does, and writes one revision', async () => {
    await clickCell(s.page, 0, 8);
    for (let i = 0; i < 5; i++) await s.page.keyboard.press('Shift+ArrowRight');
    await expect(s.page.getByTestId('status-bar')).toContainText('Columns 9–14');
    await s.page.keyboard.press('Control+Alt+n');
    const dlg = s.page.getByTestId('feature-dialog');
    await expect(dlg).toBeVisible();
    await expect(s.page.getByTestId('feature-location')).toHaveValue('9..14');
    await expect(s.page.getByTestId('feature-key')).toHaveValue('misc_feature');
    await expect(s.page.getByTestId('feature-summary')).toHaveText('Add feature misc_feature 9..14 to E00001.1');
    await s.page.getByTestId('feature-key').fill('primer_bind');
    await s.page.getByTestId('feature-qualifier-add').click();
    await s.page.getByTestId('feature-qualifier-name').fill('note');
    await s.page.getByTestId('feature-qualifier-value').fill('forward primer');
    await expect(s.page.getByTestId('feature-summary')).toHaveText('Add feature primer_bind 9..14 to E00001.1');
    expect(await all()).toHaveLength(3); // looking is not writing
    await s.page.getByTestId('feature-save').click();
    await expect(dlg).toHaveCount(0);
    const made = (await all()).filter((f) => f.set === 'user');
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ key: 'primer_bind', origin: 'added', location: '9..14', qualifiers: [{ name: 'note', value: 'forward primer' }] });
    await s.page.keyboard.press('Control+Alt+g');
    await expect(s.page.getByTestId('features-panel')).toBeVisible();
    await expect(item('primer_bind')).toContainText('added here');
    await expect(s.page.getByTestId('features-counts')).toContainText('4 in place');
  });

  it('refuses a location outside the record in words and keeps Save closed', async () => {
    await s.page.getByTestId('add-feature').click();
    await expect(s.page.getByTestId('feature-dialog')).toBeVisible();
    await s.page.getByTestId('feature-location').fill('30..99');
    await expect(s.page.getByTestId('feature-refused')).toContainText('40');
    await expect(s.page.getByTestId('feature-save')).toBeDisabled();
    await s.page.getByTestId('feature-location').fill('');
    await expect(s.page.getByTestId('feature-problem')).toContainText('Write where the feature is');
    await expect(s.page.getByTestId('feature-save')).toBeDisabled();
    await s.page.getByTestId('feature-location').fill('30..35');
    await s.page.getByTestId('feature-strand').click();
    await expect(s.page.getByTestId('feature-location')).toHaveValue('complement(30..35)');
    await expect(s.page.getByTestId('feature-summary')).toHaveText('Add feature misc_feature complement(30..35) to E00001.1');
    // typing is not thrown away by one stray Escape; the second one means it
    await s.page.keyboard.press('Escape');
    await expect(s.page.getByTestId('feature-discard-note')).toBeVisible();
    await expect(s.page.getByTestId('feature-dialog')).toBeVisible();
    await s.page.getByTestId('feature-cancel').click();
    await expect(s.page.getByTestId('feature-dialog')).toHaveCount(0);
    expect((await all()).filter((f) => f.set === 'user')).toHaveLength(1); // nothing was written
  });

  it('changes a feature of the file, and puts the file\'s version back from the form', async () => {
    await item('gene').getByTestId('feature-edit').click();
    await expect(s.page.getByTestId('feature-dialog')).toBeVisible();
    await expect(s.page.getByTestId('feature-file-location')).toContainText('5..20');
    await expect(s.page.getByTestId('feature-unchanged')).toBeVisible();
    await expect(s.page.getByTestId('feature-save')).toBeDisabled();
    await s.page.getByTestId('feature-location').fill('5..24');
    await s.page.getByTestId('feature-qualifier-value').first().fill('bbb');
    await expect(s.page.getByTestId('feature-summary')).toHaveText('Change feature gene 5..24 of E00001.1');
    await s.page.keyboard.press('Control+Enter');
    await expect(s.page.getByTestId('feature-dialog')).toHaveCount(0);
    await expect(item('gene')).toContainText('changed here');
    expect((await all()).find((f) => f.key === 'gene')).toMatchObject({ origin: 'changed', location: '5..24', qualifiers: [{ name: 'gene', value: 'bbb' }] });
    await item('gene').getByTestId('feature-edit').click();
    await expect(s.page.getByTestId('feature-restore')).toBeVisible();
    await s.page.getByTestId('feature-restore').click();
    await expect(s.page.getByTestId('feature-dialog')).toHaveCount(0);
    expect((await all()).find((f) => f.key === 'gene')).toMatchObject({ origin: 'file', location: '5..20', qualifiers: [{ name: 'gene', value: 'aaa' }] });
    // change it again for the export below
    await item('gene').getByTestId('feature-edit').click();
    await s.page.getByTestId('feature-qualifier-value').first().fill('bbb');
    await s.page.getByTestId('feature-save').click();
    await expect(item('gene')).toContainText('changed here');
  });

  it('deletes a feature, lists it as deleted, puts it back, and Undo and Redo move each step', async () => {
    await item('CDS').getByTestId('feature-remove').click();
    await expect(item('CDS')).toHaveCount(0);
    await expect(s.page.getByTestId('features-deleted')).toContainText('1 deleted here');
    expect((await all()).some((f) => f.key === 'CDS')).toBe(false);
    await s.page.getByTestId('features-deleted').locator('summary').click();
    await s.page.getByTestId('feature-undelete').click();
    await expect(item('CDS')).toHaveCount(1);
    await expect(s.page.getByTestId('features-deleted')).toHaveCount(0);
    await item('CDS').getByTestId('feature-remove').click();
    await expect(item('CDS')).toHaveCount(0);
    await clickCell(s.page, 0, 0);
    await s.page.keyboard.press('Control+z');
    await expect(item('CDS')).toHaveCount(1);
    await s.page.keyboard.press('Control+y');
    await expect(item('CDS')).toHaveCount(0);
    await s.page.keyboard.press('Control+z');
    await expect(item('CDS')).toHaveCount(1);
  });

  it('finds the feature at the selection from the keyboard, and says so when there is none', async () => {
    await clickCell(s.page, 0, 9); // position 10, inside the gene and the added primer_bind? no: the primer is 9..14, so both cover it
    await settled(s.page);
    await s.page.keyboard.press('Control+Alt+i');
    await expect(s.page.getByTestId('feature-dialog')).toHaveCount(0);
    await expect(s.page.getByTestId('status-message')).toContainText('More than one feature covers the selected place');
    await clickCell(s.page, 0, 16); // position 17: only the gene
    await s.page.keyboard.press('Control+Alt+i');
    await expect(s.page.getByTestId('feature-dialog')).toBeVisible();
    await expect(s.page.getByTestId('feature-key')).toHaveValue('gene');
    await s.page.keyboard.press('Escape');
    await clickCell(s.page, 0, 21); // position 22: no feature
    await s.page.keyboard.press('Control+Alt+i');
    await expect(s.page.getByTestId('feature-dialog')).toHaveCount(0);
    await expect(s.page.getByTestId('status-message')).toContainText('No feature covers the selected place');
  });

  it('writes the edits into the GenBank file, and the opened file stays as it was', async () => {
    const out = join(work, 'out', 'edited.gb');
    await queueSave(s, out);
    await palette('Export GenBank flat file');
    const dlg = s.page.getByTestId('export-dialog');
    await expect(dlg).toContainText('Export finished and checked');
    await expect(s.page.getByTestId('export-notes')).toContainText('edited in Sequence Studio (features 1 changed, 1 added)');
    const text = readFileSync(out, 'utf8');
    expect(text).toMatch(/primer_bind\s+9\.\.14\n\s+\/note="forward primer"/);
    expect(text).toMatch(/gene\s+5\.\.20\n\s+\/gene="bbb"/);
    expect(text).toMatch(/CDS\s+complement\(join\(25\.\.30,35\.\.40\)\)/);
    await s.page.getByTestId('export-close').click();
    expect(readFileSync(path, 'utf8')).toBe(gb);
    expect(await activeRows(s)).toEqual([seq]);
  });

  it('deletes the feature at the selection from the command palette, and Undo brings it back', async () => {
    await clickCell(s.page, 0, 16);
    await palette('Delete the feature at the selection');
    await expect.poll(async () => (await all()).some((f) => f.key === 'gene')).toBe(false);
    await clickCell(s.page, 0, 0);
    await s.page.keyboard.press('Control+z');
    await expect.poll(async () => (await all()).some((f) => f.key === 'gene')).toBe(true);
  });
});
