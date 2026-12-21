import { Inject, Injectable } from '@nestjs/common';
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import {
  BLAST_MIN_VERSION, BLAST_PROGRAMS, checkParams, databaseFilesExist, databasePrefix, describeDatabase, findBlast, hspCounts, orientedCoords, parseFasta, pathProblem, runBlast, sha256, writeAtomic,
  type BlastInstall, type BlastParams, type BlastProgram, type BlastSubject,
} from '@seqstudio/adapters';
import { ungap, type CaseState } from '@seqstudio/domain';
import type { BlastHitRow, BlastQueryInfo, BlastResult, BlastSaveResult, BlastStatus, Request } from '@seqstudio/contracts';
import { JobCancelled } from '@seqstudio/workers';
import { CaseManager } from './case-manager.service.js';
import { AppFailure } from './errors.js';
import { GrantService } from './grants.service.js';
import { JobService, type JobContext } from './jobs.service.js';
import { CLOCK, type Clock } from './tokens.js';

const MAX_QUERY_RESIDUES = 5_000_000;
const MAX_SUBJECT_BYTES = 256 * 1024 * 1024;
const HIT_CAP = 20_000;
const KEPT_RESULTS = 8;
type BlastReq = Request<'analysis.blast'>;

const NEEDS: Record<BlastProgram, { query: 'nucleotide' | 'protein'; subject: 'nucleotide' | 'protein' }> = {
  blastn: { query: 'nucleotide', subject: 'nucleotide' },
  blastp: { query: 'protein', subject: 'protein' },
  blastx: { query: 'nucleotide', subject: 'protein' },
  tblastn: { query: 'protein', subject: 'nucleotide' },
};

/** nucleotide when nearly every letter is a nucleotide code, protein otherwise */
export function moleculeOf(seqs: string[]): 'nucleotide' | 'protein' {
  let nuc = 0, all = 0;
  for (const s of seqs) for (const ch of s) {
    const c = ch.toUpperCase();
    if (c === '-' || c === '*' || c === '.') continue;
    all++;
    if ('ACGTUN'.includes(c)) nuc++;
  }
  return all > 0 && nuc / all >= 0.9 ? 'nucleotide' : 'protein';
}

/**
 * Local BLAST+ search from the records of a case. Read-only: nothing is written to the case, no case is created. The search runs as a
 * stoppable job; the result names the BLAST+ version, the exact arguments, the database and a digest of the queries, so it can be
 * repeated. No sequence leaves the computer: BLAST+ is a local program, run without a shell and without a network.
 */
@Injectable()
export class BlastService {
  private readonly kept = new Map<string, BlastResult>();
  private seq = 0;

  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(GrantService) private readonly grants: GrantService,
    @Inject(JobService) private readonly jobs: JobService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private install(): BlastInstall {
    return findBlast();
  }

  status(): BlastStatus {
    const i = this.install();
    return {
      available: i.dir !== null && i.problems.length === 0,
      version: i.version,
      programs: BLAST_PROGRAMS.filter((p) => i.tools[p]),
      problems: i.problems,
      minVersion: BLAST_MIN_VERSION.join('.'),
    };
  }

  async run(req: BlastReq): Promise<BlastResult> {
    return this.jobs.run(req.jobId, 'Searching with BLAST+', (job) => this.task(req, job));
  }

