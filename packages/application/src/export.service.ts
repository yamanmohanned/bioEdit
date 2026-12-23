import { Inject, Injectable } from '@nestjs/common';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  AlignmentExportError, CaseStore, Db, ExportError, SourceMismatchError, SourceMissingError, SourceStore, decodeForName, encodeForName, exportNames, parseFasta, serializeClustal, serializeMsf, serializeStockholm, serializeFasta, serializeNexus, serializePhylip, sha256, writeAtomic, type WriteOps,
} from '@seqstudio/adapters';
import { History, applyPatches, buildRowIndex, eventsOfNode, ungap, type CaseState, type ChangeEvent } from '@seqstudio/domain';
import type { BackupResult, ExportCheck, ExportResult } from '@seqstudio/contracts';
import { CaseManager, contentDigest } from './case-manager.service.js';
import { AppFailure } from './errors.js';
import { FlatExportService } from './flat-export.service.js';
import { FastqExportService, type FastqBuild } from './fastq-export.service.js';
import { Gff3ExportService } from './gff3-export.service.js';
import { GrantService } from './grants.service.js';
import { JobService, type JobContext } from './jobs.service.js';
import { CLOCK, IDS, type Clock, type IdSource } from './tokens.js';

/** Test seam for fault injection; production leaves it unset. */
export const WRITE_OPS = Symbol('WRITE_OPS');

export interface ExportArgs {
  caseId: string; requestId: string; revision?: string | undefined; grantId: string;
  kind: 'aligned-fasta' | 'original-copy' | 'change-report' | 'clustal' | 'phylip' | 'stockholm' | 'msf' | 'nexus' | 'genbank' | 'embl' | 'gff3' | 'fastq'; nameMode?: 'whole' | 'first-word' | undefined; includeSymbols?: boolean | undefined;
  includeHeaders?: boolean | undefined; overwrite?: boolean | undefined; withSequences?: boolean | undefined;
  /** FASTQ only: the quality written for bases that have none measured. */
  declaredQuality?: number | undefined;
}

function tsv(value: string): string {
  return value.replace(/[\t\r\n]+/g, ' ');
}

