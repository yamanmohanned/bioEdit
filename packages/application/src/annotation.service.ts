import { Inject, Injectable } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { GFF3_PARSER_VERSION, looksLikeGff3, readGff3, sha256, type AnnotationMapping, type Gff3Read } from '@seqstudio/adapters';
import { ungap } from '@seqstudio/domain';
import type { AnnotationPreview, AnnotationSequencePreview, ImportIssue } from '@seqstudio/contracts';
import { CaseManager } from './case-manager.service.js';
import { AppFailure } from './errors.js';
import { GrantService } from './grants.service.js';
import { CLOCK, IDS, type Clock, type IdSource } from './tokens.js';

const MAX_BYTES = 256 * 1024 * 1024;
const MAX_PREVIEWS = 4;
const PREVIEW_TTL_MS = 15 * 60 * 1000;

interface Entry {
  caseId: string;
  bytes: Buffer;
  digest: string;
  fileName: string;
  read: Gff3Read;
  createdAt: number;
}

interface CaseRecordInfo { id: string; header: string; name: string; length: number; ungapped: string }

/** The first word of a record's header, which is what a sequence name in an annotation file is matched to. */
const nameOf = (header: string): string => header.trim().split(/\s+/)[0] ?? '';

/**
 * Attaching an annotation file (GFF3) to a case after it was made. The file's bytes are kept unchanged in the case; nothing about
 * the sequences changes, so an attachment is not a revision and is undone by removing it. Each sequence name of the file is tied to
 * one record of the case, by equal name, by being the only sequence on both sides, or by the person's choice, and every tie is
 * checked against whatever the file offers (its own sequence, else its ##sequence-region length). A tie that fails a check is
 * refused; one the file gives nothing to check is allowed and marked as unchecked. Positions are those of the record as it was
 * imported, and are carried through later edits like the annotation of a GenBank case.
 */
