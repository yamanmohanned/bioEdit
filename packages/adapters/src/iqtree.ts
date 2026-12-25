import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { removeFolder } from './blast.js';
import { runProgram } from './run-program.js';

/**
 * Adapter for IQ-TREE (Minh et al. 2020, GPL-2.0; https://iqtree.github.io/), run as an external program that the person installs:
 * nothing is bundled. It is found in the folder named by `SEQSTUDIO_IQTREE_DIR` or on PATH (`iqtree3`, `iqtree2`, `iqtree`, with
 * `.exe` on Windows), its version is read with `--version`, it is started with a fixed argument array and no shell in a private
 * temporary folder that is removed afterwards, one thread, a seed, a time limit and a stop. The alignment is written with the
 * synthetic names `s1`, `s2`, … so a record name can never be read as an option or leak into the engine. What IQ-TREE writes (the
 * tree file and the report) is read back strictly; a result that does not say what the program needs is refused, not guessed.
 */
export const IQTREE_MIN_VERSION = [2, 0, 7] as const;

export interface IqtreeInstall { path: string | null; version: string | null; problems: string[] }

export function parseIqtreeVersion(text: string): string | null {
  const m = /IQ-TREE[^\n]*?version\s+(\d+\.\d+(?:\.\d+)?)/i.exec(text);
  return m ? (m[1] as string) : null;
}

function versionParts(v: string): number[] { return v.split('.').map((x) => Number(x)); }
export function versionNotBelow(v: string, min: readonly number[]): boolean {
  const a = versionParts(v);
  for (let i = 0; i < min.length; i++) {
    const x = a[i] ?? 0, y = min[i] as number;
    if (x > y) return true;
    if (x < y) return false;
  }
  return true;
}

export function findIqtree(env: NodeJS.ProcessEnv = process.env): IqtreeInstall {
  const win = process.platform === 'win32';
  const names = win ? ['iqtree3.exe', 'iqtree2.exe', 'iqtree.exe'] : ['iqtree3', 'iqtree2', 'iqtree'];
  const dirs: string[] = [];
  if (env['SEQSTUDIO_IQTREE_DIR']) dirs.push(env['SEQSTUDIO_IQTREE_DIR']);
  else for (const d of (env['PATH'] ?? '').split(delimiter)) if (d) dirs.push(d);
  const out: IqtreeInstall = { path: null, version: null, problems: [] };
  const seen: string[] = [];
  for (const dir of dirs) {
    for (const n of names) {
      const candidate = join(dir, n);
      try { if (!existsSync(candidate) || !statSync(candidate).isFile()) continue; } catch { continue; }
      const r = spawnSync(candidate, ['--version'], { encoding: 'utf8', timeout: 20_000, windowsHide: true, shell: false });
      const version = parseIqtreeVersion(`${r.stdout ?? ''}${r.stderr ?? ''}`);
      if (!version) { seen.push(`${candidate} did not say which IQ-TREE version it is`); continue; }
      if (!versionNotBelow(version, IQTREE_MIN_VERSION)) { seen.push(`IQ-TREE ${version} is too old; version ${IQTREE_MIN_VERSION.join('.')} or newer is needed`); continue; }
      return { path: candidate, version, problems: [] };
    }
  }
  out.problems.push(...(seen.length > 0 ? [`${seen[0] as string}.`] : ['IQ-TREE was not found on this computer.']));
  return out;
}

// ------------------------------------------------------------------------------------------------ what is asked

export const ML_NUCLEOTIDE_MODELS = ['JC', 'K80', 'HKY', 'TN93', 'GTR'] as const;
export const ML_PROTEIN_MODELS = ['LG', 'WAG', 'JTT'] as const;
export type MlModelChoice = { kind: 'auto' } | { kind: 'fixed'; name: string; gamma: boolean; invariant: boolean };

export interface MlOptions {
  molecule: 'nucleotide' | 'protein';
  model: MlModelChoice;
  /** Ultrafast bootstrap (UFBoot2): IQ-TREE accepts 1000 or more. */
  bootstrap?: { replicates: number } | undefined;
  seed: number;
}