  private async task(req: BlastReq, job: JobContext): Promise<BlastResult> {
    const inst = this.install();
    if (!inst.dir) throw new AppFailure('UNSUPPORTED', 'BLAST+ is not installed on this computer.', 'Install BLAST+ from NCBI (it is free), then try again. Sequence Studio does not include or download it.');
    if (inst.problems.length > 0) throw new AppFailure('UNSUPPORTED', inst.problems[0] as string, 'Install a current BLAST+ release.');
    const params = req.params as BlastParams;
    if (!inst.tools[params.program]) throw new AppFailure('UNSUPPORTED', `${params.program} was not found in the BLAST+ folder.`);
    const bad = checkParams(params);
    if (bad) throw new AppFailure('BAD_REQUEST', bad, 'Change the setting and try again.');
    const need = NEEDS[params.program];

    // ---- queries: the residues of the chosen records, gaps removed
    const oc = this.cases.load(req.caseId);
    const revision = req.revision === 'head' ? oc.history.head : req.revision;
    const state = this.cases.stateOf(oc, revision);
    const byId = new Map(state.records.map((r) => [r.id, r] as const));
    const recs = req.recordIds.map((id) => {
      const r = byId.get(id);
      if (!r) throw new AppFailure('UNKNOWN_RECORD', 'One of the selected records does not exist in this revision.');
      return r;
    });
    const caseMolecule = state.alphabet === 'dna' || state.alphabet === 'rna' ? 'nucleotide' : state.alphabet === 'protein' ? 'protein' : null;
    if (!caseMolecule) throw new AppFailure('UNSUPPORTED', 'The kind of sequence in this case is not known, so a BLAST program cannot be chosen safely.', 'Open the case again and choose DNA, RNA or protein.');
    if (caseMolecule !== need.query) throw new AppFailure('UNSUPPORTED', `${params.program} searches with ${need.query} queries, and the records of this case are ${caseMolecule === 'nucleotide' ? 'DNA or RNA' : 'protein'}.`, params.program === 'blastn' || params.program === 'blastx' ? 'Choose blastp or tblastn for protein records.' : 'Choose blastn or blastx for DNA and RNA records.');
    const warnings: string[] = [];
    const queries: { name: string; seq: string }[] = [];
    const infos: BlastQueryInfo[] = [];
    const maps: number[][] = [];
    let residues = 0;
    for (const r of recs) {
      const bare = ungap(r.row);
      if (bare.length === 0) throw new AppFailure('OUT_OF_RANGE', `The record “${this.cases.headerOf(oc, state, r.id)}” has no residues, only gaps.`, 'Deselect it and try again.');
      residues += bare.length;
      let seq = bare;
      let uracils = 0;
      if (state.alphabet === 'rna') { uracils = (bare.match(/[Uu]/g) ?? []).length; seq = bare.replace(/U/g, 'T').replace(/u/g, 't'); }
      queries.push({ name: this.cases.headerOf(oc, state, r.id), seq });
      infos.push({ recordId: r.id, name: this.cases.headerOf(oc, state, r.id), residues: bare.length, gapsRemoved: r.row.length - bare.length, uracilsRead: uracils });
      const m: number[] = [];
      for (let i = 0; i < r.row.length; i++) if (r.row[i] !== '-') m.push(i);
      maps.push(m);
    }
    if (residues > MAX_QUERY_RESIDUES) throw new AppFailure('OUT_OF_RANGE', 'These queries are too large to search in one run.', 'Choose fewer or shorter records.');
    if (infos.some((i) => i.uracilsRead > 0)) warnings.push('RNA queries were searched as DNA (U read as T).');
    if (infos.some((i) => i.gapsRemoved > 0)) warnings.push('Gaps were removed from the queries; hit positions count the residues, and “Alignment columns” says where they are in this case.');

    // ---- subject
    const subjectInfo = this.subject(req.subject, inst, state, params.program, need.subject);
    const subject = await subjectInfo.resolve(job.signal);
    job.check();

    // ---- run
    const queryDigest = sha256(queries.map((q) => `${q.seq.length}:${q.seq}`).join('\n'));
    const t0 = Date.now();
    let run: Awaited<ReturnType<typeof runBlast>>;
    try {
      run = await runBlast(inst, queries, subject.subject, params, { signal: job.signal, onProgress: (d, t) => job.progress(d, t) });
    } catch (e) {
      if (job.signal.aborted) throw new JobCancelled();
      throw new AppFailure('ENGINE_FAILED', e instanceof Error ? e.message : 'BLAST+ failed.', 'Nothing was kept. Check the settings and the database, then try again.');
    }
    job.check();

    // ---- rows, with the checks that make a wrong row impossible to show
    const hits: BlastHitRow[] = [];
    let total = 0;
    const noHits: string[] = [];
    const iterations = run.output.flatMap((o) => o.iterations);
    iterations.forEach((it, qi) => {
      if (it.hits.length === 0) noHits.push(queries[qi]?.name ?? `query ${qi + 1}`);
      for (const h of it.hits) {
        for (const s of h.hsps) {
          total++;
          const o = orientedCoords(s);
          const lo = Math.min(o.qStart, o.qEnd), hi = Math.max(o.qStart, o.qEnd);
          const q = queries[qi] as { name: string; seq: string };
          if (hi > q.seq.length || lo < 1) throw new AppFailure('ENGINE_FAILED', 'A hit lies outside its query. Nothing was used.');
          // for the programs that search with the query as it is, the aligned query text must be the query at the reported place
          if ((params.program === 'blastn' && s.queryFrame >= 0) || params.program === 'blastp' || params.program === 'tblastn') {
            if (s.qseq.replace(/-/g, '').toUpperCase() !== q.seq.slice(lo - 1, hi).toUpperCase()) throw new AppFailure('ENGINE_FAILED', 'The aligned query text of a hit is not the query at the place BLAST+ reports. Nothing was used.');
          }
          const cnt = hspCounts(s);
          const map = maps[qi] as number[];
          const start = map[lo - 1], last = map[hi - 1];
          if (hits.length < HIT_CAP) {
            hits.push({
              query: qi, queryRecordId: (infos[qi] as BlastQueryInfo).recordId, queryName: q.name, subjectId: h.id, subjectName: h.def || h.id, subjectLength: h.length, hsp: s.num,
              identityPct: Math.round((10000 * s.identity) / s.alignLen) / 100, alignLength: s.alignLen, mismatches: cnt.mismatches, gapOpens: cnt.gapOpens,
              qStart: o.qStart, qEnd: o.qEnd, sStart: o.sStart, sEnd: o.sEnd, queryFrame: s.queryFrame, subjectFrame: s.hitFrame, evalue: s.evalue, bitScore: s.bitScore, score: s.score,
              columns: start !== undefined && last !== undefined ? { start, end: last + 1 } : null, qseq: s.qseq, hseq: s.hseq, midline: s.midline,
            });
          }
        }
      }
    });
    if (total > HIT_CAP) warnings.push(`Only the first ${HIT_CAP.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} alignments are listed. Lower the E-value cut-off or the most hits per query.`);
    const first = run.output[0];
    // the command line, without the folder of a database (a private path) and without the working folder
    const argv = run.argv.map((a, i, all) => (all[i - 1] === '-db' && subject.subject.kind === 'database' ? '<database>' : a));
    const result: BlastResult = {
      resultId: `blast-${++this.seq}-${sha256(`${Date.now()}${Math.random()}`).slice(0, 8)}`,
      caseId: req.caseId, revision, program: params.program, blastVersion: run.version,
      database: { ...subject.info, },
      parameters: { ...params, reportedByBlast: first?.parameters ?? {} },
      argv, queryDigest, queries: infos, noHits, hits, hitsTotal: total, warnings, elapsedMs: Date.now() - t0, createdAt: this.clock.now(),
    };
    this.kept.set(result.resultId, result);
    while (this.kept.size > KEPT_RESULTS) this.kept.delete(this.kept.keys().next().value as string);
    return result;
  }

