/**
 * The base calls of a trace file as an editable case in the real window: open an AB1 file as a case, see the trace under the text,
 * change, add and delete base calls with a reason, see each change listed with its revision, Undo and Redo, close the program and open it
 * again. The trace file is never written, and the exact copy kept with the case stays equal to it.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import type { CaseSummary, QualityView, TraceCaseCalls } from '@seqstudio/contracts';
import { byteTag, charTag, int16Tag, pTag, writeAbif } from '../packages/adapters/test/support/abif-writer.js';
import { activeCaseId, activeRows, cleanup, invoke, launch, makeWork, queueOpen } from './launch.js';
import type { Session } from './launch.js';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const BASES = 'ACGTTGCAGGATCCATGCAAGTCCGATTAGCATGCCGATTAGGCTAACGTAGCTAGCATC';

function abif(): Buffer {
  const peaks = Array.from({ length: BASES.length }, (_, i) => 15 + i * 10);
  const quality = Array.from({ length: BASES.length }, (_, i) => 10 + ((i * 7) % 50));
  const order = 'GATC';
  const n = 15 + BASES.length * 10 + 20;
  const ch = order.split('').map((b) => Array.from({ length: n }, (_, s) => {
    let v = 20;
    peaks.forEach((p, i) => { if (BASES[i] === b) v += Math.round(1800 * Math.exp(-((s - p) ** 2) / 8)); });
    return v;
  }));
  return writeAbif([
    charTag('FWO_', 1, order), ...[9, 10, 11, 12].map((k, i) => int16Tag('DATA', k, ch[i] as number[])),
    charTag('PBAS', 2, BASES), byteTag('PCON', 2, quality), int16Tag('PLOC', 2, peaks), pTag('SMPL', 1, 'E2E trace case'),
  ]);
}

describe('the base calls of a trace as a case', () => {
  const work = makeWork();
  const profile = join(work, 'profile');
  let s: Session;
  beforeAll(async () => { s = await launch({ profile, work, height: 1000 }); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const bytes = abif();
  const src = join(work, 'sample.ab1');
  const summary = async () => invoke<CaseSummary>(s, 'cases.open', { caseId: await activeCaseId(s.page) });
  const calls = async () => { const sum = await summary(); return invoke<TraceCaseCalls>(s, 'trace.caseCalls', { caseId: sum.caseId, revision: sum.revision, recordId: sum.records[0]!.id }); };
  const runCommand = async (label: string) => {
    await s.page.getByTestId('sequence-grid').focus();
    await s.page.keyboard.press('Control+k');
    await s.page.getByTestId('command-input').fill(label);
    await s.page.keyboard.press('Enter');
  };
  const inkOf = (testid: string) => s.page.getByTestId(testid).evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]! > 0) n++;
    return n;
  });

  it('opens the base calls of the file as a case, after the import preview has said what the case holds', async () => {
    writeFileSync(src, bytes);
    await queueOpen(s, [src]);
    await s.page.getByTestId('open-file').click();
    await expect(s.page.getByTestId('trace-dialog')).toBeVisible();
    await expect(s.page.getByTestId('trace-to-case')).toBeEnabled();
    await s.page.getByTestId('trace-to-case').click();
    const imp = s.page.getByTestId('import-dialog');
    await expect(imp).toContainText('sample (trace).fasta');
    await expect(imp).toContainText('60 base calls of sample.ab1');
    await expect(imp).toContainText('The trace file is not changed.');
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await s.page.waitForTimeout(300);
    expect(await activeRows(s)).toEqual([BASES]);
    const sum = await summary();
    expect(sum.quality?.trace).toMatchObject({ format: 'abif', basesFrom: 'PBAS2', qualityFrom: 'PCON2', sampleName: 'E2E trace case' });
    // the case keeps an exact copy of the trace, and the file that was opened is as it was
    expect(readFileSync(join(profile, 'cases', sum.caseId, 'sources', `${sha(bytes)}.src`))).toEqual(bytes);
    expect(sha(readFileSync(src))).toBe(sha(bytes));
  });

  it('shows the trace under the text of the case, with nothing changed yet', async () => {
    await runCommand('Show the trace under this read');
    const dlg = s.page.getByTestId('case-trace-dialog');
    await expect(dlg).toBeVisible();
    await expect(s.page.getByTestId('case-trace-note')).toContainText('The AB1 file is not changed');
    await expect(s.page.getByTestId('case-trace-counts')).toContainText('60 bases in the text, from 60 calls in the file: 60 bases as called.');
    await expect(s.page.getByTestId('case-trace-no-changes')).toBeVisible();
    await expect.poll(() => inkOf('case-trace-canvas')).toBeGreaterThan(500);
    await expect(s.page.getByTestId('case-trace-readout')).toContainText('No base selected');
    for (const id of ['case-trace-change', 'case-trace-delete', 'case-trace-insert-after']) await expect(s.page.getByTestId(id)).toBeDisabled();
  });

  it('changes a base from the keyboard with a reason: the text changes, the peak stays, the change is listed with its revision', async () => {
    await s.page.getByTestId('case-trace-reason').fill('Clear G peak, called T in error');
    await s.page.getByTestId('case-trace-view').focus();
    for (let i = 0; i < 5; i++) await s.page.keyboard.press('ArrowRight'); // base 5 (T)
    await expect(s.page.getByTestId('case-trace-readout')).toContainText('Base 5 of 60: T · as called · quality 38 · peak at sample 55');
    await s.page.keyboard.press('g');
    await expect(s.page.getByTestId('case-trace-status')).toContainText('Base 5 changed from T to G.');
    await expect(s.page.getByTestId('case-trace-counts')).toContainText('1 changed');
    await expect(s.page.getByTestId('case-trace-readout')).toContainText('Base 5 of 60: G · changed from T, the call in the file · no measured quality · peak at sample 55');
    const row = s.page.getByTestId('case-trace-change-row');
    await expect(row).toHaveCount(1);
    await expect(row.first()).toContainText('call 5: T → G');
    await expect(row.first()).toContainText('Clear G peak, called T in error');
    await expect(row.first()).toContainText('human');
    expect((await activeRows(s))[0]).toBe(`${BASES.slice(0, 4)}G${BASES.slice(5)}`);
    const c = await calls();
    expect(c.peaks[4]).toBe(55);
    expect(c.calls[4]).toBe('T');
    expect(c.quality[4]).toBe(-1);
    expect(await inkOf('case-trace-canvas')).toBeGreaterThan(500);
  });

  it('adds a base (no peak) and deletes a base (its call is listed as deleted), each one revision with its own reason', async () => {
    await s.page.getByTestId('case-trace-reason').fill('Missed A between two peaks');
    await s.page.getByTestId('case-trace-letter').selectOption('A');
    await s.page.getByTestId('case-trace-insert-after').click();
    await expect(s.page.getByTestId('case-trace-status')).toContainText('A added after base 5.');
    await expect(s.page.getByTestId('case-trace-counts')).toContainText('61 bases in the text, from 60 calls in the file: 59 bases as called, 1 changed, 1 added.');
    await expect(s.page.getByTestId('case-trace-readout')).toContainText('Base 6 of 61: A · added here, not in the file · no measured quality · no peak');
    await s.page.getByTestId('case-trace-reason').fill('Noise, no peak under this call');
    await s.page.getByTestId('case-trace-view').focus();
    for (let i = 0; i < 4; i++) await s.page.keyboard.press('ArrowRight'); // base 10
    await s.page.keyboard.press('Delete');
    await expect(s.page.getByTestId('case-trace-status')).toContainText('Base 10 (');
    await expect(s.page.getByTestId('case-trace-counts')).toContainText('60 bases in the text, from 60 calls in the file: 58 bases as called, 1 changed, 1 added, 1 call deleted.');
    const rows = s.page.getByTestId('case-trace-change-row');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1)).toContainText('A added');
    await expect(rows.nth(1)).toContainText('Missed A between two peaks');
    await expect(rows.nth(2)).toContainText('deleted');
    await expect(rows.nth(2)).toContainText('Noise, no peak under this call');
    const c = await calls();
    expect(c.counts).toEqual({ unchanged: 58, changed: 1, inserted: 1, deleted: 1, callsInFile: 60 });
    expect(c.changes.map((x) => x.revisionNumber)).toEqual([1, 2, 3]);
    expect(c.gone).toHaveLength(1);
  });

  it('Undo and Redo move the trace view with the text, and a refused edit says why and writes nothing', async () => {
    await s.page.getByTestId('case-trace-undo').click();
    await expect(s.page.getByTestId('case-trace-counts')).toContainText('1 changed, 1 added.');
    await expect(s.page.getByTestId('case-trace-change-row')).toHaveCount(2);
    await s.page.getByTestId('case-trace-undo').click();
    await expect(s.page.getByTestId('case-trace-change-row')).toHaveCount(1);
    await s.page.getByTestId('case-trace-redo').click();
    await expect(s.page.getByTestId('case-trace-change-row')).toHaveCount(2);
    await s.page.getByTestId('case-trace-redo').click();
    await expect(s.page.getByTestId('case-trace-change-row')).toHaveCount(3);
    // changing a base to the letter it already has is not an edit
    const before = (await summary()).revision;
    await s.page.getByTestId('case-trace-view').focus();
    const sel = (await s.page.getByTestId('case-trace-readout').textContent()) ?? '';
    const letter = /: ([ACGTN]) ·/.exec(sel)?.[1] ?? 'A';
    await s.page.keyboard.press(letter.toLowerCase());
    await expect(s.page.getByTestId('case-trace-problem')).toContainText('is already');
    expect((await summary()).revision).toBe(before);
  });

  it('keeps the changes, their reasons and the trace after the program is closed and opened again, and the files are as they were', async () => {
    const sum = await summary();
    const rowsBefore = await activeRows(s);
    await s.close();
    s = await launch({ profile, work, height: 1000 });
    await s.page.getByTestId('recent-list').getByTestId('case-row').first().click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await s.page.waitForTimeout(300);
    expect(await activeRows(s)).toEqual(rowsBefore);
    await runCommand('Show the trace under this read');
    await expect(s.page.getByTestId('case-trace-dialog')).toBeVisible();
    await expect(s.page.getByTestId('case-trace-change-row')).toHaveCount(3);
    await expect(s.page.getByTestId('case-trace-changes')).toContainText('Clear G peak, called T in error');
    await expect.poll(() => inkOf('case-trace-canvas')).toBeGreaterThan(500);
    await s.page.getByTestId('case-trace-close').click();
    await expect(s.page.getByTestId('case-trace-dialog')).toHaveCount(0);
    expect(sha(readFileSync(src))).toBe(sha(bytes));
    expect(readFileSync(join(profile, 'cases', sum.caseId, 'sources', `${sha(bytes)}.src`))).toEqual(bytes);
    // the quality of the measured bases is still the file's; the changed and added bases have none
    const qs = await summary();
    const q = await invoke<QualityView>(s, 'case.quality', { caseId: qs.caseId, revision: qs.revision, recordId: qs.records[0]!.id, start: 0, end: 100 });
    expect(q.values[0]).toBe(10);
    expect(q.values[4]).toBeNull();
    expect(q.unknown).toBe(2);
  });
});
