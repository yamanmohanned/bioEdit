import { Inject, Injectable } from '@nestjs/common';
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import {
  AbifError, FastqError, GzipError, PairError, ScfError, TrimSettingsError, applyTrim, checkPair, trimPair, decodeForName, encodeForName, fastqQc, gunzipChecked, isGzip, looksLikeScf, parseAbif, parseFastq, parseScf, serializeFastq, sha256, trimReads, writeAtomic,
  type FastqRead, type QualityOrigin, type TrimParams,
} from '@seqstudio/adapters';
import { FastqEditError, applyOps, correspondenceProblems, countEdits, describeOps, toRead, type FastqEditOp, type ReadCell } from '@seqstudio/domain';
import type { ExportCheck, FastqEditSaveResult, ImportIssue, FastqEditView, FastqSaveResult, FastqTrimReport, ImportPreview, PairSaveResult, PairTrimReport, TraceOpenResult } from '@seqstudio/contracts';
import { AppFailure } from './errors.js';
import { GrantService } from './grants.service.js';
import { ImportService } from './import.service.js';
import { CaseManager } from './case-manager.service.js';

const MAX_BYTES = 256 * 1024 * 1024;
const plural = (n: number, one: string): string => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;
const SAMPLE_READS = 200;
const SAMPLE_BASES = 20_000;

/**
 * Opens a sequencing trace (ABIF/AB1) or a FASTQ file for viewing. The file is read once and never written; no case is created
 * and no sequence is changed. The reader fails closed on any damage and says what it could not use.
 */
@Injectable()
export class TraceService {
  constructor(
    @Inject(GrantService) private readonly grants: GrantService,
    @Inject(ImportService) private readonly imports: ImportService,
    @Inject(CaseManager) private readonly cases: CaseManager,
  ) {}

  /**
   * The bytes of a file as they are on disk and the text they hold: the same, or, when the file is gzip-compressed, the expanded
   * text (never more than the limit). Digests and "is the file unchanged" checks are about the bytes on disk.
   */
  private readSource(path: string): { raw: Buffer; text: Buffer; size: number; compressed: boolean } {
    let size: number;
    let raw: Buffer;
    try {
      size = statSync(path).size;
      if (size > MAX_BYTES) throw new AppFailure('TOO_LARGE', 'That file is larger than the 256 MB this tool opens.', 'Open a smaller file.');
      raw = readFileSync(path);
    } catch (e) {
      if (e instanceof AppFailure) throw e;
      throw new AppFailure('IO_ERROR', 'The file could not be read.', 'Check that it still exists and that you may open it.');
    }
    if (!isGzip(raw)) return { raw, text: raw, size, compressed: false };
    try {
      return { raw, text: gunzipChecked(raw, MAX_BYTES), size, compressed: true };
    } catch (e) {
      if (e instanceof GzipError) {
        throw new AppFailure(e.tooLarge ? 'TOO_LARGE' : 'PARSE_ERROR', `This compressed file cannot be read: ${e.message}`, 'The file was not changed.');
      }
      throw e;
    }
  }

  open(grantId: string, encoding: 'phred33' | 'phred64' = 'phred33'): TraceOpenResult {
    const path = this.grants.resolve(grantId, 'open');
    const src = this.readSource(path);
    const { size, compressed } = src;
    const bytes = src.text;
    if (compressed && (bytes.length === 0 || bytes[0] !== 0x40)) {
      throw new AppFailure('UNSUPPORTED', 'This compressed file does not hold FASTQ reads.', 'Only FASTQ files are read compressed. Sequence files such as FASTA are opened with Open.');
    }
    const fileName = basename(path);
    const digest = sha256(src.raw);
    try {
      if (bytes.length >= 4 && bytes.toString('latin1', 0, 4) === 'ABIF') {
        const c = parseAbif(bytes);
        return {
          kind: 'abif', fileName, size, sha256: digest, version: c.version, sampleName: c.sampleName, bases: c.bases, basesSource: c.basesSource,
          otherBases: c.otherBases, quality: c.quality, qualitySource: c.qualitySource, peakPositions: c.peakPositions, channels: c.channels,
          channelKind: c.channelKind, sampleCount: c.sampleCount, warnings: c.warnings, tags: c.tags,
        };
      }
      if (looksLikeScf(bytes)) {
        const c = parseScf(bytes);
        const name = c.comments.find((x) => x.key.toUpperCase() === 'NAME')?.value ?? null;
        return {
          kind: 'scf', fileName, size, sha256: digest, version: c.version, sampleName: name, bases: c.bases, quality: c.quality, peakPositions: c.peakPositions,
          channels: c.channels, sampleCount: c.sampleCount, sampleSize: c.sampleSize, comments: c.comments, clip: c.clip, warnings: c.warnings,
        };
      }
      if (bytes.length > 0 && bytes[0] === 0x40 /* @ */) {
        const { reads, summary, truncated } = parseFastq(bytes, { encoding });
        const sample = reads.slice(0, SAMPLE_READS).map((r) => ({ id: r.id, description: r.description, sequence: r.sequence.slice(0, SAMPLE_BASES), quality: r.quality.slice(0, SAMPLE_BASES) }));
        return {
          kind: 'fastq', fileName, size, sha256: digest, compressed, uncompressedSize: bytes.length, encoding: summary.encoding, reads: summary.reads, bases: summary.bases, minLength: summary.minLength,
          maxLength: summary.maxLength, meanQuality: summary.meanQuality, histogram: summary.histogram, minScore: summary.minScore, maxScore: summary.maxScore,
          q20: summary.q20, q30: summary.q30, warnings: summary.warnings, sample, shown: sample.length, truncated,
        };
      }
    } catch (e) {
      if (e instanceof AbifError) throw new AppFailure('PARSE_ERROR', `This trace file cannot be read: ${e.message}`, 'The file was not changed. Check that it is a complete AB1 file.');
      if (e instanceof ScfError) throw new AppFailure('PARSE_ERROR', `This SCF trace file cannot be read: ${e.message}`, 'The file was not changed. Check that it is a complete SCF file.');
      if (e instanceof FastqError) throw new AppFailure('PARSE_ERROR', `This FASTQ file cannot be read: ${e.message}`, 'The file was not changed.');
      throw e;
    }
    throw new AppFailure('UNSUPPORTED', 'This is not a sequencing trace (AB1 or SCF) or FASTQ file.', 'Sequence files such as FASTA are opened with Open.');
  }

