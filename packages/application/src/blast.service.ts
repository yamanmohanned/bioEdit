import { Inject, Injectable } from '@nestjs/common';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import {
  BLAST_MIN_VERSION, BLAST_PROGRAMS, checkHsp, checkParams, databaseFilesExist, databasePrefix, describeDatabase, findBlast, hspCounts, orientedCoords, parseBlastXml, pathProblem, runBlast, sha256, writeAtomic,
  type BlastInstall, type BlastIteration, type BlastOutput, type BlastParams, type BlastProgram, type BlastSubject,
} from '@seqstudio/adapters';
import { firstInvalidSymbol, makeState, mapInterval, pathBetween, ungap, type CaseState, type RevisionNode, type SeqRecord } from '@seqstudio/domain';
import type { BlastHitCaseResult, BlastHitLocation, BlastHitPlace, BlastHitRow, BlastLocated, BlastQueryInfo, BlastResult, BlastSaveResult, BlastStatus, Request } from '@seqstudio/contracts';
import { JobCancelled } from '@seqstudio/workers';
import { MAX_SUBJECT_BYTES, readFastaFile } from './blast-input.js';
import { BlastDatabaseService } from './blast-db.service.js';
import { CaseManager } from './case-manager.service.js';
import { AppFailure } from './errors.js';
import { GrantService } from './grants.service.js';
import { JobService, type JobContext } from './jobs.service.js';
import { CLOCK, type Clock } from './tokens.js';

const MAX_QUERY_RESIDUES = 5_000_000;
const HIT_CAP = 20_000;
const KEPT_RESULTS = 8;
type BlastReq = Request<'analysis.blast'>;

