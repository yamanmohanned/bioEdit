import { Inject, Injectable } from '@nestjs/common';
import { statSync } from 'node:fs';
import { basename } from 'node:path';
import type { FileGrant, LaunchFiles, PickOpenResult, PickSaveResult } from '@seqstudio/contracts';
import { DIALOGS, IDS, type DialogPort, type IdSource } from './tokens.js';
import { AppFailure } from './errors.js';

interface Grant {
  path: string;
  name: string;
  mode: 'open' | 'save';
  /** dev:ino:size at the time of the grant. An open grant is only honoured for the same file. */
  identity: string | null;
}

/**
 * Scoped file handles. The renderer receives an opaque grant ID and a file name only; the path stays in
 * trusted code and is revalidated on each use.
 */
@Injectable()
export class GrantService {
  private readonly grants = new Map<string, Grant>();
  constructor(
    @Inject(DIALOGS) private readonly dialogs: DialogPort,
    @Inject(IDS) private readonly ids: IdSource,
  ) {}

  private remember(path: string, mode: 'open' | 'save'): FileGrant {
    let identity: string | null = null;
    let size = 0;
    try {
      const st = statSync(path);
      identity = `${st.dev}:${st.ino}:${st.size}`;
      size = st.size;
    } catch {
      if (mode === 'open') throw new AppFailure('IO_ERROR', 'That file cannot be read.', 'Choose another file.');
    }
    const grantId = `g-${this.ids.next()}`;
    if (this.grants.size > 1000) this.grants.delete(this.grants.keys().next().value as string);
    this.grants.set(grantId, { path, name: basename(path), mode, identity });
    return { grantId, name: basename(path), size };
  }

  /** Register a path chosen by a trusted caller (a dialog or a test harness). */
  grantOpen(path: string): FileGrant {
    return this.remember(path, 'open');
  }
  grantSave(path: string): FileGrant {
    return this.remember(path, 'save');
  }

  private launch: FileGrant[] = [];
  /** Remember files the program was started with. Paths that cannot be read are skipped. */
  queueLaunchPaths(paths: string[]): number {
    let queued = 0;
    for (const p of paths.slice(0, 20)) {
      try {
        this.launch.push(this.grantOpen(p));
        queued++;
      } catch {
        /* an argument that is not a readable file is ignored */
      }
    }
    return queued;
  }
  takeLaunch(): LaunchFiles {
    const grants = this.launch;
    this.launch = [];
    return { grants };
  }

  async pickOpen(multiple: boolean, kind?: 'sequence' | 'blast-database' | 'fasta' | 'newick' | 'blast-xml'): Promise<PickOpenResult> {
    const paths = await this.dialogs.pickOpen(multiple, kind);
    if (!paths || paths.length === 0) return { cancelled: true };
    return { cancelled: false, grants: paths.map((p) => this.grantOpen(p)) };
  }
  async pickSave(suggestedName: string, kind: 'fasta' | 'report' | 'backup' | 'case' | 'clustal' | 'phylip' | 'stockholm' | 'msf' | 'nexus' | 'genbank' | 'embl' | 'gff3' | 'fastq' | 'blast' | 'newick' | 'svg' | 'png' | 'html' | 'csv'): Promise<PickSaveResult> {
    const p = await this.dialogs.pickSave(suggestedName, kind);
    if (!p) return { cancelled: true };
    return { cancelled: false, grant: this.grantSave(p) };
  }

  resolve(grantId: string, mode: 'open' | 'save'): string {
    const g = this.grants.get(grantId);
    if (!g || g.mode !== mode) {
      throw new AppFailure('GRANT_INVALID', 'That file selection is no longer valid.', 'Choose the file again.');
    }
    if (mode === 'open') {
      try {
        const st = statSync(g.path);
        if (g.identity !== `${st.dev}:${st.ino}:${st.size}`) {
          throw new AppFailure('GRANT_INVALID', 'The file changed after you chose it.', 'Choose the file again.');
        }
      } catch (e) {
        if (e instanceof AppFailure) throw e;
        throw new AppFailure('IO_ERROR', 'The file can no longer be read.', 'Choose the file again.');
      }
    }
    return g.path;
  }
  name(grantId: string): string {
    return this.grants.get(grantId)?.name ?? 'file';
  }
}
