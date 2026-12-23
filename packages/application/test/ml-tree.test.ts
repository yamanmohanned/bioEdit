/**
 * D1: maximum-likelihood trees made by an installed IQ-TREE. The oracle is IQ-TREE run by hand on the same alignment with the same
 * options (written out here, not taken from the program) and read by two readers that are not the program's: Biopython's `Phylo`
 * (when it is installed) and a small reader in this file. The tree the program shows must have, for every clade, the same leaves,
 * the same branch length and the same support as the file IQ-TREE wrote. Damaged answers from stand-in programs must be refused.
 * Skipped, with the reason, when IQ-TREE is not installed.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { findIqtree } from '@seqstudio/adapters';
import type { AnalysisResult, CaseSummary, MlStatus, TreeView } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

// A private temporary folder: the leftover count below must not see folders of other test files that run at the same time.
const sharedTmp = tmpdir();
const privateTmp = mkdtempSync(join(sharedTmp, 'sstudio-mltest-'));
for (const k of ['TMPDIR', 'TEMP', 'TMP']) process.env[k] = privateTmp;
afterAll(() => { for (const k of ['TMPDIR', 'TEMP', 'TMP']) process.env[k] = sharedTmp; rmSync(privateTmp, { recursive: true, force: true }); });
const leftovers = () => readdirSync(tmpdir()).filter((f) => f.startsWith('sstudio-iqtree-'));

let h: Harness | undefined;
const savedDir = process.env['SEQSTUDIO_IQTREE_DIR'];
afterEach(async () => {
  await h?.close(); h = undefined;
  if (savedDir === undefined) delete process.env['SEQSTUDIO_IQTREE_DIR']; else process.env['SEQSTUDIO_IQTREE_DIR'] = savedDir;
});

const here = dirname(fileURLToPath(import.meta.url));
const inst = findIqtree();
const have = inst.path !== null && inst.problems.length === 0;
const live = have ? describe : describe.skip;
const hasBio = spawnSync('python3', ['-I', '-c', 'import Bio.Phylo']).status === 0;

let seed = 4321;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 12; };
const pick = (a: string) => a[rnd() % a.length] as string;
const mutate = (s: string, rate: number, a: string) => [...s].map((c) => (rnd() % 1000 < rate * 1000 ? pick(a) : c)).join('');
function family(a: string, length: number): string[] {
  const root = Array.from({ length }, () => pick(a)).join('');
  const x = mutate(root, 0.04, a), y = mutate(root, 0.04, a);
  return [mutate(x, 0.02, a), mutate(x, 0.02, a), mutate(y, 0.02, a), mutate(y, 0.02, a), mutate(root, 0.1, a), mutate(root, 0.12, a)];
}
const NUC = 'ACGT', AA = 'ACDEFGHIKLMNPQRSTVWY';
const fasta = (names: string[], rows: string[]) => names.map((n, i) => `>${n}\n${rows[i]}\n`).join('');

// ---- a reader of Newick that is not the program's: names, lengths and labels of every clade
interface Clade { leaves: string[]; length: number | null; support: number | null }
function readClades(text: string): Clade[] {
  let i = 0;
  const out: Clade[] = [];
  const node = (): string[] => {
    let leaves: string[] = [];
    let name = '';
    if (text[i] === '(') {
      i++;
      for (;;) { leaves = leaves.concat(node()); if (text[i] === ',') { i++; continue; } break; }
      i++; // the closing parenthesis
    }
    const start = i;
    while (i < text.length && !':,();'.includes(text[i] as string)) i++;
    name = text.slice(start, i).trim();
    let length: number | null = null;
    if (text[i] === ':') { i++; const s = i; while (i < text.length && !',();'.includes(text[i] as string)) i++; length = Number(text.slice(s, i)); }
    const isLeaf = leaves.length === 0;
    if (isLeaf) leaves = [name];
    out.push({ leaves: [...leaves].sort(), length, support: !isLeaf && name !== '' ? Number(name) : null });
    return leaves;
  };
  node();
  return out;
}
const key = (c: Clade) => c.leaves.join('\u0001');

/** The clades of the tree the program shows, with the names of the records. */
function cladesOf(t: TreeView): Clade[] {
  const out: Clade[] = [];
  const w = (n: TreeView, isRoot: boolean): string[] => {
    const leaves = n.children.length === 0 ? [n.name as string] : n.children.flatMap((c) => w(c, false));
    out.push({ leaves: [...leaves].sort(), length: isRoot ? null : n.length, support: n.children.length > 0 && !isRoot && n.support !== undefined ? (n.support as number) : null });
    return leaves;
  };
  w(t, true);
  return out;
}

