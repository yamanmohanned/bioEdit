import { Inject, Injectable } from '@nestjs/common';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  CaseStore, Db, ExportError, SourceStore, parseFasta, serializeFasta, sha256, writeAtomic, type WriteOps,
} from '@seqstudio/adapters';
import { statesEqual, ungap, type CaseState } from '@seqstudio/domain';
import type { BackupResult, ExportCheck, ExportResult } from '@seqstudio/contracts';
import { CaseManager, contentDigest } from './case-manager.service.js';
import { AppFailure } from './errors.js';
import { GrantService } from './grants.service.js';
import { CLOCK, IDS, type Clock, type IdSource } from './tokens.js';

/** Test seam for fault injection; production leaves it unset. */
export const WRITE_OPS = Symbol('WRITE_OPS');

function tsv(value: string): string {
  return value.replace(/[\t\r\n]+/g, ' ');
}

@Injectable()
export class ExportService {
  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(GrantService) private readonly grants: GrantService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(IDS) private readonly ids: IdSource,
    @Inject(WRITE_OPS) private readonly ops: WriteOps | null,
  ) {}

  run(args: {
    caseId: string; requestId: string; revision?: string | undefined; grantId: string;
    kind: 'aligned-fasta' | 'original-copy' | 'change-report'; includeSymbols?: boolean | undefined;
    includeHeaders?: boolean | undefined; overwrite?: boolean | undefined;
  }): ExportResult {
    const oc = this.cases.load(args.caseId);
    const hash = sha256(JSON.stringify(['export', args.caseId, args.revision ?? null, args.grantId, args.kind, args.includeSymbols ?? false, args.includeHeaders ?? false, args.overwrite ?? false]));
    const prior = oc.store.request(args.requestId);
    if (prior) {
      if (prior.payloadHash !== hash) throw new AppFailure('REQUEST_REUSED', 'That request ID was already used for a different export.');
      return prior.result as ExportResult;
    }
    const dest = this.grants.resolve(args.grantId, 'save');
    const revision = args.revision ?? oc.history.head;
    const src = oc.store.source();
    const protectedPaths: string[] = [oc.sources.pathFor(src.digest)];
    if (src.originPath) protectedPaths.push(src.originPath);
    const writeOpts = { overwrite: args.overwrite ?? false, protectedPaths, protectedDirs: [this.cases.paths.root], ...(this.ops ? { ops: this.ops } : {}) };
    const checks: ExportCheck[] = [];
    let data: Buffer;
    let state: CaseState | null = null;
    if (args.kind === 'original-copy') {
      data = oc.sources.read(src.digest);
    } else if (args.kind === 'aligned-fasta') {
      state = this.cases.stateOf(oc, revision);
      data = serializeFasta(state.records, { wrap: 0 });
    } else {
      data = this.report(oc, args.includeSymbols ?? false, args.includeHeaders ?? false);
    }
    const w = writeAtomic(dest, data, writeOpts);
    const written = readFileSync(dest);
    checks.push({ name: 'Destination digest', passed: sha256(written) === w.digest, detail: 'The saved file matches the bytes written.' });
    if (args.kind === 'original-copy') {
      checks.push({ name: 'Byte-identical to the original', passed: sha256(written) === src.digest, detail: 'The copy equals the stored snapshot of the imported file.' });
    }
    if (state) {
      // A fresh reader parses what was written and compares it with the revision's content.
      const back = parseFasta(written);
      const errs = back.issues.filter((i) => i.severity === 'error');
      checks.push({ name: 'Re-read without errors', passed: errs.length === 0, detail: errs[0]?.message ?? 'The exported file parses cleanly.' });
      const same =
        back.records.length === state.records.length &&
        back.records.every((r, i) => r.header === state!.records[i]!.header && r.seq === state!.records[i]!.row);
      checks.push({ name: 'Rows, order and headers match the revision', passed: same, detail: `${state.records.length} records compared.` });
      if (state.aligned) {
        const widths = new Set(back.records.map((r) => r.seq.length));
        checks.push({ name: 'Gap columns preserved', passed: widths.size === 1 && widths.has(state.width), detail: `${state.width} columns in every row.` });
      }
      const unchanged = back.records.every((r, i) => ungap(r.seq) === ungap(state!.records[i]!.row));
      checks.push({ name: 'Sequences unchanged by writing', passed: unchanged, detail: 'Ungapped sequences equal the revision.' });
    }
    let sourceUnchanged = false;
    try {
      sourceUnchanged = sha256(oc.sources.read(src.digest)) === src.digest;
    } catch {
      sourceUnchanged = false;
    }
    checks.push({ name: 'Original snapshot still verifies', passed: sourceUnchanged, detail: 'The stored copy of the imported file still matches its digest.' });
    if (src.originPath && existsSync(src.originPath)) {
      let diskSame = false;
      try {
        diskSame = sha256(readFileSync(src.originPath)) === src.digest;
      } catch { /* leave false */ }
      checks.push({ name: 'Original file on disk untouched', passed: diskSame, detail: diskSame ? 'The file you opened is byte-identical to the snapshot.' : 'The file on disk differs from the snapshot taken at import (changed outside this application).' });
    }
    const result: ExportResult = {
      fileName: basename(dest), bytes: w.bytes, digest: w.digest, revision, verified: checks.every((c) => c.passed), sourceUnchanged, checks,
    };
    const exportId = `x-${this.ids.next()}`;
    oc.store.db.tx(() => {
      oc.store.logExport(exportId, revision, args.kind, w.digest, w.bytes, this.clock.now());
      oc.store.logRequest(args.requestId, hash, result, this.clock.now());
    });
    return result;
  }

  /** Local change report: one row per committed change on the head path. Raw symbols and names are opt-in. */
  private report(oc: ReturnType<CaseManager['load']>, includeSymbols: boolean, includeHeaders: boolean): Buffer {
    const lines = ['revision\ttime\tkind\tauthor\trecord\talignment_start\talignment_end\tsequence_start\tsequence_end\told\tnew\tdecision\treason\tsummary'];
    const state = oc.history.state;
    const decisions = new Map(
      oc.store.db
        .all<{ resulting_revision: string; decision: string; reason: string | null }>('SELECT resulting_revision,decision,reason FROM decision WHERE resulting_revision IS NOT NULL')
        .map((d) => [d.resulting_revision, d] as const),
    );
    for (const n of oc.history.chain(oc.history.head)) {
      if (n.parent === null) continue;
      const num = oc.store.numberOf(n.id);
      const d = decisions.get(n.id);
      const alias = (id: string) => {
        const i = state.records.findIndex((r) => r.id === id);
        return includeHeaders ? tsv(this.cases.headerOf(oc, state, id)) : `Record ${i + 1}`;
      };
      const show = (s: string) => (includeSymbols ? tsv(s.slice(0, 500)) : `${ungap(s).length} symbol${ungap(s).length === 1 ? '' : 's'}`);
      const effects = n.effects.length > 0 ? n.effects : [null];
      for (const e of effects) {
        lines.push([
          num, n.createdAt, n.kind, n.author, e ? alias(e.recordId) : '', e ? e.alignment.start + 1 : '', e ? e.alignment.end : '',
          e ? e.sequenceBefore.start + 1 : '', e ? e.sequenceBefore.end : '', e ? show(e.before) : '', e ? show(e.after) : '',
          d?.decision ?? '', tsv(d?.reason ?? n.reason ?? ''), includeSymbols && includeHeaders ? tsv(n.summary) : tsv(n.summary.replace(/[A-Za-z0-9_.|:-]+ sequence position/, 'record sequence position')),
        ].join('\t'));
      }
    }
    return Buffer.from(lines.join('\n') + '\n', 'utf8');
  }

  // ---- native case backup ----
  createBackup(caseId: string, grantId: string): BackupResult {
    const oc = this.cases.load(caseId);
    const dest = this.grants.resolve(grantId, 'save');
    const src = oc.store.source();
    const tmpDir = join(this.cases.paths.root, 'tmp');
    mkdirSync(tmpDir, { recursive: true });
    const tmp = join(tmpDir, `backup-${this.ids.next()}.db`);
    try {
      oc.store.db.backupTo(tmp);
      const copy = new Db(tmp);
      try {
        copy.exec('CREATE TABLE source_blob(digest TEXT PRIMARY KEY, bytes BLOB NOT NULL)');
        copy.run('INSERT INTO source_blob(digest,bytes) VALUES(?,?)', src.digest, oc.sources.read(src.digest));
        copy.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } finally {
        copy.close();
      }
      const data = readFileSync(tmp);
      const w = writeAtomic(dest, data, { overwrite: false, protectedPaths: [oc.sources.pathFor(src.digest)], protectedDirs: [this.cases.paths.root], ...(this.ops ? { ops: this.ops } : {}) });
      const verify = this.validateBackupFile(dest);
      if (verify.workPath) rmSync(verify.workPath, { recursive: true, force: true });
      return { fileName: basename(dest), bytes: w.bytes, digest: w.digest, verified: verify.ok };
    } catch (e) {
      if (e instanceof ExportError) throw e;
      throw e;
    } finally {
      rmSync(tmp, { force: true });
      rmSync(`${tmp}-wal`, { force: true });
      rmSync(`${tmp}-shm`, { force: true });
    }
  }

  /** Open a copy, never the user's file, and check integrity, schema, source digest and history reproduction. */
  private validateBackupFile(path: string): { ok: boolean; reason?: string; caseId?: string; alias?: string; revisions?: number; workPath?: string } {
    const tmpDir = join(this.cases.paths.root, 'tmp');
    mkdirSync(tmpDir, { recursive: true });
    const work = join(tmpDir, `restore-${this.ids.next()}`);
    mkdirSync(work, { recursive: true });
    const workDb = join(work, 'case.db');
    const fail = (reason: string) => {
      rmSync(work, { recursive: true, force: true });
      return { ok: false as const, reason };
    };
    try {
      const st = statSync(path);
      if (st.size === 0 || st.size > 4 * 1024 * 1024 * 1024) return fail('The file is empty or too large to be a case backup.');
      copyFileSync(path, workDb);
      let blobDigest = '';
      let blobBytes: Buffer | null = null;
      {
        const probe = new Db(workDb);
        try {
          if (probe.integrity() !== 'ok') return fail('The backup file is damaged (integrity check failed).');
          const blob = probe.get<{ digest: string; bytes: Uint8Array }>('SELECT digest,bytes FROM source_blob LIMIT 1');
          if (!blob) return fail('The backup does not contain the original source snapshot.');
          blobBytes = Buffer.from(blob.bytes);
          blobDigest = blob.digest;
        } catch {
          return fail('This file is not a Sequence Studio case backup.');
        } finally {
          probe.close();
        }
      }
      if (sha256(blobBytes) !== blobDigest) return fail('The source snapshot inside the backup does not match its digest.');
      const store = CaseStore.open(work, this.cases.paths.backupsDir);
      try {
        const meta = store.meta();
        if (store.source().digest !== blobDigest) return fail('The backup’s source digest is inconsistent.');
        const nodes = store.nodes();
        const head = store.head();
        // Rebuild the head from the recorded operations and compare with the recorded digest.
        const root = store.rootState();
        const { History } = importDomain();
        const h = History.rebuild(root, nodes, head);
        if (contentDigest(h.state) !== store.digestOf(head)) return fail('The recorded history does not reproduce the saved content.');
        return { ok: true, caseId: meta.caseId, alias: meta.alias, revisions: nodes.length, workPath: work };
      } finally {
        store.close();
      }
    } catch {
      return fail('The backup could not be read.');
    }
  }

  restoreBackup(grantId: string): { caseId: string; alias: string; revisions: number } {
    const path = this.grants.resolve(grantId, 'open');
    const v = this.validateBackupFile(path);
    if (!v.ok || !v.workPath || !v.caseId) {
      throw new AppFailure('BACKUP_INVALID', v.reason ?? 'The backup is not valid.', 'Nothing was restored. Choose another backup file.');
    }
    const existing = this.cases.dirExists(v.caseId);
    const newId = existing ? `c-${this.ids.next()}` : v.caseId;
    const dir = this.cases.paths.caseDir(newId);
    try {
      mkdirSync(dir, { recursive: true });
      copyFileSync(join(v.workPath, 'case.db'), join(dir, 'case.db'));
      const db = new Db(join(dir, 'case.db'));
      let blob: Buffer;
      try {
        const row = db.get<{ digest: string; bytes: Uint8Array }>('SELECT digest,bytes FROM source_blob LIMIT 1');
        blob = Buffer.from((row as { bytes: Uint8Array }).bytes);
        db.exec('DROP TABLE source_blob');
        db.run("UPDATE meta SET value=? WHERE key='case_id'", newId);
        if (existing) db.run("UPDATE meta SET value=? WHERE key='alias'", `${v.alias ?? 'Case'} (restored)`);
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } finally {
        db.close();
      }
      new SourceStore(dir).put(blob, sha256(blob));
      const oc = this.cases.load(newId);
      this.cases.touchIndex(oc);
      return { caseId: newId, alias: oc.store.meta().alias, revisions: v.revisions ?? 0 };
    } catch (e) {
      this.cases.deleteCaseFiles(newId);
      if (e instanceof AppFailure) throw e;
      throw new AppFailure('BACKUP_INVALID', 'The backup could not be restored.', 'Nothing was restored.');
    } finally {
      rmSync(v.workPath, { recursive: true, force: true });
    }
  }
}

import * as domain from '@seqstudio/domain';
function importDomain(): typeof domain {
  return domain;
}
void statesEqual;
