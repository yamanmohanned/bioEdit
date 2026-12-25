import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { runProgram } from './run-program.js';

/**
 * Adapter for local BLAST+ (https://blast.ncbi.nlm.nih.gov/doc/blast-help/, public domain), run as external programs. Nothing is
 * bundled and nothing is sent anywhere: the executables are found next to a folder named by `SEQSTUDIO_BLAST_DIR`, then on PATH,
 * each checked with `-version`. Every process is started with a fixed argument array and no shell, a time limit, a working folder
 * of its own (file names are relative to it) and the working folder is removed afterwards. What BLAST+ 2.16.0 does on Windows with
 * folder names that have spaces or letters outside plain ASCII was measured on a Windows runner (scripts/win-blast-path-probe.mjs,
 * docs/update-2.1/blast-design.md): a space in `-db` ends the database name, so it is passed in double quotes (`dbArgument`);
 * `makeblastdb` fails when it runs in, or writes to, a folder with a space or such letters, so it runs in a plain working folder
 * (`blastWorkRoot`) and its files are copied into place; a database that lives in a folder with such letters cannot be opened at
 * all (`pathProblem`). Input sequences get synthetic names (`q1`, `s1`, ...), so a header can never be read
 * as an option. The search runs with XML output (`-outfmt 5`), which carries the aligned text of every hit; output that is not
 * the XML this reader knows is refused, never guessed at.
 */
export type BlastProgram = 'blastn' | 'blastp' | 'blastx' | 'tblastn';
export const BLAST_PROGRAMS: readonly BlastProgram[] = ['blastn', 'blastp', 'blastx', 'tblastn'];
/** Oldest version whose XML output and options this adapter was written for. */
export const BLAST_MIN_VERSION = [2, 9, 0] as const;

export interface BlastTool { path: string; version: string }
export interface BlastInstall { dir: string | null; tools: Partial<Record<BlastProgram | 'makeblastdb' | 'blastdbcmd', BlastTool>>; version: string | null; problems: string[] }

const exe = (name: string): string[] => (process.platform === 'win32' ? [`${name}.exe`] : [name]);

function parseVersion(text: string): { version: string; parts: number[] } | null {
  const m = /(\d+)\.(\d+)\.(\d+)\+?/.exec(text);
  return m ? { version: `${m[1]}.${m[2]}.${m[3]}`, parts: [Number(m[1]), Number(m[2]), Number(m[3])] } : null;
}

export function versionAtLeast(parts: number[], min: readonly number[]): boolean {
  for (let i = 0; i < min.length; i++) {
    const a = parts[i] ?? 0, b = min[i] as number;
    if (a !== b) return a > b;
  }
  return true;
}

function probe(path: string): BlastTool | null {
  try {
    if (!existsSync(path) || !statSync(path).isFile()) return null;
    const r = spawnSync(path, ['-version'], { encoding: 'utf8', timeout: 10_000, windowsHide: true });
    const v = parseVersion(`${r.stdout ?? ''}`);
    return v ? { path, version: v.version } : null;
  } catch { return null; }
}

