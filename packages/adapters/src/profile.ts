import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/** All private, per-user storage lives under one directory. */
export class ProfilePaths {
  constructor(readonly root: string) {}
  get indexDb(): string {
    return join(this.root, 'index.db');
  }
  get casesDir(): string {
    return join(this.root, 'cases');
  }
  get backupsDir(): string {
    return join(this.root, 'backups');
  }
  caseDir(caseId: string): string {
    if (!/^[A-Za-z0-9._-]+$/.test(caseId)) throw new Error('Invalid case id.');
    return join(this.casesDir, caseId);
  }
  ensure(): void {
    mkdirSync(this.casesDir, { recursive: true });
    mkdirSync(this.backupsDir, { recursive: true });
  }
}
