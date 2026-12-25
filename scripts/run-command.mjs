// Runs a command for the build and the packaging scripts, with the arguments the scripts give, in a way that holds when a path has
// spaces or letters outside plain ASCII (the checkout folder, the temporary folder).
//
// Node itself (`process.execPath`) is started directly, with no shell. `pnpm` and `npx` are `.cmd` files on Windows and need cmd.exe;
// with `shell: true` Node joins the arguments with plain spaces, so a path with a space was split into two arguments (the build in a
// checkout folder with a space ended with "Cannot find module 'D:\a\_temp\checkout'", CI job non-ascii-build, run 51723424142).
// For cmd.exe every argument that holds a space or a character cmd.exe reads is put in double quotes. A double quote or a percent sign
// cannot be passed safely that way (a quote ends the quoting, `%NAME%` is expanded inside quotes), so such an argument is refused.
import { spawnSync } from 'node:child_process';

const NEEDS_QUOTES = /[\s&|<>^()!,;=]/;

/** What to start for `cmd args`: `{ file, args, shell }`, as `spawnSync` takes them. Pure; `platform` and `execPath` are parameters for the tests. */
export function plan(cmd, args, platform = process.platform, execPath = process.execPath) {
  if (platform !== 'win32' || cmd === execPath) return { file: cmd, args, shell: false };
  const quote = (a) => {
    if (/["%]/.test(a)) throw new Error(`cannot pass an argument with a double quote or a percent sign to cmd.exe: ${a}`);
    return NEEDS_QUOTES.test(a) || a === '' ? `"${a}"` : a;
  };
  return { file: quote(cmd), args: args.map(quote), shell: true };
}

/** Runs `cmd args` with its output shown. Ends the process with the command's exit code when it fails. */
export function runCommand(cmd, args, cwd) {
  const p = plan(cmd, args);
  const r = spawnSync(p.file, p.args, { cwd, stdio: 'inherit', shell: p.shell });
  if (r.error || r.status !== 0) {
    console.error(`\nFailed: ${cmd} ${args.join(' ')}${r.error ? ` (${r.error.message})` : ''}`);
    process.exit(r.status ?? 1);
  }
}
