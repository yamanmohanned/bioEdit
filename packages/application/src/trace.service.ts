import { Inject, Injectable } from '@nestjs/common';
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { AbifError, FastqError, ScfError, looksLikeScf, parseAbif, parseFastq, parseScf, sha256 } from '@seqstudio/adapters';
import type { TraceOpenResult } from '@seqstudio/contracts';
import { AppFailure } from './errors.js';
import { GrantService } from './grants.service.js';

const MAX_BYTES = 256 * 1024 * 1024;
const SAMPLE_READS = 200;
const SAMPLE_BASES = 20_000;

/**
 * Opens a sequencing trace (ABIF/AB1) or a FASTQ file for viewing. The file is read once and never written; no case is created
 * and no sequence is changed. The reader fails closed on any damage and says what it could not use.
 */
@Injectable()
export class TraceService {
  constructor(@Inject(GrantService) private readonly grants: GrantService) {}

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
}
