/**
 * The folder copy used by the build and the packaging (scripts/copy-tree.mjs). It exists because `fs.cpSync` garbled or crashed on a
 * Windows destination with letters outside plain ASCII; these tests check what it must keep of `cpSync`: names, nested folders, bytes,
 * the permission bits, the filter (called for the root too, skipping a whole folder), merging into an existing folder. On Windows
 * the folder names below hold Arabic letters, built from code points so that no such letter is written in this file.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM helper without declarations
import { copyTree } from '../../../scripts/copy-tree.mjs';

const work = mkdtempSync(join(tmpdir(), 'copy-tree-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));
const arabic = String.fromCodePoint(0x639, 0x64a, 0x646, 0x629);

function sample(root: string): void {
  mkdirSync(join(root, 'a', 'b'), { recursive: true });
  mkdirSync(join(root, 'empty'), { recursive: true });
  mkdirSync(join(root, 'skip me'), { recursive: true });
  writeFileSync(join(root, 'top.txt'), 'top');
  writeFileSync(join(root, 'a', 'one.bin'), Buffer.from([0, 1, 2, 255, 254]));
  writeFileSync(join(root, 'a', 'b', `${arabic}.txt`), 'letters');
  writeFileSync(join(root, 'a', 'b', 'x.map'), 'map');
  writeFileSync(join(root, 'skip me', 'inside.txt'), 'inside');
  chmodSync(join(root, 'a', 'one.bin'), 0o755);
}
const tree = (root: string, rel = ''): string[] => readdirSync(join(root, rel), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? [`${join(rel, e.name)}/`, ...tree(root, join(rel, e.name))] : [join(rel, e.name)])).sort();

describe('copyTree', () => {
  it('copies names, nested and empty folders and bytes into a destination named with Arabic letters and spaces', () => {
    const src = join(work, 'src1');
    sample(src);
    const dest = join(work, `${arabic} with spaces`, 'out');
    copyTree(src, dest);
    expect(tree(dest)).toEqual(tree(src));
    expect(readFileSync(join(dest, 'a', 'one.bin')).equals(Buffer.from([0, 1, 2, 255, 254]))).toBe(true);
    expect(readFileSync(join(dest, 'a', 'b', `${arabic}.txt`), 'utf8')).toBe('letters');
    expect(readdirSync(join(work, `${arabic} with spaces`))).toEqual(['out']);
  });

  it.skipIf(process.platform === 'win32')('keeps the permission bits of a file', () => {
    const src = join(work, 'src2');
    sample(src);
    copyTree(src, join(work, 'dest2'));
    expect(statSync(join(work, 'dest2', 'a', 'one.bin')).mode & 0o777).toBe(0o755);
    expect(statSync(join(work, 'dest2', 'top.txt')).mode & 0o777).toBe(statSync(join(src, 'top.txt')).mode & 0o777);
  });

  it('calls the filter for the root too, and a false answer skips that file or that whole folder', () => {
    const src = join(work, 'src3');
    sample(src);
    const seen: string[] = [];
    copyTree(src, join(work, 'dest3'), (from: string) => {
      seen.push(from);
      return !from.endsWith('.map') && !from.endsWith('skip me');
    });
    expect(seen[0]).toBe(src);
    expect(tree(join(work, 'dest3'))).toEqual(['a/', join('a', 'b') + '/', join('a', 'b', `${arabic}.txt`), join('a', 'one.bin'), 'empty/', 'top.txt'].sort());
    expect(existsSync(join(work, 'dest3', 'skip me'))).toBe(false);
    expect(seen.some((p) => p.includes('inside.txt'))).toBe(false);
  });

  it('copies a single file, and merges into a folder that already holds other files', () => {
    const src = join(work, 'src4');
    sample(src);
    const dest = join(work, 'dest4');
    mkdirSync(join(dest, 'a'), { recursive: true });
    writeFileSync(join(dest, 'a', 'keep.txt'), 'kept');
    copyTree(src, dest);
    expect(readFileSync(join(dest, 'a', 'keep.txt'), 'utf8')).toBe('kept');
    expect(existsSync(join(dest, 'a', 'one.bin'))).toBe(true);
    copyTree(join(src, 'top.txt'), join(work, 'single.txt'));
    expect(readFileSync(join(work, 'single.txt'), 'utf8')).toBe('top');
  });

  it.skipIf(process.platform === 'win32')('refuses a link with its path instead of copying it as a file', () => {
    const src = join(work, 'src5');
    sample(src);
    symlinkSync(join(src, 'top.txt'), join(src, 'link.txt'));
    expect(() => copyTree(src, join(work, 'dest5'))).toThrow(/link\.txt.*is a link/);
  });
});
