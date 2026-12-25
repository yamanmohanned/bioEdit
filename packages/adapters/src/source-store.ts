import { mkdirSync, readdirSync, rmSync, writeFileSync, openSync, fsyncSync, closeSync, existsSync, readFileSync } from 'node:fs';
import { renameRetry } from './atomic-write.js';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { sha256 } from './hash.js';

export class SourceMissingError extends Error {
  constructor(readonly digest: string) {
    super('The stored source snapshot is missing.');
  }
}
export class SourceMismatchError extends Error {
  constructor(readonly digest: string, readonly actual: string) {
    super('The stored source snapshot no longer matches its digest.');
  }
}

/**
 * Immutable store of exact source bytes, addressed by SHA-256. Bytes are written to a staging file, verified,
 * and only then renamed into place, so a name in the store always refers to complete, verified content.
 */
export class SourceStore {
  private readonly dir: string;
  private readonly staging: string;
  constructor(caseDir: string) {
    this.dir = join(caseDir, 'sources');
    this.staging = join(this.dir, 'staging');
    mkdirSync(this.staging, { recursive: true });
  }
  pathFor(digest: string): string {
    return join(this.dir, `${digest}.src`);
  }
  has(digest: string): boolean {
    return existsSync(this.pathFor(digest));
  }
  /** The digests of every file in the store (by name only; each is checked when it is read). */
  digests(): string[] {
    return readdirSync(this.dir).filter((f) => /^[0-9a-f]{64}\.src$/.test(f)).map((f) => f.slice(0, 64)).sort();
  }
  put(bytes: Uint8Array, digest = sha256(bytes)): string {
    if (sha256(bytes) !== digest) throw new SourceMismatchError(digest, sha256(bytes));
    const final = this.pathFor(digest);
    if (existsSync(final)) return digest;
    const part = join(this.staging, `${randomUUID()}.part`);
    const fd = openSync(part, 'wx', 0o600);
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    const back = readFileSync(part);
    if (sha256(back) !== digest) {
      rmSync(part, { force: true });
      throw new SourceMismatchError(digest, sha256(back));
    }
    renameRetry(part, final);
    return digest;
  }
  /** Read and verify. Never returns bytes that do not match the digest. */
  read(digest: string): Buffer {
    const p = this.pathFor(digest);
    if (!existsSync(p)) throw new SourceMissingError(digest);
    const b = readFileSync(p);
    const actual = sha256(b);
    if (actual !== digest) throw new SourceMismatchError(digest, actual);
    return b;
  }
  /** Remove partial files left by an interrupted import. Returns how many were removed. */
  recoverOrphans(): number {
    let n = 0;
    for (const f of readdirSync(this.staging)) {
      rmSync(join(this.staging, f), { force: true });
      n++;
    }
    return n;
  }
}