/** Find the BLAST+ programs. Reports what was found and what is wrong (a version that is too old, a missing helper), never throws. */
export function findBlast(env: NodeJS.ProcessEnv = process.env): BlastInstall {
  const dirs: string[] = [];
  if (env['SEQSTUDIO_BLAST_DIR']) dirs.push(env['SEQSTUDIO_BLAST_DIR']);
  for (const d of (env['PATH'] ?? '').split(delimiter)) if (d) dirs.push(d);
  const names = [...BLAST_PROGRAMS, 'makeblastdb', 'blastdbcmd'] as const;
  const out: BlastInstall = { dir: null, tools: {}, version: null, problems: [] };
  // all programs come from the first folder that has blastn or blastp, so a search never mixes two installations
  for (const d of dirs) {
    if (!exe('blastn').concat(exe('blastp')).some((n) => existsSync(join(d, n)))) continue;
    out.dir = d;
    for (const n of names) for (const f of exe(n)) { const t = probe(join(d, f)); if (t) { out.tools[n] = t; break; } }
    break;
  }
  if (!out.dir) { out.problems.push('BLAST+ was not found on this computer.'); return out; }
  const versions = new Set(Object.values(out.tools).map((t) => t.version));
  out.version = [...versions][0] ?? null;
  if (versions.size > 1) out.problems.push(`The BLAST+ programs in ${'the chosen folder'} are of different versions (${[...versions].join(', ')}).`);
  const v = out.version ? parseVersion(out.version) : null;
  if (!v) out.problems.push('The BLAST+ version could not be read.');
  else if (!versionAtLeast(v.parts, BLAST_MIN_VERSION)) out.problems.push(`BLAST+ ${out.version} is too old; version ${BLAST_MIN_VERSION.join('.')} or newer is needed.`);
  for (const n of ['makeblastdb', 'blastdbcmd'] as const) if (!out.tools[n]) out.problems.push(`${n} was not found next to the BLAST programs.`);
  return out;
}

// ------------------------------------------------------------------------------------------------ process helper

interface RunOpts { cwd: string; timeoutMs: number; signal?: AbortSignal | undefined; maxOut?: number }

function runTool(tool: string, args: string[], o: RunOpts): Promise<{ stdout: string; stderr: string; code: number }> {
  return runProgram(tool, args, { ...o, label: 'BLAST+', startedAs: 'A BLAST+ program' });
}

/** Remove a working folder. A program that has just ended can still hold it for a moment on Windows, so a few retries are made; a folder that cannot be removed is left in the temporary folder of the system rather than hiding the real result of the search. */
export function removeFolder(dir: string): void {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch { /* left for the system's temporary-folder clean-up */ }
}

const brief = (s: string): string => s.replace(/\s+/g, ' ').trim().slice(0, 300);

// ------------------------------------------------------------------------------------------------ databases

export interface BlastDbInfo {
  molecule: 'nucleotide' | 'protein'; sequences: number; letters: number; title: string; date: string | null;
  /** `size-checked`: the sequence file is at least as large as the letters the database claims (a cut-off file is caught). `not-checked`: an alias or multi-volume database. This is not a full verification. */
  integrity: 'size-checked' | 'not-checked';
}

/**
 * The value of `-db` for a database prefix. BLAST+ reads a bare space as the end of one database name and the start of the next, so a
 * prefix with a space (a folder such as `C:\Users\Jane Smith\...`) is passed inside double quotes, which BLAST+ takes off. A double
 * quote in the prefix could not be told apart from those, so it is refused with the reason.
 */
export function dbArgument(prefix: string): string {
  if (prefix.includes('"')) throw new Error('A database whose folder or name holds a double quote cannot be used with BLAST+. Copy it to a folder with a plain name.');
  return /\s/.test(prefix) ? `"${prefix}"` : prefix;
}

/** Read what `blastdbcmd -info` says about a database. Refuses a database that is missing or damaged. */
export async function describeDatabase(inst: BlastInstall, prefix: string, o: { signal?: AbortSignal } = {}): Promise<BlastDbInfo> {
  const tool = inst.tools.blastdbcmd;
  if (!tool) throw new Error('blastdbcmd was not found.');
  const dir = mkdtempSync(join(tmpdir(), 'sstudio-blast-'));
  try {
    const r = await runTool(tool.path, ['-db', dbArgument(prefix), '-info'], { cwd: dir, timeoutMs: 60_000, signal: o.signal });
    if (r.code !== 0) throw new Error(`The database could not be opened: ${brief(r.stderr) || 'BLAST+ refused it'}.`);
    const mol = /(\d[\d,]*) sequences; ([\d,]+) total (bases|residues)/.exec(r.stdout);
    const title = /^Database: (.*)$/m.exec(r.stdout);
    const date = /^Date: (.*?)\s{2,}/m.exec(r.stdout);
    if (!mol) throw new Error('The database description was not understood.');
    const molecule = mol[3] === 'bases' ? 'nucleotide' : 'protein';
    const letters = Number((mol[2] as string).replace(/,/g, ''));
    // A damaged database can still be searched and give wrong hits, so the sequence file is checked against what the index claims
    // (nucleotides are packed four to a byte, residues one to a byte).
    const sq = `${prefix}.${molecule === 'nucleotide' ? 'nsq' : 'psq'}`;
    let integrity: BlastDbInfo['integrity'] = 'not-checked';
    if (existsSync(sq)) {
      const need = molecule === 'nucleotide' ? Math.ceil(letters / 4) : letters;
      if (statSync(sq).size < need) throw new Error('The database is damaged: its sequence file is shorter than its index says. It was not used.');
      integrity = 'size-checked';
    }
    return { molecule, sequences: Number((mol[1] as string).replace(/,/g, '')), letters, title: (title?.[1] ?? '').trim(), date: date?.[1]?.trim() ?? null, integrity };
  } finally { removeFolder(dir); }
}

