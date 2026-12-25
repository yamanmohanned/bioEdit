// What BLAST+ does with folder names that hold letters outside plain ASCII, on Windows (Milestone 3, A5).
// A probe, not a test: it prints what happened and always ends with exit code 0. The adapter refuses such a database path on
// Windows (`pathProblem` in packages/adapters/src/blast.ts) on the ground that BLAST+ takes its command line in the system code page;
// this prints whether that ground holds. No letter outside ASCII is written in this file: the names are built from code points.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const brief = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
const codePoints = (s) => [...s].map((c) => c.codePointAt(0).toString(16)).join(' ');
const find = (name) => {
  const r = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [name], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.split(/\r?\n/)[0].trim() : null;
};
const makeblastdb = find('makeblastdb');
const blastn = find('blastn');
if (!makeblastdb || !blastn) {
  console.log('BLAST+ was not found on PATH; nothing to probe.');
  process.exit(0);
}
console.log(`platform ${process.platform}; blastn ${brief(spawnSync(blastn, ['-version'], { encoding: 'utf8' }).stdout)}`);
if (process.platform === 'win32') console.log(`code page: ${brief(spawnSync('cmd.exe', ['/c', 'chcp'], { encoding: 'utf8' }).stdout)}`);

// a 200-letter sequence from a fixed generator, and a query that is a piece of it
let x = 12345;
const subject = Array.from({ length: 200 }, () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return 'ACGT'[x >> 16 & 3]; }).join('');
const query = subject.slice(50, 150);

// names with no space, so that the letters are the only thing that differs; one name with a space is probed apart
const kinds = [
  ['plain', 'plain_name', false],
  ['plain, with a space in the name', 'plain name', true],
  ['accented (letters the Western European code page holds)', `with_${String.fromCodePoint(0xe9, 0xe8, 0xfc)}_letters`, false],
  ['Arabic (letters that code page cannot hold)', `with_${String.fromCodePoint(0x639, 0x64a, 0x646, 0x629)}_letters`, false],
];
const base = mkdtempSync(join(process.env['RUNNER_TEMP'] ?? tmpdir(), 'blastprobe-'));
const run = (cmd, args, cwd) => spawnSync(cmd, args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 120000 });
const hits = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).length : 0);
const table = [];

for (const [kind, name, withSpace] of kinds) {
  const dir = join(base, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'subject.fa'), `>s1\n${subject}\n`);
  writeFileSync(join(dir, 'q.fa'), `>q1\n${query}\n`);
  console.log(`\n=== ${kind}: folder name code points ${codePoints(name)}`);
  const report = (label, ok, detail) => { table.push([kind, label, ok ? 'works' : 'FAILS']); console.log(`  ${label}: ${ok ? 'works' : 'FAILS'}${detail ? ` (${detail})` : ''}`); };

  // A: every path absolute, as the adapter passes a database chosen by the person
  let r = run(makeblastdb, ['-in', join(dir, 'subject.fa'), '-dbtype', 'nucl', '-out', join(dir, 'dbA'), '-parse_seqids'], base);
  report('A1 makeblastdb, absolute -in and -out, cwd elsewhere', r.status === 0 && existsSync(join(dir, 'dbA.nsq')), r.status === 0 ? '' : `exit ${r.status}: ${brief(r.stderr || r.stdout)}`);
  r = run(blastn, ['-query', join(dir, 'q.fa'), '-db', join(dir, 'dbA'), '-outfmt', '6', '-out', join(dir, 'outA.tsv')], base);
  report('A2 blastn, absolute -query, -db and -out, cwd elsewhere', r.status === 0 && hits(join(dir, 'outA.tsv')) > 0, r.status === 0 ? `${hits(join(dir, 'outA.tsv'))} hit line(s)` : `exit ${r.status}: ${brief(r.stderr || r.stdout)}`);

  if (withSpace) {
    // BLAST+ reads a space in -db as the end of one database name; a name with a space has to carry its own double quotes
    const q = (t) => `"${t}"`;
    r = run(makeblastdb, ['-in', join(dir, 'subject.fa'), '-dbtype', 'nucl', '-out', q(join(dir, 'dbQ')), '-parse_seqids'], base);
    report('A1q makeblastdb, absolute, -out inside double quotes', r.status === 0 && existsSync(join(dir, 'dbQ.nsq')), r.status === 0 ? '' : `exit ${r.status}: ${brief(r.stderr || r.stdout)}`);
  }

  // B: working folder is the cwd and every name is relative and plain (what the adapter does for temporary files)
  r = run(makeblastdb, ['-in', 'subject.fa', '-dbtype', 'nucl', '-out', 'dbB', '-parse_seqids'], dir);
  report('B1 makeblastdb, cwd = the folder, relative names', r.status === 0 && existsSync(join(dir, 'dbB.nsq')), r.status === 0 ? '' : `exit ${r.status}: ${brief(r.stderr || r.stdout)}`);
  r = run(blastn, ['-query', 'q.fa', '-db', 'dbB', '-outfmt', '6', '-out', 'outB.tsv'], dir);
  report('B2 blastn, cwd = the folder, relative names', r.status === 0 && hits(join(dir, 'outB.tsv')) > 0, r.status === 0 ? `${hits(join(dir, 'outB.tsv'))} hit line(s)` : `exit ${r.status}: ${brief(r.stderr || r.stdout)}`);

  // C: the database lives in the folder, the search runs from a plain folder with the database given by its absolute path
  r = run(blastn, ['-query', join(dir, 'q.fa'), '-db', join(dir, 'dbB'), '-outfmt', '6', '-out', join(base, `outC-${table.length}.tsv`)], base);
  report('C1 blastn from elsewhere, -db absolute', r.status === 0 && hits(join(base, `outC-${table.length}.tsv`)) > 0, r.status === 0 ? '' : `exit ${r.status}: ${brief(r.stderr || r.stdout)}`);

  if (withSpace) {
    r = run(blastn, ['-query', join(dir, 'q.fa'), '-db', `"${join(dir, 'dbB')}"`, '-outfmt', '6', '-out', join(base, `outCq-${table.length}.tsv`)], base);
    report('C1q blastn from elsewhere, -db absolute inside double quotes', r.status === 0 && hits(join(base, `outCq-${table.length}.tsv`)) > 0, r.status === 0 ? '' : `exit ${r.status}: ${brief(r.stderr || r.stdout)}`);
  }

  // D: blastdbcmd -info on the database by its absolute path (what the adapter reads a database with)
  const cmd = find('blastdbcmd');
  if (cmd) {
    r = run(cmd, ['-db', join(dir, 'dbB'), '-info'], base);
    report('D1 blastdbcmd -info, -db absolute', r.status === 0 && /sequences/i.test(r.stdout), r.status === 0 ? '' : `exit ${r.status}: ${brief(r.stderr || r.stdout)}`);
  }
}

console.log('\n=== summary');
for (const [kind, label, result] of table) console.log(`${result.padEnd(6)} ${kind} :: ${label}`);
try { rmSync(base, { recursive: true, force: true }); } catch { /* the folder is only a probe's */ }
process.exit(0);