const NEEDS: Record<BlastProgram, { query: 'nucleotide' | 'protein'; subject: 'nucleotide' | 'protein' }> = {
  blastn: { query: 'nucleotide', subject: 'nucleotide' },
  blastp: { query: 'protein', subject: 'protein' },
  blastx: { query: 'nucleotide', subject: 'protein' },
  tblastn: { query: 'protein', subject: 'nucleotide' },
};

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
    @Inject(BlastDatabaseService) private readonly dbs: BlastDatabaseService,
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
    const iterations = run.output.flatMap((o) => o.iterations);
    const { hits, total, noHits } = this.hitRows(params.program, iterations, queries, infos, maps, false);
    if (total > HIT_CAP) warnings.push(`Only the first ${HIT_CAP.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} alignments are listed. Lower the E-value cut-off or the most hits per query.`);
    const first = run.output[0];
    // the command line, without the folder of a database (a private path) and without the working folder
    const argv = run.argv.map((a, i, all) => (all[i - 1] === '-db' && subject.subject.kind === 'database' ? '<database>' : a));
    const result: BlastResult = {
      resultId: `blast-${++this.seq}-${sha256(`${Date.now()}${Math.random()}`).slice(0, 8)}`,
      caseId: req.caseId, revision, program: params.program, blastVersion: run.version,
      database: { ...subject.info, },
      parameters: { ...params, reportedByBlast: first?.parameters ?? {} },
      argv, queryDigest, queries: infos, noHits, hits, hitsTotal: total, warnings, elapsedMs: Date.now() - t0, createdAt: this.clock.now(), imported: null,
    };
    this.kept.set(result.resultId, result);
    while (this.kept.size > KEPT_RESULTS) this.kept.delete(this.kept.keys().next().value as string);
    return result;
  }

  /**
   * The hit rows of a result, each checked so that a wrong row cannot be shown: it lies inside its query, and for the programs that
   * search with the query as it is, its aligned query text is the query at the place it names. A result that was read from a file
   * (`imported`) is checked further: every alignment must be consistent with itself (`checkHsp`), because nothing else vouches for it.
   */
  private hitRows(
    program: BlastProgram, iterations: BlastIteration[], queries: { name: string; seq: string }[], infos: BlastQueryInfo[], maps: number[][], imported: boolean,
  ): { hits: BlastHitRow[]; total: number; noHits: string[] } {
    const fail = (m: string) => new AppFailure(imported ? 'PARSE_ERROR' : 'ENGINE_FAILED', m);
    const hits: BlastHitRow[] = [];
    let total = 0;
    const noHits: string[] = [];
    iterations.forEach((it, qi) => {
      if (it.hits.length === 0) noHits.push(queries[qi]?.name ?? `query ${qi + 1}`);
      for (const h of it.hits) {
        for (const s of h.hsps) {
          total++;
          const o = orientedCoords(s);
          const lo = Math.min(o.qStart, o.qEnd), hi = Math.max(o.qStart, o.qEnd);
          const q = queries[qi] as { name: string; seq: string };
          if (imported) {
            const bad = checkHsp(program, s, h.length);
            if (bad) throw fail(`An alignment of “${q.name}” in the file is not consistent: ${bad}. Nothing was used.`);
          }
          if (hi > q.seq.length || lo < 1) throw fail(imported ? `An alignment of “${q.name}” lies outside the record. Nothing was used.` : 'A hit lies outside its query. Nothing was used.');
          // for the programs that search with the query as it is, the aligned query text must be the query at the reported place
          if ((program === 'blastn' && s.queryFrame >= 0) || program === 'blastp' || program === 'tblastn') {
            if (s.qseq.replace(/-/g, '').toUpperCase() !== q.seq.slice(lo - 1, hi).toUpperCase()) {
              throw fail(imported
                ? `The aligned query text of a hit in the file is not the text of the record “${q.name}” at the place it names. The record may have been edited since the search, or the file belongs to another search. Nothing was used.`
                : 'The aligned query text of a hit is not the query at the place BLAST+ reports. Nothing was used.');
            }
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
    return { hits, total, noHits };
  }

  /**
   * Read the XML (`-outfmt 5`) of a search run elsewhere, tie each of its queries to a record of the case, and keep it as a result
   * like one searched here (so it can be followed through edits, opened as a case and saved as a table). A query is tied by its
   * name (the whole header of the record, or the id and the rest the way BLAST+ splits a header it was told to parse) and its
   * length, and each alignment is checked against the text of the record at the revision named; a query that cannot be tied is
   * listed and its alignments are not shown. Nothing is written to the case.
   */
  async import(req: Request<'analysis.blastImport'>): Promise<BlastResult> {
    return this.jobs.run(req.jobId, 'Reading a BLAST+ result', (job) => this.importTask(req, job));
  }

  private async importTask(req: Request<'analysis.blastImport'>, job: JobContext): Promise<BlastResult> {
    const path = this.grants.resolve(req.grantId, 'open');
    let bytes: Buffer;
    try {
      if (statSync(path).size > MAX_SUBJECT_BYTES) throw new AppFailure('TOO_LARGE', 'That file is larger than 256 MB, which is the most a result file can be.', 'Search with fewer queries or a lower E-value cut-off.');
      bytes = readFileSync(path);
    } catch (e) {
      if (e instanceof AppFailure) throw e;
      throw new AppFailure('IO_ERROR', 'The file could not be read.', 'Check that it still exists and that you may open it.');
    }
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new AppFailure('PARSE_ERROR', 'That file is not text in UTF-8, so it is not BLAST+ XML.', 'Choose the XML file BLAST+ wrote with -outfmt 5.'); }
    await job.yieldNow();
    let out: BlastOutput;
    try { out = parseBlastXml(text); } catch (e) { throw new AppFailure('PARSE_ERROR', e instanceof Error ? e.message : 'The file is not BLAST+ XML.', 'Choose the XML file BLAST+ wrote with -outfmt 5 (the “XML” format). Other formats are not read.'); }
    job.check();
    const program = out.program.toLowerCase() as BlastProgram;
    if (!BLAST_PROGRAMS.includes(program)) throw new AppFailure('UNSUPPORTED', `The file is the result of “${out.program || 'an unknown program'}”, which is not read here. blastn, blastp, blastx and tblastn are.`);
    const need = NEEDS[program];
    if (out.iterations.length === 0) throw new AppFailure('PARSE_ERROR', 'The file holds no query. Nothing was used.');

    const oc = this.cases.load(req.caseId);
    const revision = req.revision === 'head' ? oc.history.head : req.revision;
    const state = this.cases.stateOf(oc, revision);
    const caseMolecule = state.alphabet === 'dna' || state.alphabet === 'rna' ? 'nucleotide' : state.alphabet === 'protein' ? 'protein' : null;
    if (!caseMolecule) throw new AppFailure('UNSUPPORTED', 'The kind of sequence in this case is not known, so the queries of a result cannot be checked against it.', 'Open the case again and choose DNA, RNA or protein.');
    if (caseMolecule !== need.query) throw new AppFailure('UNSUPPORTED', `The file is a ${program} result, which searches with ${need.query} queries, and the records of this case are ${caseMolecule === 'nucleotide' ? 'DNA or RNA' : 'protein'}.`, 'Import it into the case it was searched from.');

    // ---- tie each query to a record: by name, and then by length
    const recs = state.records.map((r) => {
      const bare = ungap(r.row);
      return { r, name: this.cases.headerOf(oc, state, r.id), bare, seq: state.alphabet === 'rna' ? bare.replace(/U/g, 'T').replace(/u/g, 't') : bare };
    });
    const queries: { name: string; seq: string }[] = [];
    const infos: BlastQueryInfo[] = [];
    const maps: number[][] = [];
    const iterations: BlastIteration[] = [];
    const skipped: string[] = [];
    let skippedHits = 0;
    for (const it of out.iterations) {
      // BLAST+ names a query "Query_N" with the whole header as its description, or, when told to parse headers, the first word as its id
      // (a header that is only an id comes back with the description “No definition line”)
      const def = it.queryDef === 'No definition line' ? '' : it.queryDef;
      const label = /^Query_\d+$/.test(it.queryId) || it.queryId === '' ? def : def === '' ? it.queryId : `${it.queryId} ${def}`;
      const byName = recs.filter((x) => x.name === label || x.name === it.queryDef);
      const byLength = byName.filter((x) => x.bare.length === it.queryLength);
      const why = byName.length === 0 ? 'no record of this case has this name'
        : byLength.length === 0 ? `the record has ${byName[0]?.bare.length.toLocaleString('en-US')} residues and the file says ${it.queryLength.toLocaleString('en-US')}`
        : byLength.length > 1 ? 'more than one record has this name and length' : null;
      const hitCount = it.hits.reduce((n, h) => n + h.hsps.length, 0);
      if (why !== null) { skipped.push(`${label || '(no name)'}: ${why}`); skippedHits += hitCount; continue; }
      const m = byLength[0] as (typeof recs)[number];
      queries.push({ name: m.name, seq: m.seq });
      infos.push({ recordId: m.r.id, name: m.name, residues: m.bare.length, gapsRemoved: m.r.row.length - m.bare.length, uracilsRead: state.alphabet === 'rna' ? (m.bare.match(/[Uu]/g) ?? []).length : 0 });
      const map: number[] = [];
      for (let i = 0; i < m.r.row.length; i++) if (m.r.row[i] !== '-') map.push(i);
      maps.push(map);
      iterations.push(it);
    }
    if (iterations.length === 0) throw new AppFailure('BAD_REQUEST', `None of the ${out.iterations.length.toLocaleString('en-US')} queries in the file is a record of this case (${skipped[0] ?? 'no query'}).`, 'Import the result into the case it was searched from, at the revision it was searched at.');
    job.check();

    const { hits, total, noHits } = this.hitRows(program, iterations, queries, infos, maps, true);
    const warnings: string[] = [
      'This result was read from a file; Sequence Studio did not run the search. Its alignments were checked against the text of the records, but the search itself was not repeated.',
    ];
    if (skipped.length > 0) warnings.push(`${skipped.length.toLocaleString('en-US')} of ${out.iterations.length.toLocaleString('en-US')} queries in the file could not be tied to a record of this case${skippedHits > 0 ? `, so ${skippedHits.toLocaleString('en-US')} alignment${skippedHits === 1 ? ' is' : 's are'} not shown` : ''}: ${skipped.slice(0, 3).join('; ')}${skipped.length > 3 ? '; …' : ''}`);
    if (infos.some((i) => i.gapsRemoved > 0)) warnings.push('Hit positions count the residues without gaps, and “Alignment columns” says where they are in this case.');
    if (total > HIT_CAP) warnings.push(`Only the first ${HIT_CAP.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} alignments are listed.`);
    const dbStats = out.iterations.find((i) => i.dbSequences !== null && i.dbLetters !== null);
    const version = /\d+\.\d+\.\d+/.exec(out.version)?.[0] ?? out.version;
    const digest = sha256(bytes);
    const result: BlastResult = {
      resultId: `blast-${++this.seq}-${sha256(`${Date.now()}${Math.random()}`).slice(0, 8)}`,
      caseId: req.caseId, revision, program, blastVersion: version,
      database: { kind: 'database', name: out.db ? basename(out.db.replace(/\\/g, '/')) : '(the sequences given to the program)', molecule: need.subject, sequences: dbStats?.dbSequences ?? 0, letters: dbStats?.dbLetters ?? 0, date: null, integrity: 'not checked (read from a file)', sha256: digest },
      parameters: { program, imported: true, reportedByBlast: out.parameters },
      argv: [], queryDigest: sha256(queries.map((q) => `${q.seq.length}:${q.seq}`).join('\n')), queries: infos, noHits, hits, hitsTotal: total, warnings, elapsedMs: 0, createdAt: this.clock.now(),
      imported: { fileName: basename(path), sha256: digest, bytes: bytes.length, queries: out.iterations.length, matched: iterations.length, skipped },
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
          const f = readFastaFile(path, 'Build a BLAST database with makeblastdb and choose it instead.');
          if (f.molecule !== need) throw wrong(`“${basename(path)}”`, f.molecule);
          return { subject: { kind: 'sequences', molecule: need, seqs: f.seqs }, info: { kind: 'fasta', name: basename(path), molecule: need, sequences: f.seqs.length, letters: f.seqs.reduce((n, x) => n + x.seq.length, 0), date: null, integrity: 'built for this search', sha256: f.sha256 } };
        },
      };
    }
    if (s.kind === 'built') {
      return {
        resolve: async (signal) => {
          const b = await this.dbs.resolve(s.dbId, inst, signal);
          if (b.manifest.molecule !== need) throw wrong(`the database “${b.manifest.name}”`, b.manifest.molecule);
          return {
            subject: { kind: 'database', prefix: b.prefix },
            info: { kind: 'database', name: b.manifest.name, molecule: b.manifest.molecule, sequences: b.info.sequences, letters: b.info.letters, date: b.info.date, integrity: `${b.info.integrity}, and its files have the sizes they had when it was built`, sha256: b.manifest.source.kind === 'records' ? b.manifest.source.inputDigest : b.manifest.source.sha256 },
          };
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

  /**
   * Where the hits of a kept result lie in another revision of the case (the head by default). The query range of each hit is carried
   * through the recorded edits between the revision that was searched and the one asked for, exactly as feature positions are, so a
   * hit stays where its residues are, says when the text inside it was edited, and is never moved by a guess. Read-only.
   */
  locate(resultId: string, revision: string | undefined): BlastLocated {
    const r = this.kept.get(resultId);
    if (!r) throw new AppFailure('NOT_FOUND', 'That result is no longer available.', 'Run the search again.');
    const oc = this.cases.load(r.caseId);
    const target = !revision || revision === 'head' ? oc.history.head : revision;
    let state: CaseState;
    try { state = this.cases.stateOf(oc, target); } catch { throw new AppFailure('NOT_FOUND', 'That revision does not exist in this case.'); }
    const present = new Map(state.records.map((x) => [x.id, x] as const));
    const chains = new Map<string, readonly RevisionNode[]>();
    const chainOf = (id: string) => { let c = chains.get(id); if (!c) chains.set(id, (c = oc.history.chain(id))); return c; };
    const steps = pathBetween(chainOf, r.revision, target);
    const counts: Record<BlastHitPlace, number> = { unchanged: 0, moved: 0, edited: 0, lost: 0, 'record-removed': 0 };
    const places = r.hits.map((h): BlastHitLocation => {
      const none = (place: BlastHitPlace): BlastHitLocation => { counts[place]++; return { place, first: null, last: null, columns: null }; };
      if (!present.has(h.queryRecordId)) return none('record-removed');
      const first = Math.min(h.qStart, h.qEnd) - 1, last = Math.max(h.qStart, h.qEnd) - 1;
      const m = mapInterval(steps, h.queryRecordId, first, last);
      if (!m) return none('lost');
      const a = this.cases.columnOfSeq(oc, state, h.queryRecordId, m.first);
      const b = this.cases.columnOfSeq(oc, state, h.queryRecordId, m.last);
      if (a === null || b === null) return none('lost');
      counts[m.status]++;
      return { place: m.status, first: m.first, last: m.last, columns: { start: a, end: b + 1 } };
    });
    return { resultId, resultRevision: r.revision, revision: target, places, counts };
  }

  /**
   * Open one hit as a NEW case: two aligned rows, the query segment and the subject segment, exactly as BLAST+ aligned them (gaps
   * included), named by their places. The case records the search that found them: program, BLAST+ version, arguments, database,
   * settings, digest of the queries, the hit's scores, and the case and revision that were searched. Nothing in the searched case
   * changes. The rows are what BLAST+ reported for the revision that was searched, so they stay true when the case is edited later;
   * for the programs that search with the query as it is, the query row is checked against that revision's text before it is used.
   */
  hitCase(req: Request<'analysis.blastHitCase'>): BlastHitCaseResult {
    const r = this.kept.get(req.resultId);
    if (!r) throw new AppFailure('NOT_FOUND', 'That result is no longer available.', 'Run the search again.');
    const h = r.hits[req.hit];
    if (!h) throw new AppFailure('OUT_OF_RANGE', 'That hit is not in the result.');
    const oc = this.cases.load(r.caseId);
    const hash = sha256(JSON.stringify(['blastHit', r.resultId, req.hit, req.alias ?? null]));
    const prior = oc.store.request(req.requestId);
    if (prior) {
      if (prior.payloadHash !== hash) throw new AppFailure('REQUEST_REUSED', 'That request ID was already used for a different action.');
      return prior.result as BlastHitCaseResult;
    }
    // ---- fail closed: BLAST+ must have returned two rows of one width that hold only residues of the right kind
    const alphabet = r.program === 'blastn' ? 'dna' : 'protein';
    const n = h.qseq.length;
    if (n === 0 || h.hseq.length !== n || h.midline.length !== n) throw new AppFailure('ENGINE_FAILED', 'The two aligned rows of this hit do not have the same length. No case was created.');
    for (const [what, row] of [['query', h.qseq], ['subject', h.hseq]] as const) {
      const bad = firstInvalidSymbol(alphabet, row, true);
      if (bad) throw new AppFailure('ENGINE_FAILED', `The ${what} row of this hit holds “${bad.symbol}”, which is not a ${alphabet === 'dna' ? 'nucleotide' : 'protein'} symbol. No case was created.`);
      if (!/[^-]/.test(row)) throw new AppFailure('ENGINE_FAILED', `The ${what} row of this hit has no residues. No case was created.`);
    }
    const lo = Math.min(h.qStart, h.qEnd), hi = Math.max(h.qStart, h.qEnd);
    // the query row against the text of the revision that was searched (programs that search with the query as it is)
    if ((r.program === 'blastn' && h.queryFrame >= 0) || r.program === 'blastp' || r.program === 'tblastn') {
      const rec = this.cases.stateOf(oc, r.revision).records.find((x) => x.id === h.queryRecordId);
      const want = rec ? ungap(rec.row).replace(/U/g, 'T').replace(/u/g, 't').slice(lo - 1, hi).toUpperCase() : null;
      if (want === null || h.qseq.replace(/-/g, '').toUpperCase() !== want) throw new AppFailure('ENGINE_FAILED', 'The query row of this hit is not the text of the searched revision at the reported place. No case was created.');
    }
    const parentAlias = oc.store.meta().alias;
    const strand = (frame: number, translated: boolean): string => (translated ? `, translated, frame ${frame > 0 ? '+' : ''}${frame}` : frame < 0 ? ', reverse complement' : '');
    const clean = (t: string) => t.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
    const qHeader = clean(`${h.queryName} [query ${h.qStart}-${h.qEnd}${strand(h.queryFrame, r.program === 'blastx')}]`);
    const sHeader = clean(`${h.subjectName} [subject ${h.sStart}-${h.sEnd}${strand(h.subjectFrame, r.program === 'tblastn')}]`);
    const alias = (req.alias?.trim() || `${parentAlias} (BLAST hit: ${clean(h.subjectName)} ${h.sStart}-${h.sEnd})`).slice(0, 120);
    const rows: SeqRecord[] = [{ id: 'hit-query', header: qHeader, row: h.qseq }, { id: 'hit-subject', header: sHeader, row: h.hseq }];
    const derived = makeState(alphabet, true, rows);
    const warnings: string[] = [];
    const place = this.locate(r.resultId, undefined).places[req.hit];
    if (place && place.place !== 'unchanged') warnings.push(`The case “${parentAlias}” has changed since the search (this hit is now ${place.place === 'record-removed' ? 'in a record that was removed' : place.place === 'lost' ? 'lost' : place.place === 'moved' ? 'moved' : 'edited inside'}). The query row is the text that was searched, in revision ${r.revision}.`);
    if (r.program === 'blastx' || r.program === 'tblastn') warnings.push('The rows are protein: the translated side is the translation BLAST+ aligned, in the frame named in its name.');

    const childId = `c-${sha256(`${r.caseId}\u0000${req.requestId}`).slice(0, 16)}`;
    const result: BlastHitCaseResult = { caseId: childId, alias, records: 2, columns: derived.width, program: r.program, hit: req.hit, parentCaseId: r.caseId, parentRevision: r.revision, warnings };
    const dir = this.cases.paths.caseDir(childId);
    if (existsSync(dir)) {
      try {
        if (this.cases.load(childId).store.derivation()?.parentCaseId === r.caseId) { oc.store.logRequest(req.requestId, hash, result, this.clock.now()); return result; }
      } catch { this.cases.deleteCaseFiles(childId); }
    }
    this.cases.createDerived({
      childId, alias, derived, parentCaseId: r.caseId, parentRevision: r.revision, kind: 'blast-hit', what: 'The hit',
      provenance: (outputDigest, createdAt) => ({
        source: r.imported ? 'BLAST+ hit (result read from a file)' : 'BLAST+ hit', imported: r.imported, program: r.program, blastVersion: r.blastVersion, argv: r.argv, database: r.database, parameters: r.parameters, queryDigest: r.queryDigest, searched: r.createdAt,
        query: { recordId: h.queryRecordId, name: h.queryName, from: h.qStart, to: h.qEnd, frame: h.queryFrame },
        subject: { id: h.subjectId, name: h.subjectName, length: h.subjectLength, from: h.sStart, to: h.sEnd, frame: h.subjectFrame },
        hit: { index: req.hit, hsp: h.hsp, identityPct: h.identityPct, alignLength: h.alignLength, mismatches: h.mismatches, gapOpens: h.gapOpens, evalue: h.evalue, bitScore: h.bitScore, score: h.score, midline: h.midline },
        outputDigest, parentCaseId: r.caseId, parentRevision: r.revision, createdAt,
      }),
    });
    try {
      oc.store.logRequest(req.requestId, hash, result, this.clock.now());
    } catch (e) {
      this.cases.deleteCaseFiles(childId);
      throw e instanceof AppFailure ? e : new AppFailure('STORAGE_FAILED', 'The hit could not be saved locally. Nothing was created.');
    }
    return result;
  }

  /** The hit table with its provenance as tab-separated text. */
  table(r: BlastResult): string {
    const L: string[] = [];
    L.push('# Sequence Studio: BLAST+ hit table');
    L.push(`# program\t${r.program}`, `# BLAST+ version\t${r.blastVersion}`, r.imported ? `# arguments\t(not known: the result was read from the file ${r.imported.fileName}, sha256 ${r.imported.sha256}, ${r.imported.matched} of ${r.imported.queries} queries tied to records)` : `# arguments\t${r.argv.join(' ')}`);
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