  private subject(s: BlastReq['subject'], inst: BlastInstall, state: CaseState, program: BlastProgram, need: 'nucleotide' | 'protein'): {
    resolve(signal: AbortSignal): Promise<{ subject: BlastSubject; info: BlastResult['database'] }>;
  } {
    const wrong = (what: string, has: string) => new AppFailure('UNSUPPORTED', `${program} searches ${need} subjects, and ${what} ${has === 'nucleotide' || has === 'protein' ? `holds ${has} sequences` : 'cannot be used'}.`, need === 'nucleotide' ? 'Choose blastp or blastx for protein subjects.' : 'Choose blastn or tblastn for nucleotide subjects.');
    if (s.kind === 'records') {
      const caseMol = state.alphabet === 'dna' || state.alphabet === 'rna' ? 'nucleotide' : state.alphabet === 'protein' ? 'protein' : null;
      if (caseMol !== need) throw wrong('the other records of this case', caseMol ?? 'unknown');
      const byId = new Map(state.records.map((r) => [r.id, r] as const));
      const seqs = s.recordIds.map((id) => {
        const r = byId.get(id);
        if (!r) throw new AppFailure('UNKNOWN_RECORD', 'One of the subject records does not exist in this revision.');
        const bare = ungap(r.row);
        if (bare.length === 0) throw new AppFailure('OUT_OF_RANGE', 'A subject record has no residues, only gaps.');
        return { name: r.header, seq: state.alphabet === 'rna' ? bare.replace(/U/g, 'T').replace(/u/g, 't') : bare };
      });
      return { resolve: async () => ({ subject: { kind: 'sequences', molecule: need, seqs }, info: { kind: 'records', name: `${seqs.length} record${seqs.length === 1 ? '' : 's'} of this case`, molecule: need, sequences: seqs.length, letters: seqs.reduce((n, x) => n + x.seq.length, 0), date: null, integrity: 'built for this search', sha256: sha256(seqs.map((x) => x.seq).join('\n')) } }) };
    }
    if (s.kind === 'fasta') {
      const path = this.grants.resolve(s.grantId, 'open');
      return {
        resolve: async () => {
          let bytes: Buffer;
          try {
            if (statSync(path).size > MAX_SUBJECT_BYTES) throw new AppFailure('TOO_LARGE', 'That FASTA file is larger than the 256 MB this search takes directly.', 'Build a BLAST database with makeblastdb and choose it instead.');
            bytes = readFileSync(path);
          } catch (e) {
            if (e instanceof AppFailure) throw e;
            throw new AppFailure('IO_ERROR', 'The FASTA file could not be read.', 'Check that it still exists and that you may open it.');
          }
          const parsed = parseFasta(bytes);
          if (parsed.format !== 'fasta' || parsed.records.length === 0) throw new AppFailure('UNSUPPORTED', 'That file is not a FASTA file of sequences.', 'Choose a FASTA file or a BLAST database.');
          if (parsed.issues.some((i) => i.severity === 'error')) throw new AppFailure('PARSE_ERROR', `That FASTA file has a problem: ${parsed.issues.find((i) => i.severity === 'error')?.message ?? 'it cannot be read'}`, 'The file was not changed.');
          const seqs = parsed.records.map((r) => ({ name: r.header, seq: r.seq.replace(/[\s-]/g, '') }));
          if (seqs.some((x) => x.seq.length === 0)) throw new AppFailure('OUT_OF_RANGE', 'A sequence in that FASTA file is empty.');
          const mol = moleculeOf(seqs.map((x) => x.seq));
          if (mol !== need) throw wrong(`“${basename(path)}”`, mol);
          return { subject: { kind: 'sequences', molecule: need, seqs }, info: { kind: 'fasta', name: basename(path), molecule: need, sequences: seqs.length, letters: seqs.reduce((n, x) => n + x.seq.length, 0), date: null, integrity: 'built for this search', sha256: sha256(bytes) } };
        },
      };
    }
    const path = this.grants.resolve(s.grantId, 'open');
    const prefix = databasePrefix(path);
    if (!prefix) throw new AppFailure('UNSUPPORTED', 'That file is not part of a BLAST database.', 'Choose one of the files of the database, such as the one that ends in .nin or .pin.');
    const prob = pathProblem(prefix);
    if (prob) throw new AppFailure('UNSUPPORTED', prob);
    if (!databaseFilesExist(prefix)) throw new AppFailure('IO_ERROR', 'The files of that database are not all there.', 'Choose the database again.');
    return {
      resolve: async (signal) => {
        let info;
        try { info = await describeDatabase(inst, prefix, { signal }); } catch (e) { throw new AppFailure('IO_ERROR', e instanceof Error ? e.message : 'The database could not be opened.', 'The database was not used.'); }
        if (info.molecule !== need) throw wrong(`the database “${basename(prefix)}”`, info.molecule);
        return { subject: { kind: 'database', prefix }, info: { kind: 'database', name: basename(prefix), molecule: info.molecule, sequences: info.sequences, letters: info.letters, date: info.date, integrity: info.integrity, sha256: null } };
      },
    };
  }