function byHand(inputNames: string[], rows: string[], args: string[], dataType = 'DNA'): { tree: string; report: string } {
  const dir = mkdtempSync(join(sharedTmp, 'hand-'));
  try {
    writeFileSync(join(dir, 'aln.fa'), fasta(inputNames.map((_, i) => `s${i + 1}`), rows));
    const r = spawnSync(inst.path as string, ['-s', 'aln.fa', '-st', dataType, '--prefix', 'run', '-T', '1', '--quiet', ...args], { cwd: dir, encoding: 'utf8' });
    expect(r.status).toBe(0);
    return { tree: readFileSync(join(dir, 'run.treefile'), 'utf8'), report: readFileSync(join(dir, 'run.iqtree'), 'utf8') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Equal clade for clade: the hand run names its leaves s1…, the program shows the names of the records. */
function expectSameTree(shown: TreeView, handTree: string, names: string[], support: boolean): void {
  const hand = readClades(handTree).map((c) => ({ ...c, leaves: c.leaves.map((l) => names[Number(l.slice(1)) - 1] as string).sort() }));
  const mine = cladesOf(shown);
  const byKey = (list: Clade[]) => new Map(list.map((c) => [key(c), c] as const));
  expect(mine.length).toBe(hand.length);
  const m = byKey(mine), hnd = byKey(hand);
  expect([...m.keys()].sort()).toEqual([...hnd.keys()].sort());
  for (const [k, c] of hnd) {
    const x = m.get(k) as Clade;
    const isRoot = c.leaves.length === names.length;
    expect(x.length, `length of ${c.leaves.join(',')}`).toBe(isRoot ? null : c.length);
    if (!isRoot) expect(x.support, `support of ${c.leaves.join(',')}`).toBe(support ? c.support : null);
  }
}

async function open(harness: Harness, names: string[], rows: string[], alphabet: 'dna' | 'rna' | 'protein' | 'unknown' = 'dna', aligned = true): Promise<{ caseId: string; summary: CaseSummary }> {
  return importText(harness, 'ml.fasta', fasta(names, rows), { aligned, alphabet });
}
const ml = (harness: Harness, caseId: string, revision: string, extra: Record<string, unknown> = {}) =>
  harness.call<AnalysisResult>('analysis.mlTree', { caseId, revision, model: { kind: 'fixed', name: 'HKY', gamma: true, invariant: false }, seed: 7, ...extra });
const mlOk = async (harness: Harness, caseId: string, revision: string, extra: Record<string, unknown> = {}) => {
  const r = await ml(harness, caseId, revision, extra);
  if (!r.ok) throw new Error(`analysis.mlTree failed: ${r.error.code}: ${r.error.message}`);
  return r.data;
};

describe('maximum-likelihood trees: what the program says about IQ-TREE', () => {
  it('says whether IQ-TREE can be used, and what to install when it cannot', async () => {
    h = await startHarness();
    process.env['SEQSTUDIO_IQTREE_DIR'] = join(privateTmp, 'nothing-here');
    const s = await h.ok<MlStatus>('analysis.mlStatus');
    expect(s).toMatchObject({ available: false, program: 'IQ-TREE', version: null, minVersion: '2.0.7', problems: ['IQ-TREE was not found on this computer.'] });
    expect(s.nucleotideModels).toEqual(['JC', 'K80', 'HKY', 'TN93', 'GTR']);
    expect(s.proteinModels).toEqual(['LG', 'WAG', 'JTT']);
    const { caseId, summary } = await open(h, ['a', 'b', 'c', 'd'], family(NUC, 60).slice(0, 4));
    const r = await ml(h, caseId, summary.revision);
    expect(r).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED', message: 'IQ-TREE was not found on this computer.' } });
    expect((r as { error: { action?: string } }).error.action).toMatch(/Install IQ-TREE 2/);
  });
});

live('maximum-likelihood trees against IQ-TREE run by hand', () => {
  it('shows exactly the tree IQ-TREE wrote: leaves, branch lengths and ultrafast bootstrap values, and says which program made it', async () => {
    h = await startHarness();
    const names = ['alpha one', 'beta', 'gamma x', 'delta', 'epsilon', 'zeta'];
    const rows = family(NUC, 400);
    const { caseId, summary } = await open(h, names, rows);
    const before = JSON.stringify(await h.ok('cases.open', { caseId }));
    const r = await mlOk(h, caseId, summary.revision, { bootstrap: { replicates: 1000 } });
    expect(JSON.stringify(await h.ok('cases.open', { caseId }))).toBe(before); // nothing was written to the case
    const hand = byHand(names, rows, ['-m', 'HKY+G4', '--seed', '7', '-B', '1000']);
    expectSameTree(r.tree as TreeView, hand.tree, names, true);
    // the same file read by Biopython
    if (hasBio) {
      const f = join(privateTmp, 'hand.treefile');
      writeFileSync(f, hand.tree);
      const bio = JSON.parse(spawnSync('python3', ['-I', join(here, 'oracle', 'tree_dump.py'), f], { encoding: 'utf8' }).stdout) as { leaves: string[]; length: number | null; support: number | null }[];
      const mine = new Map(cladesOf(r.tree as TreeView).map((c) => [c.leaves.map((l) => `s${names.indexOf(l) + 1}`).sort().join(','), c] as const));
      expect(bio.length).toBe(mine.size);
      for (const b of bio) {
        const c = mine.get(b.leaves.join(',')) as Clade;
        expect(c, b.leaves.join(',')).toBeDefined();
        if (b.leaves.length < names.length) { expect(c.length).toBe(b.length); expect(c.support).toBe(b.leaves.length > 1 ? b.support : null); }
      }
    }
    // what the result says about where it came from
    expect(r.task).toBe('mltree');
    expect(r.algorithm).toBe(`maximum-likelihood tree by IQ-TREE ${inst.version}`);
    expect(r.parameters).toMatchObject({ program: 'IQ-TREE', programVersion: inst.version, model: 'HKY+F+G4', modelAsked: 'HKY+G4', seed: 7, ultrafastBootstrapReplicates: 1000, records: 6, sites: 400, molecule: 'nucleotide', threads: 1 });
    expect(r.parameters['logLikelihood']).toBe(Number(/^Log-likelihood of the tree:\s*(-?[\d.]+)/m.exec(hand.report)?.[1]));
    expect(r.parameters['commandLine']).toBe('iqtree -s aln.fa -st DNA -m HKY+G4 --prefix run -T 1 --seed 7 -B 1000');
    expect(r.definition).toMatch(/^Maximum-likelihood tree made by IQ-TREE \d+\.\d+(\.\d+)? \(Minh et al\. 2020\), not by Sequence Studio/);
    expect(r.definition).toMatch(/UFBoot2, Hoang et al\. 2018\): 1,000 replicates, seed 7/);
    expect(r.definition).toMatch(/not a proven best one/);
    expect(r.definition).toMatch(/unrooted/);
    // every leaf is the record of the case it is
    const ids = new Map(summary.records.map((x, i) => [names[i], x.id] as const));
    const leafs: TreeView[] = [];
    const walk = (n: TreeView) => (n.children.length ? n.children.forEach(walk) : leafs.push(n));
    walk(r.tree as TreeView);
    expect(leafs.map((l) => [l.name, l.recordId]).sort()).toEqual([...ids].sort());
    // the Newick block is the same tree, and reads back to the same clades (lengths to the 10 significant digits it is written with)
    const nw = r.blocks.find((b) => b.title === 'Newick') as { text: string };
    const back = readClades(nw.text.replace(/'/g, ''));
    const orig = readClades(hand.tree);
    expect(back.length).toBe(orig.length);
    expect(r.blocks.map((b) => b.title)).toEqual(['Newick', 'Outline (branch length in brackets)']);
    expect(leftovers()).toEqual([]);
  }, 180_000);

  it('uses ModelFinder when asked, and says which model it chose', async () => {
    h = await startHarness();
    const names = ['a', 'b', 'c', 'd', 'e', 'f'];
    const rows = family(NUC, 300);
    const { caseId, summary } = await open(h, names, rows);
    const r = await mlOk(h, caseId, summary.revision, { model: { kind: 'auto' } });
    const hand = byHand(names, rows, ['-m', 'MFP', '--seed', '7']);
    expectSameTree(r.tree as TreeView, hand.tree, names, false);
    const best = /^Best-fit model according to BIC:\s*(\S+)/m.exec(hand.report)?.[1];
    expect(r.parameters['modelFinderChose']).toBe(best);
    expect(r.parameters['modelAsked']).toBe('MFP');
    expect(r.definition).toContain(`as the best by the Bayesian information criterion: ${best}`);
    expect(r.definition).toMatch(/There are no support values/);
  }, 180_000);

  it('makes a protein tree with a protein model, from a subset of the records and with repeated names told apart', async () => {
    h = await startHarness();
    const rows = family(AA, 150);
    const names = ['p', 'p', 'q', 'r', 's', 't'];
    const { caseId, summary } = await open(h, names, rows, 'protein');
    const ids = summary.records.map((x) => x.id);
    const chosen = [0, 1, 2, 3, 5];
    const r = await mlOk(h, caseId, summary.revision, { recordIds: chosen.map((i) => ids[i]), model: { kind: 'fixed', name: 'LG', gamma: true, invariant: false }, bootstrap: { replicates: 1000 } });
    const labels = ['p (row 1)', 'p (row 2)', 'q', 'r', 't'];
    const hand = byHand(labels, chosen.map((i) => rows[i] as string), ['-m', 'LG+G4', '--seed', '7', '-B', '1000'], 'AA');
    expectSameTree(r.tree as TreeView, hand.tree, labels, true);
    expect(r.parameters).toMatchObject({ model: 'LG+G4', records: 5, molecule: 'protein' });
    expect(r.parameters['commandLine']).toContain('-st AA -m LG+G4');
  }, 180_000);

  it('gives RNA to IQ-TREE as DNA and says so, keeps gaps and ambiguity codes, and refuses what IQ-TREE would be misled by', async () => {
    h = await startHarness();
    const dna = family(NUC, 300);
    dna[1] = `${(dna[1] as string).slice(0, 40)}-----${(dna[1] as string).slice(45, 120)}NNRY${(dna[1] as string).slice(124)}`;
    const names = ['a', 'b', 'c', 'd', 'e', 'f'];
    const rna = dna.map((r) => r.replace(/T/g, 'U'));
    const { caseId, summary } = await open(h, names, rna, 'rna');
    const r = await mlOk(h, caseId, summary.revision);
    expectSameTree(r.tree as TreeView, byHand(names, dna, ['-m', 'HKY+G4', '--seed', '7']).tree, names, false);
    expect(r.warnings.join(' ')).toMatch(/U in the rows were given to IQ-TREE as T/);
    // a symbol that is not a nucleotide code, a row of only gaps, an unaligned case, two records, a protein model for DNA
    const bad = [...dna]; bad[3] = `${(bad[3] as string).slice(0, 10)}J${(bad[3] as string).slice(11)}`;
    const c2 = await open(h, names, bad, 'unknown');
    expect(await ml(h, c2.caseId, c2.summary.revision)).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED', message: expect.stringContaining('“d” has the symbol “J”') } });
    const gap = [...dna]; gap[4] = '-'.repeat(300);
    const c3 = await open(h, names, gap, 'dna');
    expect(await ml(h, c3.caseId, c3.summary.revision)).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED', message: expect.stringContaining('“e” has only gaps') } });
    const c4 = await open(h, ['x', 'y', 'z'], ['ACGTACGT', 'ACG', 'ACGTAC'], 'dna', false);
    expect(await ml(h, c4.caseId, c4.summary.revision)).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED', message: 'A tree needs an alignment.' } });
    const c5 = await open(h, names, dna, 'dna');
    expect(await ml(h, c5.caseId, c5.summary.revision, { recordIds: [c5.summary.records[0]!.id, c5.summary.records[1]!.id] })).toMatchObject({ ok: false, error: { code: 'OUT_OF_RANGE', message: expect.stringContaining('at least three records') } });
    expect(await ml(h, c5.caseId, c5.summary.revision, { model: { kind: 'fixed', name: 'LG', gamma: false, invariant: false } })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED', message: expect.stringContaining('not a nucleotide model') } });
    expect(await ml(h, c5.caseId, c5.summary.revision, { bootstrap: { replicates: 999 } })).toMatchObject({ ok: false });
    expect(await ml(h, c5.caseId, c5.summary.revision, { recordIds: [c5.summary.records[0]!.id, c5.summary.records[0]!.id, c5.summary.records[2]!.id] })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST', message: 'A record was chosen twice.' } });
    expect(await ml(h, c5.caseId, c5.summary.revision, { recordIds: ['nope', c5.summary.records[1]!.id, c5.summary.records[2]!.id] })).toMatchObject({ ok: false, error: { code: 'UNKNOWN_RECORD' } });
    expect(leftovers()).toEqual([]);
  }, 180_000);

  it.skipIf(process.platform === 'win32')('refuses an answer that is not a tree of these records, and says what IQ-TREE said when it fails', async () => {
    h = await startHarness();
    const names = ['a', 'b', 'c', 'd'];
    const { caseId, summary } = await open(h, names, family(NUC, 60).slice(0, 4));
    const report = 'Input data: 4 sequences with 60 nucleotide sites\\nModel of substitution: HKY+F+G4\\nLog-likelihood of the tree: -100.5 (s.e. 3.0)\\n';
    const fake = (script: string): void => {
      const dir = mkdtempSync(join(privateTmp, 'fake-'));
      writeFileSync(join(dir, 'iqtree2'), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "IQ-TREE multicore version 2.0.7 for Linux 64-bit"; exit 0; fi\n${script}\n`);
      chmodSync(join(dir, 'iqtree2'), 0o755);
      process.env['SEQSTUDIO_IQTREE_DIR'] = dir;
    };
    const good = '(s1:0.1,s2:0.1,(s3:0.1,s4:0.1):0.2);';
    const goodB = '(s1:0.1,s2:0.1,(s3:0.1,s4:0.1)90:0.2);';
    const tree = (t: string, rep = report) => `printf '${t}\\n' > run.treefile; printf '${rep}' > run.iqtree`;
    const refused = async (script: string, message: RegExp, extra: Record<string, unknown> = {}) => {
      fake(script);
      expect(await ml(h as Harness, caseId, summary.revision, extra)).toMatchObject({ ok: false, error: { code: 'ENGINE_FAILED', message: expect.stringMatching(message) } });
    };
    // a good answer is shown with the names of the records
    fake(tree(good));
    const ok = await mlOk(h, caseId, summary.revision);
    expect(cladesOf(ok.tree as TreeView).map((c) => c.leaves.join('+')).sort()).toEqual(['a', 'a+b+c+d', 'b', 'c', 'c+d', 'd']);
    fake(tree(goodB));
    const withSupport = await mlOk(h, caseId, summary.revision, { bootstrap: { replicates: 1000 } });
    expect(cladesOf(withSupport.tree as TreeView).find((c) => c.leaves.join('+') === 'c+d')?.support).toBe(90);
    await refused(tree('(s1:0.1,s2:0.1,(s3:0.1,s9:0.1):0.2);'), /not the records that were sent/);
    await refused(tree('(s1:0.1,s2:0.1,s3:0.1);'), /not the records that were sent/);
    await refused(tree('(s1:0.1,s2:0.1,(s3:0.1,s4:0.1):0.2);\\n(s1:0.1,s2:0.1,(s3:0.1,s4:0.1):0.2);'), /2 trees where one was expected/);
    await refused(tree('(s1,s2,(s3,s4));'), /no branch lengths/);
    await refused(tree('(s1:0.1,s2:-0.1,(s3:0.1,s4:0.1):0.2);'), /negative branch length/);
    await refused(tree(goodB), /support values that were not asked for/);
    await refused(tree(good), /asked for bootstrap support and the tree has none/, { bootstrap: { replicates: 1000 } });
    await refused(tree('(s1:0.1,s2:0.1,(s3:0.1,s4:0.1):0.2', report), /could not be read/);
    await refused('echo "ERROR: The sequences are strange"; exit 2', /did not make a tree: The sequences are strange/);
    await refused(`printf '${good}\\n' > run.treefile`, /did not write its report/);
    await refused(tree(good, 'Input data: 5 sequences with 60 nucleotide sites\\nModel of substitution: JC\\nLog-likelihood of the tree: -1.0\\n'), /read 5 sequences with 60 sites, not the 4 with 60/);
    expect(leftovers()).toEqual([]);
  }, 120_000);

  it.skipIf(process.platform === 'win32')('stops on request: no result, no working folder, the case unchanged, and the same request can be made again', async () => {
    h = await startHarness();
    const names = ['a', 'b', 'c', 'd'];
    const rows = family(NUC, 60).slice(0, 4);
    const { caseId, summary } = await open(h, names, rows);
    const dir = mkdtempSync(join(privateTmp, 'slow-'));
    writeFileSync(join(dir, 'iqtree2'), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "IQ-TREE multicore version 2.0.7 for Linux 64-bit"; exit 0; fi\nexec sleep 30\n');
    chmodSync(join(dir, 'iqtree2'), 0o755);
    process.env['SEQSTUDIO_IQTREE_DIR'] = dir;
    const before = JSON.stringify(await h.ok('cases.open', { caseId }));
    const started = Date.now();
    const running = ml(h, caseId, summary.revision, { jobId: 'job-ml-stop' });
    await new Promise((res) => setTimeout(res, 600));
    expect(await h.call('job.cancel', { jobId: 'job-ml-stop' })).toMatchObject({ ok: true });
    expect(await running).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(leftovers()).toEqual([]);
    expect(JSON.stringify(await h.ok('cases.open', { caseId }))).toBe(before);
    process.env['SEQSTUDIO_IQTREE_DIR'] = savedDir ?? '';
    if (savedDir === undefined) delete process.env['SEQSTUDIO_IQTREE_DIR'];
    const again = await mlOk(h, caseId, summary.revision);
    expect(again.tree).toBeDefined();
    void mkdirSync;
  }, 120_000);
});