/** The database prefix for a chosen database file (`x.nin`, `x.pin`, `x.nal`, `x.pal`, `x.ndb`, `x.pdb` ...), or null for another file. */
export function databasePrefix(file: string): string | null {
  const m = /^(.*)\.(?:n|p)(?:in|sq|hr|db|al|ot|tf|to|js|nd|ni|ns|nsq|hd|ph|pi|pog|pos|pot|ptf|pto)$/i.exec(file);
  return m ? (m[1] as string) : null;
}

/**
 * BLAST+ 2.16.0 on Windows could not open a database in a folder whose name has accented letters or Arabic letters (measured, see the
 * header), so such a path is refused with the reason instead of being passed on.
 */
export function pathProblem(path: string, platform: NodeJS.Platform = process.platform): string | null {
  // eslint-disable-next-line no-control-regex
  if (platform === 'win32' && /[^\u0000-\u007f]/.test(path)) return 'BLAST+ on Windows cannot open a database whose folder name has letters outside plain ASCII (accented and Arabic letters were both refused by BLAST+ 2.16.0). Copy the database to a folder with a plain name.';
  return null;
}

/**
 * The folder in which working folders for `makeblastdb` are made. On Windows `makeblastdb` ends with an error, or cannot create its
 * index at all, when it runs in a folder whose path has a space or a letter outside plain ASCII (measured on a Windows runner), so
 * the temporary folder is used only when its path is plain: printable ASCII and no space. A person whose temporary folder is not plain
 * (a user name with letters of another script, a TEMP that is not in its short form) gets the reason and what to change, not a file in
 * a shared folder: sequences are never written outside the person's own folders. Elsewhere any temporary folder is fine.
 */
export function blastWorkRoot(tmp: string = tmpdir(), platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32' || /^[\u0021-\u007e]+$/.test(tmp)) return tmp;
  throw new Error(`BLAST+ on Windows cannot build a database in a working folder whose name has a space or letters outside plain ASCII, and the temporary folder is "${tmp}". Set the TEMP environment variable to a folder with a plain name, such as C:\\Temp, and start the program again.`);
}

export function databaseFilesExist(prefix: string): boolean {
  try {
    const dir = dirname(prefix);
    const base = prefix.slice(dir.length + 1);
    return readdirSync(dir).some((f) => f.startsWith(`${base}.`) && /\.(nin|pin|nal|pal|ndb|pdb)$/i.test(f));
  } catch { return false; }
}

// ------------------------------------------------------------------------------------------------ building a database

export interface BuiltDatabase {
  argv: string[];
  /** The version of makeblastdb that built it. */
  version: string;
  info: BlastDbInfo;
  /** Every file of the database with its size when it was built; a later size check compares against these. */
  files: { name: string; bytes: number }[];
}

/** The files of the database `db` in a folder, with their sizes. */
export function databaseFiles(folder: string): { name: string; bytes: number }[] {
  return readdirSync(folder).filter((f) => f.startsWith('db.')).sort().map((name) => ({ name, bytes: statSync(join(folder, name)).size }));
}