@Injectable()
export class ExportService {
  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(GrantService) private readonly grants: GrantService,
    @Inject(FlatExportService) private readonly flat: FlatExportService,
    @Inject(Gff3ExportService) private readonly gff3: Gff3ExportService,
    @Inject(FastqExportService) private readonly fastq: FastqExportService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(IDS) private readonly ids: IdSource,
    @Inject(WRITE_OPS) private readonly ops: WriteOps | null,
    @Inject(JobService) private readonly jobs: JobService,
  ) {}

  /**
   * Write one export and check what was written. Stopping is possible until the file is written: the content is built first, the event
   * loop then gets a turn to hear a Stop, and only after that does the writing begin (the point of no return). A stopped export has
   * written nothing, not even a temporary file, and records nothing. Once the file is written the checks always run.
   */
  async run(args: ExportArgs & { jobId?: string | undefined }): Promise<ExportResult> {
    return this.jobs.run(args.jobId, 'Writing the file', (job) => this.runJob(args, job));
  }

  private async runJob(args: ExportArgs, job: JobContext): Promise<ExportResult> {
    const oc = this.cases.load(args.caseId);
    const hash = sha256(JSON.stringify(['export', args.caseId, args.revision ?? null, args.grantId, args.kind, args.nameMode ?? 'whole', args.includeSymbols ?? false, args.includeHeaders ?? false, args.overwrite ?? false, ...(args.kind === 'gff3' ? [args.withSequences ?? true] : []), ...(args.kind === 'fastq' ? [args.declaredQuality ?? null] : [])]));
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
    if (args.kind === 'fastq' && oc.quality?.path) protectedPaths.push(oc.quality.path);
    const writeOpts = { overwrite: args.overwrite ?? false, protectedPaths, protectedDirs: [this.cases.paths.root], ...(this.ops ? { ops: this.ops } : {}) };
    const checks: ExportCheck[] = [];
    let data: Buffer;
    let state: CaseState | null = null;
    let names: string[] | null = null;
    let flatBuild: ReturnType<FlatExportService['build']> | null = null;
    let gffBuild: ReturnType<Gff3ExportService['build']> | null = null;
    let fastqBuild: FastqBuild | null = null;
    if (args.kind === 'genbank' || args.kind === 'embl') {
      flatBuild = this.flat.build(oc, revision, args.kind);
      data = flatBuild.data;
    } else if (args.kind === 'fastq') {
      fastqBuild = this.fastq.build(oc, revision, args.declaredQuality);
      data = fastqBuild.data;
    } else if (args.kind === 'gff3') {
      gffBuild = this.gff3.build(oc, revision, args.withSequences ?? true);
      data = gffBuild.data;
    } else if (args.kind === 'original-copy') {
      data = oc.sources.read(src.digest);
    } else if (args.kind === 'aligned-fasta') {
      state = this.cases.stateOf(oc, revision);
      data = serializeFasta(state.records, { wrap: 0 });
    } else if (args.kind === 'clustal' || args.kind === 'phylip' || args.kind === 'stockholm' || args.kind === 'msf') {
      state = this.cases.stateOf(oc, revision);
      if (!state.aligned) throw new AppFailure('UNSUPPORTED', 'Clustal, PHYLIP, Stockholm and MSF files hold alignments. This case is not aligned.', 'Export FASTA instead, or align the records first.');
      if (args.kind === 'msf' && state.alphabet !== 'dna' && state.alphabet !== 'rna' && state.alphabet !== 'protein') throw new AppFailure('UNSUPPORTED', 'An MSF file states whether it holds nucleotides or protein, and this case has an unspecified alphabet.', 'Open the case as DNA, RNA or protein first.');
      try {
        const nm = exportNames(state.records.map((r) => r.header), args.nameMode ?? 'whole', args.kind);
        names = nm.names;
        const rows = state.records.map((r) => r.row);
        data = args.kind === 'clustal' ? serializeClustal(nm.names, rows) : args.kind === 'phylip' ? serializePhylip(nm.names, rows) : args.kind === 'stockholm' ? serializeStockholm(nm.names, rows) : serializeMsf(nm.names, rows, state.alphabet === 'protein' ? 'P' : 'N');
        checks.push({ name: 'Names usable in this format', passed: true, detail: nm.shortened > 0 ? `${nm.shortened} of ${state.records.length} names were shortened to their first word; all names are distinct.` : `${state.records.length} names written whole; all are distinct.${args.kind === 'phylip' && nm.longest > 10 ? ' Names longer than 10 characters need a reader that accepts relaxed PHYLIP names.' : ''}` });
      } catch (e) {
        if (e instanceof AlignmentExportError) throw new AppFailure('UNSUPPORTED', e.message, e.action);
        throw e;
      }
    } else if (args.kind === 'nexus') {
      state = this.cases.stateOf(oc, revision);
      if (!state.aligned) throw new AppFailure('UNSUPPORTED', 'A NEXUS matrix holds an alignment. This case is not aligned.', 'Export FASTA instead, or align the records first.');
      if (state.alphabet !== 'dna' && state.alphabet !== 'rna' && state.alphabet !== 'protein') throw new AppFailure('UNSUPPORTED', 'NEXUS needs a data type, and this case has an unspecified alphabet.', 'Open the case as DNA, RNA or protein first.');
      const dup = state.records.findIndex((r, i) => state!.records.findIndex((x) => x.header === r.header) !== i);
      if (dup >= 0) throw new AppFailure('UNSUPPORTED', `Record ${dup + 1} has the same name as an earlier record. A NEXUS matrix identifies rows by name.`, 'Rename one of them first.');
      data = serializeNexus(state.records.map((r) => r.header), state.records.map((r) => r.row), state.alphabet);
      checks.push({ name: 'Names usable in this format', passed: true, detail: `${state.records.length} names written whole (quoted where NEXUS needs it); all are distinct.` });
    } else {
      data = this.report(oc, revision, args.includeSymbols ?? false, args.includeHeaders ?? false);
    }
    job.progress(1, 4);
    await job.yieldNow();
    job.check();
    job.commitPoint();
    const w = writeAtomic(dest, args.kind === 'fastq' ? encodeForName(data, dest) : data, writeOpts);
    job.progress(2, 4);
    const written = readFileSync(dest);
    checks.push({ name: 'Destination digest', passed: sha256(written) === w.digest, detail: 'The saved file matches the bytes written.' });
    if (args.kind === 'original-copy') {
      checks.push({ name: 'Byte-identical to the original', passed: sha256(written) === src.digest, detail: 'The copy equals the stored snapshot of the imported file.' });
    }
    if (flatBuild && (args.kind === 'genbank' || args.kind === 'embl')) {
      // The written bytes are read back with this program's reader and compared with what was meant.
      checks.push(...this.flat.verify(written, flatBuild, args.kind));
    }
    if (gffBuild) checks.push(...this.gff3.verify(written, gffBuild));
    if (fastqBuild) {
      let text: Buffer = written;
      if (/\.gz$/i.test(dest)) {
        try {
          text = decodeForName(written, dest, 256 * 1024 * 1024);
          checks.push({ name: 'The compressed file expands to the FASTQ text that was meant', passed: text.equals(data), detail: `${written.length.toLocaleString('en-US')} bytes on disk, ${text.length.toLocaleString('en-US')} bytes of FASTQ text.` });
        } catch (e) {
          text = Buffer.alloc(0);
          checks.push({ name: 'The compressed file expands to the FASTQ text that was meant', passed: false, detail: e instanceof Error ? e.message : 'The compressed file cannot be read.' });
        }
      }
      checks.push(...this.fastq.verify(text, fastqBuild));
      const from = oc.quality;
      if (from?.path && existsSync(from.path)) {
        let same = false;
        try { same = sha256(readFileSync(from.path)) === from.digest; } catch { /* leave false */ }
        checks.push({ name: 'The FASTQ file the reads came from is untouched', passed: same, detail: same ? 'It is byte-identical to the file the case was made from.' : 'The file at that place differs from the one the case was made from (it was changed outside this program, or is a different file).' });
      }
    }
    if (state) {
      // A fresh reader parses what was written and compares it with the revision's content.
      const back = parseFasta(written);
      const errs = back.issues.filter((i) => i.severity === 'error');
      checks.push({ name: 'Re-read without errors', passed: errs.length === 0, detail: errs[0]?.message ?? 'The exported file parses cleanly.' });
      const same =
        back.records.length === state.records.length &&
        back.records.every((r, i) => r.header === (names ? names[i] : state!.records[i]!.header) && r.seq === state!.records[i]!.row);
      checks.push({ name: 'Rows, order and headers match the revision', passed: same, detail: `${state.records.length} records compared${names ? ' (names as written to this format)' : ''}.` });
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
    job.progress(3, 4);
    const result: ExportResult = {
      fileName: basename(dest), bytes: w.bytes, digest: w.digest, revision, verified: checks.every((c) => c.passed), sourceUnchanged, checks,
      ...(flatBuild ? { notes: flatBuild.notes } : gffBuild ? { notes: gffBuild.notes } : fastqBuild ? { notes: fastqBuild.notes } : {}),
    };
    const exportId = `x-${this.ids.next()}`;
    oc.store.db.tx(() => {
      oc.store.logExport(exportId, revision, args.kind, w.digest, w.bytes, this.clock.now());
      oc.store.logRequest(args.requestId, hash, result, this.clock.now());
    });
    return result;
  }

  /**
   * Local change report for one revision: one row per committed change on the path to it, read from the operations that were
   * recorded. Every field is built from counts and safe labels; raw symbols, record names and free text appear only when the
   * matching option is on. A zero-width change (an insertion) has blank interval columns and says which boundary it sits on.
   */
  private report(oc: ReturnType<CaseManager['load']>, revision: string, includeSymbols: boolean, includeHeaders: boolean): Buffer {
    const lines = [[
      'revision', 'time', 'kind', 'author', 'record', 'alignment_start', 'alignment_end', 'sequence_start', 'sequence_end', 'old', 'new',
      'decision', 'reason', 'summary', 'insert_before_column', 'symbols_before_change', 'symbols_removed', 'symbols_added', 'gaps_removed', 'gaps_added',
    ].join('\t')];
    const at = this.cases.stateOf(oc, revision);
    const full = includeSymbols && includeHeaders;
    const decisions = new Map(
      oc.store.db
        .all<{ resulting_revision: string; decision: string; reason: string | null }>('SELECT resulting_revision,decision,reason FROM decision WHERE resulting_revision IS NOT NULL')
        .map((d) => [d.resulting_revision, d] as const),
    );
    const alias = (id: string) => {
      const i = at.records.findIndex((r) => r.id === id);
      return includeHeaders ? tsv(this.cases.headerOf(oc, at, id)) : i >= 0 ? `Record ${i + 1}` : 'Record';
    };
    const count = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
    const show = (text: string) => {
      if (includeSymbols) return tsv(text.slice(0, 500));
      const syms = ungap(text).length;
      const gaps = text.length - syms;
      return [syms > 0 || gaps === 0 ? count(syms, 'symbol') : '', gaps > 0 ? count(gaps, 'gap') : ''].filter(Boolean).join(', ');
    };
    const label: Record<string, string> = {
      overwrite: 'Overwrite', overwriteBlock: 'Paste block', insertSymbols: 'Insert symbols', insertBlock: 'Insert block', insertBlockGaps: 'Insert gaps in rows', removeBlockGaps: 'Close gaps in rows', deleteSymbols: 'Delete symbols', insertGaps: 'Insert gaps', slide: 'Slide',
      removeGapColumns: 'Remove gap columns', renameRecord: 'Rename record', renameRecords: 'Rename records', moveRecord: 'Move record', sortRecords: 'Sort records', bulkDelete: 'Delete matches',
      bulkReplace: 'Replace matches', removeAllGapColumns: 'Remove all-gap columns', removeRecords: 'Remove records', trimRecords: 'Trim records', restore: 'Restore revision', review: 'Review decision', setFeature: 'Change annotation',
    };
    let before = oc.rootState;
    const chain = oc.history.chain(revision);
    for (const n of chain) {
      if (n.parent === null) continue;
      const parentState = before;
      before = applyPatches(parentState, n.patches);
      const num = oc.store.numberOf(n.id);
      const d = decisions.get(n.id);
      const events = eventsOfNode(n);
      const common = (e: ChangeEvent | null) => {
        const safe = `${label[n.kind] ?? 'Change'}${e ? `: ${[
          e.removedSymbols > 0 ? `${count(e.removedSymbols, 'symbol')} removed` : '',
          e.insertedSymbols > 0 ? `${count(e.insertedSymbols, 'symbol')} added` : '',
          e.removedGaps > 0 ? `${count(e.removedGaps, 'gap')} removed` : '',
          e.insertedGaps > 0 ? `${count(e.insertedGaps, 'gap')} added` : '',
        ].filter(Boolean).join(', ')}` : ''}`;
        return [d?.decision ?? '', full ? tsv(d?.reason ?? n.reason ?? '') : (d?.reason ?? n.reason) ? '(omitted)' : '', full ? tsv(n.summary) : safe];
      };
      if (events.length > 0) {
        const rows = new Map<string, ReturnType<typeof buildRowIndex>>();
        const parentById = new Map(parentState.records.map((r) => [r.id, r] as const));
        for (const e of events) {
          const rec = parentById.get(e.recordId);
          let idx = rows.get(e.recordId);
          if (!idx && rec) rows.set(e.recordId, (idx = buildRowIndex(rec.row)));
          const seqBefore = idx ? (idx.before[Math.min(e.removed.start, idx.width)] as number) : 0;
          const seqEnd = seqBefore + e.removedSymbols;
          const emptyInterval = e.removed.end === e.removed.start;
          lines.push([
            num, n.createdAt, n.kind, n.author, alias(e.recordId),
            emptyInterval ? '' : e.removed.start + 1, emptyInterval ? '' : e.removed.end,
            e.removedSymbols > 0 ? seqBefore + 1 : '', e.removedSymbols > 0 ? seqEnd : '',
            show(e.removedText), show(e.insertedText), ...common(e),
            emptyInterval ? e.removed.start + 1 : '', seqBefore, e.removedSymbols, e.insertedSymbols, e.removedGaps, e.insertedGaps,
          ].join('\t'));
        }
        continue;
      }
      const recordsPatch = n.patches.find((p) => p.t === 'records');
      if (recordsPatch && recordsPatch.t === 'records') {
        const slots = [...recordsPatch.removed.map((r) => ({ r, gone: true })), ...recordsPatch.inserted.map((r) => ({ r, gone: false }))];
        for (const { r, gone } of slots) {
          const name = includeHeaders ? tsv(r.header) : `Record ${r.index + 1}`;
          lines.push([
            num, n.createdAt, n.kind, n.author, name, '', '', '', '', gone ? show(r.row) : '', gone ? '' : show(r.row),
            ...common(null), '', '', gone ? ungap(r.row).length : 0, gone ? 0 : ungap(r.row).length, 0, 0,
          ].join('\t'));
        }
        continue;
      }
      const headerPatches = n.patches.filter((p) => p.t === 'header');
      if (headerPatches.length > 0) {
        for (const p of headerPatches) {
          if (p.t !== 'header') continue;
          lines.push([
            num, n.createdAt, n.kind, n.author, alias(p.recordId), '', '', '', '', includeHeaders ? tsv(p.before) : '1 header', includeHeaders ? tsv(p.after) : '1 header',
            ...common(null), '', '', 0, 0, 0, 0,
          ].join('\t'));
        }
        continue;
      }
      lines.push([num, n.createdAt, n.kind, n.author, '', '', '', '', '', '', '', ...common(null), '', '', 0, 0, 0, 0].join('\t'));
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
        // The original first, then every other file the case keeps (a GFF3 file attached later, the trace file under base calls, the
        // annotation as it was read at import). One that is missing or damaged is left out: it is as missing in the restored case as here.
        copy.run('INSERT INTO source_blob(digest,bytes) VALUES(?,?)', src.digest, oc.sources.read(src.digest));
        for (const d of oc.sources.digests()) {
          if (d === src.digest) continue;
          let kept: Buffer;
          try { kept = oc.sources.read(d); } catch (e) {
            if (e instanceof SourceMissingError || e instanceof SourceMismatchError) continue;
            throw e;
          }
          copy.run('INSERT INTO source_blob(digest,bytes) VALUES(?,?)', d, kept);
        }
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
      rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      return { ok: false as const, reason };
    };
    try {
      const st = statSync(path);
      if (st.size === 0 || st.size > 4 * 1024 * 1024 * 1024) return fail('The file is empty or too large to be a case backup.');
      copyFileSync(path, workDb);
      let blobDigest = '';
      let blobBytes: Buffer | null = null;
      // The probe is closed before the work folder is deleted: Windows will not delete a file that is still open.
      let refusal: string | null = null;
      {
        let probe: Db | null = null;
        try {
          probe = new Db(workDb);
          if (probe.integrity() !== 'ok') refusal = 'The backup file is damaged (integrity check failed).';
          else {
            // Every file in the backup must match its own digest. The first is the one the case was made from (checked against the
            // case below); a backup from before more files were kept holds only that one.
            const digests = probe.all<{ digest: string }>('SELECT digest FROM source_blob ORDER BY rowid').map((r) => r.digest);
            if (digests.length === 0) refusal = 'The backup does not contain the original source snapshot.';
            for (const d of digests) {
              const blob = probe.get<{ bytes: Uint8Array }>('SELECT bytes FROM source_blob WHERE digest=?', d) as { bytes: Uint8Array };
              if (sha256(Buffer.from(blob.bytes)) !== d) { refusal = 'A file kept inside the backup does not match its digest.'; break; }
              if (d === digests[0]) { blobBytes = Buffer.from(blob.bytes); blobDigest = d; }
            }
          }
        } catch {
          refusal = 'This file is not a Sequence Studio case backup.';
        } finally {
          try { probe?.close(); } catch { /* nothing more can be done with a handle that will not close */ }
        }
      }
      if (refusal !== null) return fail(refusal);
      if (blobBytes === null || sha256(blobBytes) !== blobDigest) return fail('The source snapshot inside the backup does not match its digest.');
      const store = CaseStore.open(work, this.cases.paths.backupsDir);
      try {
        const meta = store.meta();
        if (store.source().digest !== blobDigest) return fail('The backup’s source digest is inconsistent.');
        const nodes = store.nodes();
        const head = store.head();
        // Rebuild the head from the recorded operations and compare with the recorded digest.
        const root = store.rootState();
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
      const blobs: Buffer[] = [];
      try {
        for (const r of db.all<{ digest: string }>('SELECT digest FROM source_blob ORDER BY rowid')) {
          blobs.push(Buffer.from((db.get<{ bytes: Uint8Array }>('SELECT bytes FROM source_blob WHERE digest=?', r.digest) as { bytes: Uint8Array }).bytes));
        }
        db.exec('DROP TABLE source_blob');
        db.run("UPDATE meta SET value=? WHERE key='case_id'", newId);
        if (existing) db.run("UPDATE meta SET value=? WHERE key='alias'", `${v.alias ?? 'Case'} (restored)`);
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } finally {
        db.close();
      }
      const kept = new SourceStore(dir);
      for (const b of blobs) kept.put(b, sha256(b));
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