  /** Reads a whole FASTQ file (plain or gzip) for trimming. A file with more reads than this release holds is refused, never cut short. */
  private loadFastq(grantId: string, encoding: 'phred33' | 'phred64' = 'phred33'): { path: string; bytes: Buffer; digest: string; reads: FastqRead[]; warnings: string[]; compressed: boolean } {
    const path = this.grants.resolve(grantId, 'open');
    const src = this.readSource(path);
    const bytes = src.text;
    if (bytes.length === 0 || bytes[0] !== 0x40) throw new AppFailure('UNSUPPORTED', src.compressed ? 'This compressed file does not hold FASTQ reads.' : 'This is not a FASTQ file.', 'Trimming works on FASTQ reads.');
    try {
      const r = parseFastq(bytes, { encoding });
      if (r.truncated) throw new AppFailure('TOO_LARGE', 'This file has more reads than this release trims in one go (200,000).', 'Nothing was changed. Split the file, or trim it with a command-line tool.');
      return { path, bytes, digest: sha256(src.raw), reads: r.reads, warnings: r.summary.warnings, compressed: src.compressed };
    } catch (e) {
      if (e instanceof FastqError) throw new AppFailure('PARSE_ERROR', `This FASTQ file cannot be read: ${e.message}`, 'The file was not changed.');
      throw e;
    }
  }

  private trim(reads: FastqRead[], params: TrimParams): ReturnType<typeof trimReads> {
    try {
      return trimReads(reads, params);
    } catch (e) {
      if (e instanceof TrimSettingsError) throw new AppFailure('BAD_REQUEST', e.message, 'Change the setting and try again.');
      throw e;
    }
  }

  /**
   * The text of the file that was just written, read back for the checks: a name ending in `.gz` was written compressed, so it is
   * expanded here and must equal the text that was meant. A file that cannot be expanded is reported, not read as far as it goes.
   */
  private readBack(written: Buffer, dest: string, meant: Buffer, checks: ExportCheck[], label = ''): Buffer {
    if (!/\.gz$/i.test(dest)) return written;
    let text: Buffer;
    try {
      text = decodeForName(written, dest, MAX_BYTES);
    } catch (e) {
      throw new AppFailure('IO_ERROR', `The compressed file that was written cannot be read back: ${e instanceof Error ? e.message : 'it is damaged'}`, 'It may be damaged. Write it again, or write a plain .fastq file.');
    }
    checks.push({ name: `${label}The compressed file expands to the FASTQ text that was meant`, passed: text.equals(meant), detail: `${written.length.toLocaleString('en-US')} bytes on disk, ${text.length.toLocaleString('en-US')} bytes of FASTQ text.` });
    return text;
  }

