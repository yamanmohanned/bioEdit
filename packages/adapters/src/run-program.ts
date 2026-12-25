import { spawn } from 'node:child_process';

export interface RunProgramOptions {
  cwd: string;
  timeoutMs: number;
  signal?: AbortSignal | undefined;
  maxOut?: number;
  /** The program's name in the messages: "BLAST+", "IQ-TREE". */
  label: string;
  /** How the program is named in "could not be started": "A BLAST+ program", "IQ-TREE". */
  startedAs?: string;
  /** Called with every complete line the program writes to its standard output, as it arrives. */
  onLine?: ((line: string) => void) | undefined;
}

export interface RunProgramResult { stdout: string; stderr: string; code: number }

/**
 * Runs an external program with a fixed argument array and no shell, a time limit, a cap on its output and a stop. The answer to a
 * stop, a timeout or an oversize output is given only after the program has really ended: on Windows a running program holds its
 * working folder, so the caller could not remove the folder before that (found by the Windows run of the BLAST+ stop test). A
 * backstop answers anyway if the program does not end within 15 s of being killed.
 */
export function runProgram(tool: string, args: string[], o: RunProgramOptions): Promise<RunProgramResult> {
  return new Promise((resolve, reject) => {
    if (o.signal?.aborted) { reject(new Error('Stopped.')); return; }
    const child = spawn(tool, args, { cwd: o.cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false });
    let out = '', err = '', done = false, pending = '';
    let why: Error | null = null;
    let backstop: NodeJS.Timeout | undefined;
    const finish = (fn: () => void) => { if (done) return; done = true; clearTimeout(timer); clearTimeout(backstop); o.signal?.removeEventListener('abort', onAbort); fn(); };
    const halt = (e: Error) => {
      if (why) return;
      why = e;
      child.kill();
      backstop = setTimeout(() => finish(() => reject(e)), 15_000);
    };
    const timer = setTimeout(() => halt(new Error(`${o.label} did not finish in time and was stopped.`)), o.timeoutMs);
    const onAbort = () => halt(new Error('Stopped.'));
    o.signal?.addEventListener('abort', onAbort);
    child.stdout.on('data', (d: Buffer) => {
      const text = d.toString('utf8');
      out += text;
      if (out.length > (o.maxOut ?? 400_000_000)) halt(new Error(`The ${o.label} output is too large.`));
      if (o.onLine) {
        pending += text;
        let k: number;
        while ((k = pending.indexOf('\n')) >= 0) { o.onLine(pending.slice(0, k).replace(/\r$/, '')); pending = pending.slice(k + 1); }
      }
    });
    child.stderr.on('data', (d: Buffer) => { if (err.length < 8000) err += d.toString('utf8'); });
    child.on('error', () => finish(() => reject(why ?? new Error(`${o.startedAs ?? o.label} could not be started.`))));
    child.on('close', (code) => finish(() => (why ? reject(why) : resolve({ stdout: out, stderr: err, code: code ?? -1 }))));
  });
}
