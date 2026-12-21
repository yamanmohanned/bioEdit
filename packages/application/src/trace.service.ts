import { Inject, Injectable } from '@nestjs/common';
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import {
  AbifError, FastqError, ScfError, TrimSettingsError, applyTrim, fastqQc, looksLikeScf, parseAbif, parseFastq, parseScf, serializeFastq, sha256, trimReads, writeAtomic,
  type FastqRead, type TrimParams,
} from '@seqstudio/adapters';
import type { ExportCheck, FastqSaveResult, FastqTrimReport, ImportPreview, TraceOpenResult } from '@seqstudio/contracts';
import { AppFailure } from './errors.js';
import { GrantService } from './grants.service.js';
import { ImportService } from './import.service.js';
import { CaseManager } from './case-manager.service.js';

const MAX_BYTES = 256 * 1024 * 1024;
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

  open(grantId: string, encoding: 'phred33' | 'phred64' = 'phred33'): TraceOpenResult {
    const path = this.grants.resolve(grantId, 'open');
    let size: number;
    let bytes: Buffer;
    try {
      size = statSync(path).size;
      if (size > MAX_BYTES) throw new AppFailure('TOO_LARGE', 'That file is larger than the 256 MB this viewer opens.', 'Open a smaller file.');
      bytes = readFileSync(path);
    } catch (e) {
      if (e instanceof AppFailure) throw e;
      throw new AppFailure('IO_ERROR', 'The file could not be read.', 'Check that it still exists and that you may open it.');
    }
    const fileName = basename(path);
    const digest = sha256(bytes);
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
          kind: 'fastq', fileName, size, sha256: digest, encoding: summary.encoding, reads: summary.reads, bases: summary.bases, minLength: summary.minLength,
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

  /** Reads a whole FASTQ file for trimming. A file with more reads than this release holds is refused, never cut short. */
  private loadFastq(grantId: string, encoding: 'phred33' | 'phred64' = 'phred33'): { path: string; bytes: Buffer; digest: string; reads: FastqRead[]; warnings: string[] } {
    const path = this.grants.resolve(grantId, 'open');
    let bytes: Buffer;
    try {
      if (statSync(path).size > MAX_BYTES) throw new AppFailure('TOO_LARGE', 'That file is larger than the 256 MB this tool handles.', 'Trim a smaller file.');
      bytes = readFileSync(path);
    } catch (e) {
      if (e instanceof AppFailure) throw e;
      throw new AppFailure('IO_ERROR', 'The file could not be read.', 'Check that it still exists and that you may open it.');
    }
    if (bytes.length === 0 || bytes[0] !== 0x40) throw new AppFailure('UNSUPPORTED', 'This is not a FASTQ file.', 'Trimming works on FASTQ reads.');
    try {
      const r = parseFastq(bytes, { encoding });
      if (r.truncated) throw new AppFailure('TOO_LARGE', 'This file has more reads than this release trims in one go (200,000).', 'Nothing was changed. Split the file, or trim it with a command-line tool.');
      return { path, bytes, digest: sha256(bytes), reads: r.reads, warnings: r.summary.warnings };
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

  /** What trimming would do. Nothing is written. */
  fastqTrim(grantId: string, encoding: 'phred33' | 'phred64' | undefined, params: TrimParams): FastqTrimReport {
    const f = this.loadFastq(grantId, encoding);
    const res = this.trim(f.reads, params);
    const kept = applyTrim(f.reads, res);
    const changes = res.reads.flatMap((t) => {
      const r = f.reads[t.index] as FastqRead;
      const changed = !t.kept || t.start !== 0 || t.end !== r.sequence.length;
      return changed ? [{ index: t.index, id: r.id, lengthIn: r.sequence.length, start: t.start, end: t.end, kept: t.kept, reason: t.reason }] : [];
    });
    return {
      fileName: basename(f.path), sha256: f.digest, encoding: encoding ?? 'phred33', params,
      before: fastqQc(f.reads), after: fastqQc(kept), summary: res.summary,
      changes: changes.slice(0, 100), changesTotal: changes.length, warnings: f.warnings,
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
    const w = writeAtomic(dest, data, { overwrite, protectedPaths: [f.path], protectedDirs: [this.cases.paths.root] });
    const written = readFileSync(dest);
    const checks: ExportCheck[] = [{ name: 'Destination digest', passed: sha256(written) === w.digest, detail: 'The saved file matches the bytes written.' }];
    const back = parseFastq(written, { encoding: encoding ?? 'phred33' }).reads;
    const same = back.length === kept.length && back.every((r, i) => {
      const k = kept[i] as FastqRead;
      return r.id === k.id && r.description === k.description && r.sequence === k.sequence && r.quality.length === k.quality.length && r.quality.every((v, j) => v === k.quality[j]);
    });
    checks.push({ name: 'Reads, order and qualities match the trimmed reads', passed: same, detail: `${kept.length} reads compared.` });
    const sourceUnchanged = sha256(readFileSync(f.path)) === f.digest;
    checks.push({ name: 'The FASTQ file that was read is unchanged', passed: sourceUnchanged, detail: 'Its SHA-256 is the same as before.' });
    return { fileName: basename(dest), bytes: w.bytes, digest: w.digest, reads: kept.length, verified: checks.every((c) => c.passed), sourceUnchanged, checks };
  }

  /** The trimmed reads as an import preview (FASTA text built from the reads that survive); a read that was cut says so in its name. */
  fastqCase(grantId: string, encoding: 'phred33' | 'phred64' | undefined, params: TrimParams): ImportPreview {
    const f = this.loadFastq(grantId, encoding);
    const res = this.trim(f.reads, params);
    const lines: string[] = [];
    for (const t of res.reads) {
      if (!t.kept) continue;
      const r = f.reads[t.index] as FastqRead;
      const cut = t.start !== 0 || t.end !== r.sequence.length;
      const head = `${r.id}${r.description ? ` ${r.description}` : ''}${cut ? ` [trimmed to bases ${t.start + 1}-${t.end} of ${r.sequence.length}]` : ''}`;
      lines.push(`>${head}`, r.sequence.slice(t.start, t.end));
    }
    if (lines.length === 0) throw new AppFailure('OUT_OF_RANGE', 'No read is left after trimming with these settings.', 'Nothing was created. Relax the settings.');
    const stem = basename(f.path).replace(/\.(fastq|fq)$/i, '');
    return this.imports.stage(Buffer.from(`${lines.join('\n')}\n`, 'latin1'), `${stem} (trimmed).fasta`);
  }
}
