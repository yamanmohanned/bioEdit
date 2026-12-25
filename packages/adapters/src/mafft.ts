import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

/**
 * Adapter for the MAFFT multiple sequence aligner (https://mafft.cbrc.jp/alignment/software/, BSD-style licence), run as an
 * external program. Nothing is bundled: the executable is found on PATH (or named by `SEQSTUDIO_MAFFT`), started with a fixed
 * argument array and no shell, a time limit, and a private temporary folder that is removed afterwards. Input is written as FASTA
 * with synthetic names (`s1`, `s2`, ...) so a header can never be read as a command line option or leak into the engine.
 */
export interface MafftLocation { path: string; version: string }

export function findMafft(env: NodeJS.ProcessEnv = process.env): MafftLocation | null {
  const names = process.platform === 'win32' ? ['mafft.bat', 'mafft.exe', 'mafft.cmd'] : ['mafft'];
  const candidates: string[] = [];
  if (env['SEQSTUDIO_MAFFT']) candidates.push(env['SEQSTUDIO_MAFFT']);
  for (const dir of (env['PATH'] ?? '').split(delimiter)) if (dir) for (const n of names) candidates.push(join(dir, n));
  for (const c of candidates) {
    try {
      if (!existsSync(c) || !statSync(c).isFile()) continue;
      const r = spawnSync(c, ['--version'], { encoding: 'utf8', timeout: 10_000, windowsHide: true });
      const text = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
      const m = /v?(\d+\.\d+[^\s]*)/.exec(text);
      if (m) return { path: c, version: m[1] as string };
    } catch { /* not runnable */ }
  }
  return null;
}

export interface MafftRun { rows: string[]; version: string; elapsedMs: number; argv: string[] }

export function runMafft(loc: MafftLocation, seqs: string[], o: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<MafftRun> {
  const dir = mkdtempSync(join(tmpdir(), 'sstudio-mafft-'));
  const input = join(dir, 'in.fa');
  writeFileSync(input, seqs.map((s, i) => `>s${i + 1}\n${s}\n`).join(''));
  const argv = ['--auto', '--preservecase', '--thread', '1', '--quiet', input];
  const started = Date.now();
  return new Promise<MafftRun>((resolve, reject) => {
    const child = spawn(loc.path, argv, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '', err = '', done = false;
    const finish = (fn: () => void) => { if (done) return; done = true; clearTimeout(timer); rmSync(dir, { recursive: true, force: true }); fn(); };
    const timer = setTimeout(() => { child.kill(); finish(() => reject(new Error('MAFFT did not finish in time and was stopped.'))); }, o.timeoutMs ?? 300_000);
    o.signal?.addEventListener('abort', () => { child.kill(); finish(() => reject(new Error('The alignment was cancelled.'))); });
    child.stdout.on('data', (d: Buffer) => { out += d.toString('latin1'); if (out.length > 200_000_000) { child.kill(); finish(() => reject(new Error('MAFFT output is too large.'))); } });
    child.stderr.on('data', (d: Buffer) => { if (err.length < 4000) err += d.toString('utf8'); });
    child.on('error', () => finish(() => reject(new Error('MAFFT could not be started.'))));
    child.on('close', (code) => finish(() => {
      if (code !== 0) { reject(new Error(`MAFFT stopped with exit code ${code}.`)); return; }
      const rows: string[] = [];
      for (const line of out.split(/\r?\n/)) {
        if (line.startsWith('>')) rows.push('');
        else if (line.length > 0 && rows.length > 0) rows[rows.length - 1] += line.trim();
      }
      resolve({ rows, version: loc.version, elapsedMs: Date.now() - started, argv: argv.slice(0, -1) });
    }));
  });
}