/** What is wrong with the options, or null. */
export function checkMlOptions(o: MlOptions, sequences: number): string | null {
  if (!Number.isInteger(o.seed) || o.seed < 0 || o.seed > 2_147_483_647) return 'The random seed must be a whole number from 0 to 2,147,483,647.';
  if (sequences < 3) return 'A maximum-likelihood tree needs at least three records.';
  if (o.bootstrap) {
    if (!Number.isInteger(o.bootstrap.replicates) || o.bootstrap.replicates < 1000 || o.bootstrap.replicates > 10_000) return 'The ultrafast bootstrap needs 1,000 to 10,000 replicates.';
    if (sequences < 4) return 'A bootstrap needs at least four records: a tree of fewer has no inner split to support.';
  }
  if (o.model.kind === 'fixed') {
    const list: readonly string[] = o.molecule === 'nucleotide' ? ML_NUCLEOTIDE_MODELS : ML_PROTEIN_MODELS;
    if (!list.includes(o.model.name)) return `${o.model.name} is not a ${o.molecule} model that can be chosen here (${list.join(', ')}).`;
  }
  return null;
}

/** The text after `-m`. */
export function modelArgument(c: MlModelChoice): string {
  return c.kind === 'auto' ? 'MFP' : `${c.name}${c.invariant ? '+I' : ''}${c.gamma ? '+G4' : ''}`;
}

/** The alignment as IQ-TREE reads it: upper case, synthetic names, one line per sequence. */
export function alignmentText(rows: readonly string[]): string {
  return rows.map((r, i) => `>s${i + 1}\n${r.toUpperCase()}\n`).join('');
}

// ------------------------------------------------------------------------------------------------ what comes back

export interface MlReport {
  /** The model IQ-TREE used, as it writes it (`HKY+F+G4`). */
  model: string;
  /** The model ModelFinder chose, when it was asked to (the first of its answers, by BIC). */
  bestFit: string | null;
  logLikelihood: number;
  sequences: number;
  sites: number;
}

/** Reads the report (`*.iqtree`). Returns what is needed or says what is missing. */
export function parseMlReport(text: string): MlReport | { problem: string } {
  const model = /^Model of substitution:\s*(\S+)\s*$/m.exec(text)?.[1];
  const ll = /^Log-likelihood of the tree:\s*(-?\d+(?:\.\d+)?)/m.exec(text)?.[1];
  const input = /^Input data:\s*(\d+) sequences with (\d+) (?:nucleotide|amino-acid|DNA|protein) sites/m.exec(text);
  const best = /^Best-fit model according to BIC:\s*(\S+)\s*$/m.exec(text)?.[1] ?? null;
  if (!model) return { problem: 'the report does not name the model' };
  if (ll === undefined) return { problem: 'the report does not give the log-likelihood' };
  if (!input) return { problem: 'the report does not give the size of the alignment' };
  const logLikelihood = Number(ll);
  if (!Number.isFinite(logLikelihood)) return { problem: 'the log-likelihood is not a number' };
  return { model, bestFit: best, logLikelihood, sequences: Number(input[1]), sites: Number(input[2]) };
}

/** A progress estimate from the lines IQ-TREE prints, 0 to 100 and never going back. IQ-TREE does not know its own total, so this is a coarse indicator. */
export class MlProgress {
  private best = 0;
  private models = 0;
  private searchBase = 5;
  private searching = false;
  constructor(private readonly report: (done: number, total: number) => void, private readonly auto: boolean) { this.set(1); }
  private set(v: number): void { if (v > this.best) { this.best = Math.min(99, v); this.report(this.best, 100); } }
  line(line: string): void {
    let m: RegExpExecArray | null;
    if ((m = /ModelFinder will test up to (\d+)/.exec(line))) { this.models = Number(m[1]); this.set(3); return; }
    if (this.auto && this.models > 0 && !this.searching && (m = /^\s*(\d+)\s+\S+\s+-?\d+\.\d+\s/.exec(line))) { this.set(3 + 37 * Math.min(Number(m[1]), this.models) / this.models); return; }
    if (/^Best-fit model:/.test(line)) { this.searchBase = 40; this.set(40); return; }
    if (/Create initial parsimony tree|Computing BIONJ tree/.test(line)) { this.searching = true; this.set(this.searchBase); return; }
    if ((m = /^Iteration (\d+) \/ LogL/.exec(line))) { const k = Number(m[1]); this.set(this.searchBase + (92 - this.searchBase) * (k / (k + 150))); return; }
    if (/Creating bootstrap support values|Computing consensus tree|BEST SCORE FOUND/.test(line)) { this.set(95); return; }
    if (/Analysis results written to/.test(line)) this.set(98);
  }
}

