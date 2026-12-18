/** Motif search in the real window: IUPAC codes, both strands, gaps, ambiguity choice, highlight, stepping, and that nothing is written. */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { activeRows, cleanup, launch, makeWork, openAligned, writeText } from './launch.js';
import type { Session } from './launch.js';

// r1 holds GAATTC across a gap; r2 holds GGATCC (BamHI) and its reverse complement sits in r3; r3 has an ambiguity code.
const FASTA = '>one\nAC--GAATTCAC\n>two\nGGGGATCCCCCC\n>three\nTTTGGATCCNAA\n';

describe('Motif search', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); await openAligned(s, writeText(join(work, 'in', 'm.fasta'), FASTA)); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const find = async (pattern: string) => {
    await s.page.getByTestId('search-input').fill(pattern);
    await s.page.getByRole('button', { name: 'Find all', exact: true }).click();
  };
  const hits = () => s.page.getByTestId('search-hit');

  it('opens from the command search, searches IUPAC codes ignoring case, and says how many places and that nothing changes', async () => {
    await s.page.keyboard.press('Control+Alt+f');
    await expect(s.page.getByTestId('motif-options')).toBeVisible();
    await find('rratty'); // R = A/G, R, A, T, T, Y = C/T  -> GAATTC
    await expect(s.page.getByTestId('search-count')).toContainText('1 place in 1 record for RRATTY');
    await expect(s.page.getByTestId('search-count')).toContainText('Nothing here changes the sequences');
    await expect(hits()).toHaveCount(1);
    await expect(hits().first()).toContainText('GAATTC');
    await expect(hits().first()).toContainText('columns 5–10');
    expect(await activeRows(s)).toEqual(['AC--GAATTCAC', 'GGGGATCCCCCC', 'TTTGGATCCNAA']);
  });

  it('counts a hit that crosses a gap and shows its columns', async () => {
    await find('CGAA'); // C at column 2, then a two-column gap, then GAA
    await expect(hits()).toHaveCount(1);
    await expect(hits().first()).toContainText('spans a gap');
    await expect(hits().first()).toContainText('columns 2–7');
  });

  it('searches the reverse strand when asked, reports it as such, and lists a palindrome once', async () => {
    await find('GGATCC');
    await expect(s.page.getByTestId('search-count')).toContainText('2 places in 2 records');
    await s.page.getByTestId('motif-both').check();
    await find('GGATCC'); // BamHI reads the same on both strands
    await expect(s.page.getByTestId('search-count')).toContainText('reads the same on both strands, so each place is listed once');
    await expect(hits()).toHaveCount(2);
    await find('CCCC');
    await expect(s.page.getByTestId('search-count')).toContainText('(reverse strand GGGG)');
    await expect(hits().filter({ hasText: 'forward strand' })).not.toHaveCount(0);
    await expect(hits().filter({ hasText: 'reverse strand' })).not.toHaveCount(0);
  });

  it('keeps an ambiguity code in the sequence out of a match unless it is asked for', async () => {
    await s.page.getByTestId('motif-both').uncheck();
    await find('GGATCCC'); // r3 has GGATCCN: N is not certainly C
    await expect(s.page.getByTestId('search-count')).toContainText('1 place in 1 record');
    await s.page.getByTestId('motif-possible').check();
    await find('GGATCCC');
    await expect(s.page.getByTestId('search-count')).toContainText('2 places in 2 records');
    await s.page.getByTestId('motif-possible').uncheck();
  });

  it('steps through the places with the match keys and refuses a bad symbol with its position', async () => {
    await find('GGATCC');
    await s.page.keyboard.press('F3');
    await expect(s.page.getByTestId('status-bar')).toContainText('Column');
    await find('GG1');
    await expect(s.page.getByTestId('search-error')).toContainText("'1' at position 3");
    await find('GG-');
    await expect(s.page.getByTestId('search-error')).toContainText('gap at position 3');
    expect(await activeRows(s)).toEqual(['AC--GAATTCAC', 'GGGGATCCCCCC', 'TTTGGATCCNAA']);
    await expect(s.page.getByTestId('undo')).toBeDisabled();
  });
});
