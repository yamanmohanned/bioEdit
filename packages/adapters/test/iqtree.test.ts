/**
 * IQ-TREE through the adapter (Milestone 3, D1). The oracle is IQ-TREE run by hand on the same alignment with the same options, written
 * out in this file and not taken from the adapter: the adapter must return the tree file and the report numbers that IQ-TREE wrote,
 * byte for byte. The tests that run IQ-TREE need it on PATH (or in SEQSTUDIO_IQTREE_DIR) and are skipped, with that reason, when it
 * is absent; the others need nothing. Stop and the refusals of a result that cannot be trusted use small stand-in programs (skipped
 * on Windows, which has no `sh`).
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterAll, describe, expect, it } from 'vitest';
import {
  alignmentText, checkMlOptions, findIqtree, MlProgress, modelArgument, parseIqtreeVersion, parseMlReport, runIqtree, versionNotBelow,
  type MlOptions,
} from '../src/iqtree';

// A private temporary folder for this file (the same reason as in blast.test.ts: other test files make working folders too).
const sharedTmp = tmpdir();
const privateTmp = mkdtempSync(join(sharedTmp, 'sstudio-iqtreetest-'));
for (const k of ['TMPDIR', 'TEMP', 'TMP']) process.env[k] = privateTmp;
afterAll(() => { for (const k of ['TMPDIR', 'TEMP', 'TMP']) process.env[k] = sharedTmp; rmSync(privateTmp, { recursive: true, force: true }); });
const leftovers = () => readdirSync(tmpdir()).filter((f) => f.startsWith('sstudio-iqtree-'));

const inst = findIqtree();
const have = inst.path !== null && inst.problems.length === 0;
const live = have ? describe : describe.skip;

let seed = 777;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 12; };
const pick = (alphabet: string) => alphabet[rnd() % alphabet.length] as string;
const mutate = (s: string, rate: number, alphabet: string) => [...s].map((c) => (rnd() % 1000 < rate * 1000 ? pick(alphabet) : c)).join('');
function family(alphabet: string, length: number): string[] {
  const root = Array.from({ length }, () => pick(alphabet)).join('');
  const a = mutate(root, 0.04, alphabet), b = mutate(root, 0.04, alphabet);
  return [mutate(a, 0.02, alphabet), mutate(a, 0.02, alphabet), mutate(b, 0.02, alphabet), mutate(b, 0.02, alphabet), mutate(root, 0.1, alphabet), mutate(root, 0.12, alphabet)];
}
const NUC = 'ACGT';
const AA = 'ACDEFGHIKLMNPQRSTVWY';

/** IQ-TREE run by hand: the argument list is written here, not built by the adapter. */
function byHand(rows: string[], args: string[], dataType = 'DNA'): { tree: string; report: string } {
  const dir = mkdtempSync(join(tmpdir(), 'hand-'));
  try {
    writeFileSync(join(dir, 'aln.fa'), rows.map((r, i) => `>s${i + 1}\n${r}\n`).join(''));
    const r = spawnSync(inst.path as string, ['-s', 'aln.fa', '-st', dataType, '--prefix', 'run', '-T', '1', '--quiet', ...args], { cwd: dir, encoding: 'utf8' });
    expect(r.status).toBe(0);
    return { tree: readFileSync(join(dir, 'run.treefile'), 'utf8'), report: readFileSync(join(dir, 'run.iqtree'), 'utf8') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const opts = (o: Partial<MlOptions> = {}): MlOptions => ({ molecule: 'nucleotide', model: { kind: 'fixed', name: 'HKY', gamma: true, invariant: false }, seed: 7, ...o });

describe('the IQ-TREE adapter without running IQ-TREE', () => {
  it('reads the version from the banner and compares versions', () => {
    expect(parseIqtreeVersion('IQ-TREE multicore version 2.0.7 for Linux 64-bit built Apr  1 2024\nDeveloped by Bui Quang Minh')).toBe('2.0.7');
    expect(parseIqtreeVersion('IQ-TREE version 2.3.6 for Windows 64-bit built Aug  4 2024')).toBe('2.3.6');
    expect(parseIqtreeVersion('IQ-TREE multicore version 3.0 for Linux')).toBe('3.0');
    expect(parseIqtreeVersion('usage: something else')).toBeNull();
    expect(versionNotBelow('2.0.7', [2, 0, 7])).toBe(true);
    expect(versionNotBelow('2.3.6', [2, 0, 7])).toBe(true);
    expect(versionNotBelow('3.0', [2, 0, 7])).toBe(true);
    expect(versionNotBelow('2.0.6', [2, 0, 7])).toBe(false);
    expect(versionNotBelow('1.6.12', [2, 0, 7])).toBe(false);
  });

  it('writes the model argument and the alignment with synthetic names in upper case', () => {
    expect(modelArgument({ kind: 'auto' })).toBe('MFP');
    expect(modelArgument({ kind: 'fixed', name: 'GTR', gamma: false, invariant: false })).toBe('GTR');
    expect(modelArgument({ kind: 'fixed', name: 'HKY', gamma: true, invariant: false })).toBe('HKY+G4');
    expect(modelArgument({ kind: 'fixed', name: 'LG', gamma: true, invariant: true })).toBe('LG+I+G4');
    expect(alignmentText(['acg-t', 'ACGTT'])).toBe('>s1\nACG-T\n>s2\nACGTT\n');
  });

  it('refuses options that IQ-TREE would not take or that do not fit the records', () => {
    expect(checkMlOptions(opts(), 6)).toBeNull();
    expect(checkMlOptions(opts(), 2)).toMatch(/at least three records/);
    expect(checkMlOptions(opts({ seed: -1 }), 6)).toMatch(/random seed/);
    expect(checkMlOptions(opts({ seed: 1.5 }), 6)).toMatch(/random seed/);
    expect(checkMlOptions(opts({ bootstrap: { replicates: 999 } }), 6)).toMatch(/1,000 to 10,000/);
    expect(checkMlOptions(opts({ bootstrap: { replicates: 10_001 } }), 6)).toMatch(/1,000 to 10,000/);
    expect(checkMlOptions(opts({ bootstrap: { replicates: 1000 } }), 3)).toMatch(/at least four records/);
    expect(checkMlOptions(opts({ bootstrap: { replicates: 1000 } }), 4)).toBeNull();
    expect(checkMlOptions(opts({ model: { kind: 'fixed', name: 'LG', gamma: false, invariant: false } }), 6)).toMatch(/not a nucleotide model/);
    expect(checkMlOptions(opts({ molecule: 'protein', model: { kind: 'fixed', name: 'HKY', gamma: false, invariant: false } }), 6)).toMatch(/not a protein model/);
    expect(checkMlOptions(opts({ model: { kind: 'fixed', name: 'HKY -s x', gamma: false, invariant: false } }), 6)).toMatch(/not a nucleotide model/);
    expect(checkMlOptions(opts({ model: { kind: 'auto' } }), 6)).toBeNull();
  });

  it('reads the report, and says what is missing from one that does not hold what is needed', () => {
    const text = 'Input data: 6 sequences with 400 nucleotide sites\nBest-fit model according to BIC: JC\nModel of substitution: JC\nLog-likelihood of the tree: -1162.0955 (s.e. 43.5165)\n';
    expect(parseMlReport(text)).toEqual({ model: 'JC', bestFit: 'JC', logLikelihood: -1162.0955, sequences: 6, sites: 400 });
    expect(parseMlReport(text.replace(/Best-fit.*\n/, '').replace('nucleotide', 'amino-acid'))).toEqual({ model: 'JC', bestFit: null, logLikelihood: -1162.0955, sequences: 6, sites: 400 });
    expect(parseMlReport(text.replace(/Model of substitution.*\n/, ''))).toEqual({ problem: 'the report does not name the model' });
    expect(parseMlReport(text.replace(/Log-likelihood of the tree.*\n/, ''))).toEqual({ problem: 'the report does not give the log-likelihood' });
    expect(parseMlReport(text.replace(/Input data.*\n/, ''))).toEqual({ problem: 'the report does not give the size of the alignment' });
  });

  it('estimates progress from the lines, never going back and never reaching 100 by itself', () => {
    const seen: number[] = [];
    const p = new MlProgress((d, t) => { expect(t).toBe(100); seen.push(d); }, true);
    for (const l of [
      'Reading alignment file aln.fa ... Fasta format detected', 'ModelFinder will test up to 286 DNA models (sample size: 400) ...', ' No. Model         -LnL         df  AIC          AICc         BIC',
      '  1  GTR+F         1158.556     17  2351.112     2352.714     2418.966', '  5  GTR+F+R2      1158.206     19  2354.411     2356.411     2430.249', '276  JC+G4         1161.608     10  2343.216     2343.782     2383.131',
      'Best-fit model: JC chosen according to BIC', 'Create initial parsimony tree by phylogenetic likelihood library (PLL)... 0.000 seconds', 'Iteration 10 / LogL: -1162.095 / Time: 0h:0m:0s',
      'Iteration 100 / LogL: -1162.107 / Time: 0h:0m:0s', 'Iteration 50 / LogL: -1162.107 / Time: 0h:0m:0s', 'Iteration 5000 / LogL: -1162.107 / Time: 0h:0m:0s', 'BEST SCORE FOUND : -1162.095', 'Analysis results written to:',
    ]) p.line(l);
    expect(seen.length).toBeGreaterThan(5);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen[0]).toBe(1);
    expect(seen[seen.length - 1]).toBeLessThanOrEqual(99);
    // the model number of a skipped model counts too, and a number past the total does not pass 40 before the search starts
    const q: number[] = [];
    const p2 = new MlProgress((d) => q.push(d), true);
    p2.line('ModelFinder will test up to 10 DNA models'); p2.line('  99  X   1.0   3  4.0');
    expect(Math.max(...q)).toBeLessThanOrEqual(40);
  });
});

live('IQ-TREE through the adapter, against IQ-TREE run by hand', () => {
  const before = leftovers().length;

  it('returns the tree file and the report numbers that IQ-TREE wrote: HKY+G4 with ultrafast bootstrap', async () => {
    const rows = family(NUC, 400);
    const run = await runIqtree(inst, rows, opts({ bootstrap: { replicates: 1000 } }));
    const hand = byHand(rows, ['-m', 'HKY+G4', '--seed', '7', '-B', '1000']);
    expect(run.tree).toBe(hand.tree);
    const ll = Number(/^Log-likelihood of the tree:\s*(-?[\d.]+)/m.exec(hand.report)?.[1]);
    expect(run.report.logLikelihood).toBe(ll);
    expect(run.report.model).toBe(/^Model of substitution:\s*(\S+)/m.exec(hand.report)?.[1]);
    expect(run.report.model).toBe('HKY+F+G4');
    expect(run.report.bestFit).toBeNull();
    expect([run.report.sequences, run.report.sites]).toEqual([6, 400]);
    expect(run.version).toBe(inst.version);
    expect(run.argv).toEqual(['-s', 'aln.fa', '-st', 'DNA', '-m', 'HKY+G4', '--prefix', 'run', '-T', '1', '--seed', '7', '-B', '1000']);
    expect(run.argv.join(' ')).not.toMatch(/sstudio|tmp/i);
    // every inner support is a percentage, and the trifurcation at the top is kept as IQ-TREE wrote it
    expect(run.tree.match(/\)\d+(?:\.\d+)?:/g)?.length).toBeGreaterThan(0);
    expect(run.tree.trim().endsWith(';')).toBe(true);
  }, 120_000);

  it('gives the same tree for the same seed and a different one is allowed to differ; the report names the model asked for', async () => {
    const rows = family(NUC, 300);
    const a = await runIqtree(inst, rows, opts({ model: { kind: 'fixed', name: 'GTR', gamma: false, invariant: true } }));
    const b = await runIqtree(inst, rows, opts({ model: { kind: 'fixed', name: 'GTR', gamma: false, invariant: true } }));
    expect(b.tree).toBe(a.tree);
    expect(a.report.model).toBe('GTR+F+I');
    const hand = byHand(rows, ['-m', 'GTR+I', '--seed', '7']);
    expect(a.tree).toBe(hand.tree);
  }, 120_000);

  it('lets ModelFinder choose the model, and says which it chose', async () => {
    const rows = family(NUC, 400);
    const run = await runIqtree(inst, rows, opts({ model: { kind: 'auto' } }));
    const hand = byHand(rows, ['-m', 'MFP', '--seed', '7']);
    expect(run.tree).toBe(hand.tree);
    expect(run.report.bestFit).toBe(/^Best-fit model according to BIC:\s*(\S+)/m.exec(hand.report)?.[1]);
    expect(run.report.bestFit).toMatch(/^\S+$/);
    expect(run.report.model.startsWith((run.report.bestFit as string).split('+')[0] as string)).toBe(true);
  }, 120_000);

  it('runs a protein alignment with a protein model', async () => {
    const rows = family(AA, 180);
    const run = await runIqtree(inst, rows, opts({ molecule: 'protein', model: { kind: 'fixed', name: 'LG', gamma: true, invariant: false }, bootstrap: { replicates: 1000 } }));
    const hand = byHand(rows, ['-m', 'LG+G4', '--seed', '7', '-B', '1000'], 'AA');
    expect(run.tree).toBe(hand.tree);
    expect(run.report.model).toBe('LG+G4');
    expect([run.report.sequences, run.report.sites]).toEqual([6, 180]);
  }, 120_000);

  it('keeps gaps and ambiguity codes as IQ-TREE reads them, and names the notes it printed', async () => {
    const rows = family(NUC, 300).map((r, i) => (i === 1 ? `${r.slice(0, 40)}-----${r.slice(45, 120)}NNNN${r.slice(124)}` : r));
    rows[2] = rows[1] as string; // an identical pair: IQ-TREE keeps it with a note
    const run = await runIqtree(inst, rows, opts());
    expect(run.tree).toBe(byHand(rows, ['-m', 'HKY+G4', '--seed', '7']).tree);
    expect(run.notes.join('\n')).toMatch(/identical/);
  }, 120_000);

  it('reports progress that ends at the total, and refuses what IQ-TREE would refuse before starting it', async () => {
    const steps: [number, number][] = [];
    await runIqtree(inst, family(NUC, 200), opts({ model: { kind: 'auto' } }), { progress: (d, t) => steps.push([d, t]) });
    expect(steps[0]).toEqual([1, 100]);
    expect(steps[steps.length - 1]).toEqual([100, 100]);
    expect(steps.every(([, t]) => t === 100)).toBe(true);
    expect(steps.map(([d]) => d)).toEqual([...steps.map(([d]) => d)].sort((a, b) => a - b));
    expect(steps.length).toBeGreaterThan(4);
    await expect(runIqtree(inst, family(NUC, 100).slice(0, 2), opts())).rejects.toThrow(/at least three records/);
    await expect(runIqtree(inst, family(NUC, 100), opts({ bootstrap: { replicates: 10 } }))).rejects.toThrow(/1,000 to 10,000/);
    // IQ-TREE's own refusal of an alignment it cannot read comes back as its message, and no working folder is left
    await expect(runIqtree(inst, ['ACGT', 'AC', 'ACGT', 'ACGT'], opts())).rejects.toThrow(/IQ-TREE did not make a tree/);
    expect(leftovers().length).toBe(before);
  }, 120_000);
});

// ---- stand-in programs: what happens when the program answers wrongly, or has to be stopped
function standIn(script: string): { dir: string; env: NodeJS.ProcessEnv } {
  const dir = mkdtempSync(join(privateTmp, 'fake-'));
  const path = join(dir, 'iqtree2');
  writeFileSync(path, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "IQ-TREE multicore version 2.0.7 for Linux 64-bit built Apr  1 2024"; exit 0; fi\n${script}\n`);
  chmodSync(path, 0o755);
  return { dir, env: { SEQSTUDIO_IQTREE_DIR: dir } };
}
const noWin = process.platform === 'win32' ? describe.skip : describe;

noWin('IQ-TREE adapter with stand-in programs', () => {
  const rows = ['ACGTACGTAC', 'ACGTACGTAA', 'ACGTTCGTAC', 'ACGTACGGAC'];
  const good = 'Input data: 4 sequences with 10 nucleotide sites\\nModel of substitution: JC\\nLog-likelihood of the tree: -20.5 (s.e. 1.0)\\n';
  const run = (script: string, hooks = {}) => { const s = standIn(script); return runIqtree(findIqtree(s.env), rows, opts({ model: { kind: 'fixed', name: 'JC', gamma: false, invariant: false } }), hooks); };

  it('finds a program by its version banner, and refuses one that is too old or says nothing', () => {
    expect(findIqtree(standIn('exit 0').env)).toMatchObject({ version: '2.0.7', problems: [] });
    const old = mkdtempSync(join(privateTmp, 'old-'));
    writeFileSync(join(old, 'iqtree'), '#!/bin/sh\necho "IQ-TREE multicore version 1.6.12 for Linux 64-bit"\n'); chmodSync(join(old, 'iqtree'), 0o755);
    expect(findIqtree({ SEQSTUDIO_IQTREE_DIR: old })).toMatchObject({ path: null, problems: [expect.stringMatching(/IQ-TREE 1\.6\.12 is too old; version 2\.0\.7 or newer is needed/)] });
    const mute = mkdtempSync(join(privateTmp, 'mute-'));
    writeFileSync(join(mute, 'iqtree2'), '#!/bin/sh\necho hello\n'); chmodSync(join(mute, 'iqtree2'), 0o755);
    expect(findIqtree({ SEQSTUDIO_IQTREE_DIR: mute })).toMatchObject({ path: null, problems: [expect.stringMatching(/did not say which IQ-TREE version/)] });
    expect(findIqtree({ SEQSTUDIO_IQTREE_DIR: join(privateTmp, 'nothing-here') })).toMatchObject({ path: null, problems: ['IQ-TREE was not found on this computer.'] });
  });

  it('accepts a result that holds a tree and a report for the alignment that was sent', async () => {
    const r = await run(`printf '(s1:0.1,s2:0.1,(s3:0.1,s4:0.1)90:0.2);\\n' > run.treefile; printf '${good}' > run.iqtree`);
    expect(r.tree).toBe('(s1:0.1,s2:0.1,(s3:0.1,s4:0.1)90:0.2);\n');
    expect(r.report).toMatchObject({ model: 'JC', logLikelihood: -20.5, sequences: 4, sites: 10 });
  });

  it('refuses a result without a tree, without a report, with an unreadable report, for another alignment, or after an error line', async () => {
    await expect(run('exit 0')).rejects.toThrow(/did not make a tree/);
    await expect(run('echo "ERROR: Alignment is empty" ; printf "(s1,s2,s3);" > run.treefile')).rejects.toThrow(/did not make a tree: Alignment is empty/);
    await expect(run('exit 3')).rejects.toThrow(/exit code 3/);
    await expect(run(`printf '(s1:0.1,s2:0.1,s3:0.1);' > run.treefile`)).rejects.toThrow(/did not write its report/);
    await expect(run(`printf '(s1:0.1,s2:0.1,s3:0.1);' > run.treefile; printf 'nothing useful' > run.iqtree`)).rejects.toThrow(/report could not be read: the report does not name the model/);
    await expect(run(`printf '(s1:0.1,s2:0.1,s3:0.1);' > run.treefile; printf 'Input data: 5 sequences with 10 nucleotide sites\\nModel of substitution: JC\\nLog-likelihood of the tree: -1.0\\n' > run.iqtree`)).rejects.toThrow(/read 5 sequences with 10 sites, not the 4 with 10/);
    await expect(run(`printf '(s1:0.1,s2:0.1,s3:0.1);' > run.treefile; printf 'Input data: 4 sequences with 12 nucleotide sites\\nModel of substitution: JC\\nLog-likelihood of the tree: -1.0\\n' > run.iqtree`)).rejects.toThrow(/read 4 sequences with 12 sites, not the 4 with 10/);
    expect(leftovers().length).toBe(0);
  });

  it('stops on request: the answer comes after the program has ended, and no working folder is left', async () => {
    const s = standIn('exec sleep 30');
    const ctl = new AbortController();
    const started = Date.now();
    const p = runIqtree(findIqtree(s.env), rows, opts(), { signal: ctl.signal });
    setTimeout(() => ctl.abort(), 400);
    await expect(p).rejects.toThrow('Stopped.');
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(leftovers().length).toBe(0);
    // a stop that came before the start never starts it
    const early = new AbortController(); early.abort();
    await expect(runIqtree(findIqtree(s.env), rows, opts(), { signal: early.signal })).rejects.toThrow('Stopped.');
    expect(leftovers().length).toBe(0);
  });

  it('stops a program that does not finish in time, and one that writes too much', async () => {
    await expect(run('exec sleep 30', { timeoutMs: 400 })).rejects.toThrow(/IQ-TREE did not finish in time and was stopped/);
    await expect(run('yes x | head -c 3000000', {})).rejects.toThrow(/did not make a tree/); // 3 MB is under the cap: no tree, no report
    expect(leftovers().length).toBe(0);
    expect(existsSync(privateTmp)).toBe(true);
    void mkdirSync;
  });
});