  /** The hit table with its provenance as tab-separated text. */
  table(r: BlastResult): string {
    const L: string[] = [];
    L.push('# Sequence Studio: BLAST+ hit table');
    L.push(`# program\t${r.program}`, `# BLAST+ version\t${r.blastVersion}`, `# arguments\t${r.argv.join(' ')}`);
    L.push(`# database\t${r.database.name}\t${r.database.molecule}\t${r.database.sequences} sequences\t${r.database.letters} letters${r.database.date ? `\t${r.database.date}` : ''}${r.database.sha256 ? `\tsha256 ${r.database.sha256}` : ''}`);
    L.push(`# parameters\t${JSON.stringify(r.parameters)}`, `# query digest (sha256)\t${r.queryDigest}`, `# case revision\t${r.revision}`, `# searched\t${r.createdAt}`);
    if (r.hitsTotal > r.hits.length) L.push(`# NOTE\tonly ${r.hits.length} of ${r.hitsTotal} alignments are listed`);
    for (const w of r.warnings) L.push(`# note\t${w}`);
    L.push(['query_record', 'query_name', 'subject_id', 'subject_name', 'subject_length', 'hsp', 'identity_percent', 'alignment_length', 'mismatches', 'gap_openings', 'query_start', 'query_end', 'subject_start', 'subject_end', 'query_frame', 'subject_frame', 'evalue', 'bit_score', 'score', 'alignment_columns_first', 'alignment_columns_last', 'query_aligned', 'subject_aligned'].join('\t'));
    const clean = (s: string) => s.replace(/[\t\r\n]+/g, ' ');
    for (const h of r.hits) {
      L.push([h.queryRecordId, clean(h.queryName), clean(h.subjectId), clean(h.subjectName), h.subjectLength, h.hsp, h.identityPct, h.alignLength, h.mismatches, h.gapOpens, h.qStart, h.qEnd, h.sStart, h.sEnd, h.queryFrame, h.subjectFrame, h.evalue, h.bitScore, h.score, h.columns ? h.columns.start + 1 : '', h.columns ? h.columns.end : '', h.qseq, h.hseq].join('\t'));
    }
    return `${L.join('\n')}\n`;
  }

  save(resultId: string, saveGrantId: string, overwrite: boolean): BlastSaveResult {
    const r = this.kept.get(resultId);
    if (!r) throw new AppFailure('NOT_FOUND', 'That result is no longer available.', 'Run the search again.');
    const dest = this.grants.resolve(saveGrantId, 'save');
    const data = Buffer.from(this.table(r), 'utf8');
    const w = writeAtomic(dest, data, { overwrite, protectedDirs: [this.cases.paths.root] });
    if (sha256(readFileSync(dest)) !== w.digest) throw new AppFailure('STORAGE_FAILED', 'The saved table does not match what was written.', 'Try another folder.');
    return { fileName: basename(dest), bytes: w.bytes, sha256: w.digest };
  }
}
