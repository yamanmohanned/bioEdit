import { Inject, Injectable } from '@nestjs/common';
import { readFileSync, rmSync, statSync } from 'node:fs';
import { basename, extname } from 'node:path';
import {
  ALIGNMENT_PARSER_VERSION, CaseStore, makeAnnotationSnapshot, type QualityOrigin, DEFAULT_FASTA_LIMITS, EMBL_PARSER_VERSION, FASTA_PARSER_VERSION, GENBANK_PARSER_VERSION, GFF3_PARSER_VERSION, SourceStore, checkProfile, parseFasta, sha256, type ParsedFasta,
} from '@seqstudio/adapters';
import { detectAlphabet, makeState, type AlphabetKind, type SeqRecord } from '@seqstudio/domain';
import { runParseJob } from '@seqstudio/workers';
import { JobService, type JobContext } from './jobs.service.js';
import type { BatchItem, ImportIssue, ImportPreview } from '@seqstudio/contracts';
import { CaseManager, contentDigest, qualityKey } from './case-manager.service.js';
import { AppFailure } from './errors.js';
import { GrantService } from './grants.service.js';
import { SAMPLE_ALIAS, SAMPLE_FASTA, SAMPLE_FILE_NAME } from './sample.js';
import { CLOCK, FAULTS, IDS, type Clock, type Faults, type IdSource } from './tokens.js';

interface PreviewEntry {
  bytes: Buffer;
  parsed: ParsedFasta;
  digest: string;
  fileName: string;
  originPath: string | null;
  originIdentity: string | null;
  createdAt: number;
  /** Measured quality of the reads that became the records, in the order of the records (only for reads staged by the program). */
  quality?: { origin: QualityOrigin; phred: Uint8Array[] };
  /** Exact copies of other files that the case keeps next to its source (a trace file under a case made from its base calls). */
  attachments?: { bytes: Buffer; digest: string }[];
  /** Things the person should know about how the program made this text (shown with the other issues of the preview). */
  notes?: ImportIssue[];
}

const MAX_PREVIEWS = 4;
const PREVIEW_TTL_MS = 15 * 60 * 1000;

