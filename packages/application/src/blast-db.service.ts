import { Inject, Injectable } from '@nestjs/common';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { buildDatabase, describeDatabase, findBlast, pathProblem, removeFolder, sha256, type BlastDbInfo, type BlastInstall } from '@seqstudio/adapters';
import { ungap } from '@seqstudio/domain';
import type { BlastDbBuilt, BlastDbView, Request } from '@seqstudio/contracts';
import { JobCancelled } from '@seqstudio/workers';
import { readFastaFile } from './blast-input.js';
import { CaseManager } from './case-manager.service.js';
import { AppFailure } from './errors.js';
import { GrantService } from './grants.service.js';
import { JobService, type JobContext } from './jobs.service.js';
import { CLOCK, type Clock } from './tokens.js';

const ID = /^db-[0-9a-f]{12}$/;
const MAX_LETTERS = 2_000_000_000;
type BuildReq = Request<'analysis.blastDbBuild'>;

/** What is written next to the database files, last, when a build is complete. Its presence is what makes a folder a database of ours. */
interface Manifest {
  format: 1;
  id: string;
  name: string;
  molecule: 'nucleotide' | 'protein';
  sequences: number;
  letters: number;
  createdAt: string;
  blastVersion: string;
  argv: string[];
  payloadHash: string;
  source:
    | { kind: 'records'; caseId: string; caseAlias: string; revision: string; recordIds: string[]; inputDigest: string }
    | { kind: 'fasta'; fileName: string; sha256: string; bytes: number };
  files: { name: string; bytes: number }[];
}

function isManifest(x: unknown, id: string): x is Manifest {
  if (typeof x !== 'object' || x === null) return false;
  const m = x as Record<string, unknown>;
  const src = m['source'] as Record<string, unknown> | undefined;
  return m['format'] === 1 && m['id'] === id && typeof m['name'] === 'string' && (m['molecule'] === 'nucleotide' || m['molecule'] === 'protein')
    && Number.isInteger(m['sequences']) && Number.isInteger(m['letters']) && typeof m['createdAt'] === 'string' && typeof m['blastVersion'] === 'string'
    && Array.isArray(m['argv']) && typeof m['payloadHash'] === 'string' && typeof src === 'object' && src !== null && (src['kind'] === 'records' || src['kind'] === 'fasta')
    && Array.isArray(m['files']) && (m['files'] as unknown[]).every((f) => typeof f === 'object' && f !== null && typeof (f as { name: unknown }).name === 'string' && Number.isInteger((f as { bytes: unknown }).bytes));
}

/**
 * BLAST databases built by this program, kept in the profile folder `blast-databases`, one folder each. A database is built in a
 * folder of its own that is renamed into place only when it is complete and read back, so a stop or a failure leaves nothing. Only
 * folders that this program built (a name it made, a description it wrote) are listed as databases, and only those are removed;
 * a path is never taken from the page. The files are checked against the sizes recorded at build time whenever they are listed
 * and again before a search; this finds a cut-off, missing or added file, and is not a full verification of the contents.
 */
@Injectable()
export class BlastDatabaseService {
  private readonly building = new Set<string>();

  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(GrantService) private readonly grants: GrantService,
    @Inject(JobService) private readonly jobs: JobService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get root(): string { return this.cases.paths.blastDbDir; }
  private dirOf(id: string): string { return join(this.root, id); }

  private manifestOf(id: string): Manifest | null {
    try {
      const x: unknown = JSON.parse(readFileSync(join(this.dirOf(id), 'manifest.json'), 'utf8'));
      return isManifest(x, id) ? x : null;
    } catch { return null; }
  }

  /** The view of one database, with the size check of its files. */
  private view(id: string, installed: string | null): BlastDbView {
    const dir = this.dirOf(id);
    const m = this.manifestOf(id);
    if (!m) {
      let bytes = 0;
      try { for (const f of readdirSync(dir)) bytes += statSync(join(dir, f)).size; } catch { /* unreadable folder */ }
      return { id, name: id, molecule: 'nucleotide', sequences: 0, letters: 0, bytes, createdAt: '', builtWith: '', installed, sourceKind: null, source: 'unknown', state: 'incomplete', problem: 'Its description is missing or cannot be read, so it is not used. It can be removed.' };
    }
    let problem: string | null = null;
    let bytes = 0;
    const listed = new Set(m.files.map((f) => f.name));
    for (const f of m.files) {
      try {
        const size = statSync(join(dir, f.name)).size;
        bytes += size;
        if (size !== f.bytes && problem === null) problem = `${f.name} has ${size.toLocaleString('en-US')} bytes; it had ${f.bytes.toLocaleString('en-US')} when the database was built.`;
      } catch { if (problem === null) problem = `${f.name} is missing.`; }
    }
    try {
      for (const f of readdirSync(dir)) if (f.startsWith('db.') && !listed.has(f) && problem === null) problem = `${f} is not one of the files the database was built with.`;
    } catch { if (problem === null) problem = 'Its folder cannot be read.'; }
    const source = m.source.kind === 'records'
      ? `${m.source.recordIds.length.toLocaleString('en-US')} record${m.source.recordIds.length === 1 ? '' : 's'} of “${m.source.caseAlias}”`
      : `FASTA file “${m.source.fileName}”`;
    return {
      id, name: m.name, molecule: m.molecule, sequences: m.sequences, letters: m.letters, bytes, createdAt: m.createdAt, builtWith: m.blastVersion, installed,
      sourceKind: m.source.kind, source, state: problem ? 'damaged' : 'ok', problem: problem ? `${problem} It is not used.` : null,
    };
  }