  /** The report of what trimming does to one file: the reads, what happens to each, and the quality of the file before and after. */
  private trimReport(
    f: { path: string; digest: string; reads: FastqRead[]; warnings: string[] }, encoding: 'phred33' | 'phred64', params: TrimParams,
    res: { reads: readonly { index: number; start: number; end: number; kept: boolean; reason: 'short' | 'too-many-n' | 'mate' | null }[]; summary: FastqTrimReport['summary'] },
  ): FastqTrimReport {
    const kept = applyTrim(f.reads, res);
    const changes = res.reads.flatMap((t) => {
      const r = f.reads[t.index] as FastqRead;
      const changed = !t.kept || t.start !== 0 || t.end !== r.sequence.length;
      return changed ? [{ index: t.index, id: r.id, lengthIn: r.sequence.length, start: t.start, end: t.end, kept: t.kept, reason: t.reason }] : [];
    });
    return {
      fileName: basename(f.path), sha256: f.digest, encoding, params,
      before: fastqQc(f.reads), after: fastqQc(kept), summary: res.summary,
      changes: changes.slice(0, 100), changesTotal: changes.length, warnings: f.warnings,
    };
  }

  /** What trimming would do. Nothing is written. */
  fastqTrim(grantId: string, encoding: 'phred33' | 'phred64' | undefined, params: TrimParams): FastqTrimReport {
    const f = this.loadFastq(grantId, encoding);
    return this.trimReport(f, encoding ?? 'phred33', params, this.trim(f.reads, params));
  }

  /**
   * Both files of a pair, read and matched: the n-th read of one is the mate of the n-th read of the other, or nothing is done. The
   * files must be two different files with different content, and the reads of both are read with the same quality encoding.
   */
  private loadPair(grantId: string, mateGrantId: string, encoding: 'phred33' | 'phred64' | undefined) {
    const a = this.loadFastq(grantId, encoding);
    const b = this.loadFastq(mateGrantId, encoding);
    if (resolve(a.path).toLowerCase() === resolve(b.path).toLowerCase()) {
      throw new AppFailure('BAD_REQUEST', 'The same file was chosen twice. A pair is two files: the first reads and the second reads.', 'Nothing was done. Choose the file of the second reads.');
    }
    if (sha256(a.bytes) === sha256(b.bytes)) {
      throw new AppFailure('BAD_REQUEST', 'The two files hold exactly the same reads. A pair is two files: the first reads and the second reads.', 'Nothing was done. Choose the file of the second reads.');
    }
    try {
      return { a, b, check: checkPair(a.reads, b.reads) };
    } catch (e) {
      if (e instanceof PairError) throw new AppFailure('BAD_REQUEST', `These two files are not a pair: ${e.message}`, 'Nothing was done. The two files must hold the two reads of the same fragments, in the same order. Trim files that do not fit one at a time.');
      throw e;
    }
  }

  private pairResult(a: ReturnType<TraceService['loadFastq']>, b: ReturnType<TraceService['loadFastq']>, params: TrimParams) {
    try {
      return trimPair(a.reads, b.reads, params);
    } catch (e) {
      if (e instanceof TrimSettingsError) throw new AppFailure('BAD_REQUEST', e.message, 'Change the setting and try again.');
      throw e;
    }
  }

  /** What trimming would do to a pair, with the two files kept in step. Nothing is written. */
  pairTrim(grantId: string, mateGrantId: string, encoding: 'phred33' | 'phred64' | undefined, params: TrimParams): PairTrimReport {
    const { a, b, check } = this.loadPair(grantId, mateGrantId, encoding);
    const res = this.pairResult(a, b, params);
    const enc = encoding ?? 'phred33';
    return {
      encoding: enc, params, naming: check.naming, pairs: res.pairs, pairsKept: res.pairsKept, lost: res.lost,
      first: this.trimReport(a, enc, params, res.first), second: this.trimReport(b, enc, params, res.second),
    };
  }

