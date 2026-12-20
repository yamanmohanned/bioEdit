/**
 * Residue groups over the channels: the schemes of an alphabet, counts per group for a stored revision, and the walk from one
 * stretch of a group to the next. Everything is read-only; the expected numbers are written out by hand from the fixtures.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, GroupComposition, GroupSchemeView, RowStep } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });
const H = () => h as Harness;

//            0123456789
const DNA = '>one\nAGT--GGACC\n>two\nCCCCCCCCCC\n>three\nRYNAAGT---\n';
const PROTEIN = '>p1\nMKVLDE-W\n>p2\nBZJXAAAA\n';

describe('groups.schemes', () => {
  it('lists the schemes of an alphabet with the symbols of every group, and none for letters of unknown kind', async () => {
    h = await startHarness();
    const dna = await H().ok<GroupSchemeView[]>('groups.schemes', { alphabet: 'dna' });
    expect(dna.map((s) => s.id)).toEqual(['purine-pyrimidine', 'strong-weak', 'amino-keto']);
    expect(dna[0]?.groups).toEqual([
      { id: 'purine', label: 'Purine', members: 'AG', symbols: 'AGR' },
      { id: 'pyrimidine', label: 'Pyrimidine', members: 'CT', symbols: 'CTY' },
    ]);
    const rna = await H().ok<GroupSchemeView[]>('groups.schemes', { alphabet: 'rna' });
    expect(rna[1]?.groups.map((g) => g.symbols)).toEqual(['CGS', 'AUW']);
    const protein = await H().ok<GroupSchemeView[]>('groups.schemes', { alphabet: 'protein' });
    expect(protein.map((s) => s.id)).toEqual(['chemical', 'hydropathy', 'charge']);
    expect(await H().ok<GroupSchemeView[]>('groups.schemes', { alphabet: 'unknown' })).toEqual([]);
    expect(await H().call('groups.schemes', { alphabet: 'martian' })).toMatchObject({ ok: false });
  });
});

describe('groups.composition', () => {
  it('counts each group over the case and one record, without gaps, as written out by hand', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'g.fasta', DNA, { aligned: true });
    const c = await H().ok<GroupComposition>('groups.composition', { caseId, revision: summary.revision, schemeId: 'purine-pyrimidine', recordId: 'r1' });
    expect(c.recordId).toBe('r1');
    // record one: A G T - - G G A C C -> purines A,G,G,G,A = 5; pyrimidines T,C,C = 3; two gaps
    expect(c.groups.map((g) => [g.id, g.record])).toEqual([['purine', 5], ['pyrimidine', 3]]);
    // record two: ten C. Record three: R Y N A A G T - - - -> purines R, A, A, G = 4; pyrimidines Y, T = 2; N is neither; three gaps
    expect(c.groups.map((g) => [g.id, g.case])).toEqual([['purine', 5 + 0 + 4], ['pyrimidine', 3 + 10 + 2]]);
    expect(c.unclassified).toEqual({ case: 1, record: 0 });
    expect(c.gaps).toEqual({ case: 2 + 0 + 3, record: 2 });
    expect(c.residues).toEqual({ case: 8 + 10 + 7, record: 8 });
    // asking for no record gives the case only
    const all = await H().ok<GroupComposition>('groups.composition', { caseId, revision: summary.revision, schemeId: 'strong-weak' });
    expect(all.recordId).toBeNull();
    expect(all.groups.every((g) => g.record === null)).toBe(true);
    expect(all.residues.record).toBeNull();
    // strong (C, G, S) and weak (A, T, W): record one 5 and 3, record two 10 and 0, record three G = 1 and A, A, T = 3; R, Y and N straddle both
    expect(all.groups.map((g) => [g.id, g.case])).toEqual([['strong', 5 + 10 + 1], ['weak', 3 + 0 + 3]]);
    expect(all.unclassified.case).toBe(3);
    expect((all.groups[0]?.case ?? 0) + (all.groups[1]?.case ?? 0) + all.unclassified.case).toBe(all.residues.case);
  });

  it('puts ambiguity codes in a group only when every residue they stand for is in it, and counts the rest as unclassified', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'p.fasta', PROTEIN, { aligned: true, alphabet: 'protein' });
    const hy = await H().ok<GroupComposition>('groups.composition', { caseId, revision: summary.revision, schemeId: 'hydropathy', recordId: 'r2' });
    // B (D or N) and Z (E or Q) are hydrophilic whichever they are, J (I or L) hydrophobic, X could be anything, A is hydrophobic
    expect(hy.groups.map((g) => [g.id, g.record])).toEqual([['hydrophobic', 1 + 4], ['neutral', 0], ['hydrophilic', 2]]);
    expect(hy.unclassified.record).toBe(1);
    const chem = await H().ok<GroupComposition>('groups.composition', { caseId, revision: summary.revision, schemeId: 'chemical', recordId: 'r1' });
    // M sulfur, K basic, V and L aliphatic, D and E acidic, W aromatic, one gap
    expect(Object.fromEntries(chem.groups.map((g) => [g.id, g.record]))).toEqual({ aliphatic: 2, aromatic: 1, sulfur: 1, hydroxyl: 0, basic: 1, acidic: 2, amide: 0 });
    expect(chem.gaps.record).toBe(1);
  });

  it('refuses a scheme of the wrong alphabet or a record that is not there, in words, and writes nothing', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'g.fasta', DNA, { aligned: true });
    expect(await H().call('groups.composition', { caseId, revision: summary.revision, schemeId: 'hydropathy' })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED', message: expect.stringMatching(/does not exist for this kind/) } });
    expect(await H().call('groups.composition', { caseId, revision: summary.revision, schemeId: 'purine-pyrimidine', recordId: 'nope' })).toMatchObject({ ok: false, error: { code: 'UNKNOWN_RECORD' } });
    expect(await H().call('groups.composition', { caseId, revision: summary.revision, schemeId: 'Not A Name' })).toMatchObject({ ok: false });
    const u = await importText(H(), 'u.fasta', '>a\nHELLO\n', { aligned: false, alphabet: 'unknown' });
    expect(await H().call('groups.composition', { caseId: u.caseId, revision: u.summary.revision, schemeId: 'chemical' })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/any letters/) } });
    expect((await H().ok<CaseSummary>('cases.open', { caseId })).revision).toBe(summary.revision);
  });
});

describe('groups.step', () => {
  it('walks the stretches of the chosen groups along a row, wraps once, and says when there is none', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(H(), 'g.fasta', DNA, { aligned: true });
    const step = (recordId: string, from: number, direction: 'next' | 'previous', groupIds: string[]) =>
      H().ok<RowStep>('groups.step', { caseId, revision: summary.revision, recordId, from, direction, schemeId: 'purine-pyrimidine', groupIds });
    // record one, purines: columns 0-1 and 5-7
    expect((await step('r1', 0, 'next', ['purine'])).stop).toEqual({ start: 5, end: 8, wrapped: false });
    expect((await step('r1', 5, 'next', ['purine'])).stop).toEqual({ start: 0, end: 2, wrapped: true });
    expect((await step('r1', 5, 'previous', ['purine'])).stop).toEqual({ start: 0, end: 2, wrapped: false });
    expect((await step('r1', 0, 'previous', ['purine'])).stop).toEqual({ start: 5, end: 8, wrapped: true });
    // two groups make one stretch where they touch, and a gap still ends it
    expect((await step('r1', 0, 'next', ['purine', 'pyrimidine'])).stop).toEqual({ start: 5, end: 10, wrapped: false });
    // record two has no purines
    expect((await step('r2', 0, 'next', ['purine'])).stop).toBeNull();
    expect(await H().call('groups.step', { caseId, revision: summary.revision, recordId: 'r1', from: 0, direction: 'next', schemeId: 'purine-pyrimidine', groupIds: ['keto'] })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect(await H().call('groups.step', { caseId, revision: summary.revision, recordId: 'r1', from: 0, direction: 'next', schemeId: 'purine-pyrimidine', groupIds: [] })).toMatchObject({ ok: false });
  });
});
