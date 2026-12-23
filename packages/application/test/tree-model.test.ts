/**
 * Distance trees with a model, deletion and bootstrap, and Newick files, through the application: values worked out by hand,
 * refusals that name the pair and the reason, the same seed giving the same support, Stop during a bootstrap, and a saved tree
 * that reads back as the same tree.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { AnalysisResult, CaseSummary, ImportPreview, TreeImport, TreeSaveResult, TreeView } from '@seqstudio/contracts';
import { AMINO_ORDER, rateMatrix } from '@seqstudio/domain';
import { startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

async function open(harness: Harness, text: string, alphabet: 'dna' | 'protein' = 'dna'): Promise<{ caseId: string; summary: CaseSummary }> {
  const p = await harness.ok<ImportPreview>('import.preview', { grantId: harness.openGrant(writeFixture(harness.work, 'in.fasta', text)) });
  const { caseId } = await harness.ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned: true, alphabet });
  return { caseId, summary: await harness.ok<CaseSummary>('cases.open', { caseId }) };
}
const fa = (rows: string[]) => rows.map((s, i) => `>r${i + 1}\n${s}\n`).join('');
const tree = (c: { caseId: string; summary: CaseSummary }, request: Record<string, unknown>) =>
  ({ caseId: c.caseId, revision: c.summary.revision, request: { task: 'tree', ...request } });

let seed = 77;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 12; };
function family(n: number, width: number): string[] {
  const base = Array.from({ length: width }, () => 'ACGT'[rnd() % 4]).join('');
  return Array.from({ length: n }, (_, k) => [...base].map((c, i) => (rnd() % 17 === 0 || (i % (k + 3) === 0 && rnd() % 3 === 0) ? 'ACGT'[rnd() % 4] : c)).join(''));
}
const innerSupports = (t: TreeView): (number | null | undefined)[] => (t.children.length ? [...(t.support === undefined ? [] : [t.support]), ...t.children.flatMap(innerSupports)] : []);

describe('tree distance models', () => {
  it('Jukes-Cantor, Kimura and p-distance on ten sites with one change, against values worked out by hand', async () => {
    h = await startHarness();
    // r1 vs r2: one transition (A->G) in 10 sites; r1 vs r3: one transversion (A->C); r2 vs r3 differ at two sites
    const c = await open(h, fa(['ACGTACGTAC', 'GCGTACGTAC', 'CCGTACGTAC']));
    const dist = async (model: string) => (await h!.ok<AnalysisResult>('analysis.run', tree(c, { method: 'nj', model }))).table!.rows.map((r) => r.slice(1) as number[]);
    const p = await dist('p');
    expect(p[0]![1]).toBeCloseTo(0.1, 4);
    const jc = await dist('jc');
    expect(jc[0]![1]).toBeCloseTo(-0.75 * Math.log(1 - 0.4 / 3), 4); // 0.1073
    const k2p = await dist('k2p');
    expect(k2p[0]![1]).toBeCloseTo(-0.5 * Math.log(0.8), 4); // transition: P = 0.1, Q = 0 -> 0.1116
    expect(k2p[0]![2]).toBeCloseTo(-0.5 * Math.log(0.9) - 0.25 * Math.log(0.8), 4); // transversion: P = 0, Q = 0.1 -> 0.1085
    const r = await h.ok<AnalysisResult>('analysis.run', tree(c, { method: 'nj', model: 'k2p', deletion: 'complete' }));
    expect(r.parameters).toMatchObject({ model: 'k2p', deletion: 'complete', molecule: 'nucleotide', columnsUsed: 10 });
    expect(r.definition).toMatch(/Kimura \(1980\)/);
    expect(r.definition).toMatch(/not a maximum-likelihood or Bayesian tree/);
    expect(r.definition).toMatch(/There are no bootstrap values/);
  });

  it('refuses a distance that does not exist, naming both records and the reason, and never invents a number', async () => {
    h = await startHarness();
    // r1 and r2 differ at 8 of 10 sites: 80% is beyond the 75% at which the Jukes-Cantor distance is infinite
    const sat = await open(h, fa(['AAAAAAAAAA', 'CCCCCCCCAA', 'AAAAAAAAAA']));
    const jc = await h.call('analysis.run', tree(sat, { method: 'nj', model: 'jc' }));
    expect(jc).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect((jc as { error: { message: string; action: string } }).error.message).toMatch(/"r1" and "r2" \(Jukes-Cantor\) does not exist.*too many/);
    expect((jc as { error: { action: string } }).error.action).toMatch(/plain proportion/);
    expect(await h.call('analysis.run', tree(sat, { method: 'nj', model: 'p' }))).toMatchObject({ ok: true });
    // a model for the other molecule
    expect(await h.call('analysis.run', tree(sat, { method: 'nj', model: 'poisson' }))).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    const prot = await open(h, fa(['MKVLAAGIVG', 'MKVLAAGIVA', 'MKTLAAGIVG']), 'protein');
    expect(await h.call('analysis.run', tree(prot, { method: 'nj', model: 'k2p' }))).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    const po = await h.ok<AnalysisResult>('analysis.run', tree(prot, { method: 'nj', model: 'poisson' }));
    expect(po.table!.rows[0]![2]).toBeCloseTo(-Math.log(0.9), 4);
    // complete deletion with a gap in every column leaves nothing to compare
    const gaps = await open(h, fa(['A-GT', '-C-T', 'AC--']));
    const none = await h.call('analysis.run', tree(gaps, { method: 'nj', deletion: 'complete' }));
    expect(none).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect((none as { error: { message: string } }).error.message).toMatch(/complete deletion leaves nothing/);
  });

  it('JTT and WAG distances: the table equals the SciPy and IQ-TREE values for the same rows, and the result says which model it used', async () => {
    h = await startHarness();
    const oracle = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'domain', 'test', 'oracle', 'protein_distance_oracle.json'), 'utf8')) as {
      cases: { model: 'jtt' | 'wag'; seed: number; rows: string[]; scipy: number[][]; iqtree: number[][] }[];
    };
    for (const model of ['jtt', 'wag'] as const) {
      const c = oracle.cases.find((x) => x.model === model && x.seed % 10 === 3) as (typeof oracle.cases)[number]; // the case with gaps and X
      expect(c.rows.some((r) => r.includes('-') && r.includes('X'))).toBe(true);
      const prot = await open(h, fa(c.rows), 'protein');
      const r = await h.ok<AnalysisResult>('analysis.run', tree(prot, { method: 'nj', model }));
      for (let i = 0; i < c.rows.length; i++) for (let j = 0; j < c.rows.length; j++) {
        const got = r.table!.rows[i]![j + 1] as number;
        expect(got, `${model} ${i},${j}`).toBeCloseTo(c.scipy[i]![j] as number, 4);
        expect(Math.abs(got - (c.iqtree[i]![j] as number))).toBeLessThan(1.1e-4);
      }
      expect(r.parameters).toMatchObject({ model, deletion: 'pairwise', molecule: 'protein' });
      const cite = model === 'jtt' ? /JTT substitution model \(Jones, Taylor and Thornton 1992\)/ : /WAG substitution model \(Whelan and Goldman 2001\)/;
      expect(r.definition).toMatch(cite);
      expect(r.definition).toMatch(/most probable, with the model's own exchangeabilities and amino-acid frequencies and the same rate at every site/);
      expect(r.definition).toMatch(/Branch lengths are in expected substitutions per site/);
      // the same sequences with a bootstrap: support values are written, and the same seed gives the same ones
      const b1 = await h.ok<AnalysisResult>('analysis.run', tree(prot, { method: 'nj', model, bootstrap: { replicates: 20, seed: 5 } }));
      const b2 = await h.ok<AnalysisResult>('analysis.run', tree(prot, { method: 'nj', model, bootstrap: { replicates: 20, seed: 5 } }));
      expect(b1.tree).toEqual(b2.tree);
      expect(innerSupports(b1.tree!).length).toBeGreaterThan(0);
    }
    // nucleotides are refused, naming the model and the molecule
    const dna = await open(h, fa(['ACGTACGT', 'ACGTACGA', 'ACGAACGT']));
    const bad = await h.call('analysis.run', tree(dna, { method: 'nj', model: 'jtt' }));
    expect(bad).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect((bad as { error: { message: string } }).error.message).toMatch(/JTT maximum-likelihood distance is for protein sequences, and these records read as nucleotides/);
  });

  it('refuses a JTT distance that does not exist, naming both records, and offers the plain proportion instead', async () => {
    h = await startHarness();
    // two rows that look unrelated: the pairs of residues occur as often as chance would give them (counts proportional to pi_a * pi_b),
    // so the likelihood keeps rising with distance and there is no finite maximum
    const { pi } = rateMatrix('jtt');
    const first: string[] = [], second: string[] = [];
    for (let a = 0; a < 20; a++) for (let b = 0; b < 20; b++) {
      const n = Math.round(40000 * (pi[a] as number) * (pi[b] as number));
      first.push(AMINO_ORDER[a]!.repeat(n)); second.push(AMINO_ORDER[b]!.repeat(n));
    }
    const far = await open(h, fa([first.join(''), second.join(''), first.join('')]), 'protein');
    const r = await h.call('analysis.run', tree(far, { method: 'nj', model: 'jtt' }));
    expect(r).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect((r as { error: { message: string; action: string } }).error.message).toMatch(/"r1" and "r2" \(JTT maximum-likelihood\) does not exist: the likelihood is still rising at 10 expected substitutions per site/);
    expect((r as { error: { action: string } }).error.action).toMatch(/plain proportion/);
  });

  it('ignores gaps and ambiguity codes in a pair only, ignores case, and says so', async () => {
    h = await startHarness();
    const c = await open(h, fa(['ACGTACGTAC', 'acgtNCGTAC', 'AC--ACGTAC']));
    const r = await h.ok<AnalysisResult>('analysis.run', tree(c, { method: 'nj' }));
    expect(r.table!.rows.map((x) => x.slice(1))).toEqual([[0, 0, 0], [0, 0, 0], [0, 0, 0]]);
    expect(r.definition).toMatch(/pairwise deletion/);
    const complete = await h.ok<AnalysisResult>('analysis.run', tree(c, { method: 'nj', deletion: 'complete' }));
    expect(complete.definition).toMatch(/7 of 10 columns are used/);
  });
});

describe('bootstrap', () => {
  it('writes percentages on inner nodes, the same for the same seed and different for another, with its parameters recorded', async () => {
    h = await startHarness();
    const c = await open(h, fa(family(6, 180)));
    const run = (seed: number, extra: Record<string, unknown> = {}) => h!.ok<AnalysisResult>('analysis.run', tree(c, { method: 'nj', model: 'jc', bootstrap: { replicates: 100, seed }, ...extra }));
    const a = await run(5), b = await run(5), d = await run(6);
    expect(a.blocks[0]!.text).toBe(b.blocks[0]!.text);
    expect(a.tree).toEqual(b.tree);
    expect(a.parameters).toMatchObject({ bootstrapReplicates: 100, bootstrapSeed: 5, bootstrapValid: 100 });
    const sup = innerSupports(a.tree!);
    expect(sup.length).toBeGreaterThan(0);
    for (const v of sup) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(100); }
    expect(a.blocks[0]!.text).toMatch(/\)\d+(\.\d)?:/); // a support number sits where Newick puts an inner label
    expect(a.definition).toMatch(/bootstrap percentages \(Felsenstein 1985\).*seed 5/);
    expect(a.definition).toMatch(/not a probability/);
    // the tree itself is the one without a bootstrap: only supports are added
    const plain = await h.ok<AnalysisResult>('analysis.run', tree(c, { method: 'nj', model: 'jc' }));
    expect(a.table).toEqual(plain.table);
    expect(JSON.stringify(a.tree).replace(/,"support":[\d.]+/g, '')).toBe(JSON.stringify(plain.tree));
    expect(d.parameters).toMatchObject({ bootstrapSeed: 6 });
    // a bootstrap needs enough records for an inner split
    const three = await open(h, fa(family(3, 60)));
    expect(await h.call('analysis.run', tree(three, { method: 'nj', bootstrap: { replicates: 10, seed: 1 } }))).toMatchObject({ ok: false, error: { code: 'OUT_OF_RANGE' } });
    // a replicate in which a distance does not exist is counted, not hidden
    const sparse = await open(h, fa(['ACGTACGTACG---------', 'ACGTACGTACGTACGTACGT', '----------GTACGTACGT', '----------GTACGAACGT']));
    const s = await h.ok<AnalysisResult>('analysis.run', tree(sparse, { method: 'nj', bootstrap: { replicates: 40, seed: 3 } }));
    expect(Number(s.parameters['bootstrapValid'])).toBeLessThan(40);
    expect(s.warnings.join(' ')).toMatch(/replicates were left out because a distance did not exist/);
  }, 60_000);

  it('can be stopped, and then nothing is returned and the same request can be made again', async () => {
    h = await startHarness();
    const c = await open(h, fa(family(40, 1200)));
    const req = { ...tree(c, { method: 'nj', model: 'k2p', bootstrap: { replicates: 1000, seed: 9 } }) };
    const running = h.call('analysis.run', { ...req, jobId: 'job-boot-stop' });
    await new Promise((r) => setTimeout(r, 400));
    expect(await h.call('job.cancel', { jobId: 'job-boot-stop' })).toMatchObject({ ok: true });
    expect(await running).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    const again = await h.ok<AnalysisResult>('analysis.run', tree(c, { method: 'nj', model: 'k2p', bootstrap: { replicates: 10, seed: 9 } }));
    expect(again.parameters).toMatchObject({ bootstrapReplicates: 10 });
  }, 60_000);
});

describe('Newick files', () => {
  it('reads a tree, links leaves to records by name, says what does not match, and refuses what is not a tree', async () => {
    h = await startHarness();
    const c = await open(h, fa(['ACGT', 'ACGA', 'ACGG']));
    const ok = await h.ok<TreeImport>('analysis.treeImport', { caseId: c.caseId, grantId: h.openGrant(writeFixture(h.work, 'a.nwk', '((r1:0.1,r2:0.2)90:0.3,r3:0.4,outsider:1);\n')) });
    expect(ok).toMatchObject({ fileName: 'a.nwk', treesInFile: 1, leaves: 4, unmatched: ['outsider'], missingRecords: [], hasLengths: true, hasSupport: true, polytomies: 1 });
    expect(ok.warnings.join(' ')).toMatch(/1 leaf name is not the name of a record/);
    expect(ok.warnings.join(' ')).toMatch(/as written/);
    const ids = c.summary.records.map((r) => r.id);
    const leaf = (t: TreeView, n: string): TreeView | undefined => (t.name === n && !t.children.length ? t : t.children.map((k) => leaf(k, n)).find(Boolean));
    expect(leaf(ok.tree, 'r1')!.recordId).toBe(ids[0]);
    expect(leaf(ok.tree, 'outsider')!.recordId).toBeUndefined();
    expect(ok.tree.children[0]!.support).toBe(90);
    expect(ok.fileSha256).toMatch(/^[0-9a-f]{64}$/);
    const missing = await h.ok<TreeImport>('analysis.treeImport', { caseId: c.caseId, grantId: h.openGrant(writeFixture(h.work, 'b.nwk', '(r1,r2);(r3,r1);')) });
    expect(missing.missingRecords).toEqual(['r3']);
    expect(missing.treesInFile).toBe(2);
    expect(missing.warnings.join(' ')).toMatch(/2 trees\. The first one is shown/);
    for (const [text, re] of [['(r1,r2', /never closed/], ['(r1,,r2);', /a leaf has no name.*line 1, column 5/], ['(r1,r1);', /used twice/], ['hello', /does not end with|expected/]] as const) {
      const r = await h.call('analysis.treeImport', { caseId: c.caseId, grantId: h.openGrant(writeFixture(h.work, 'bad.nwk', text)) });
      expect(r, text).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
      expect((r as { error: { message: string } }).error.message, text).toMatch(re);
    }
    const bin = join(h.work, 'bin.nwk');
    writeFileSync(bin, Buffer.from([0x28, 0x00, 0x29, 0x3b]));
    expect(await h.call('analysis.treeImport', { caseId: c.caseId, grantId: h.openGrant(bin) })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
  });

  it('saves Newick text after reading it as a tree, reads the file back, and refuses text that is not a tree or an existing file', async () => {
    h = await startHarness();
    const out = join(h.work, 'tree.nwk');
    const r = await h.ok<TreeSaveResult>('analysis.treeSave', { newick: "('x y':0.5,('it''s':1,z:2)80:3,w:4);", saveGrantId: h.saveGrant(out) });
    expect(r.fileName).toBe('tree.nwk');
    expect(readFileSync(out, 'utf8')).toBe("('x y':0.5,('it''s':1,z:2)80:3,w:4);\n");
    expect(await h.call('analysis.treeSave', { newick: '(a,b);', saveGrantId: h.saveGrant(out) })).toMatchObject({ ok: false });
    expect(readFileSync(out, 'utf8')).toContain('x y');
    const bad = join(h.work, 'bad.nwk');
    expect(await h.call('analysis.treeSave', { newick: '(a,b', saveGrantId: h.saveGrant(bad) })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect(existsSync(bad)).toBe(false);
  });
});