/**
 * Build a BLAST database `db` in an empty folder with `makeblastdb`, run without a shell and with fixed arguments. Sequences are
 * named s1, s2 ... and keep their own names as descriptions, as in a search of sequences. The database is read back with
 * `blastdbcmd -info` and must hold exactly the sequences and letters that were given, or it is refused.
 */
export async function buildDatabase(
  inst: BlastInstall, folder: string, molecule: 'nucleotide' | 'protein', seqs: BlastQuery[], title: string,
  o: { signal?: AbortSignal | undefined; timeoutMs?: number | undefined } = {},
): Promise<BuiltDatabase> {
  const mk = inst.tools.makeblastdb;
  if (!mk) throw new Error('makeblastdb was not found.');
  if (inst.problems.length > 0) throw new Error(inst.problems[0] as string);
  const prob = pathProblem(folder);
  if (prob) throw new Error(prob);
  if (seqs.length === 0 || seqs.some((s) => s.seq.length === 0)) throw new Error('A database needs at least one sequence, and no sequence may be empty.');
  // eslint-disable-next-line no-control-regex
  const clean = (t: string) => t.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  // makeblastdb runs in a working folder of its own with a plain path and its files are copied into `folder`, which may have spaces
  const work = mkdtempSync(join(blastWorkRoot(), 'sstudio-blast-'));
  const argv = ['-in', 'subject.fa', '-dbtype', molecule === 'nucleotide' ? 'nucl' : 'prot', '-out', 'db', '-title', clean(title).slice(0, 200) || 'database', '-parse_seqids'];
  let r: { stdout: string; stderr: string; code: number };
  try {
    writeFileSync(join(work, 'subject.fa'), seqs.map((s, i) => `>s${i + 1} ${clean(s.name).slice(0, 200)}\n${s.seq}\n`).join(''));
    r = await runTool(mk.path, argv, { cwd: work, timeoutMs: o.timeoutMs ?? 1_800_000, signal: o.signal });
    if (r.code === 0) for (const f of databaseFiles(work)) copyFileSync(join(work, f.name), join(folder, f.name));
  } finally { removeFolder(work); }
  if (r.code !== 0) {
    const rare = molecule === 'protein' && seqs.some((s) => /[UOJ]/i.test(s.seq));
    throw new Error(`BLAST+ could not build the database: ${brief(r.stderr || r.stdout)}${rare ? ' The sequences hold the residue codes U, O or J, which some BLAST+ versions do not accept in a protein database.' : ''}`);
  }
  const info = await describeDatabase(inst, join(folder, 'db'), { signal: o.signal });
  const letters = seqs.reduce((n, s) => n + s.seq.length, 0);
  if (info.molecule !== molecule || info.sequences !== seqs.length || info.letters !== letters) {
    throw new Error('The database BLAST+ built does not hold the sequences that were given (it reports a different number of sequences or letters). It was not kept.');
  }
  return { argv, version: mk.version, info, files: databaseFiles(folder) };
}

// ------------------------------------------------------------------------------------------------ search

export interface BlastParams {
  program: BlastProgram;
  /** blastn only: megablast (default, for highly similar sequences), blastn, dc-megablast, blastn-short. */
  task?: 'megablast' | 'blastn' | 'dc-megablast' | 'blastn-short' | undefined;
  evalue: number;
  maxTargets: number;
  wordSize?: number | undefined;
  /** Low-complexity filter: dust for blastn, seg for the protein programs. */
  filter: boolean;
  /** blastn only. */
  strand?: 'both' | 'plus' | 'minus' | undefined;
  /** blastx: genetic code of the query; tblastn: genetic code of the database. */
  geneticCode?: number | undefined;
}

export interface BlastQuery { name: string; seq: string }
export type BlastSubject =
  | { kind: 'database'; prefix: string }
  | { kind: 'sequences'; molecule: 'nucleotide' | 'protein'; seqs: { name: string; seq: string }[] };