  /**
   * Writes the trimmed pairs to two new files, with the same pairs in the same order in both, and reads both back: every read must
   * equal the kept part of its read, the two written files must again be a pair, and neither file that was read may have changed.
   * Neither destination may exist (a pair is never written over something), and if the second file cannot be written the first is
   * removed again, so a pair is written whole or not at all.
   */
  pairSave(grantId: string, mateGrantId: string, saveGrantId: string, mateSaveGrantId: string, encoding: 'phred33' | 'phred64' | undefined, params: TrimParams): PairSaveResult {
    const { a, b } = this.loadPair(grantId, mateGrantId, encoding);
    const res = this.pairResult(a, b, params);
    if (res.pairsKept === 0) throw new AppFailure('OUT_OF_RANGE', 'No pair is left after trimming with these settings.', 'Nothing was written. Relax the settings.');
    const enc = encoding ?? 'phred33';
    const d1 = this.grants.resolve(saveGrantId, 'save');
    const d2 = this.grants.resolve(mateSaveGrantId, 'save');
    if (resolve(d1).toLowerCase() === resolve(d2).toLowerCase()) throw new AppFailure('BAD_REQUEST', 'The two new files must have different names.', 'Nothing was written.');
    for (const d of [d1, d2]) {
      if (existsSync(d)) throw new AppFailure('IO_ERROR', `${basename(d)} already exists. A pair is never written over a file.`, 'Nothing was written. Choose names that are not used.');
    }
    const keptA = applyTrim(a.reads, res.first);
    const keptB = applyTrim(b.reads, res.second);
    const dataA = serializeFastq(keptA, enc);
    const dataB = serializeFastq(keptB, enc);
    const protectedPaths = [a.path, b.path];
    const wA = writeAtomic(d1, encodeForName(dataA, d1), { overwrite: false, protectedPaths, protectedDirs: [this.cases.paths.root] });
    let wB: ReturnType<typeof writeAtomic>;
    try {
      wB = writeAtomic(d2, encodeForName(dataB, d2), { overwrite: false, protectedPaths: [...protectedPaths, d1], protectedDirs: [this.cases.paths.root] });
    } catch (e) {
      try { rmSync(d1, { force: true }); } catch { /* the first file is left; the error below still says nothing is a pair */ }
      throw e;
    }
    const checks: ExportCheck[] = [];
    const sameReads = (x: FastqRead[], y: FastqRead[]): boolean => x.length === y.length && x.every((r, i) => {
      const k = y[i] as FastqRead;
      return r.id === k.id && r.description === k.description && r.sequence === k.sequence && r.quality.length === k.quality.length && r.quality.every((v, j) => v === k.quality[j]);
    });
    const back: FastqRead[][] = [];
    for (const [label, dest, w, data, kept] of [['First file', d1, wA, dataA, keptA], ['Second file', d2, wB, dataB, keptB]] as const) {
      const written = readFileSync(dest);
      checks.push({ name: `${label}: destination digest`, passed: sha256(written) === w.digest, detail: 'The saved file matches the bytes written.' });
      const text = this.readBack(written, dest, data, checks, `${label}: `);
      const reads = parseFastq(text, { encoding: enc }).reads;
      back.push(reads);
      checks.push({ name: `${label}: reads, order and qualities match the trimmed reads`, passed: sameReads(reads, kept), detail: `${kept.length} reads compared.` });
    }
    let inStep = false;
    let stepDetail = '';
    try { inStep = checkPair(back[0] as FastqRead[], back[1] as FastqRead[]).pairs === res.pairsKept; stepDetail = `${res.pairsKept} pairs, names matched in order.`; } catch (e) { stepDetail = e instanceof Error ? e.message : 'The files do not match.'; }
    checks.push({ name: 'The two written files are a pair: the same reads in the same order', passed: inStep, detail: stepDetail });
    const sourceUnchanged = sha256(readFileSync(a.path)) === a.digest && sha256(readFileSync(b.path)) === b.digest;
    checks.push({ name: 'The two FASTQ files that were read are unchanged', passed: sourceUnchanged, detail: 'Their SHA-256 values are the same as before.' });
    return {
      pairs: res.pairsKept,
      files: [{ fileName: basename(d1), bytes: wA.bytes, digest: wA.digest, reads: keptA.length }, { fileName: basename(d2), bytes: wB.bytes, digest: wB.digest, reads: keptB.length }],
      verified: checks.every((c) => c.passed), sourceUnchanged, checks,
    };
  }

  /**
   * Writes the trimmed reads to a new file (never over the file that was read) and reads them back: the written reads must equal the
   * kept part of every read that survived, in order, and the file that was read must be unchanged.
   */
  fastqSave(grantId: string, saveGrantId: string, encoding: 'phred33' | 'phred64' | undefined, params: TrimParams, overwrite: boolean): FastqSaveResult {
    const f = this.loadFastq(grantId, encoding);
    const res = this.trim(f.reads, params);
    const kept = applyTrim(f.reads, res);
    if (kept.length === 0) throw new AppFailure('OUT_OF_RANGE', 'No read is left after trimming with these settings.', 'Nothing was written. Relax the settings.');
    const dest = this.grants.resolve(saveGrantId, 'save');
    const data = serializeFastq(kept, encoding ?? 'phred33');
    const w = writeAtomic(dest, encodeForName(data, dest), { overwrite, protectedPaths: [f.path], protectedDirs: [this.cases.paths.root] });
    const written = readFileSync(dest);
    const checks: ExportCheck[] = [{ name: 'Destination digest', passed: sha256(written) === w.digest, detail: 'The saved file matches the bytes written.' }];
    const back = parseFastq(this.readBack(written, dest, data, checks), { encoding: encoding ?? 'phred33' }).reads;
    const same = back.length === kept.length && back.every((r, i) => {
      const k = kept[i] as FastqRead;
      return r.id === k.id && r.description === k.description && r.sequence === k.sequence && r.quality.length === k.quality.length && r.quality.every((v, j) => v === k.quality[j]);
    });
    checks.push({ name: 'Reads, order and qualities match the trimmed reads', passed: same, detail: `${kept.length} reads compared.` });
    const sourceUnchanged = sha256(readFileSync(f.path)) === f.digest;
    checks.push({ name: 'The FASTQ file that was read is unchanged', passed: sourceUnchanged, detail: 'Its SHA-256 is the same as before.' });
    return { fileName: basename(dest), bytes: w.bytes, digest: w.digest, reads: kept.length, verified: checks.every((c) => c.passed), sourceUnchanged, checks };
  }

