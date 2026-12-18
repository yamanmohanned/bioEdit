import {
  closeSync, fsyncSync, linkSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { sha256 } from './hash.js';

export class ExportError extends Error {
  constructor(
    readonly code: 'DESTINATION_EXISTS' | 'DESTINATION_CHANGED' | 'IO_ERROR' | 'PROTECTED' | 'STORAGE_FAILED',
    message: string,
    readonly action?: string,
  ) {
    super(message);
  }
}

/** Seam for fault injection in tests (full disk, interruption). Production uses the real file system. */
export interface WriteOps {
  writeTemp(path: string, data: Uint8Array): void;
  readBack(path: string): Buffer;
  linkExclusive(temp: string, dest: string): void;
  replace(temp: string, dest: string): void;
  remove(path: string): void;
}

export const realWriteOps: WriteOps = {
  writeTemp(path, data) {
    const fd = openSync(path, 'wx', 0o600);
    try {
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  },
  readBack: (p) => readFileSync(p),
  linkExclusive: (t, d) => linkSync(t, d),
  replace: (t, d) => renameSync(t, d),
  remove: (p) => rmSync(p, { force: true }),
};

function identity(path: string): string | null {
  try {
    const s = statSync(path);
    return `${s.dev}:${s.ino}`;
  } catch {
    return null;
  }
}

/** Detects a replaced or rewritten file: inode numbers are reused at once, so size and change times are included. */
function fingerprint(path: string): string | null {
  try {
    const s = statSync(path, { bigint: true });
    return `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
  } catch {
    return null;
  }
}

function canonical(path: string): string {
  const abs = resolve(path);
  try {
    return realpathSync(abs);
  } catch {
    try {
      return join(realpathSync(dirname(abs)), basename(abs));
    } catch {
      return abs;
    }
  }
}

/** True if `dest` is, or aliases, any protected file (symlink, hard link) or sits inside a protected directory. */
export function isProtected(dest: string, protectedPaths: readonly string[], protectedDirs: readonly string[] = []): boolean {
  const d = canonical(dest);
  const di = identity(d);
  for (const p of protectedPaths) {
    if (canonical(p) === d) return true;
    const pi = identity(p);
    if (di && pi && di === pi) return true;
  }
  for (const dir of protectedDirs) {
    const c = canonical(dir);
    if (d === c || d.startsWith(c + sep)) return true;
  }
  return false;
}

export interface AtomicWriteResult {
  bytes: number;
  digest: string;
}

/**
 * Write `data` to a verified temporary file in the destination directory, then make it visible.
 * Without `overwrite` the final step is an exclusive hard link, so an existing file is never replaced,
 * even if one appears while writing. A failure removes the temporary file and leaves any prior file intact.
 */
export function writeAtomic(
  dest: string,
  data: Uint8Array,
  opts: { overwrite: boolean; protectedPaths?: readonly string[]; protectedDirs?: readonly string[]; ops?: WriteOps },
): AtomicWriteResult {
  const ops = opts.ops ?? realWriteOps;
  if (isProtected(dest, opts.protectedPaths ?? [], opts.protectedDirs ?? [])) {
    throw new ExportError(
      'PROTECTED',
      'That destination is the original source file or a private storage location. It was not touched.',
      'Choose a different file name or folder.',
    );
  }
  const before = fingerprint(dest);
  if (before && !opts.overwrite) {
    throw new ExportError('DESTINATION_EXISTS', 'A file with that name already exists. Nothing was written.', 'Choose another name, or confirm replacing it.');
  }
  if (before) {
    const st = lstatSync(dest);
    if (st.isDirectory()) throw new ExportError('IO_ERROR', 'The destination is a folder.', 'Choose a file name.');
  }
  const digest = sha256(data);
  const temp = join(dirname(resolve(dest)), `.${basename(dest)}.${randomUUID().slice(0, 8)}.part`);
  try {
    try {
      ops.writeTemp(temp, data);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'ENOSPC') throw new ExportError('STORAGE_FAILED', 'There is not enough free disk space. Nothing was written.', 'Free some space or choose another drive.');
      if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS' || code === 'ENOENT') {
        throw new ExportError('IO_ERROR', 'The destination folder cannot be written. Nothing was written.', 'Choose a folder you can write to.');
      }
      throw new ExportError('IO_ERROR', `Writing failed (${code ?? 'unknown'}). Nothing was written.`, 'Try again or choose another location.');
    }
    if (sha256(ops.readBack(temp)) !== digest) {
      throw new ExportError('IO_ERROR', 'The written data did not verify. Nothing was kept.', 'Try again or choose another location.');
    }
    const now = fingerprint(dest);
    if (opts.overwrite) {
      if (now !== before) throw new ExportError('DESTINATION_CHANGED', 'The destination changed while exporting. Nothing was replaced.', 'Run the export again.');
      ops.replace(temp, dest);
    } else {
      try {
        ops.linkExclusive(temp, dest);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') {
          throw new ExportError('DESTINATION_EXISTS', 'A file with that name appeared while exporting. It was not replaced.', 'Choose another name.');
        }
        throw e;
      }
      ops.remove(temp);
    }
    if (sha256(ops.readBack(dest)) !== digest) {
      throw new ExportError('IO_ERROR', 'The saved file does not match what was written.', 'Export again to another location.');
    }
    return { bytes: data.length, digest };
  } finally {
    ops.remove(temp);
  }
}
