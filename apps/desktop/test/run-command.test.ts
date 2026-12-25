/**
 * How the build and packaging scripts start a command (scripts/run-command.mjs). On Windows `pnpm` and `npx` need cmd.exe, and with
 * a plain `shell: true` a path with a space was split in two (CI job non-ascii-build, run 51723424142: "Cannot find module
 * 'D:\a\_temp\checkout'"). The plan is a pure function, so these tests run on any system and state what is passed on Windows.
 */
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM helper without declarations
import { plan } from '../../../scripts/run-command.mjs';

const node = 'C:\\Program Files\\nodejs\\node.exe';
const arabic = String.fromCodePoint(0x639, 0x64a, 0x646, 0x629);

describe('run-command plan', () => {
  it('starts everything directly, with no shell, on other systems', () => {
    expect(plan('pnpm', ['a b', 'c'], 'linux', '/usr/bin/node')).toEqual({ file: 'pnpm', args: ['a b', 'c'], shell: false });
    expect(plan('pnpm', ['a b'], 'darwin', '/usr/bin/node')).toEqual({ file: 'pnpm', args: ['a b'], shell: false });
  });

  it('starts Node itself directly on Windows even when its own path or the script path has spaces or Arabic letters', () => {
    const script = `D:\\a\\_temp\\checkout ${arabic}\\sequence studio\\scripts\\build.mjs`;
    expect(plan(node, [script], 'win32', node)).toEqual({ file: node, args: [script], shell: false });
  });

  it('puts an argument with a space (or another character cmd.exe reads) in double quotes and leaves plain ones alone, on Windows', () => {
    const stage = `D:\\a\\_temp\\checkout ${arabic}\\sstudio-stage-1`;
    expect(plan('pnpm', ['--filter', '@seqstudio/desktop', 'deploy', '--prod', '--legacy', stage], 'win32', node)).toEqual({
      file: 'pnpm', args: ['--filter', '@seqstudio/desktop', 'deploy', '--prod', '--legacy', `"${stage}"`], shell: true,
    });
    expect(plan('npx', ['tsc', '-b'], 'win32', node).args).toEqual(['tsc', '-b']);
    expect(plan('pnpm', ['a&b', 'c,d', 'e(f)', ''], 'win32', node).args).toEqual(['"a&b"', '"c,d"', '"e(f)"', '""']);
    expect(plan('C:\\Program Files\\pnpm\\pnpm.cmd', ['x'], 'win32', node).file).toBe('"C:\\Program Files\\pnpm\\pnpm.cmd"');
  });

  it('refuses, on Windows, an argument with a double quote or a percent sign instead of passing it wrongly', () => {
    expect(() => plan('pnpm', ['a"b'], 'win32', node)).toThrow(/double quote or a percent sign/);
    expect(() => plan('pnpm', ['%TEMP%\\x'], 'win32', node)).toThrow(/double quote or a percent sign/);
    expect(plan('pnpm', ['a"b%c'], 'linux', '/usr/bin/node').shell).toBe(false);
  });

  it('runs a real command with an argument that has spaces and Arabic letters, and the command receives it as one argument', () => {
    const arg = `with spaces ${arabic} and ,commas; & more`;
    const p = plan(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(process.argv.slice(1)))', arg]);
    const r = spawnSync(p.file, p.args, { shell: p.shell, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual([arg]);
  });
});