  /** The trimming that was applied, in words; null when no read can have been cut or dropped by it. */
  private describeTrim(p: TrimParams): string | null {
    const parts: string[] = [];
    if (p.cut5 > 0) parts.push(`start trimmed below Q${p.cut5}`);
    if (p.cut3 > 0) parts.push(`end trimmed below Q${p.cut3}`);
    if (p.window) parts.push(`window of ${p.window.size} bases with a mean below Q${p.window.minMean} cut`);
    if (p.minLength > 1) parts.push(`reads shorter than ${p.minLength} bases dropped`);
    if (p.maxN !== null) parts.push(`reads with more than ${p.maxN} N dropped`);
    return parts.length === 0 ? null : parts.join('; ');
  }

  /**
   * The reads that survive trimming as an import preview (FASTA text built from them); a read that was cut says so in its name. The
   * measured quality of every base that is kept goes with the preview and is stored with the case when the preview is confirmed.
   */
  fastqCase(grantId: string, encoding: 'phred33' | 'phred64' | undefined, params: TrimParams): ImportPreview {
    const f = this.loadFastq(grantId, encoding);
    const res = this.trim(f.reads, params);
    const lines: string[] = [];
    const phred: Uint8Array[] = [];
    for (const t of res.reads) {
      if (!t.kept) continue;
      const r = f.reads[t.index] as FastqRead;
      // a gap character is not a base: it would shift every quality after it, so such reads are not made into a case
      if (r.sequence.slice(t.start, t.end).includes('-')) {
        throw new AppFailure('UNSUPPORTED', `Read ${t.index + 1} (${r.id}) has a "-" in its bases. A gap is not a base and has no quality, so these reads cannot be opened as a case.`, 'Nothing was created. Trim the read so that the "-" is cut off, or open the file in the FASTQ viewer.');
      }
      const cut = t.start !== 0 || t.end !== r.sequence.length;
      const head = `${r.id}${r.description ? ` ${r.description}` : ''}${cut ? ` [trimmed to bases ${t.start + 1}-${t.end} of ${r.sequence.length}]` : ''}`;
      lines.push(`>${head}`, r.sequence.slice(t.start, t.end));
      phred.push(Uint8Array.from(r.quality.slice(t.start, t.end)));
    }
    if (lines.length === 0) throw new AppFailure('OUT_OF_RANGE', 'No read is left after trimming with these settings.', 'Nothing was created. Relax the settings.');
    const stem = basename(f.path).replace(/(\.(fastq|fq))?\.gz$/i, '').replace(/\.(fastq|fq)$/i, '');
    const origin: QualityOrigin = {
      encoding: encoding ?? 'phred33', fileName: basename(f.path), digest: f.digest, path: f.path, readsInFile: f.reads.length, readsInCase: phred.length, trimming: this.describeTrim(params),
    };
    const changed = res.reads.some((t) => !t.kept || t.start !== 0 || t.end !== (f.reads[t.index] as FastqRead).sequence.length);
    return this.imports.stage(Buffer.from(`${lines.join('\n')}\n`, 'latin1'), `${stem}${changed ? ' (trimmed)' : ''}.fasta`, { origin, phred });
  }

