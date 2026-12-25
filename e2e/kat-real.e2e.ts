/**
 * Owner report A01 through the real window, on the REAL KAT-alignment.fasta (Zenodo 15411382, CC-BY-4.0).
 * Skipped unless SEQSTUDIO_KAT_FASTA points at a local copy kept outside the repository. The edits are synthetic test
 * operations on a working copy, not corrections. Expected values come from the bytes of the file, parsed here.
 */
import { copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeCaseId, activeRows, cleanup, invoke, launch, makeWork, openAligned, parseFastaForTest, settled } from './launch.js';
import type { Session } from './launch.js';

const SRC = process.env.SEQSTUDIO_KAT_FASTA;
const T = 11, TC = 1324;

describe.skipIf(!SRC)('A01 on the real KAT file in the real window', () => {
  const work = makeWork();
  const rows = SRC ? parseFastaForTest(readFileSync(SRC, 'utf8')).rows : [];
  let s: Session;
  let path = '';
  beforeAll(async () => {
    path = join(work, 'in', 'KAT-alignment.fasta');
    (await import('node:fs')).mkdirSync(join(work, 'in'), { recursive: true });
    copyFileSync(SRC!, path);
    s = await launch({ profile: join(work, 'profile'), work, width: 1366, height: 768 });
    await openAligned(s, path);
  });
  afterAll(async () => { await s?.close(); cleanup(work); });

  async function goToSequence(position: number): Promise<void> {
    await s.page.keyboard.press('Control+g');
    await s.page.getByTestId('goto-sequence').check();
    await s.page.locator('#goto-rec').selectOption({ index: T });
    await s.page.getByTestId('goto-value').fill(String(position));
    await s.page.getByTestId('goto-go').click();
    await expect(s.page.getByTestId('goto-dialog')).toHaveCount(0);
  }
  const gridShot = () => s.page.getByTestId('sequence-grid').screenshot();

  it('file facts and the loaded case equal the bytes', async () => {
    expect(rows).toHaveLength(53);
    expect(rows.every((r) => r.length === 4343)).toBe(true);
    expect(rows[T]![TC]).toBe('g');
    expect(await activeRows(s)).toEqual(rows);
  });

  it('lands on row 12 column 1325 and reads out the original g', async () => {
    await goToSequence(1308);
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 1325 · Sequence 1308 · g');
  });

  it('typed a is lower-case, Pending then Applied after a real click; the grid pixels change; nothing else changes', async () => {
    const before = await gridShot();
    await s.page.keyboard.press('a');
    await expect(s.page.getByTestId('draft-text')).toHaveValue('a');
    await s.page.getByTestId('preview').click();
    await expect(s.page.getByTestId('preview-card')).toContainText('1 substitution');
    expect(await activeRows(s)).toEqual(rows);
    await s.page.getByTestId('confirm').click();
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 1325 · Sequence 1308 · a');
    await expect(s.page.getByTestId('save-status')).toContainText('Saved locally');
    await settled(s.page);
    const after = await gridShot();
    expect(Buffer.compare(before, after)).not.toBe(0); // the drawn grid differs after the commit
    (await import('node:fs')).writeFileSync(join(process.env.SEQSTUDIO_EVIDENCE_DIR ?? work, 'kat-real-grid-before.png'), before);
    (await import('node:fs')).writeFileSync(join(process.env.SEQSTUDIO_EVIDENCE_DIR ?? work, 'kat-real-grid-after.png'), after);
    const now = await activeRows(s);
    now.forEach((r, i) => expect(r).toBe(i === T ? rows[T]!.slice(0, TC) + 'a' + rows[T]!.slice(TC + 1) : rows[i]));
  });

  it('undo and redo by keyboard, then an edit by keyboard only; the original file is untouched', async () => {
    await s.page.keyboard.press('Control+z');
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 1325 · Sequence 1308 · g');
    expect(await activeRows(s)).toEqual(rows);
    await s.page.keyboard.press('Control+Shift+z');
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 1325 · Sequence 1308 · a');
    await s.page.keyboard.press('Control+z');
    await s.page.keyboard.press('c');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('preview-card')).toContainText('1 substitution');
    await s.page.keyboard.press('Enter');
    await expect(s.page.getByTestId('readout')).toHaveText('Alignment 1325 · Sequence 1308 · c');
    const sum = await invoke<{ width: number }>(s, 'cases.open', { caseId: await activeCaseId(s.page) });
    expect(sum.width).toBe(4343);
    expect(readFileSync(path).equals(readFileSync(SRC!))).toBe(true);
  });
});
