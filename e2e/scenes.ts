/**
 * Populated scenes for screenshots and visual checks: twelve open cases (two named alike, one with a very long name, one
 * without alignment), protected ranges, a bulk replace preview that reaches protected matches, and deletion marks. All data
 * are synthetic and generated here or taken from the bundled synthetic fixture.
 */
import { expect } from '@playwright/test';
import { join } from 'node:path';
import { activeRows, cellPoint, fixture, queueOpen, writeText } from './launch.js';
import type { Session } from './launch.js';

/** A small alignment that is different for every seed. */
export function smallAlignment(seed: number, records = 6, width = 90): string {
  const out: string[] = [];
  for (let r = 0; r < records; r++) {
    let row = '';
    for (let c = 0; c < width; c++) row += 'ACGT'[(r * 3 + c * 5 + seed * 7 + ((c * seed) >> 2)) % 4];
    out.push(`>sample-${String(r + 1).padStart(3, '0')} | site ${String.fromCharCode(65 + (r % 5))}\n${row}`);
  }
  return `${out.join('\n')}\n`;
}

/** Unaligned records of different lengths. */
export function unalignedRecords(): string {
  const rows = [
    'ACGTACGTTGCAACGTTGCAAGCTTGCAACGTAGCTAGCTAGGATCGATCGTAGCTAGCTAGCATCGATCGATCGATTTAGCGATCGAT',
    'TTGACCGTAGCTAGCTGGATCGATTTAGCGCGATATCGCGATAGCTAGCTAACCGTTAGCTAGGCTAGCTAGCTAGCTTAGCGATGCAGCTA',
    'GGCATCGATCGTAGCTAGCTAGGCTAGCTAGCTAGCTAGCATGCATCGATGCTAGCTAGCTAGCTGATCGATCGTAGCTAGCTAGCATGG',
    'ATCGGATCGATTAGCTAGCTAGGCATCGATCGAGCTAGCTTTAGCTAGCATCGATCGATGCTAGC',
  ];
  return `${rows.map((r, i) => `>record-${i + 1}\n${r}`).join('\n')}\n`;
}

export const FILES: { name: string; dir: string }[] = [
  { name: 'sample-alignment.fasta', dir: 'run-a' }, { name: 'unaligned-records.fasta', dir: 'run-a' }, { name: 'a.fasta', dir: 'run-a' },
  { name: 'a.fasta', dir: 'run-b' }, { name: 'region-3.fasta', dir: 'run-a' }, { name: `${'long-descriptive-'.repeat(4)}name.fasta`, dir: 'run-b' },
  { name: 'b.fasta', dir: 'run-a' }, { name: 'Case-8.FA', dir: 'run-b' }, { name: 'ninth.fa', dir: 'run-a' }, { name: 'tenth.fasta', dir: 'run-b' },
  { name: 'z.fa', dir: 'run-a' }, { name: 'last-case.fasta', dir: 'run-b' },
];

/** Open twelve cases with one multi-file open. The first tab is the 24 x 600 synthetic alignment, the second the unaligned records. */
export async function openTwelve(s: Session, work: string): Promise<void> {
  const paths = FILES.map((f, i) => writeText(join(work, 'in', f.dir, f.name), i === 0 ? fixture('synthetic-24x600.fasta') : i === 1 ? unalignedRecords() : smallAlignment(i + 1)));
  await queueOpen(s, paths);
  if (await s.page.getByTestId('empty-open').count()) await s.page.getByTestId('empty-open').click();
  else await s.page.getByTestId('open-file').click();
  await s.page.getByTestId('batch-alphabet').selectOption('dna');
  await s.page.getByTestId('batch-open').click();
  await expect(s.page.getByTestId('batch-close')).toBeVisible({ timeout: 30000 });
  await s.page.getByTestId('batch-close').click();
  await expect(s.page.getByTestId('tab')).toHaveCount(12);
  await s.page.waitForTimeout(300);
}

/** First occurrence of `motif` in a row that lies fully inside the first `limit` columns, or -1. */
function firstHit(row: string, motif: string, limit = 60, from = 0): number {
  const i = row.indexOf(motif, from);
  return i >= 0 && i + motif.length <= limit ? i : -1;
}

/**
 * Lock one real occurrence of a motif and mark another as caution in the active alignment, then preview replacing the motif
 * everywhere, so the preview card shows eligible, blocked and caution matches.
 */
