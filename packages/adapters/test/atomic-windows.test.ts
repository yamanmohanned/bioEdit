/**
 * Behaviour that matters on Windows and on drives without hard links, driven through the injected seams so it runs on any host.
 * What this proves: the decision logic (retry only the transient lock codes and only on Windows; fall back to an exclusive copy
 * only for "no hard links" codes; compare names without case on Windows). What it does not prove: that a real Windows file
 * system raises exactly these codes. That is checked by the Windows workflow, see docs/update-2.1/windows-validation.md.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ExportError, isInside, linkOrCopyExclusive, renameRetry, samePath, writeAtomic, realWriteOps } from '../src/atomic-write.js';
import type { WriteOps } from '../src/atomic-write.js';

const err = (code: string) => Object.assign(new Error(code), { code });
const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'ss-aw-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('renameRetry', () => {
  it('on Windows, tries again while another program holds the file, then succeeds', () => {
    let calls = 0; const slept: number[] = [];
    renameRetry('a', 'b', { platform: 'win32', rename: () => { if (++calls < 4) throw err(['EPERM', 'EBUSY', 'EACCES'][calls - 1] as string); }, sleep: (ms) => slept.push(ms) });
    expect(calls).toBe(4);
    expect(slept).toEqual([60, 120, 180]);
  });
  it('gives up after the limit and raises the original error', () => {
    let calls = 0;
    expect(() => renameRetry('a', 'b', { platform: 'win32', attempts: 3, rename: () => { calls++; throw err('EBUSY'); }, sleep: () => undefined })).toThrow(/EBUSY/);
    expect(calls).toBe(3);
  });
  it('never retries a failure that waiting cannot cure', () => {
    for (const code of ['ENOENT', 'ENOSPC', 'EXDEV', 'EISDIR']) {
      let calls = 0;
      expect(() => renameRetry('a', 'b', { platform: 'win32', rename: () => { calls++; throw err(code); }, sleep: () => undefined })).toThrow(code);
      expect(calls).toBe(1);
    }
  });
  it('does not retry at all on other systems, where those codes mean a real refusal', () => {
    let calls = 0;
    expect(() => renameRetry('a', 'b', { platform: 'linux', rename: () => { calls++; throw err('EPERM'); }, sleep: () => undefined })).toThrow(/EPERM/);
    expect(calls).toBe(1);
  });
});

describe('linkOrCopyExclusive (drives without hard links)', () => {
  it('falls back to an exclusive copy when the drive has no hard links', () => {
    const d = tmp(); const t = join(d, 't'); const dest = join(d, 'dest');
    writeFileSync(t, 'ACGT');
    for (const code of ['EPERM', 'ENOTSUP', 'EXDEV', 'EINVAL']) {
      rmSync(dest, { force: true });
      linkOrCopyExclusive(t, dest, () => { throw err(code); });
      expect(readFileSync(dest, 'utf8')).toBe('ACGT');
    }
  });
  it('the copy still refuses to replace a file that is there (the exclusive guarantee holds)', () => {
    const d = tmp(); const t = join(d, 't'); const dest = join(d, 'dest');
    writeFileSync(t, 'NEW'); writeFileSync(dest, 'OLD');
    expect(() => linkOrCopyExclusive(t, dest, () => { throw err('EPERM'); })).toThrow(/EEXIST/);
    expect(readFileSync(dest, 'utf8')).toBe('OLD');
  });
  it('an existing destination is reported as such, not copied over', () => {
    const d = tmp(); const t = join(d, 't'); const dest = join(d, 'dest');
    writeFileSync(t, 'NEW'); writeFileSync(dest, 'OLD');
    expect(() => linkOrCopyExclusive(t, dest, () => { throw err('EEXIST'); })).toThrow(/EEXIST/);
    expect(readFileSync(dest, 'utf8')).toBe('OLD');
  });
  it('an unrelated failure is raised, not hidden by a copy', () => {
    const d = tmp(); const t = join(d, 't'); const dest = join(d, 'dest');
    writeFileSync(t, 'X');
    expect(() => linkOrCopyExclusive(t, dest, () => { throw err('ENOSPC'); })).toThrow(/ENOSPC/);
    expect(existsSync(dest)).toBe(false);
  });
  it('a whole export to a drive with no hard links writes, verifies and leaves no temporary file', () => {
    const d = tmp(); const dest = join(d, 'out.fasta');
    const ops: WriteOps = { ...realWriteOps, linkExclusive: (t, x) => linkOrCopyExclusive(t, x, () => { throw err('EPERM'); }) };
    const r = writeAtomic(dest, Buffer.from('>a\nACGT\n'), { overwrite: false, ops });
    expect(r.bytes).toBe(8);
    expect(readFileSync(dest, 'utf8')).toBe('>a\nACGT\n');
    expect(readdirSync(d)).toEqual(['out.fasta']);
  });
  it('an export that finds a file there on a drive with no hard links still refuses', () => {
    const d = tmp(); const dest = join(d, 'out.fasta');
    writeFileSync(dest, 'KEEP');
    const ops: WriteOps = { ...realWriteOps, linkExclusive: (t, x) => linkOrCopyExclusive(t, x, () => { throw err('EPERM'); }) };
    expect(() => writeAtomic(dest, Buffer.from('NEW'), { overwrite: false, ops })).toThrow(ExportError);
    expect(readFileSync(dest, 'utf8')).toBe('KEEP');
  });
});

describe('path comparison', () => {
  it('Windows and macOS ignore letter case; Linux does not', () => {
    expect(samePath('C:\\Cases\\Original.fasta', 'c:\\cases\\ORIGINAL.fasta', 'win32')).toBe(true);
    expect(samePath('/Users/a/X.fa', '/users/a/x.fa', 'darwin')).toBe(true);
    expect(samePath('/home/a/X.fa', '/home/a/x.fa', 'linux')).toBe(false);
  });
  it('a protected folder is matched by prefix on a whole name only', () => {
    expect(isInside('C:\\Data\\Private\\file', 'c:\\data\\private', 'win32', '\\')).toBe(true);
    expect(isInside('C:\\Data\\Private', 'c:\\data\\private', 'win32', '\\')).toBe(true);
    expect(isInside('C:\\Data\\PrivateExtra\\file', 'c:\\data\\private', 'win32', '\\')).toBe(false);
    expect(isInside('/a/bc/x', '/a/b', 'linux', '/')).toBe(false);
    expect(isInside('/a/b/x', '/a/b/', 'linux', '/')).toBe(true);
  });
});