export interface BlastHsp {
  num: number;
  bitScore: number;
  score: number;
  evalue: number;
  queryFrom: number; queryTo: number;
  hitFrom: number; hitTo: number;
  queryFrame: number; hitFrame: number;
  identity: number; positive: number; gaps: number; alignLen: number;
  qseq: string; hseq: string; midline: string;
}
export interface BlastHit { num: number; id: string; def: string; accession: string; length: number; hsps: BlastHsp[] }
export interface BlastIteration { queryId: string; queryDef: string; queryLength: number; hits: BlastHit[]; message: string | null; dbSequences: number | null; dbLetters: number | null; effSpace: number | null }
export interface BlastOutput { program: string; version: string; db: string; iterations: BlastIteration[]; parameters: Record<string, string> }

/** The arguments of a search, as they are run (file names are relative to the working folder). */
export function searchArgs(p: BlastParams, db: string): string[] {
  const a = ['-query', 'query.fa', '-db', db, '-outfmt', '5', '-evalue', String(p.evalue), '-max_target_seqs', String(p.maxTargets), '-num_threads', '1'];
  if (p.program === 'blastn') {
    a.push('-task', p.task ?? 'megablast', '-strand', p.strand ?? 'both', '-dust', p.filter ? 'yes' : 'no');
  } else {
    a.push('-seg', p.filter ? 'yes' : 'no');
    if (p.program === 'blastx') a.push('-query_gencode', String(p.geneticCode ?? 1));
    if (p.program === 'tblastn') a.push('-db_gencode', String(p.geneticCode ?? 1));
  }
  if (p.wordSize !== undefined) a.push('-word_size', String(p.wordSize));
  return a;
}

export function checkParams(p: BlastParams): string | null {
  if (!BLAST_PROGRAMS.includes(p.program)) return 'That BLAST program is not supported.';
  if (!(p.evalue > 0) || !Number.isFinite(p.evalue) || p.evalue > 1e6) return 'The E-value cut-off must be a number above 0 and at most 1,000,000.';
  if (!Number.isInteger(p.maxTargets) || p.maxTargets < 1 || p.maxTargets > 5000) return 'The most hits per query must be a whole number from 1 to 5,000.';
  if (p.wordSize !== undefined) {
    const lo = p.program === 'blastn' ? 4 : 2, hi = p.program === 'blastn' ? 64 : 7;
    if (!Number.isInteger(p.wordSize) || p.wordSize < lo || p.wordSize > hi) return `The word size for ${p.program} must be a whole number from ${lo} to ${hi}.`;
  }
  if (p.geneticCode !== undefined && ![1, 2, 4, 11].includes(p.geneticCode)) return 'The genetic code must be 1, 2, 4 or 11.';
  if (p.program !== 'blastn' && (p.task !== undefined || p.strand !== undefined)) return 'The task and strand choices belong to blastn only.';
  return null;
}

export interface BlastRun { output: BlastOutput[]; argv: string[]; version: string; subjectDigestSource: string | null; elapsedMs: number }

/**
 * Run a search. Queries go in batches (so progress and Stop have steps; every query is searched on its own statistics, so a batch
 * gives the same hits as a single run). A subject given as sequences is turned into a temporary database with `makeblastdb`.
 */