export async function bulkPreviewScene(s: Session, motif = 'GGC'): Promise<void> {
  const rows = await activeRows(s);
  const hits = rows.map((r) => firstHit(r, motif)).map((c, row) => ({ row, col: c })).filter((h) => h.col >= 0);
  expect(hits.length, `rows with ${motif} near the left edge`).toBeGreaterThanOrEqual(3);
  const toLock = hits[1] as { row: number; col: number };
  const toWatch = (hits[3] ?? hits[2]) as { row: number; col: number };
  const grid = s.page.getByTestId('sequence-grid');
  const select = async (row: number, col: number, width: number) => {
    const p = await cellPoint(s.page, row, col);
    await s.page.mouse.click(p.x, p.y);
    for (let i = 1; i < width; i++) await s.page.keyboard.press('Shift+ArrowRight');
  };
  await grid.focus();
  await select(toLock.row, toLock.col, motif.length);
  await s.page.keyboard.press('Control+Alt+l');
  await expect(s.page.getByTestId('status-message')).toContainText(/protect|lock/i);
  await select(toWatch.row, toWatch.col, motif.length);
  await s.page.keyboard.press('Control+k');
  await s.page.getByTestId('command-input').fill('caution');
  await s.page.keyboard.press('Enter');
  await s.page.waitForTimeout(300);
  await s.page.keyboard.press('Control+f');
  await s.page.getByTestId('search-input').fill(motif);
  await s.page.getByTestId('search-input').press('Enter');
  await expect(s.page.getByTestId('search-count')).toBeVisible();
  await s.page.getByLabel('Replace with', { exact: true }).check();
  await s.page.getByTestId('replace-input').fill('TTT');
  await s.page.getByTestId('bulk-preview').click();
  await expect(s.page.getByTestId('bulk-preview-card')).toBeVisible();
  await s.page.waitForTimeout(300);
}

/** Delete a symbol in the active unaligned case: click it, Delete, review, confirm. */
export async function deleteAt(s: Session, row: number, col: number): Promise<void> {
  // at large text only a few rows fit, so bring the cell into view before pointing at it
  await s.page.getByTestId('sequence-grid').evaluate((el, [r, c]) => {
    const g = el as HTMLElement;
    const w = Number(g.dataset['cellW']);
    const h = Number(g.dataset['cellH']);
    if ((r + 1) * h > g.scrollTop + g.clientHeight - 20) g.scrollTop = (r + 1) * h - g.clientHeight + 20;
    if (r * h < g.scrollTop) g.scrollTop = r * h;
    if ((c + 1) * w > g.scrollLeft + g.clientWidth - 20) g.scrollLeft = (c + 1) * w - g.clientWidth + 20;
    if (c * w < g.scrollLeft) g.scrollLeft = c * w;
  }, [row, col] as const);
  await s.page.waitForTimeout(120);
  const p = await cellPoint(s.page, row, col);
  await s.page.mouse.click(p.x, p.y);
  await s.page.keyboard.press('Delete');
  await expect(s.page.getByTestId('preview')).toBeFocused();
  await s.page.keyboard.press('Enter');
  await expect(s.page.getByTestId('preview-card')).toBeVisible();
  await s.page.keyboard.press('Enter');
  await expect(s.page.getByTestId('preview-card')).toHaveCount(0);
}

/** In the second tab (unaligned records): four deletions, then the first mark focused so its details are on screen. */
export async function marksScene(s: Session): Promise<void> {
  // a docked panel left over from an earlier scene would narrow the grid so far at large text that the cells below are off screen
  const panel = s.page.locator('.sidepanel');
  if (await panel.count()) {
    await panel.first().getByRole('button').first().focus();
    await s.page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
  }
  await s.page.getByTestId('tab').nth(1).click();
  await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
  await s.page.waitForTimeout(200);
  await deleteAt(s, 0, 12);
  await deleteAt(s, 1, 30);
  await deleteAt(s, 2, 31);
  await deleteAt(s, 3, 8);
  await s.page.getByTestId('sequence-grid').focus();
  await s.page.keyboard.press('Control+Home');
  await s.page.keyboard.press('Alt+ArrowDown');
  await expect(s.page.getByTestId('mark-details')).toBeVisible();
  await s.page.waitForTimeout(300);
}