  /**
   * Offer the base calls of a trace file (AB1 or SCF) as a new case. The case starts with exactly the calls the base caller made and the
   * quality the file holds for each of them; an exact copy of the trace file is kept with the case so the traces can be drawn under the
   * text, and the file itself is never written. A file that lacks what the case needs (calls, peak positions, a quality for every call)
   * is refused with the reason: nothing is filled in.
   */
  baseCallCase(grantId: string): ImportPreview {
    const path = this.grants.resolve(grantId, 'open');
    const src = this.readSource(path);
    if (src.compressed) throw new AppFailure('UNSUPPORTED', 'Compressed trace files are not read.', 'Expand the file first. Nothing was created.');
    const bytes = src.raw;
    const digest = sha256(bytes);
    const fileName = basename(path);
    let format: 'abif' | 'scf';
    let version: string, sampleName: string | null, bases: string, quality: number[] | null, peaks: number[] | null, sampleCount: number;
    let basesFrom: string, qualityFrom: string, noProbability = 0;
    try {
      if (bytes.length >= 4 && bytes.toString('latin1', 0, 4) === 'ABIF') {
        const c = parseAbif(bytes);
        format = 'abif'; version = (c.version / 100).toFixed(2); sampleName = c.sampleName; bases = c.bases; quality = c.quality; peaks = c.peakPositions; sampleCount = c.sampleCount;
        basesFrom = c.basesSource; qualityFrom = c.qualitySource ?? 'none';
      } else if (looksLikeScf(bytes)) {
        const c = parseScf(bytes);
        format = 'scf'; version = c.version; sampleName = c.comments.find((x) => x.key.toUpperCase() === 'NAME')?.value ?? null; bases = c.bases; quality = c.quality; peaks = c.peakPositions; sampleCount = c.sampleCount;
        basesFrom = 'SCF'; qualityFrom = 'SCF probability of the called base';
        noProbability = [...bases].filter((b) => !'ACGT'.includes(b.toUpperCase())).length;
      } else {
        throw new AppFailure('UNSUPPORTED', 'This is not a trace file (AB1 or SCF).', 'Only the base calls of a trace file are opened as a case here. Nothing was created.');
      }
    } catch (e) {
      if (e instanceof AbifError) throw new AppFailure('PARSE_ERROR', `This trace file cannot be read: ${e.message}`, 'The file was not changed. Nothing was created.');
      if (e instanceof ScfError) throw new AppFailure('PARSE_ERROR', `This SCF trace file cannot be read: ${e.message}`, 'The file was not changed. Nothing was created.');
      throw e;
    }
    if (bases.length === 0) throw new AppFailure('UNSUPPORTED', 'This trace file holds no base calls, so there is no text to open as a case.', 'Nothing was created.');
    if (!peaks || peaks.length !== bases.length) {
      throw new AppFailure('UNSUPPORTED', 'This trace file does not say where each base call sits on the trace (the peak positions are missing or do not match the calls).', 'Without them the calls cannot be shown on the trace. Nothing was created.');
    }
    if (!quality || quality.length !== bases.length) {
      throw new AppFailure('UNSUPPORTED', 'This trace file holds no quality value for each base call. A case made from a trace follows the measured quality of every base through the edits, so it is not made without it.', 'The trace can still be viewed. Nothing was created.');
    }
    const top = Math.max(...quality);
    if (quality.some((q) => !Number.isInteger(q) || q < 0) || top > 93) {
      throw new AppFailure(
        'UNSUPPORTED',
        `The values this trace file holds for its base calls go up to ${top}, which is above 93, the largest Phred quality that a case keeps. ${format === 'scf' ? 'An SCF file does not say on which scale its probability values are, and these are not on the Phred scale.' : 'They are not Phred quality values.'}`,
        'The trace can still be viewed, but a quality that is not Phred is not kept as one. Nothing was created.',
      );
    }
    const dashes = [...bases].filter((b) => b === '-').length;
    const text = bases.replace(/-/g, 'N');
    if (!/^[A-Za-z]+$/.test(text)) throw new AppFailure('UNSUPPORTED', 'This trace file has base calls that are not letters, so they cannot be opened as sequence text.', 'Nothing was created.');
    const stem = basename(path).replace(/\.(ab1|abi|fsa|scf)$/i, '');
    const label = (sampleName ?? stem).replace(/[\r\n>]/g, ' ').trim() || stem;
    const origin: QualityOrigin = {
      encoding: 'phred33', fileName, digest, path, readsInFile: 1, readsInCase: 1, trimming: null,
      trace: { format, version, sampleCount, sampleName, basesFrom, qualityFrom, dashesAsN: dashes, noProbability },
    };
    const kind = format === 'abif' ? 'AB1' : 'SCF';
    const notes: ImportIssue[] = [{
      severity: 'info', code: 'TRACE_CASE',
      message: `This case is made from the ${plural(bases.length, 'base call')} of ${fileName}. It keeps the quality the file holds for each base and an exact copy of the ${kind} file, so the trace can be shown under the text. A base you change or add has no measured quality, and every change is listed with the revision that made it.`,
      action: 'The trace file is not changed.',
    }];
    if (format === 'scf') notes.push({ severity: 'info', code: 'TRACE_SCALE', message: 'An SCF file does not say on which scale its probability values are. They are kept as the file gives them and read as Phred values; every one lies between 0 and 93.', action: 'Judge them as you would the quality of any base caller you do not know.' });
    if (dashes > 0) notes.push({ severity: 'warning', code: 'TRACE_DASH', message: `${plural(dashes, 'call')} written as "-" in the file (the SCF mark for a base the caller did not call) ${dashes === 1 ? 'is' : 'are'} written as N, because a gap is not a base.`, action: 'Each keeps its quality.' });
    if (noProbability > 0) notes.push({ severity: 'info', code: 'TRACE_NO_PROBABILITY', message: `${plural(noProbability, 'call')} other than A, C, G or T ha${noProbability === 1 ? 's' : 've'} no probability in an SCF file; ${noProbability === 1 ? 'it is' : 'they are'} kept with quality 0.`, action: 'A quality of 0 here means the file gives no probability, not a measurement.' });
    return this.imports.stage(Buffer.from(`>${label} (${kind} trace ${fileName})\n${text}\n`, 'latin1'), `${stem} (trace).fasta`, { origin, phred: [Uint8Array.from(quality)] }, [{ bytes, digest }], notes);
  }