export async function runBlast(
  inst: BlastInstall, queries: BlastQuery[], subject: BlastSubject, params: BlastParams,
  o: { signal?: AbortSignal | undefined; onProgress?: ((done: number, total: number) => void) | undefined; timeoutMs?: number | undefined; batch?: number | undefined } = {},
): Promise<BlastRun> {
  const bad = checkParams(params);
  if (bad) throw new Error(bad);
  const tool = inst.tools[params.program];
  if (!tool) throw new Error(`${params.program} was not found.`);
  if (inst.problems.some((x) => /too old|different versions/.test(x))) throw new Error(inst.problems.find((x) => /too old|different versions/.test(x)) as string);
  const started = Date.now();
  // searching a database only needs a working folder; searching sequences also builds a database there with makeblastdb
  const dir = mkdtempSync(join(subject.kind === 'sequences' ? blastWorkRoot() : tmpdir(), 'sstudio-blast-'));
  try {
    let db: string;
    if (subject.kind === 'database') {
      const prob = pathProblem(subject.prefix);
      if (prob) throw new Error(prob);
      db = dbArgument(subject.prefix);
    } else {
      const mk = inst.tools.makeblastdb;
      if (!mk) throw new Error('makeblastdb was not found.');
      // every subject is named s1, s2 ... and keeps its own name only as the description, which BLAST+ returns with the hit
      writeFileSync(join(dir, 'subject.fa'), subject.seqs.map((s, i) => `>s${i + 1} ${s.name.replace(/[\r\n]+/g, ' ').slice(0, 200)}\n${s.seq}\n`).join(''));
      const r = await runTool(mk.path, ['-in', 'subject.fa', '-dbtype', subject.molecule === 'nucleotide' ? 'nucl' : 'prot', '-out', 'subjectdb', '-parse_seqids'], { cwd: dir, timeoutMs: 120_000, signal: o.signal });
      if (r.code !== 0) throw new Error(`The subject sequences could not be prepared for BLAST+: ${brief(r.stderr || r.stdout)}`);
      db = 'subjectdb';
    }
    const argv = searchArgs(params, db);
    const size = Math.max(1, o.batch ?? 25);
    const outputs: BlastOutput[] = [];
    const total = Math.ceil(queries.length / size);
    o.onProgress?.(0, total);
    for (let b = 0; b < total; b++) {
      const part = queries.slice(b * size, (b + 1) * size);
      writeFileSync(join(dir, 'query.fa'), part.map((q, i) => `>q${i + 1}\n${q.seq}\n`).join(''));
      const r = await runTool(tool.path, argv, { cwd: dir, timeoutMs: o.timeoutMs ?? 1_800_000, signal: o.signal });
      if (r.code !== 0) throw new Error(`${params.program} stopped with an error: ${brief(r.stderr) || `exit code ${r.code}`}`);
      const parsed = parseBlastXml(r.stdout);
      if (parsed.iterations.length !== part.length) throw new Error('The BLAST+ output does not hold one result per query. Nothing was used.');
      // put the callers' names back (the order of the iterations is the order of the queries)
      parsed.iterations.forEach((it, i) => { if (it.queryDef !== `q${i + 1}`) throw new Error('The BLAST+ output does not match the queries. Nothing was used.'); });
      outputs.push(parsed);
      o.onProgress?.(b + 1, total);
    }
    return { output: outputs, argv, version: tool.version, subjectDigestSource: null, elapsedMs: Date.now() - started };
  } finally {
    removeFolder(dir);
  }
}

// ------------------------------------------------------------------------------------------------ XML reader

interface XNode { name: string; text: string; kids: XNode[] }

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s: string): string => s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (_m, e: string) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENTITIES[e] ?? `&${e};`;
});

/** A reader for the plain XML BLAST+ writes (elements and text only). Anything else is an error. */
function parseXml(text: string): XNode {
  const root: XNode = { name: '#root', text: '', kids: [] };
  const stack: XNode[] = [root];
  const re = /<(\/?)([A-Za-z_][\w.-]*)([^>]*?)(\/?)>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<!--[\s\S]*?-->|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[5] !== undefined) { const top = stack[stack.length - 1] as XNode; top.text += unescapeXml(m[5]); continue; }
    if (m[2] === undefined) continue;
    if (m[1] === '/') {
      const top = stack.pop() as XNode;
      if (top.name !== m[2] || stack.length === 0) throw new Error('The BLAST+ output is not well formed.');
    } else {
      if ((m[3] ?? '').trim().length > 0) throw new Error('The BLAST+ output has attributes this reader does not know.');
      const n: XNode = { name: m[2], text: '', kids: [] };
      (stack[stack.length - 1] as XNode).kids.push(n);
      if (m[4] !== '/') stack.push(n);
    }
  }
  if (stack.length !== 1) throw new Error('The BLAST+ output ended early.');
  return root;
}