  list(): BlastDbView[] {
    if (!existsSync(this.root)) return [];
    const installed = findBlast().version;
    const out: BlastDbView[] = [];
    for (const f of readdirSync(this.root)) {
      const full = join(this.root, f);
      // a folder left by a build that was interrupted (the program closed): nothing here is running it, so it is removed
      if (f.startsWith('.building-')) { if (!this.building.has(full)) removeFolder(full); continue; }
      if (ID.test(f)) out.push(this.view(f, installed));
    }
    return out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  remove(dbId: string): BlastDbView[] {
    if (!ID.test(dbId)) throw new AppFailure('BAD_REQUEST', 'That is not the name of a database this program built.');
    const dir = this.dirOf(dbId);
    if (!existsSync(dir)) throw new AppFailure('NOT_FOUND', 'That database is not there any more.', 'Close the list and open it again.');
    removeFolder(dir);
    if (existsSync(dir)) throw new AppFailure('IO_ERROR', 'The database could not be removed completely. Another program may be using its files.', 'Close it and try again.');
    return this.list();
  }

  /**
   * What a search needs of a built database: its prefix, its description, and what BLAST+ itself says about it. Refuses a database
   * whose files do not have the sizes they had when it was built, or that BLAST+ reads differently from how it was built.
   */
  async resolve(dbId: string, inst: BlastInstall, signal: AbortSignal): Promise<{ prefix: string; manifest: Manifest; info: BlastDbInfo }> {
    if (!ID.test(dbId) || !existsSync(this.dirOf(dbId))) throw new AppFailure('NOT_FOUND', 'That database is not there any more.', 'Choose another database.');
    const v = this.view(dbId, inst.version);
    const m = this.manifestOf(dbId);
    if (v.state !== 'ok' || !m) throw new AppFailure('IO_ERROR', `The database “${v.name}” is damaged: ${v.problem ?? 'its description cannot be read.'}`, 'Remove it and build it again. It was not used.');
    const prefix = join(this.dirOf(dbId), 'db');
    const prob = pathProblem(prefix);
    if (prob) throw new AppFailure('UNSUPPORTED', prob);
    let info: BlastDbInfo;
    try { info = await describeDatabase(inst, prefix, { signal }); } catch (e) { throw new AppFailure('IO_ERROR', e instanceof Error ? e.message : 'The database could not be opened.', 'The database was not used.'); }
    if (info.molecule !== m.molecule || info.sequences !== m.sequences || info.letters !== m.letters) {
      throw new AppFailure('IO_ERROR', `BLAST+ reads the database “${m.name}” differently from how it was built, so it is not used.`, 'Remove it and build it again.');
    }
    return { prefix, manifest: m, info };
  }

  async build(req: BuildReq): Promise<BlastDbBuilt> {
    return this.jobs.run(req.jobId, 'Building a BLAST database', (job) => this.task(req, job));
  }

  private async task(req: BuildReq, job: JobContext): Promise<BlastDbBuilt> {
    const inst = findBlast();
    if (!inst.dir) throw new AppFailure('UNSUPPORTED', 'BLAST+ is not installed on this computer.', 'Install BLAST+ from NCBI (it is free), then try again. Sequence Studio does not include or download it.');
    if (inst.problems.length > 0) throw new AppFailure('UNSUPPORTED', inst.problems[0] as string, 'Install a current BLAST+ release.');
    if (!inst.tools.makeblastdb) throw new AppFailure('UNSUPPORTED', 'makeblastdb was not found in the BLAST+ folder.');
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(req.name)) throw new AppFailure('BAD_REQUEST', 'The name may not hold control characters.');
    const name = req.name.trim().replace(/\s+/g, ' ');
    if (name === '') throw new AppFailure('BAD_REQUEST', 'Give the database a name.');

    // ---- the sequences
    const warnings: string[] = [];
    let seqs: { name: string; seq: string }[];
    let molecule: 'nucleotide' | 'protein';
    let source: Manifest['source'];
    if (req.source.kind === 'records') {
      const oc = this.cases.load(req.source.caseId);
      const revision = req.source.revision === 'head' ? oc.history.head : req.source.revision;
      const state = this.cases.stateOf(oc, revision);
      molecule = state.alphabet === 'dna' || state.alphabet === 'rna' ? 'nucleotide' : state.alphabet === 'protein' ? 'protein' : (() => { throw new AppFailure('UNSUPPORTED', 'The kind of sequence in this case is not known, so a database cannot be built safely.', 'Open the case again and choose DNA, RNA or protein.'); })();
      if (new Set(req.source.recordIds).size !== req.source.recordIds.length) throw new AppFailure('BAD_REQUEST', 'A record was chosen twice.');
      const byId = new Map(state.records.map((r) => [r.id, r] as const));
      let gaps = 0, uracils = 0;
      seqs = req.source.recordIds.map((id) => {
        const r = byId.get(id);
        if (!r) throw new AppFailure('UNKNOWN_RECORD', 'One of the chosen records does not exist in this revision.');
        const bare = ungap(r.row);
        if (bare.length === 0) throw new AppFailure('OUT_OF_RANGE', `The record “${this.cases.headerOf(oc, state, r.id)}” has no residues, only gaps.`, 'Leave it out and try again.');
        gaps += r.row.length - bare.length;
        let seq = bare;
        if (state.alphabet === 'rna') { uracils += (bare.match(/[Uu]/g) ?? []).length; seq = bare.replace(/U/g, 'T').replace(/u/g, 't'); }
        return { name: this.cases.headerOf(oc, state, r.id), seq };
      });
      if (uracils > 0) warnings.push('RNA records were stored as DNA (U read as T).');
      if (gaps > 0) warnings.push('Gaps were removed from the records; the database holds their residues only.');
      source = { kind: 'records', caseId: req.source.caseId, caseAlias: oc.store.meta().alias, revision, recordIds: req.source.recordIds, inputDigest: sha256(seqs.map((s) => `${s.name}\u0000${s.seq}`).join('\n')) };
    } else {
      const path = this.grants.resolve(req.source.grantId, 'open');
      const f = readFastaFile(path, 'Build the database with makeblastdb yourself, then search it with “A BLAST database”.');
      seqs = f.seqs; molecule = f.molecule;
      source = { kind: 'fasta', fileName: basename(path), sha256: f.sha256, bytes: f.bytes };
    }
    if (seqs.reduce((n, s) => n + s.seq.length, 0) > MAX_LETTERS) throw new AppFailure('TOO_LARGE', 'These sequences are too large to build one database from.', 'Choose fewer records.');
    job.check();

    // ---- the same request again names the same database; the same request for another database is refused
    const id = `db-${sha256(req.requestId).slice(0, 12)}`;
    const payloadHash = sha256(JSON.stringify(['blastDb', name, source.kind === 'records' ? [source.caseId, source.revision, source.recordIds] : source.sha256]));
    const dir = this.dirOf(id);
    if (existsSync(dir)) {
      const prior = this.manifestOf(id);
      if (prior) {
        if (prior.payloadHash !== payloadHash) throw new AppFailure('REQUEST_REUSED', 'That request ID was already used for a different action.');
        return { db: this.view(id, inst.version), warnings };
      }
      removeFolder(dir); // a folder of this name without its description is the rest of something that was not finished
    }
    if (this.list().some((v) => v.name.toLowerCase() === name.toLowerCase())) throw new AppFailure('BAD_REQUEST', `A database named “${name}” already exists.`, 'Remove it, or give this one another name.');

    // ---- build in a folder of its own, publish by renaming
    mkdirSync(this.root, { recursive: true });
    const tmp = join(this.root, `.building-${id}`);
    const prob = pathProblem(tmp);
    if (prob) throw new AppFailure('UNSUPPORTED', prob);
    this.building.add(tmp);
    try {
      removeFolder(tmp);
      mkdirSync(tmp);
      let built: Awaited<ReturnType<typeof buildDatabase>>;
      try {
        built = await buildDatabase(inst, tmp, molecule, seqs, name, { signal: job.signal });
      } catch (e) {
        if (job.signal.aborted) throw new JobCancelled();
        throw new AppFailure('ENGINE_FAILED', e instanceof Error ? e.message : 'BLAST+ could not build the database.', 'Nothing was kept.');
      }
      job.check();
      const manifest: Manifest = {
        format: 1, id, name, molecule, sequences: built.info.sequences, letters: built.info.letters, createdAt: this.clock.now(), blastVersion: built.version,
        argv: built.argv, payloadHash, source, files: built.files,
      };
      writeFileSync(join(tmp, 'manifest.tmp'), `${JSON.stringify(manifest, null, 2)}\n`);
      renameSync(join(tmp, 'manifest.tmp'), join(tmp, 'manifest.json'));
      job.commitPoint();
      await this.publish(tmp, dir);
      const db = this.view(id, inst.version);
      if (db.state !== 'ok') { removeFolder(dir); throw new AppFailure('STORAGE_FAILED', 'The database was written but its files do not have the sizes they were built with. It was removed.', 'Check free disk space and try again.'); }
      return { db, warnings };
    } finally {
      this.building.delete(tmp);
      removeFolder(tmp);
    }
  }

  /** Move a finished folder into place. A program that has just ended can hold a folder for a moment on Windows, so a few tries are made. */
  private async publish(from: string, to: string): Promise<void> {
    for (let i = 0; i < 20; i++) {
      try { renameSync(from, to); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    throw new AppFailure('STORAGE_FAILED', 'The database could not be put in place. Nothing was kept.', 'Check free disk space and try again.');
  }
}