@Injectable()
export class ImportService {
  private readonly previews = new Map<string, PreviewEntry>();
  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(GrantService) private readonly grants: GrantService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(IDS) private readonly ids: IdSource,
    @Inject(FAULTS) private readonly faults: Faults | null,
    @Inject(JobService) private readonly jobs: JobService,
  ) {}

  private prune(): void {
    const now = Date.now();
    for (const [k, v] of this.previews) if (now - v.createdAt > PREVIEW_TTL_MS) this.previews.delete(k);
    while (this.previews.size > MAX_PREVIEWS) this.previews.delete(this.previews.keys().next().value as string);
  }

  private async read(grantId: string, job?: JobContext): Promise<{ entry: PreviewEntry; previewId: string }> {
    const path = this.grants.resolve(grantId, 'open');
    let bytes: Buffer;
    try {
      bytes = readFileSync(path);
    } catch {
      throw new AppFailure('IO_ERROR', 'The file could not be read.', 'Check that it still exists and that you may open it.');
    }
    job?.progress(1, 3);
    const { parsed, digest } = await runParseJob(bytes, job ? { signal: job.signal } : {});
    job?.progress(2, 3);
    // a stop that came while the file was being read keeps the file out of the list of previews altogether
    job?.check();
    const st = statSync(path);
    const entry: PreviewEntry = {
      bytes, parsed, digest, fileName: basename(path), originPath: path,
      originIdentity: `${st.dev}:${st.ino}`, createdAt: Date.now(),
    };
    const previewId = `p-${this.ids.next()}`;
    this.prune();
    this.previews.set(previewId, entry);
    return { entry, previewId };
  }

  /**
   * The case that already holds exactly this file. The same sequences with different quality (another FASTQ file, another scale), or
   * with quality and without, are not the same case: opening that one would attach the wrong quality, or none.
   */
  private existingCase(digest: string, quality: string | null = null): string | undefined {
    for (const row of this.cases.index.list()) {
      try {
        const s = JSON.parse(row.summaryJson) as { sourceDigest?: string; qualityKey?: string | null };
        if (s.sourceDigest === digest && (s.qualityKey ?? null) === quality) return row.caseId;
      } catch {
        /* ignore a malformed summary */
      }
    }
    return undefined;
  }

  private describe(previewId: string, e: PreviewEntry, aligned: boolean | null, alphabet: AlphabetKind | null): ImportPreview {
    const recs = e.parsed.records;
    const det = detectAlphabet(recs.map((r) => r.seq));
    const widths = new Set(recs.map((r) => r.seq.length));
    const rectangular = widths.size <= 1;
    const hasGapsAny = recs.some((r) => r.seq.includes('-'));
    const suggestedAligned = rectangular && recs.length > 0 && (hasGapsAny || recs.length > 1);
    // A suggestion only. When several alphabets fit, choose among those that fit; never suggest one the text cannot be.
    const fitting = det.candidates as AlphabetKind[];
    const nucleotide = fitting.find((k) => k === 'dna' || k === 'rna');
    const suggestedAlphabet: AlphabetKind = det.unambiguous
      ? (fitting[0] as AlphabetKind)
      : det.nucleotideShare >= 0.9 && nucleotide
        ? nucleotide
        : fitting.includes('protein') ? 'protein' : (fitting[0] as AlphabetKind);
    const useAligned = aligned ?? suggestedAligned;
    const useAlphabet = alphabet ?? suggestedAlphabet;
    const issues: ImportIssue[] = [...e.parsed.issues, ...(e.notes ?? [])];
    const blocked = issues.some((i) => i.severity === 'error');
    let width: number | null = null;
    let hasGaps = hasGapsAny;
    if (!blocked) {
      const chk = checkProfile(recs, useAligned, useAlphabet);
      issues.push(...chk.issues);
      width = chk.width;
      hasGaps = chk.hasGaps;
    }
    if (!useAligned && hasGapsAny && !blocked) {
      issues.push({
        severity: 'error', code: 'GAPS_IN_UNALIGNED',
        message: 'The file contains “-” gap symbols, which unaligned records cannot hold.',
        action: 'Open it as an alignment instead.',
      });
    }
    const existing = this.existingCase(e.digest, this.keyOf(e));
    return {
      previewId, fileName: e.fileName, size: e.bytes.length, digest: e.digest, format: e.parsed.format, lineEnding: e.parsed.lineEnding,
      recordCount: recs.length, width, rectangular, hasGaps,
      detection: { candidates: det.candidates, unambiguous: det.unambiguous, nucleotideShare: det.nucleotideShare },
      suggested: { aligned: suggestedAligned, alphabet: suggestedAlphabet },
      records: recs.slice(0, 20).map((r) => ({ header: r.header.slice(0, 120), length: r.seq.length, symbols: r.seq.split('-').join('').length })),
      issues, canOpen: !issues.some((i) => i.severity === 'error'),
      ...(existing ? { existingCaseId: existing } : {}),
      ...(e.parsed.alignments ? { alignments: e.parsed.alignments, ...(e.parsed.alignment !== undefined ? { alignment: e.parsed.alignment } : {}) } : {}),
    };
  }

  /** What tells two cases made from the same file apart: the quality they carry, or which alignment of the file they are. */
  private keyOf(e: PreviewEntry): string | null {
    if (e.quality) return qualityKey(e.quality.origin);
    return e.parsed.alignments && e.parsed.alignments.length > 1 ? `alignment:${e.parsed.alignment ?? 1}` : null;
  }

  /** Read, check and describe a file. It can be stopped; nothing is kept from a stopped read. */
  async preview(grantId: string, jobId?: string): Promise<ImportPreview> {
    return this.jobs.run(jobId, 'Reading the file', async (job) => {
      const { entry, previewId } = await this.read(grantId, job);
      const view = this.describe(previewId, entry, null, null);
      job.progress(3, 3);
      return view;
    });
  }

  /**
   * Offer text that the program itself made (for example trimmed FASTQ reads written as FASTA) as an import preview. Nothing is stored
   * until the preview is confirmed, exactly as for a file; the preview names no file on disk, so the case has no origin to protect.
   */
  stage(bytes: Buffer, fileName: string, quality?: { origin: QualityOrigin; phred: Uint8Array[] }, attachments?: { bytes: Buffer; digest: string }[], notes?: ImportIssue[]): ImportPreview {
    const parsed = parseFasta(bytes);
    if (quality) {
      // The quality belongs to the reads by position. A text that does not hold exactly those reads is never given quality.
      const bad = parsed.records.length !== quality.phred.length || parsed.records.some((r, i) => r.seq.length !== (quality.phred[i] as Uint8Array).length);
      if (bad) throw new AppFailure('INVARIANT', 'The reads and their quality values do not match, so no case was made.', 'Nothing was created.');
    }
    const entry: PreviewEntry = { bytes, parsed, digest: sha256(bytes), fileName, originPath: null, originIdentity: null, createdAt: Date.now(), ...(quality ? { quality } : {}), ...(attachments ? { attachments } : {}), ...(notes ? { notes } : {}) };
    const previewId = `p-${this.ids.next()}`;
    this.prune();
    this.previews.set(previewId, entry);
    return this.describe(previewId, entry, null, null);
  }

  /** A file that holds several alignments is read again for the one asked for; the others stay in the list. */
  private select(e: PreviewEntry, alignment: number | undefined): void {
    if (alignment === undefined || !e.parsed.alignments || alignment === e.parsed.alignment) return;
    e.parsed = parseFasta(e.bytes, DEFAULT_FASTA_LIMITS, { alignment });
  }

  revalidate(previewId: string, aligned: boolean, alphabet: AlphabetKind, alignment?: number): ImportPreview {
    const e = this.previews.get(previewId);
    if (!e) throw new AppFailure('NOT_FOUND', 'That file preview has expired.', 'Choose the file again.');
    this.select(e, alignment);
    return this.describe(previewId, e, aligned, alphabet);
  }

  commit(previewId: string, aligned: boolean, alphabet: AlphabetKind, alias?: string, alignment?: number): { caseId: string } {
    const e = this.previews.get(previewId);
    if (!e) throw new AppFailure('NOT_FOUND', 'That file preview has expired.', 'Choose the file again.');
    this.select(e, alignment);
    return this.create(e, aligned, alphabet, alias);
  }

  /** The name a case gets: the file's, and for one alignment of several, which one. */
  private aliasOf(e: PreviewEntry): string {
    const stem = basename(e.fileName, extname(e.fileName)) || 'Case';
    const c = e.parsed.alignments && e.parsed.alignments.length > 1 ? e.parsed.alignments.find((a) => a.index === e.parsed.alignment) : undefined;
    return c ? `${stem} (${c.id ?? `alignment ${c.index}`}${c.id && e.parsed.alignments?.some((x) => x !== c && x.id === c.id) ? `, ${c.accession ?? `alignment ${c.index}`}` : ''})` : stem;
  }

  private create(e: PreviewEntry, aligned: boolean, alphabet: AlphabetKind, alias?: string): { caseId: string } {
    const view = this.describe('x', e, aligned, alphabet);
    if (!view.canOpen) {
      const first = view.issues.find((i) => i.severity === 'error');
      throw new AppFailure('PARSE_ERROR', first?.message ?? 'The file cannot be opened.', first?.action ?? 'Fix the file and try again.');
    }
    const records: SeqRecord[] = e.parsed.records.map((r, i) => ({ id: `r${i + 1}`, header: r.header, row: r.seq }));
    const state = makeState(alphabet, aligned, records);
    const caseId = `c-${this.ids.next()}`;
    const dir = this.cases.paths.caseDir(caseId);
    const now = this.clock.now();
    const rootId = `v-${this.ids.next()}`;
    try {
      if (this.faults && this.faults.failSourceWrites > 0) {
        this.faults.failSourceWrites--;
        throw new Error('simulated source write failure');
      }
      const kept = new SourceStore(dir);
      kept.put(e.bytes, e.digest);
      for (const a of e.attachments ?? []) kept.put(a.bytes, a.digest);
      const snap = e.parsed.format === 'genbank' || e.parsed.format === 'embl' || e.parsed.format === 'gff3' ? makeAnnotationSnapshot(e.bytes, e.parsed.format) : null;
      if (snap) kept.put(snap.bytes, snap.info.digest);
      CaseStore.create(dir, this.cases.paths.backupsDir, {
        caseId, alias: alias ?? this.aliasOf(e), rootRevisionId: rootId,
        rootDigest: contentDigest(state), rootState: state,
        source: {
          digest: e.digest, size: e.bytes.length, fileName: e.fileName, format: e.parsed.format, parserVersion: e.parsed.format === 'fasta' ? FASTA_PARSER_VERSION : e.parsed.format === 'genbank' ? GENBANK_PARSER_VERSION : e.parsed.format === 'embl' ? EMBL_PARSER_VERSION : e.parsed.format === 'gff3' ? GFF3_PARSER_VERSION : ALIGNMENT_PARSER_VERSION,
          aligned, alphabet, issues: view.issues, originPath: e.originPath, originIdentity: e.originIdentity, createdAt: now,
        },
        originalHeaders: records.map((r) => ({ id: r.id, header: r.header })),
        now,
        ...(e.parsed.alignments && e.parsed.alignments.length > 1 ? { selection: `alignment:${e.parsed.alignment ?? 1}` } : {}),
        ...(snap ? { annotationSnapshot: snap.info } : {}),
        ...(e.quality ? { quality: { origin: e.quality.origin, records: records.map((r, i) => ({ recordId: r.id, phred: e.quality!.phred[i] as Uint8Array })) } } : {}),
      }).close();
    } catch (err) {
      // Nothing becomes reachable unless the whole import succeeded.
      rmSync(dir, { recursive: true, force: true });
      if (err instanceof AppFailure) throw err;
      throw new AppFailure('STORAGE_FAILED', 'The case could not be saved locally. Nothing was imported.', 'Check free disk space and try again.');
    }
    const oc = this.cases.load(caseId);
    this.cases.touchIndex(oc);
    return { caseId };
  }

  /**
   * The bundled sample alignment as a case. Nothing is read from disk and no file is named: the text is part of the program. If a
   * case made from the same text already exists it is opened again, so a sample is never listed twice by accident.
   */
  sample(): { caseId: string; created: boolean } {
    const bytes = Buffer.from(SAMPLE_FASTA, 'utf8');
    const digest = sha256(bytes);
    const existing = this.existingCase(digest);
    if (existing) return { caseId: existing, created: false };
    const entry: PreviewEntry = {
      bytes, parsed: parseFasta(bytes, DEFAULT_FASTA_LIMITS), digest, fileName: SAMPLE_FILE_NAME, originPath: null, originIdentity: null, createdAt: Date.now(),
    };
    return { caseId: this.create(entry, true, 'dna', SAMPLE_ALIAS).caseId, created: true };
  }

  /**
   * Several inputs at once. Each is isolated: one damaged file cannot affect another. A stop is heard between files (the file being
   * read or written is finished, never cut in half): the files not reached are listed as not processed, and the cases already created
   * stay and are listed, so the answer is always the exact state.
   */
  async batch(grantIds: string[], commit: boolean, assumeAlphabet?: 'dna' | 'rna' | 'protein' | 'unknown', jobId?: string): Promise<BatchItem[]> {
    return this.jobs.run(jobId, commit ? 'Opening the files' : 'Checking the files', (job) => this.batchRun(grantIds, commit, assumeAlphabet, job), { reportsStop: true });
  }

  private async batchRun(grantIds: string[], commit: boolean, assumeAlphabet: 'dna' | 'rna' | 'protein' | 'unknown' | undefined, job: JobContext): Promise<BatchItem[]> {
    const out: BatchItem[] = [];
    const seen = new Set<string>();
    let index = 0;
    for (const g of grantIds) {
      const fileName = this.grants.name(g);
      job.progress(index++, grantIds.length);
      await job.yieldNow();
      if (job.signal.aborted) {
        out.push({ grantId: g, fileName, status: 'skipped', message: 'Not processed: you stopped the batch.' });
        continue;
      }
      try {
        const { entry, previewId } = await this.read(g);
        const v = this.describe(previewId, entry, null, null);
        if (!v.canOpen) {
          out.push({ grantId: g, fileName, status: 'failed', message: v.issues.find((i) => i.severity === 'error')?.message ?? 'Cannot be opened.' });
          continue;
        }
        if (v.existingCaseId || seen.has(v.digest)) {
          out.push({
            grantId: g, fileName, status: 'duplicate',
            message: v.existingCaseId ? 'Identical to a case that is already stored.' : 'Identical to an earlier file in this batch, so only one case is made.',
            ...(v.existingCaseId ? { caseId: v.existingCaseId } : {}),
          });
          continue;
        }
        // An unclear sequence kind is the person's decision. One choice made for the whole batch counts, but only for
        // files whose symbols are valid in that kind; the rest are listed as skipped.
        let alphabet = v.suggested.alphabet;
        if (!v.detection.unambiguous) {
          const chosen = assumeAlphabet && assumeAlphabet !== 'unknown' && (v.detection.candidates as string[]).includes(assumeAlphabet) ? assumeAlphabet : null;
          if (!chosen) {
            out.push({ grantId: g, fileName, status: 'skipped', message: assumeAlphabet && assumeAlphabet !== 'unknown' ? `Not valid as ${assumeAlphabet.toUpperCase()}. Open this file on its own and choose.` : 'The sequence kind is unclear. Choose one for the batch, or open this file on its own.' });
            continue;
          }
          alphabet = chosen;
        }
        seen.add(v.digest);
        if (!commit) {
          out.push({ grantId: g, fileName, status: 'ready' });
          continue;
        }
        const { caseId } = this.create(entry, v.suggested.aligned, alphabet);
        out.push({ grantId: g, fileName, status: 'opened', caseId });
      } catch (e) {
        out.push({ grantId: g, fileName, status: 'failed', message: e instanceof AppFailure ? e.message : 'This file could not be processed.' });
      }
    }
    return out;
  }
}