const kid = (n: XNode, name: string): XNode | undefined => n.kids.find((k) => k.name === name);
const txt = (n: XNode, name: string): string => (kid(n, name)?.text ?? '').trim();
function num(n: XNode, name: string): number {
  const t = txt(n, name);
  const v = Number(t);
  if (t === '' || !Number.isFinite(v)) throw new Error(`The BLAST+ output has no number for ${name}.`);
  return v;
}

export function parseBlastXml(text: string): BlastOutput {
  const doc = parseXml(text);
  const root = kid(doc, 'BlastOutput');
  if (!root) throw new Error('The output is not BLAST+ XML. Nothing was used.');
  const params: Record<string, string> = {};
  const p = kid(kid(root, 'BlastOutput_param') ?? root, 'Parameters');
  for (const k of p?.kids ?? []) params[k.name.replace(/^Parameters_/, '')] = k.text.trim();
  const iters: BlastIteration[] = [];
  for (const it of kid(root, 'BlastOutput_iterations')?.kids ?? []) {
    if (it.name !== 'Iteration') throw new Error('The BLAST+ output has an unexpected element.');
    const hits: BlastHit[] = [];
    for (const h of kid(it, 'Iteration_hits')?.kids ?? []) {
      const hsps: BlastHsp[] = [];
      for (const s of kid(h, 'Hit_hsps')?.kids ?? []) {
        const hsp: BlastHsp = {
          num: num(s, 'Hsp_num'), bitScore: num(s, 'Hsp_bit-score'), score: num(s, 'Hsp_score'), evalue: num(s, 'Hsp_evalue'),
          queryFrom: num(s, 'Hsp_query-from'), queryTo: num(s, 'Hsp_query-to'), hitFrom: num(s, 'Hsp_hit-from'), hitTo: num(s, 'Hsp_hit-to'),
          queryFrame: num(s, 'Hsp_query-frame'), hitFrame: num(s, 'Hsp_hit-frame'),
          identity: num(s, 'Hsp_identity'), positive: kid(s, 'Hsp_positive') ? num(s, 'Hsp_positive') : num(s, 'Hsp_identity'), gaps: kid(s, 'Hsp_gaps') ? num(s, 'Hsp_gaps') : 0, alignLen: num(s, 'Hsp_align-len'),
          qseq: txt(s, 'Hsp_qseq'), hseq: txt(s, 'Hsp_hseq'), midline: txt(s, 'Hsp_midline'),
        };
        if (hsp.qseq.length !== hsp.alignLen || hsp.hseq.length !== hsp.alignLen) throw new Error('A BLAST+ alignment does not have the length it reports. Nothing was used.');
        hsps.push(hsp);
      }
      hits.push({ num: num(h, 'Hit_num'), id: txt(h, 'Hit_id'), def: txt(h, 'Hit_def'), accession: txt(h, 'Hit_accession'), length: num(h, 'Hit_len'), hsps });
    }
    const st = kid(kid(it, 'Iteration_stat') ?? it, 'Statistics');
    iters.push({
      queryId: txt(it, 'Iteration_query-ID'), queryDef: txt(it, 'Iteration_query-def'), queryLength: num(it, 'Iteration_query-len'), hits, message: txt(it, 'Iteration_message') || null,
      dbSequences: st && kid(st, 'Statistics_db-num') ? num(st, 'Statistics_db-num') : null, dbLetters: st && kid(st, 'Statistics_db-len') ? num(st, 'Statistics_db-len') : null,
      effSpace: st && kid(st, 'Statistics_eff-space') ? num(st, 'Statistics_eff-space') : null,
    });
  }
  return { program: txt(root, 'BlastOutput_program'), version: txt(root, 'BlastOutput_version'), db: txt(root, 'BlastOutput_db'), iterations: iters, parameters: params };
}

/** Mismatches and gap openings of an HSP, counted from the aligned text the way the tabular output counts them. */
/**
 * Whether one alignment of a BLAST+ result is consistent with itself: its two aligned rows have the length it reports, the residues
 * in them fill exactly the ranges it reports (three nucleotides to a residue on the translated side), its frames fit the program,
 * its counts are possible and its subject range lies in the subject. Used on a result that was not produced here, where nothing
 * else vouches for it. Returns the first thing wrong, or null.
 */
