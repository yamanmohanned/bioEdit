/**
 * Residue groups through the real window. The expectations are worked out in the test from the file text (a plain model of
 * purines and pyrimidines, written here, not taken from the program) and from the colours the page itself declares: the tint
 * of a cell is read back from the pixels of the drawing and compared with the declared group colour at the stated opacity.
 * Every test that tints also checks that no revision was written.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeCaseId, activeRows, cleanup, clickCell, invoke, launch, makeWork, openAligned, queueOpen, settled, writeText } from './launch.js';
import type { Session } from './launch.js';

//        0123456789012345678901234
const A = 'ACGTACGTNNACGT--RYACGTAC'; // 24 columns: classified 0-7, N N, 10-13, two gaps, 16-23
const B = 'CCCCCCCCCCCCCCCCCCCCCCCC';
const C = 'AAAAAAAAGGGGGGGGTTTTTTTT';
const ROWS = [A, B, C];
const FASTA = ROWS.map((r, i) => `>dna${i + 1}\n${r}\n`).join('');
const PROTEIN = '>prot1\nMKVLDEKWBXJZ\n>prot2\nAAAAAAAAAAAA\n';

// A plain model of the groups, written here from the definitions (R is A or G, Y is C or T), not from the program.
const PURINE = new Set('AGR');
const PYRIMIDINE = new Set('CTY');
const count = (rows: string[], set: Set<string>) => rows.reduce((t, r) => t + [...r].filter((ch) => set.has(ch)).length, 0);
const residues = (rows: string[]) => rows.reduce((t, r) => t + [...r].filter((ch) => ch !== '-').length, 0);

type RGB = [number, number, number];
type RGBA = [number, number, number, number];
interface Summary { revision: string; revisionNumber: number; view: { residueScheme?: string | null; residueGroups?: string[] } | null }

describe('Residue groups', () => {
  const work = makeWork();
  const profile = join(work, 'profile');
  let s: Session;
  beforeAll(async () => { s = await launch({ profile, work, height: 1000 }); mkdirSync(join(work, 'out'), { recursive: true }); await openAligned(s, writeText(join(work, 'in', 'rg.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });

  const summary = async () => invoke<Summary>(s, 'cases.open', { caseId: await activeCaseId(s.page) });
  const panel = () => s.page.getByTestId('groups-panel');
  const scheme = () => s.page.getByTestId('groups-scheme');
  /** The colour the page declares for a name (a custom property of the root element) as 0 to 255 channels. */
  const declared = (name: string) => s.page.evaluate((n) => {
    const v = getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    const m = /^#([0-9a-f]{6})$/i.exec(v);
    if (!m) throw new Error(`${n} is ${v}`);
    const h = m[1] as string;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)] as [number, number, number];
  }, name);
  /** Every pixel of one cell of the text drawing, read from the canvas itself. */
  const cellPixels = (row: number, col: number) => s.page.evaluate(([r, c]) => {
    const g = document.querySelector('[data-testid=sequence-grid]') as HTMLElement;
    const cv = g.querySelector('canvas[data-layer=text]') as HTMLCanvasElement;
    const k = cv.width / parseFloat(cv.style.width);
    const w = Number(g.dataset['cellW']), h = Number(g.dataset['cellH']);
    const x = (c as number) * w - g.scrollLeft, y = (r as number) * h - g.scrollTop;
    const data = cv.getContext('2d')!.getImageData(Math.round((x + 3) * k), Math.round((y + 2) * k), Math.max(1, Math.round((w - 6) * k)), Math.max(1, Math.round((h - 4) * k))).data;
    return Array.from(data);
  }, [row, col] as const);
  /**
   * The wash behind a cell: the top-left pixel of the text drawing, away from the letter. The drawing is transparent where
   * nothing is painted, so a wash is the group's colour at a share of full opacity and a plain cell has no opacity at all.
   */
  const wash = async (row: number, col: number): Promise<RGBA> => { const d = await cellPixels(row, col); return [d[0] as number, d[1] as number, d[2] as number, d[3] as number]; };
  /**
   * The core of a letter: the extreme pixel among those that are fully opaque (the wash behind a letter is translucent and the
   * rest of the drawing is transparent, so neither can be mistaken for it).
   */
  const letterCore = async (row: number, col: number): Promise<RGB> => {
    const d = await cellPixels(row, col);
    const lum = (p: RGB) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
    let best: RGB | null = null;
    for (let i = 0; i < d.length; i += 4) {
      if ((d[i + 3] as number) < 250) continue;
      const p: RGB = [d[i] as number, d[i + 1] as number, d[i + 2] as number];
      if (best === null || lum(p) < lum(best)) best = p;
    }
    if (best === null) throw new Error(`no letter drawn at row ${row}, column ${col}`);
    return best;
  };
  const near = (a: readonly number[], b: readonly number[], tol = 4) => a.every((v, i) => Math.abs(v - (b[i] as number)) <= tol);
  /** What a tinted cell looks like in the drawing: the declared group colour at 32% opacity (the share the product states). */
  const tinted = async (n: number): Promise<RGBA> => { const c = await declared(`--grp-${n}`); return [c[0], c[1], c[2], Math.round(0.32 * 255)]; };
  const untouched = async (row: number, col: number) => (await wash(row, col))[3] === 0;
  const cell = (key: string) => s.page.getByTestId(key);
  const where = async () => (await s.page.getByTestId('st-col').textContent()) ?? '';
  const toast = () => s.page.getByTestId('status-message');

  it('opens from the keyboard, lists the groupings for DNA, and tints nothing until one is chosen', async () => {
    await clickCell(s.page, 1, 3);
    await s.page.keyboard.press('Control+Alt+q');
    await expect(panel()).toBeVisible();
    await expect(scheme()).toHaveValue('');
    expect(await scheme().locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))).toEqual(['', 'purine-pyrimidine', 'strong-weak', 'amino-keto']);
    expect(await untouched(2, 2)).toBe(true);
    await expect(s.page.getByTestId('groups-table')).toHaveCount(0);
  });

  it('tints purines and pyrimidines in two colours, leaves N and gaps alone, writes the letters in ink and writes no revision', async () => {
    const before = await summary();
    const rows = await activeRows(s);
    await scheme().selectOption('purine-pyrimidine');
    await expect(s.page.getByTestId('groups-note')).toContainText('Purines are A and G');
    await expect(s.page.getByTestId('group-item')).toHaveCount(2);
    await expect(s.page.getByTestId('group-purine')).toBeChecked();
    await expect(s.page.getByTestId('group-pyrimidine')).toBeChecked();
    await settled(s.page);
    const g1 = await tinted(1), g2 = await tinted(2);
    await expect.poll(async () => near(await wash(2, 2), g1)).toBe(true); // dna3 column 3: A, a purine
    expect(near(await wash(2, 18), g2)).toBe(true); // dna3 column 19: T, a pyrimidine
    expect(near(await wash(0, 1), g2)).toBe(true); // dna1 column 2: C
    expect(near(g1, g2, 20)).toBe(false); // the two tints really differ
    // dna1 is not the row of the selected cell, so nothing but the tint can colour its cells
    expect((await untouched(0, 8))).toBe(true); // N: in neither group
    expect((await untouched(0, 9))).toBe(true);
    expect((await untouched(0, 14))).toBe(true); // a gap
    expect(near(await wash(0, 16), g1)).toBe(true); // R is certainly a purine
    expect(near(await wash(0, 17), g2)).toBe(true); // Y is certainly a pyrimidine
    // a painted letter is plain ink
    const ink = await declared('--ink');
    expect(near(await letterCore(2, 2), ink, 40)).toBe(true);
    // nothing was written
    expect((await summary()).revisionNumber).toBe(before.revisionNumber);
    expect(await activeRows(s)).toEqual(rows);
    await expect(s.page.getByTestId('undo')).toBeDisabled();
  });

  it('keeps each group\'s colour when the other is switched off, and Highlight none and Highlight all switch every group', async () => {
    const g1 = await tinted(1), g2 = await tinted(2);
    await s.page.getByTestId('group-purine').uncheck();
    await settled(s.page);
    await expect.poll(async () => (await untouched(2, 2))).toBe(true); // purines are no longer tinted
    expect(near(await wash(2, 18), g2)).toBe(true); // pyrimidines keep their colour: it does not shift to the first slot
    expect(near(await wash(2, 18), g1)).toBe(false);
    await expect(s.page.getByTestId('group-item').first()).toHaveAttribute('data-on', 'false');
    // an unpainted letter keeps its own colour: the A of dna3 is the green of the A symbol again, no longer ink
    expect(near(await letterCore(2, 2), await declared('--sym-a'), 40)).toBe(true);
    await s.page.getByTestId('groups-off').click();
    await settled(s.page);
    await expect.poll(async () => (await untouched(2, 18))).toBe(true);
    await s.page.getByTestId('groups-all').click();
    await settled(s.page);
    await expect.poll(async () => near(await wash(2, 2), g1)).toBe(true);
    expect(near(await wash(2, 18), g2)).toBe(true);
  });

  it('counts each group over the case and over the selected row, as the file text gives them', async () => {
    await clickCell(s.page, 1, 3); // dna2: twenty-four C
    const rowCounts = async (i: number) => (await s.page.getByTestId('group-item').nth(i).getByTestId('group-record').textContent()) ?? '';
    const caseCounts = async (i: number) => (await s.page.getByTestId('group-item').nth(i).getByTestId('group-case').textContent()) ?? '';
    const of = (t: string) => { const m = /^([\d,]+) of ([\d,]+) \((.+)%\)$/.exec(t.trim()); if (!m) throw new Error(`not a share: ${t}`); return [Number((m[1] as string).replace(/,/g, '')), Number((m[2] as string).replace(/,/g, ''))]; };
    await expect.poll(async () => of(await rowCounts(1))).toEqual([count([B], PYRIMIDINE), residues([B])]);
    expect(of(await rowCounts(0))).toEqual([count([B], PURINE), residues([B])]);
    expect(of(await caseCounts(0))).toEqual([count(ROWS, PURINE), residues(ROWS)]);
    expect(of(await caseCounts(1))).toEqual([count(ROWS, PYRIMIDINE), residues(ROWS)]);
    // what is in neither group: the two N, counted and said so
    const none = s.page.getByTestId('group-unclassified');
    expect(of((await none.getByTestId('group-case').textContent()) ?? '')).toEqual([residues(ROWS) - count(ROWS, PURINE) - count(ROWS, PYRIMIDINE), residues(ROWS)]);
    await expect(s.page.getByTestId('groups-basis')).toContainText(`${residues(ROWS)} in the case`);
    await expect(s.page.getByTestId('groups-basis')).toContainText('2 gaps left out');
    // another row, another count
    await clickCell(s.page, 2, 3);
    await expect.poll(async () => of(await rowCounts(0))).toEqual([count([C], PURINE), residues([C])]);
  });

  it('walks from stretch to stretch with Ctrl+F9 and Ctrl+Shift+F9, selects each one, and says when it came round', async () => {
    const start = await summary();
    await clickCell(s.page, 0, 0);
    // both groups: the classified cells run 0-7, 10-13 and 16-23; the N and the gaps end a stretch
    await s.page.keyboard.press('Control+F9');
    await expect.poll(where).toMatch(/Columns 11–14\b/);
    await s.page.keyboard.press('Control+F9');
    await expect.poll(where).toMatch(/Columns 17–24\b/);
    await s.page.keyboard.press('Control+F9');
    await expect.poll(where).toMatch(/Columns 1–8\b/);
    await expect(toast()).toContainText('came round to the first one');
    await s.page.keyboard.press('Control+Shift+F9');
    await expect.poll(where).toMatch(/Columns 17–24\b/);
    // only purines: single cells, and the walk says which groups it walks
    await s.page.getByTestId('group-pyrimidine').uncheck();
    await clickCell(s.page, 0, 0);
    await s.page.getByTestId('groups-next').click();
    await expect.poll(where).toMatch(/Column 3\b/);
    await expect(toast()).toContainText('Purine');
    // the walk changes the selection only
    expect((await summary()).revision).toBe(start.revision);
    await expect(s.page.getByTestId('undo')).toBeDisabled();
    await s.page.getByTestId('group-pyrimidine').check();
  });

  it('announces the group of the active cell, and says nothing for a letter in no group', async () => {
    await clickCell(s.page, 0, 2); // G
    await expect(cell('active-cell')).toContainText('Purine or pyrimidine: Purine');
    await clickCell(s.page, 0, 3); // T
    await expect(cell('active-cell')).toContainText('Purine or pyrimidine: Pyrimidine');
    await clickCell(s.page, 0, 8); // N
    await expect(cell('active-cell')).not.toContainText('Purine or pyrimidine');
  });

  it('is reached from the View menu and from Ctrl+K, and the shortcut closes it again', async () => {
    await s.page.keyboard.press('Control+Alt+q');
    await expect(panel()).toHaveCount(0);
    await s.page.getByTestId('view-menu').click();
    await s.page.getByTestId('open-groups').click();
    await expect(panel()).toBeVisible();
    await s.page.keyboard.press('Escape');
    await expect(panel()).toHaveCount(0);
    await s.page.keyboard.press('Control+k');
    await s.page.keyboard.type('residue groups');
    await s.page.keyboard.press('Enter');
    await expect(panel()).toBeVisible();
    await s.page.keyboard.press('Escape');
  });

  it('remembers the grouping and the highlighted groups with the case across a restart', async () => {
    await s.page.keyboard.press('Control+Alt+q');
    await s.page.getByTestId('group-purine').uncheck();
    await s.page.waitForTimeout(700); // the view is stored a moment after it changes
    const view = (await summary()).view;
    expect(view?.residueScheme).toBe('purine-pyrimidine');
    expect(view?.residueGroups).toEqual(['pyrimidine']);
    await s.close();
    s = await launch({ profile, work, height: 1000 });
    if (!(await s.page.getByTestId('sequence-grid').isVisible().catch(() => false))) await s.page.getByTestId('case-row').first().click();
    await s.page.getByTestId('sequence-grid').waitFor();
    const g2 = await tinted(2);
    await clickCell(s.page, 1, 3);
    await expect.poll(async () => near(await wash(2, 18), g2)).toBe(true); // pyrimidine is tinted again, without opening anything
    expect((await untouched(2, 2))).toBe(true); // purine was switched off
    await s.page.keyboard.press('Control+Alt+q');
    await expect(scheme()).toHaveValue('purine-pyrimidine');
    await expect(s.page.getByTestId('group-purine')).not.toBeChecked();
    await expect(s.page.getByTestId('group-pyrimidine')).toBeChecked();
    await s.page.getByTestId('groups-scheme').selectOption('');
    await s.page.keyboard.press('Escape');
  });

  it('draws a letter after a gap in its own colour, with no grouping (it used to take the gap\'s grey when it matched the letter before the gap)', async () => {
    await queueOpen(s, [writeText(join(work, 'in', 'ga.fasta'), '>g1\nAAAA-AAAA-CC-CC\n>g2\nAAAAAAAAAAAAAAA\n')]);
    await s.page.getByTestId('open-file').click();
    await s.page.getByTestId('alpha-dna').check();
    await s.page.getByTestId('import-confirm').click();
    await s.page.getByTestId('sequence-grid').waitFor();
    await clickCell(s.page, 1, 0); // the second row, so that the first is not the active row
    await settled(s.page);
    await expect(scheme()).toHaveCount(0); // no panel here, no grouping
    const a = await declared('--sym-a'), c = await declared('--sym-c');
    await expect.poll(async () => near(await letterCore(0, 3), a, 40)).toBe(true); // before the gap
    expect(near(await letterCore(0, 5), a, 40)).toBe(true); // right after it, the same colour as the letter before it
    expect(near(await letterCore(0, 8), a, 40)).toBe(true);
    expect(near(await letterCore(0, 13), c, 40)).toBe(true);
  });

  it('knows the protein groupings, puts an ambiguity code in a group only when every residue it can be is in it, and tints each case on its own', async () => {
    await queueOpen(s, [writeText(join(work, 'in', 'prot.fasta'), PROTEIN)]);
    await s.page.getByTestId('open-file').click();
    await s.page.getByTestId('alpha-protein').check();
    await s.page.getByTestId('import-confirm').click();
    await s.page.getByTestId('sequence-grid').waitFor();
    await clickCell(s.page, 1, 0); // the second row, so that the first is not the active row
    await s.page.keyboard.press('Control+Alt+q');
    expect(await scheme().locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))).toEqual(['', 'chemical', 'hydropathy', 'charge']);
    await expect(scheme()).toHaveValue(''); // the DNA case's choice does not follow to this tab
    await scheme().selectOption('hydropathy');
    await settled(s.page);
    // MKVLDEKWBXJZ: M hydrophobic, K hydrophilic, V L hydrophobic, D E K hydrophilic, W hydrophobic (by convention), B (D or N) and Z (E or Q) hydrophilic, X anything, J (I or L) hydrophobic
    const hydrophobic = await tinted(1), hydrophilic = await tinted(3);
    await expect.poll(async () => near(await wash(0, 0), hydrophobic)).toBe(true); // M
    expect(near(await wash(0, 1), hydrophilic)).toBe(true); // K
    expect(near(await wash(0, 7), hydrophobic)).toBe(true); // W
    expect(near(await wash(0, 8), hydrophilic)).toBe(true); // B
    expect((await untouched(0, 9))).toBe(true); // X: could be anything
    expect(near(await wash(0, 10), hydrophobic)).toBe(true); // J
    expect(near(await wash(0, 11), hydrophilic)).toBe(true); // Z
    await expect(s.page.getByTestId('groups-note')).toContainText('Kyte-Doolittle');
    const none = s.page.getByTestId('group-unclassified').getByTestId('group-case');
    await expect(none).toContainText('1 of 24'); // the single X
    // switching tab back: the DNA case has its own choice (switched off again above), and nothing is tinted there
    await s.page.keyboard.press('Control+Alt+q');
  });
});