  private cache: { key: string; reads: FastqRead[] } | null = null;

  /** The reads of a file for the edit view; the last file is kept while its size and time stay the same. */
  private readsForView(grantId: string, encoding: 'phred33' | 'phred64'): FastqRead[] {
    const path = this.grants.resolve(grantId, 'open');
    const st = statSync(path);
    const key = `${path}|${encoding}|${st.size}|${st.mtimeMs}`;
    if (this.cache?.key === key) return this.cache.reads;
    const f = this.loadFastq(grantId, encoding);
    this.cache = { key, reads: f.reads };
    return f.reads;
  }

  private applyEdit(read: FastqRead, ops: FastqEditOp[], readIndex: number): ReadCell[] {
    try { return applyOps({ sequence: read.sequence, quality: read.quality }, ops); } catch (e) {
      if (e instanceof FastqEditError) throw new AppFailure('BAD_REQUEST', `Read ${readIndex + 1} (${read.id}): ${e.opIndex !== null ? `edit ${e.opIndex + 1}: ` : ''}${e.message}`, 'Nothing was changed.');
      throw e;
    }
  }

  /** One read with its edits applied. Read-only: it shows what saving would write, base by base. */
  fastqEditView(grantId: string, encoding: 'phred33' | 'phred64' | undefined, readIndex: number, ops: FastqEditOp[]): FastqEditView {
    const reads = this.readsForView(grantId, encoding ?? 'phred33');
    const read = reads[readIndex];
    if (!read) throw new AppFailure('OUT_OF_RANGE', `The file has ${reads.length} reads; there is no read ${readIndex + 1}.`);
    if (read.sequence.length > 20_000) throw new AppFailure('TOO_LARGE', 'Reads longer than 20,000 bases are not edited here.', 'Trim the file with the trimming tool, or edit a shorter read.');
    const cells = this.applyEdit(read, ops, readIndex);
    return {
      readIndex, id: read.id, description: read.description, originalLength: read.sequence.length,
      cells: cells.map((c) => ({ base: c.base, quality: c.quality, source: c.source, change: c.change })),
      counts: countEdits(cells, read.sequence.length),
    };
  }