export function checkHsp(program: BlastProgram, h: BlastHsp, subjectLength: number): string | null {
  const q = h.qseq.replace(/-/g, '').length, s = h.hseq.replace(/-/g, '').length;
  const qSpan = Math.abs(h.queryTo - h.queryFrom) + 1, sSpan = Math.abs(h.hitTo - h.hitFrom) + 1;
  const qLetters = program === 'blastx' ? 3 : 1, sLetters = program === 'tblastn' ? 3 : 1;
  if (h.midline.length !== h.alignLen) return 'the line between the two aligned rows does not have the alignment length';
  if (![h.bitScore, h.score, h.evalue, h.identity, h.positive, h.gaps].every((n) => Number.isFinite(n)) || h.evalue < 0 || h.identity < 0 || h.identity > h.alignLen) return 'a score or a count is not possible';
  if (h.queryFrom < 1 || h.queryTo < 1 || h.hitFrom < 1 || h.hitTo < 1) return 'a position is before the first residue';
  if (q * qLetters !== qSpan) return 'the aligned query text does not fill the query range';
  if (s * sLetters !== sSpan) return 'the aligned subject text does not fill the subject range';
  if (Math.max(h.hitFrom, h.hitTo) > subjectLength) return 'the subject range lies beyond the end of the subject';
  const frame = (f: number, n: number) => (n === 0 ? f === 0 : n === 1 ? f === 1 || f === -1 : Number.isInteger(f) && Math.abs(f) >= 1 && Math.abs(f) <= 3);
  const nQuery = program === 'blastn' ? 1 : program === 'blastx' ? 3 : 0;
  const nHit = program === 'blastn' ? 1 : program === 'tblastn' ? 3 : 0;
  if (!frame(h.queryFrame, nQuery)) return 'the query frame does not fit the program';
  if (!frame(h.hitFrame, nHit)) return 'the subject frame does not fit the program';
  // the range of a hit on a minus strand is given the other way round only in the frame, never in the numbers
  if (h.queryFrom > h.queryTo && program !== 'blastn') return 'the query range runs backwards';
  return null;
}

export function hspCounts(h: Pick<BlastHsp, 'qseq' | 'hseq' | 'identity' | 'alignLen'>): { mismatches: number; gapOpens: number; gapPositions: number } {
  let gapPositions = 0, gapOpens = 0;
  for (const s of [h.qseq, h.hseq]) {
    let inGap = false;
    for (const c of s) { if (c === '-') { gapPositions++; if (!inGap) gapOpens++; inGap = true; } else inGap = false; }
  }
  return { mismatches: h.alignLen - h.identity - gapPositions, gapOpens, gapPositions };
}

/** Start and end of an HSP on the query and on the subject, written the way the tabular output writes them: 1-based, inclusive, and a start after the end for the minus strand or a minus frame. */
export function orientedCoords(h: Pick<BlastHsp, 'queryFrom' | 'queryTo' | 'hitFrom' | 'hitTo' | 'queryFrame' | 'hitFrame'>): { qStart: number; qEnd: number; sStart: number; sEnd: number } {
  const lo = (a: number, b: number) => Math.min(a, b), hi = (a: number, b: number) => Math.max(a, b);
  return {
    qStart: h.queryFrame < 0 ? hi(h.queryFrom, h.queryTo) : lo(h.queryFrom, h.queryTo),
    qEnd: h.queryFrame < 0 ? lo(h.queryFrom, h.queryTo) : hi(h.queryFrom, h.queryTo),
    sStart: h.hitFrame < 0 ? hi(h.hitFrom, h.hitTo) : lo(h.hitFrom, h.hitTo),
    sEnd: h.hitFrame < 0 ? lo(h.hitFrom, h.hitTo) : hi(h.hitFrom, h.hitTo),
  };
}
