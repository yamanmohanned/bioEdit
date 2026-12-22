import { Inject, Injectable } from '@nestjs/common';
import { parseFastq, serializeFastq, type FastqRead } from '@seqstudio/adapters';
import { ungap } from '@seqstudio/domain';
import type { ExportCheck } from '@seqstudio/contracts';
import { CaseManager, type OpenCase } from './case-manager.service.js';
import { AppFailure } from './errors.js';

export interface FastqBuild {
  data: Buffer;
  encoding: 'phred33' | 'phred64';
  /** The reads exactly as they were meant to be written. */
  reads: FastqRead[];
  /** For every read, the measured quality of each base (`null` where the written value is the declared one). */
  measured: (number | null)[][];
  declared: number | null;
  /** Bases written with the declared quality. */
  filled: number;
  notes: string[];
}

const plural = (n: number, w: string): string => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;

/**
 * FASTQ files from a case made from sequencing reads: every record of a revision with the quality that belongs to each base. The
 * measured quality is the one the instrument gave, followed through the case's own edits (domain/quality.ts); a base that an edit made or
 * changed has none, and a FASTQ file cannot hold "unknown", so such a file is written only when a quality is declared for those bases,
 * and the declaration is stated in the notes. A name is the record's header: the first word is the read name, the rest its description,
 * as the FASTQ viewer writes them. Nothing is estimated and nothing is dropped; a record the file cannot hold stops the export.
 */
@Injectable()
export class FastqExportService {
  constructor(@Inject(CaseManager) private readonly cases: CaseManager) {}

  build(oc: OpenCase, revision: string, declared: number | undefined): FastqBuild {
    const origin = oc.quality;
    if (!origin) throw new AppFailure('UNSUPPORTED', 'This case holds no sequencing quality, so there is nothing to write to a FASTQ file.', 'Only a case opened from a FASTQ file holds quality values. Export FASTA instead.');
    const state = this.cases.stateOf(oc, revision);
    if (state.records.length === 0) throw new AppFailure('UNSUPPORTED', 'This case has no records to write.', 'Nothing was written.');
    const reads: FastqRead[] = [];
    const measured: (number | null)[][] = [];
    let unknown = 0;
    let gapsRemoved = 0;
    const firstUnknown: string[] = [];
    state.records.forEach((r, i) => {
      const q = this.cases.qualityOf(oc, revision, r.id);
      if (!q) throw new AppFailure('STORAGE_FAILED', `Record ${i + 1} has no stored quality, although this case holds quality.`, 'Restore the case from a backup. Nothing was written.');
      const sequence = ungap(r.row);
      gapsRemoved += r.row.length - sequence.length;
      if (sequence.length === 0) throw new AppFailure('EMPTY_RECORD', `Record ${i + 1} has no bases left, and a FASTQ read needs at least one.`, 'Nothing was written. Undo the change that emptied it.');
      if (q.track.length !== sequence.length) throw new AppFailure('INTERNAL', `The quality of record ${i + 1} does not match its sequence.`, 'Nothing was written.');
      const sp = r.header.indexOf(' ');
      const id = sp < 0 ? r.header : r.header.slice(0, sp);
      if (id.length === 0) throw new AppFailure('UNSUPPORTED', `Record ${i + 1} has no name, and a FASTQ read needs one.`, 'Rename it first. Nothing was written.');
      if (/[\r\n]/.test(r.header)) throw new AppFailure('UNSUPPORTED', `The name of record ${i + 1} has a line break, which FASTQ cannot hold.`, 'Rename it first. Nothing was written.');
      const u = q.summary.unknown;
      if (u > 0) { unknown += u; if (firstUnknown.length < 3) firstUnknown.push(`${id} (${u})`); }
      reads.push({ id, description: sp < 0 ? '' : r.header.slice(sp + 1), sequence, quality: q.track.map((v) => v ?? declared ?? -1) });
      measured.push(q.track);
    });
    if (unknown > 0 && declared === undefined) {
      throw new AppFailure('UNSUPPORTED',
        `${plural(unknown, 'base')} in ${firstUnknown.join(', ')}${state.records.length > 3 ? ', …' : ''} ${unknown === 1 ? 'has' : 'have'} no measured quality (an edit made or changed ${unknown === 1 ? 'it' : 'them'}), and a FASTQ file cannot hold an unknown quality. Nothing was written.`,
        'Give the quality to write for these bases (it is recorded as declared, not measured), or undo the edits that changed or added bases.');
    }
    const data = serializeFastq(reads, origin.encoding);
    const total = reads.reduce((n, r) => n + r.sequence.length, 0);
    const notes = [
      `${plural(reads.length, 'read')}, ${plural(total, 'base')}, written in ${origin.encoding === 'phred33' ? 'Phred+33' : 'Phred+64'} like the file the reads came from (${origin.fileName}).`,
      unknown === 0
        ? 'Every quality value is the one the instrument measured.'
        : `${plural(unknown, 'base')} had no measured quality after the edits and ${unknown === 1 ? 'was' : 'were'} written with the declared quality Q${declared}. This is a declaration, not a measurement.`,
    ];
    if (origin.trimming) notes.push(`The reads were trimmed before this case was made (${origin.trimming}).`);
    if (gapsRemoved > 0) notes.push(`${plural(gapsRemoved, 'gap')} in the rows were left out: a FASTQ read has bases only.`);
    return { data, encoding: origin.encoding, reads, measured, declared: declared ?? null, filled: unknown, notes };
  }

  /** The written bytes are read again with this program's FASTQ reader and compared with what was meant. */
  verify(written: Buffer, b: FastqBuild): ExportCheck[] {
    const checks: ExportCheck[] = [];
    let back: FastqRead[] = [];
    let problem = '';
    try {
      back = parseFastq(written, { encoding: b.encoding }).reads;
    } catch (e) {
      problem = e instanceof Error ? e.message : 'The file cannot be read.';
    }
    checks.push({ name: 'Re-read without errors', passed: problem === '', detail: problem || 'The FASTQ file parses cleanly.' });
    const same = back.length === b.reads.length && back.every((r, i) => {
      const m = b.reads[i] as FastqRead;
      return r.id === m.id && r.description === m.description && r.sequence === m.sequence;
    });
    checks.push({ name: 'Names, descriptions, sequences and order match the revision', passed: same, detail: `${b.reads.length} reads compared.` });
    let wrong = '';
    back.forEach((r, i) => {
      const m = b.reads[i] as FastqRead;
      const t = b.measured[i] as (number | null)[];
      for (let j = 0; j < r.quality.length && !wrong; j++) {
        const want = t[j] ?? b.declared;
        if (r.quality[j] !== want) wrong = `Read ${i + 1} (${m.id}), base ${j + 1}: written ${r.quality[j]}, expected ${want}.`;
      }
    });
    checks.push({
      name: 'Every quality is the measured value, or the declared one where none was measured', passed: same && wrong === '' && back.every((r, i) => r.quality.length === (b.reads[i] as FastqRead).sequence.length),
      detail: b.filled === 0 ? 'Every base has its measured quality.' : `${b.filled} bases carry the declared quality Q${b.declared}; the others their measured quality.`,
    });
    return checks;
  }
}
