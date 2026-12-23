/**
 * D2 through the application: rooting a tree the program showed (outgroup chosen by the person, midpoint as a stated assumption) and
 * comparing two trees (Robinson-Foulds). The numbers are checked in the domain tests against Biopython Phylo and dendropy; here the
 * path from the channel to the answer is checked: the tree links to records, the definition says what is assumed, refusals name
 * the reason, nothing is written to the case, and Biopython and dendropy (when installed) read the saved result as the same tree.
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AnalysisResult, CaseSummary, ImportPreview, TreeComparisonView, TreeRooting, TreeView } from '@seqstudio/contracts';
import { startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

async function open(harness: Harness, text: string): Promise<{ caseId: string; summary: CaseSummary }> {
  const p = await harness.ok<ImportPreview>('import.preview', { grantId: harness.openGrant(writeFixture(harness.work, 'in.fasta', text)) });
  const { caseId } = await harness.ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: true, alphabet: 'dna' });
  return { caseId, summary: await harness.ok<CaseSummary>('cases.open', { caseId }) };
}
const leaves = (t: TreeView): TreeView[] => (t.children.length ? t.children.flatMap(leaves) : [t]);
const hasBio = spawnSync('python3', ['-I', '-c', 'import Bio.Phylo']).status === 0;
const hasDendropy = spawnSync('python3', ['-I', '-c', 'import dendropy']).status === 0;
const NW = '((a:1,b:2)90:3,(c:4,d:5)80:6,e:7);';
const rows = ['ACGTACGTAC', 'ACGTACGTAA', 'ACGAACGTAC', 'TCGAACGTAC', 'TCGAACCTAC'];
const fa = rows.map((r, i) => `>${'abcde'[i]}\n${r}\n`).join('');

describe('rooting a tree', () => {
  it('roots on the branch of an outgroup and says what that assumes; the leaves keep their records; the case is not written', async () => {
    h = await startHarness();
    const c = await open(h, fa);
    const before = JSON.stringify(await h.ok('cases.open', { caseId: c.caseId }));
    const ids = Object.fromEntries(c.summary.records.map((r, i) => ['abcde'[i] as string, r.id] as const));
    const r = await h.ok<TreeRooting>('analysis.treeRoot', { caseId: c.caseId, newick: NW, leafRecords: ids, mode: { kind: 'outgroup', leaves: ['c', 'd'] } });
    expect(r.method).toBe('outgroup');
    // the 6-long branch is cut into two halves of 3; both halves are the same split, so both carry its support, 80
    expect(r.newick).toBe('((c:4,d:5)80:3,((a:1,b:2)90:3,e:7)80:3);');
    expect(r.outgroup).toEqual(['c', 'd']);
    expect(r.diameter).toBeNull();
    expect(r.definition).toContain('Rooted on the branch that separates the outgroup (“c”, “d”) from the other 3 leaves');
    expect(r.definition).toContain('the root in the middle of that branch');
    expect(r.definition).toContain('assumes the outgroup branched off before the other leaves did');
    expect(r.tree.children).toHaveLength(2);
    expect(leaves(r.tree).map((l) => [l.name, l.recordId]).sort()).toEqual(Object.entries(ids).sort());
    expect(r.outline.split('\n')[0]).toBe('+');
    expect(JSON.stringify(await h.ok('cases.open', { caseId: c.caseId }))).toBe(before);
  });

  it('roots at the midpoint and says it is an assumption of a molecular clock, naming the two leaves and the length', async () => {
    h = await startHarness();
    const c = await open(h, fa);
    const r = await h.ok<TreeRooting>('analysis.treeRoot', { caseId: c.caseId, newick: NW, mode: { kind: 'midpoint' } });
    expect(r).toMatchObject({ method: 'midpoint', diameter: 18, outgroup: null });
    expect([...(r.between as [string, string])].sort()).toEqual(['d', 'e']);
    expect(r.definition).toMatch(/^Rooted at the midpoint of the longest path between two leaves \(“[de]” and “[de]”, 18 long\)\. This ASSUMES that the rate of change was about the same along every lineage \(a molecular clock\)/);
    expect(r.definition).toContain('not something the alignment shows');
    expect(r.tree.children).toHaveLength(2);
    expect(leaves(r.tree).every((l) => l.recordId === undefined)).toBe(true); // no links were given
  });

  it('roots the very tree that a distance analysis showed, keeps its links and its bootstrap support, and the rooted tree is read the same by Biopython and dendropy', async () => {
    h = await startHarness();
    const c = await open(h, fa);
    const a = await h.ok<AnalysisResult>('analysis.run', { caseId: c.caseId, revision: c.summary.revision, request: { task: 'tree', method: 'nj', model: 'p', bootstrap: { replicates: 50, seed: 3 } } });
    const ids = Object.fromEntries(leaves(a.tree as TreeView).map((l) => [l.name as string, l.recordId as string]));
    const r = await h.ok<TreeRooting>('analysis.treeRoot', { caseId: c.caseId, newick: (a.blocks[0] as { text: string }).text, leafRecords: ids, mode: { kind: 'midpoint' } });
    expect(Object.fromEntries(leaves(r.tree).map((l) => [l.name, l.recordId]))).toEqual(ids);
    expect(r.newick).toBe('((d:0,e:0.1)90:0.1,(a:0,b:0.1)80:0.1,c:0);');
    // the rooted tree compares equal (Robinson-Foulds 0) with the tree it came from: rooting does not change the splits
    const same = await h.ok<TreeComparisonView>('analysis.treeCompare', { a: (a.blocks[0] as { text: string }).text, b: r.newick });
    expect(same.rf).toBe(0);
    if (hasBio && hasDendropy) {
      const f = join(h.work, 'rooted.nwk');
      writeFileSync(f, `${r.newick}\n`);
      const script = 'import sys,dendropy;from Bio import Phylo;t=Phylo.read(sys.argv[1],"newick");d=dendropy.Tree.get(path=sys.argv[1],schema="newick");print(len(t.get_terminals()),len(d.leaf_nodes()),len(t.root.clades))';
      const out = spawnSync('python3', ['-I', '-c', script, f], { encoding: 'utf8' });
      // the midpoint of this tree (e to b, 0.4 long) is exactly the node above (a,b,c): that node is the root, with three children, and the 90 stays with its split
      expect(out.stdout.trim()).toBe('5 5 3');
    }
  });

  it('refuses what is not an outgroup, a tree that is not Newick, and a leaf given a record that is not in the tree, naming the reason', async () => {
    h = await startHarness();
    const c = await open(h, fa);
    const call = (extra: Record<string, unknown>) => h!.call('analysis.treeRoot', { caseId: c.caseId, newick: NW, mode: { kind: 'outgroup', leaves: ['a'] }, ...extra });
    expect(await call({ mode: { kind: 'outgroup', leaves: ['a', 'c'] } })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST', message: 'These leaves are not one clade of this tree: no single branch separates them from all the other leaves.' } });
    expect(await call({ mode: { kind: 'outgroup', leaves: ['zzz'] } })).toMatchObject({ ok: false, error: { message: '“zzz” is not a leaf of this tree.' } });
    expect(await call({ newick: '((a,b),c' })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED', message: expect.stringContaining('Not a valid Newick tree') } });
    expect(await call({ newick: '(a:1,b:1);(a:1,b:1);' })).toMatchObject({ ok: false, error: { message: expect.stringContaining('2 trees where one was expected') } });
    expect(await call({ leafRecords: { nope: c.summary.records[0]!.id } })).toMatchObject({ ok: false, error: { message: '“nope” is given a record but is not a leaf of the tree.' } });
    expect(await call({ mode: { kind: 'midpoint' }, newick: '((a,b),c,d);' })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED', message: 'The midpoint is found from the branch lengths, and this tree has none.' } });
    expect(await call({ mode: { kind: 'midpoint' }, newick: '((a:1,b:-1):1,c:1,d:1);' })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    // a record that is not in the case any more is shown without a link, and the answer says so
    const r = await h.ok<TreeRooting>('analysis.treeRoot', { caseId: c.caseId, newick: NW, mode: { kind: 'midpoint' }, leafRecords: { a: 'gone-record', b: c.summary.records[1]!.id } });
    expect(r.warnings).toContain('1 leaf was linked to a record that is no longer in this case; it is shown without a link.');
    expect(leaves(r.tree).filter((l) => l.recordId !== undefined).map((l) => l.name)).toEqual(['b']);
    expect(await h.call('analysis.treeRoot', { caseId: c.caseId, newick: NW, mode: { kind: 'sideways' } })).toMatchObject({ ok: false });
  });
});

describe('comparing two trees', () => {
  it('gives the Robinson-Foulds distance with the splits written as leaf names and the definition of what is compared', async () => {
    h = await startHarness();
    const r = await h.ok<TreeComparisonView>('analysis.treeCompare', { a: '((a:1,b:1):1,c:1,(d:1,e:1):1);', b: '((a,c),b,(d,e));' });
    expect({ rf: r.rf, maxRf: r.maxRf, normalised: r.normalised, shared: r.shared, onlyA: r.onlyA, onlyB: r.onlyB, leaves: r.leaves }).toEqual({
      rf: 2, maxRf: 4, normalised: 0.5, shared: [['d', 'e']], onlyA: [['c', 'd', 'e']], onlyB: [['b', 'd', 'e']], leaves: ['a', 'b', 'c', 'd', 'e'],
    });
    expect(r.definition).toContain('Robinson-Foulds distance (Robinson and Foulds 1981)');
    expect(r.definition).toContain('compared as unrooted trees');
    expect(r.definition).toContain('the distance is 50.0% of that');
    const none = await h.ok<TreeComparisonView>('analysis.treeCompare', { a: '(a,b,c);', b: '(b,c,a);' });
    expect(none.normalised).toBeNull();
    expect(none.definition).toContain('no ratio is given because neither tree has a split');
  });

  it('compares a distance tree with a maximum-likelihood-style tree of the same leaves, and refuses different leaves', async () => {
    h = await startHarness();
    const c = await open(h, fa);
    const nj = await h.ok<AnalysisResult>('analysis.run', { caseId: c.caseId, revision: c.summary.revision, request: { task: 'tree', method: 'nj' } });
    const upgma = await h.ok<AnalysisResult>('analysis.run', { caseId: c.caseId, revision: c.summary.revision, request: { task: 'tree', method: 'upgma' } });
    const r = await h.ok<TreeComparisonView>('analysis.treeCompare', { a: (nj.blocks[0] as { text: string }).text, b: (upgma.blocks[0] as { text: string }).text });
    expect(r.leaves).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(r.rf).toBe(r.onlyA.length + r.onlyB.length);
    const bad = await h.call('analysis.treeCompare', { a: (nj.blocks[0] as { text: string }).text, b: '((a,b),c,(d,x));' });
    expect(bad).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED', message: 'The trees do not have the same leaves: only the first tree has “e”; only the second tree has “x”.' } });
    expect(await h.call('analysis.treeCompare', { a: '(a,b', b: '(a,b,c);' })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/^The first tree: Not a valid Newick tree/) } });
    expect(await h.call('analysis.treeCompare', { a: '(a,b,c);', b: '(a,b,c' })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/^The second tree: Not a valid Newick tree/) } });
  });
});