export interface MlRun {
  tree: string;
  report: MlReport;
  version: string;
  argv: string[];
  elapsedMs: number;
  notes: string[];
}

/** Runs IQ-TREE on the rows of an alignment (already upper case, gaps as `-`) and returns what it wrote. */
export async function runIqtree(
  inst: IqtreeInstall, rows: readonly string[], o: MlOptions,
  hooks: { signal?: AbortSignal | undefined; timeoutMs?: number; progress?: ((done: number, total: number) => void) | undefined } = {},
): Promise<MlRun> {
  if (!inst.path || inst.problems.length > 0 || !inst.version) throw new Error(inst.problems[0] ?? 'IQ-TREE is not available.');
  const bad = checkMlOptions(o, rows.length);
  if (bad) throw new Error(bad);
  const dir = mkdtempSync(join(tmpdir(), 'sstudio-iqtree-'));
  const started = Date.now();
  try {
    writeFileSync(join(dir, 'aln.fa'), alignmentText(rows));
    const argv = ['-s', 'aln.fa', '-st', o.molecule === 'nucleotide' ? 'DNA' : 'AA', '-m', modelArgument(o.model), '--prefix', 'run', '-T', '1', '--seed', String(o.seed)];
    if (o.bootstrap) argv.push('-B', String(o.bootstrap.replicates));
    const progress = new MlProgress((d, t) => hooks.progress?.(d, t), o.model.kind === 'auto');
    const notes: string[] = [];
    const errors: string[] = [];
    const r = await runProgram(inst.path, argv, {
      cwd: dir, timeoutMs: hooks.timeoutMs ?? 7_200_000, signal: hooks.signal, maxOut: 100_000_000, label: 'IQ-TREE', startedAs: 'IQ-TREE',
      onLine: (line) => {
        progress.line(line);
        if (/^ERROR:/.test(line)) errors.push(line.replace(/^ERROR:\s*/, ''));
        else if (/^(NOTE|WARNING):/.test(line) && notes.length < 20) notes.push(line);
      },
    });
    if (r.code !== 0 || errors.length > 0 || !existsSync(join(dir, 'run.treefile'))) {
      throw new Error(`IQ-TREE did not make a tree${errors[0] ? `: ${errors[0]}` : r.code !== 0 ? ` (exit code ${r.code})` : ''}.`);
    }
    const tree = readFileSync(join(dir, 'run.treefile'), 'utf8');
    const reportPath = join(dir, 'run.iqtree');
    if (!existsSync(reportPath)) throw new Error('IQ-TREE did not write its report, so the model and the likelihood are not known. Nothing was used.');
    const report = parseMlReport(readFileSync(reportPath, 'utf8'));
    if ('problem' in report) throw new Error(`The IQ-TREE report could not be read: ${report.problem}. Nothing was used.`);
    if (report.sequences !== rows.length || report.sites !== (rows[0] ?? '').length) {
      throw new Error(`IQ-TREE read ${report.sequences} sequences with ${report.sites} sites, not the ${rows.length} with ${(rows[0] ?? '').length} that were sent. Nothing was used.`);
    }
    hooks.progress?.(100, 100);
    return { tree, report, version: inst.version, argv, elapsedMs: Date.now() - started, notes };
  } finally {
    removeFolder(dir);
  }
}
