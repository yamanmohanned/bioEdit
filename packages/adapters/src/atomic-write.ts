import {
  closeSync, copyFileSync, fsyncSync, linkSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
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
  /** Keep the file that is about to be replaced under another name, so it can be put back. Defaults to a hard link, else a copy. */
  keepPrior?(dest: string, backup: string): void;
  /** Put the kept file back in its place. Defaults to a rename. */
  restorePrior?(backup: string, dest: string): void;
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
  keepPrior(dest, backup) {
    try {
      linkSync(dest, backup);
    } catch {
      // some drives (exFAT, network shares) have no hard links
      copyFileSync(dest, backup);
    }
  },
  restorePrior: (backup, dest) => renameSync(backup, dest),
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
  let priorKept: string | null = null;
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
    verifyWritten(ops.readBack(temp), data, digest, 'Nothing was kept.');
    const now = fingerprint(dest);
    if (opts.overwrite) {
      if (now !== before) throw new ExportError('DESTINATION_CHANGED', 'The destination changed while exporting. Nothing was replaced.', 'Run the export again.');
      if (before) {
        // the old file stays reachable under another name until the new one has been read back from its final place
        priorKept = join(dirname(resolve(dest)), `.${basename(dest)}.${randomUUID().slice(0, 8)}.prior`);
        try {
          (ops.keepPrior ?? realWriteOps.keepPrior)?.(dest, priorKept);
        } catch {
          priorKept = null;
          throw new ExportError('STORAGE_FAILED', 'The existing file could not be set aside safely. Nothing was replaced.', 'Free some space or choose another name.');
        }
      }
      ops.replace(temp, dest);
      try {
        verifyWritten(ops.readBack(dest), data, digest, 'The previous file was put back.');
      } catch (e) {
        if (priorKept) (ops.restorePrior ?? realWriteOps.restorePrior)?.(priorKept, dest);
        throw e;
      }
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
    if (!opts.overwrite) {
      try {
        verifyWritten(ops.readBack(dest), data, digest, 'The new file was not kept.');
      } catch (e) {
        ops.remove(dest); // it was created by this export alone, so nothing else is lost
        throw e;
      }
    }
    return { bytes: data.length, digest };
  } finally {
    ops.remove(temp);
    if (priorKept) ops.remove(priorKept);
  }
}

/** Compare what was read back with what was meant to be written; a short read is reported as truncation, not as a mismatch. */
function verifyWritten(read: Uint8Array, data: Uint8Array, digest: string, outcome: string): void {
  if (read.length < data.length) {
    throw new ExportError(
      'IO_ERROR',
      `The file was cut short: ${read.length.toLocaleString('en-US')} of ${data.length.toLocaleString('en-US')} bytes reached the disk. ${outcome}`,
      'Check free space and try again, or choose another location.',
    );
  }
  if (sha256(read) !== digest) {
    throw new ExportError('IO_ERROR', `The written data did not verify. ${outcome}`, 'Try again or choose another location.');
  }
}