  /**
   * Writes the whole file with the edits applied to a new file, never over the one that was read. A base without a measured quality
   * (changed or inserted) stops the write unless a quality is declared for such bases. The written file is read back and compared
   * with the edited reads, every unedited read must equal the file that was read, and the source file must be unchanged.
   */
  fastqEditSave(
    grantId: string, saveGrantId: string, reportGrantId: string | undefined, encoding: 'phred33' | 'phred64' | undefined,
    edits: { readIndex: number; ops: FastqEditOp[] }[], declared: number | undefined, overwrite: boolean,
  ): FastqEditSaveResult {
    const enc = encoding ?? 'phred33';
    const f = this.loadFastq(grantId, enc);
    const byIndex = new Map<number, FastqEditOp[]>();
    for (const e of edits) {
      if (e.readIndex >= f.reads.length) throw new AppFailure('OUT_OF_RANGE', `The file has ${f.reads.length} reads; there is no read ${e.readIndex + 1}.`);
      if (byIndex.has(e.readIndex)) throw new AppFailure('BAD_REQUEST', `Read ${e.readIndex + 1} is edited twice in one request.`);
      byIndex.set(e.readIndex, e.ops);
    }
    if (byIndex.size === 0) throw new AppFailure('OUT_OF_RANGE', 'There is no edit to save.', 'Nothing was written.');
    const out: FastqRead[] = f.reads.slice();
    const cellsOf = new Map<number, ReadCell[]>();
    let substituted = 0, inserted = 0, removed = 0, filled = 0, unknownTotal = 0;
    const firstUnknown: string[] = [];
    for (const [i, ops] of byIndex) {
      const read = f.reads[i] as FastqRead;
      const cells = this.applyEdit(read, ops, i);
      const c = countEdits(cells, read.sequence.length);
      substituted += c.substituted; inserted += c.inserted; removed += c.removed; unknownTotal += c.unknownQuality;
      if (c.unknownQuality > 0 && firstUnknown.length < 3) firstUnknown.push(`${read.id} (${c.unknownQuality})`);
      cellsOf.set(i, cells);
    }
    if (unknownTotal > 0 && declared === undefined) {
      throw new AppFailure('UNSUPPORTED',
        `${unknownTotal} edited base${unknownTotal === 1 ? ' has' : 's have'} no measured quality (${firstUnknown.join(', ')}${byIndex.size > 3 ? ', …' : ''}), and a FASTQ file cannot hold an unknown quality. Nothing was written.`,
        'Give the quality to write for these bases (it is recorded as declared, not measured), or undo the edits that changed or added bases.');
    }
    for (const [i, cells] of cellsOf) {
      const read = f.reads[i] as FastqRead;
      let w;
      try { w = toRead(cells, declared ?? null); } catch (e) { if (e instanceof FastqEditError) throw new AppFailure('BAD_REQUEST', e.message); throw e; }
      filled += w.filled;
      const problems = correspondenceProblems({ sequence: read.sequence, quality: read.quality }, cells, w);
      if (problems.length > 0) throw new AppFailure('INTERNAL', `The edited read ${read.id} does not correspond to the read that was read: ${problems[0]}`, 'Nothing was written.');
      out[i] = { id: read.id, description: read.description, sequence: w.sequence, quality: w.quality };
    }
    const dest = this.grants.resolve(saveGrantId, 'save');
    const reportDest = reportGrantId ? this.grants.resolve(reportGrantId, 'save') : null;
    if (reportDest !== null && reportDest === dest) throw new AppFailure('BAD_REQUEST', 'The report and the FASTQ file must be two different files.');
    const data = serializeFastq(out, enc);
    const w = writeAtomic(dest, encodeForName(data, dest), { overwrite, protectedPaths: [f.path, ...(reportDest ? [reportDest] : [])], protectedDirs: [this.cases.paths.root] });
    const written = readFileSync(dest);
    const checks: ExportCheck[] = [{ name: 'Destination digest', passed: sha256(written) === w.digest, detail: 'The saved file matches the bytes written.' }];
    const back = parseFastq(this.readBack(written, dest, data, checks), { encoding: enc }).reads;
    const sameRead = (a: FastqRead, b: FastqRead) => a.id === b.id && a.description === b.description && a.sequence === b.sequence && a.quality.length === b.quality.length && a.quality.every((v, j) => v === b.quality[j]);
    checks.push({ name: 'Every read of the saved file equals the edited read', passed: back.length === out.length && back.every((r, i) => sameRead(r, out[i] as FastqRead)), detail: `${out.length} reads compared (ids, descriptions, bases and qualities).` });
    const untouched = back.every((r, i) => byIndex.has(i) || sameRead(r, f.reads[i] as FastqRead));
    checks.push({ name: 'Reads that were not edited equal the reads of the file that was read', passed: untouched, detail: `${out.length - byIndex.size} reads compared.` });
    const sourceUnchanged = sha256(readFileSync(f.path)) === f.digest;
    checks.push({ name: 'The FASTQ file that was read is unchanged', passed: sourceUnchanged, detail: 'Its SHA-256 is the same as before.' });
    let reportFileName: string | null = null;
    if (reportDest) {
      const lines: string[] = [
        '# Sequence Studio FASTQ edit report',
        `# source\t${basename(f.path)}\tsha256 ${f.digest}`,
        `# written\t${basename(dest)}\tsha256 ${w.digest}`,
        `# encoding\t${enc === 'phred33' ? 'Phred+33' : 'Phred+64'}`,
        `# reads in file\t${f.reads.length}\treads edited\t${byIndex.size}`,
        `# bases substituted\t${substituted}\tbases inserted\t${inserted}\tbases removed (deleted or trimmed)\t${removed}`,
        declared !== undefined ? `# declared quality\tQ${declared}\twritten for ${filled} bases that have no measured quality; this is a declaration, not a measurement` : '# declared quality\tnone\tevery written quality is the measured one',
        'read_number\tread_id\tedit\tkind\tposition\tlength\tbases_before\tbases_after\tquality_before\tquality_after',
      ];
      for (const [i, ops] of byIndex) {
        const read = f.reads[i] as FastqRead;
        for (const r of describeOps({ sequence: read.sequence, quality: read.quality }, ops)) {
          lines.push([i + 1, read.id.replace(/[\t\r\n]/g, ' '), r.op, r.kind, r.position, r.length, r.before, r.after, r.qualityBefore, r.qualityAfter].join('\t'));
        }
      }
      const rw = writeAtomic(reportDest, Buffer.from(`${lines.join('\n')}\n`, 'utf8'), { overwrite, protectedPaths: [f.path, dest], protectedDirs: [this.cases.paths.root] });
      checks.push({ name: 'The edit report matches the bytes written', passed: sha256(readFileSync(reportDest)) === rw.digest, detail: `${lines.length - 8} edits listed.` });
      reportFileName = basename(reportDest);
    }
    return {
      fileName: basename(dest), bytes: w.bytes, digest: w.digest, reads: out.length, editedReads: byIndex.size, substituted, inserted, removed,
      declaredBases: filled, declaredQuality: declared ?? null, reportFileName, verified: checks.every((c) => c.passed), sourceUnchanged, checks,
    };
  }
}