@Injectable()
export class AnnotationService {
  private readonly previews = new Map<string, Entry>();

  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(GrantService) private readonly grants: GrantService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(IDS) private readonly ids: IdSource,
  ) {}

  private prune(): void {
    const now = Date.now();
    for (const [k, v] of this.previews) if (now - v.createdAt > PREVIEW_TTL_MS) this.previews.delete(k);
    while (this.previews.size > MAX_PREVIEWS) this.previews.delete(this.previews.keys().next().value as string);
  }

  private recordsOf(caseId: string): CaseRecordInfo[] {
    const oc = this.cases.load(caseId);
    return oc.rootState.records.map((r) => { const u = ungap(r.row); return { id: r.id, header: r.header, name: nameOf(r.header), length: u.length, ungapped: u }; });
  }

  preview(caseId: string, grantId: string): AnnotationPreview {
    this.cases.load(caseId);
    const path = this.grants.resolve(grantId, 'open');
    let bytes: Buffer;
    try { bytes = readFileSync(path); } catch {
      throw new AppFailure('IO_ERROR', 'The file could not be read.', 'Check that it still exists and that you may open it.');
    }
    if (bytes.length > MAX_BYTES) throw new AppFailure('TOO_LARGE', `The file is ${(bytes.length / 1048576).toFixed(0)} MiB; the limit is ${MAX_BYTES / 1048576} MiB.`, 'Split the file. It was not changed.');
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch {
      throw new AppFailure('PARSE_ERROR', 'The file is not valid UTF-8 text.', 'Save the file as UTF-8 text and try again. The file was not changed.');
    }
    if (!looksLikeGff3(text)) {
      throw new AppFailure('UNSUPPORTED', 'Only GFF3 files can be attached to a case. This file does not start with “##gff-version 3”.', 'Choose a GFF3 file. The file was not changed.');
    }
    const read = readGff3(text);
    const first = read.issues.find((i) => i.severity === 'error');
    if (!read.ok) throw new AppFailure('PARSE_ERROR', first?.message ?? 'The file cannot be read.', first?.action ?? 'Fix the file and try again. The file was not changed.');
    const previewId = `n-${this.ids.next()}`;
    this.prune();
    this.previews.set(previewId, { caseId, bytes, digest: sha256(bytes), fileName: basename(path), read, createdAt: Date.now() });
    return this.describe(previewId, this.previews.get(previewId) as Entry, {});
  }

  check(caseId: string, previewId: string, choices: Record<string, string | null>): AnnotationPreview {
    return this.describe(previewId, this.entry(caseId, previewId), choices);
  }

  private entry(caseId: string, previewId: string): Entry {
    const e = this.previews.get(previewId);
    if (!e || e.caseId !== caseId) throw new AppFailure('NOT_FOUND', 'That file preview has expired.', 'Choose the file again.');
    return e;
  }

  /** Works out, for every sequence name of the file, the record it is tied to and whether the tie holds. */
  private evaluate(e: Entry, choices: Record<string, string | null>): { sequences: AnnotationSequencePreview[]; records: CaseRecordInfo[]; issues: ImportIssue[] } {
    const records = this.recordsOf(e.caseId);
    const byId = new Map(records.map((r) => [r.id, r]));
    const { feats, regions, seqs } = e.read;
    const counts = new Map<string, number>();
    const ends = new Map<string, number[]>();
    for (const f of feats) {
      counts.set(f.seqid, (counts.get(f.seqid) ?? 0) + 1);
      const end = Math.max(...f.parts.map((p) => p.end));
      const list = ends.get(f.seqid) ?? [];
      list.push(end);
      ends.set(f.seqid, list);
    }
    // Sequence names in file order, from the annotation lines, then any that only appear in the ##FASTA section.
    const names = [...counts.keys()];
    for (const s of seqs) if (!counts.has(s.id)) names.push(s.id);
    const fasta = new Map(seqs.map((s) => [s.id, s]));
    const used = new Map<string, string>(); // record id -> seqid that took it
    const issues: ImportIssue[] = [];
    const sequences: AnnotationSequencePreview[] = names.map((seqid) => {
      let recordId: string | null = null;
      let by: AnnotationSequencePreview['by'] = null;
      if (Object.prototype.hasOwnProperty.call(choices, seqid)) {
        const c = choices[seqid] ?? null;
        if (c !== null && byId.has(c)) { recordId = c; by = 'chosen'; }
      } else {
        const named = records.filter((r) => r.name === seqid || r.header === seqid);
        if (named.length === 1) { recordId = (named[0] as CaseRecordInfo).id; by = 'name'; }
        else if (named.length === 0 && names.length === 1 && records.length === 1) { recordId = (records[0] as CaseRecordInfo).id; by = 'only'; }
      }
      const base = { seqid, featureCount: counts.get(seqid) ?? 0, declaredLength: regions.get(seqid)?.end ?? null, hasSequence: fasta.has(seqid) };
      if (recordId === null) return { ...base, recordId: null, by: null, checked: null, problem: null, beyond: 0 };
      const rec = byId.get(recordId) as CaseRecordInfo;
      let checked: 'sequence' | 'length' | 'none' = 'none';
      let problem: string | null = null;
      const taken = used.get(recordId);
      if (taken !== undefined) problem = `Another sequence name of this file (“${taken.slice(0, 40)}”) is already tied to this record.`;
      else used.set(recordId, seqid);
      const fs = fasta.get(seqid);
      const region = regions.get(seqid);
      if (problem === null && fs) {
        if (fs.seq.toUpperCase() === rec.ungapped.toUpperCase()) checked = 'sequence';
        else {
          let at = 0;
          const a = fs.seq.toUpperCase(), b = rec.ungapped.toUpperCase();
          while (at < a.length && at < b.length && a[at] === b[at]) at++;
          problem = a.length !== b.length
            ? `The sequence in the file has ${a.length} symbols and this record has ${b.length}.`
            : `The sequence in the file differs from this record, first at position ${at + 1}.`;
        }
      } else if (problem === null && region && region.start === 1) {
        if (region.end === rec.length) checked = 'length';
        else problem = `The file says this sequence runs 1..${region.end}, and this record has ${rec.length} symbols.`;
      }
      const beyond = (ends.get(seqid) ?? []).filter((x) => x > rec.length).length;
      return { ...base, recordId, by, checked: problem === null ? checked : null, problem, beyond };
    });
    for (const s of sequences) {
      if (s.recordId === null && s.featureCount > 0) issues.push({ severity: 'info', code: 'ANNOTATION_UNMATCHED', message: `The ${s.featureCount} annotation line${s.featureCount === 1 ? '' : 's'} for “${s.seqid.slice(0, 40)}” will not be attached: no record is tied to that name.` });
      if (s.recordId !== null && s.problem === null && s.checked === 'none') issues.push({ severity: 'warning', code: 'ANNOTATION_UNCHECKED', message: `“${s.seqid.slice(0, 40)}” is tied to its record by ${s.by === 'name' ? 'name' : s.by === 'only' ? 'being the only one on each side' : 'your choice'}, and the file gives no sequence or length to check it against. The positions are taken as written.` });
      if (s.beyond > 0) issues.push({ severity: 'warning', code: 'ANNOTATION_BEYOND', message: `${s.beyond} feature${s.beyond === 1 ? '' : 's'} of “${s.seqid.slice(0, 40)}” end past the end of the record and will be shown as unreadable.` });
    }
    return { sequences, records, issues };
  }

  private describe(previewId: string, e: Entry, choices: Record<string, string | null>): AnnotationPreview {
    const { sequences, records, issues } = this.evaluate(e, choices);
    const oc = this.cases.load(e.caseId);
    const alreadyAttached = oc.store.annotations().some((a) => a.digest === e.digest);
    const mapped = sequences.filter((s) => s.recordId !== null);
    const all: ImportIssue[] = [...e.read.issues.filter((i) => i.severity !== 'info'), ...issues];
    if (alreadyAttached) all.push({ severity: 'error', code: 'ANNOTATION_DUPLICATE', message: 'This exact file is already attached to this case.', action: 'Remove the earlier attachment first if you want to attach it again.' });
    if (mapped.length === 0) all.push({ severity: 'error', code: 'ANNOTATION_NO_MATCH', message: 'No sequence name of the file is tied to a record of this case.', action: 'Choose the record for a sequence name below, or open the file that belongs to this sequence.' });
    for (const s of mapped) if (s.problem) all.push({ severity: 'error', code: 'ANNOTATION_MISMATCH', message: `“${s.seqid.slice(0, 40)}”: ${s.problem}`, action: 'Tie it to another record or leave it out. The file was not changed.' });
    const canAttach = !alreadyAttached && mapped.length > 0 && mapped.every((s) => s.problem === null);
    return {
      previewId, fileName: e.fileName, size: e.bytes.length, digest: e.digest, issues: all, sequences,
      records: records.map((r) => ({ id: r.id, header: r.header.slice(0, 120), length: r.length })), alreadyAttached, canAttach,
    };
  }

  attach(caseId: string, previewId: string, choices: Record<string, string | null>): { annotationId: string; sequences: number; features: number } {
    const e = this.entry(caseId, previewId);
    const view = this.describe(previewId, e, choices);
    if (!view.canAttach) {
      const first = view.issues.find((i) => i.severity === 'error');
      throw new AppFailure('PARSE_ERROR', first?.message ?? 'The file cannot be attached.', first?.action ?? 'Check the choices and try again.');
    }
    const oc = this.cases.load(caseId);
    const mapping: AnnotationMapping[] = view.sequences
      .filter((s) => s.recordId !== null)
      .map((s) => ({ seqid: s.seqid, recordId: s.recordId as string, checked: s.checked ?? 'none', by: s.by ?? 'chosen' }));
    const id = `a-${this.ids.next()}`;
    try {
      oc.sources.put(e.bytes, e.digest);
      oc.store.addAnnotation({
        id, digest: e.digest, size: e.bytes.length, fileName: e.fileName, format: 'gff3', parserVersion: GFF3_PARSER_VERSION, mapping,
        issues: view.issues.filter((i) => i.severity !== 'error'), attachedAt: this.clock.now(), removedAt: null,
      });
    } catch (err) {
      if (err instanceof AppFailure) throw err;
      throw new AppFailure('STORAGE_FAILED', 'The annotation could not be saved with the case. Nothing was attached.', 'Check free disk space and try again.');
    }
    this.previews.delete(previewId);
    return { annotationId: id, sequences: mapping.length, features: view.sequences.filter((s) => s.recordId !== null).reduce((n, s) => n + s.featureCount, 0) };
  }

  /** Detaches an annotation from the case. The stored copy of the file is kept; only its use in the feature list ends. */
  remove(caseId: string, annotationId: string): { removed: boolean } {
    const oc = this.cases.load(caseId);
    if (!oc.store.removeAnnotation(annotationId, this.clock.now())) throw new AppFailure('NOT_FOUND', 'That annotation is not attached to this case.', 'Refresh the list.');
    return { removed: true };
  }
}
