import type { AnnotationSnapshotInfo } from './annotation-snapshot.js';
import { mkdirSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import type { ImportIssue, ViewStateInput } from '@seqstudio/contracts';
import { makeState, ungap, type AlphabetKind, type CaseState, type Effect, type Patch, type RevisionNode, type SeqEdit } from '@seqstudio/domain';
import { Db, openMigrated, type Migration } from './sqlite.js';

export const CASE_SCHEMA_VERSION = 7;

export const CASE_MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE source(
  id INTEGER PRIMARY KEY CHECK(id = 1),
  digest TEXT NOT NULL, size INTEGER NOT NULL, file_name TEXT NOT NULL, format TEXT NOT NULL,
  parser_version TEXT NOT NULL, aligned INTEGER NOT NULL, alphabet TEXT NOT NULL,
  issues_json TEXT NOT NULL, origin_path TEXT, origin_identity TEXT, created_at TEXT NOT NULL);
CREATE TABLE record(
  id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, header_original TEXT NOT NULL);
CREATE TABLE revision(
  id TEXT PRIMARY KEY, seq INTEGER NOT NULL UNIQUE, parent_id TEXT REFERENCES revision(id),
  kind TEXT NOT NULL, summary TEXT NOT NULL, patches_json TEXT NOT NULL, seq_edits_json TEXT NOT NULL,
  effects_json TEXT NOT NULL, author TEXT NOT NULL, reason TEXT, label TEXT, redo_child TEXT,
  content_digest TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE checkpoint(revision_id TEXT PRIMARY KEY REFERENCES revision(id), state_json TEXT NOT NULL);
CREATE TABLE case_head(id INTEGER PRIMARY KEY CHECK(id = 1), revision_id TEXT NOT NULL REFERENCES revision(id), updated_at TEXT NOT NULL);
CREATE TABLE request_log(request_id TEXT PRIMARY KEY, payload_hash TEXT NOT NULL, result_json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE view_state(id INTEGER PRIMARY KEY CHECK(id = 1), json TEXT NOT NULL);
CREATE TABLE bookmark(
  id TEXT PRIMARY KEY, record_id TEXT NOT NULL, seq_pos INTEGER NOT NULL, last_column INTEGER,
  status TEXT NOT NULL, note TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0,
  created_revision TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE review_run(
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, provider_kind TEXT NOT NULL, provider_version TEXT NOT NULL,
  schema_version TEXT NOT NULL, base_revision TEXT NOT NULL, checks_json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE review_item(
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES review_run(id), record_id TEXT NOT NULL,
  base_revision TEXT NOT NULL, aln_start INTEGER, aln_end INTEGER, seq_start INTEGER, seq_end INTEGER,
  fingerprint TEXT NOT NULL, title TEXT NOT NULL, explanation TEXT NOT NULL, observation TEXT NOT NULL,
  limitations TEXT NOT NULL, action TEXT NOT NULL, proposal_json TEXT, status TEXT NOT NULL,
  uncertainty_json TEXT, created_at TEXT NOT NULL);
CREATE TABLE decision(
  id TEXT PRIMARY KEY, review_id TEXT NOT NULL REFERENCES review_item(id), decision TEXT NOT NULL,
  original_proposal_json TEXT, final_op_json TEXT, resulting_revision TEXT, reason TEXT,
  differs INTEGER NOT NULL, request_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE export_log(id TEXT PRIMARY KEY, revision_id TEXT NOT NULL, kind TEXT NOT NULL, digest TEXT NOT NULL, bytes INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX idx_revision_parent ON revision(parent_id);
CREATE INDEX idx_item_run ON review_item(run_id);
`,
  },
  {
    version: 2,
    // Protected ranges are stored as the column boundaries they had in the revision they were drawn on. They are carried to
    // any other revision by walking the operation log, so undo and redo never lose them. Gap runs removed to make an
    // unaligned copy are kept as inherited events, so the copy's deletion marks can show where they were.
    sql: `
CREATE TABLE protection(
  id TEXT PRIMARY KEY, record_id TEXT NOT NULL, start_col INTEGER NOT NULL, end_col INTEGER NOT NULL,
  level TEXT NOT NULL CHECK(level IN ('lock','caution')), created_revision TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE inherited_event(
  id TEXT PRIMARY KEY, record_id TEXT NOT NULL, boundary INTEGER NOT NULL, gaps INTEGER NOT NULL,
  parent_case_id TEXT NOT NULL, parent_revision TEXT NOT NULL, parent_start INTEGER NOT NULL, parent_end INTEGER NOT NULL);
`,
  },
  {
    version: 3,
    // A bookmark is a symbol position in the revision it was placed on (anchor_revision, seq_pos). Where it sits in any
    // other revision is worked out by walking the operation log, so undo and redo bring a deleted anchor back and no
    // stored position is ever rewritten. Before this version positions were rewritten on every edit, so each existing row
    // is anchored at the current head; a row already marked unresolved has no known place and keeps a null anchor.
    sql: `
ALTER TABLE bookmark ADD COLUMN anchor_revision TEXT;
UPDATE bookmark SET anchor_revision = (SELECT revision_id FROM case_head WHERE id = 1) WHERE status <> 'unresolved';
`,
  },
  {
    version: 4,
    // Annotation files attached to a case after it was made (GFF3). The file's bytes live in the case's source store under their
    // digest and are never changed; this row says which file, which of its sequence names were matched to which records, and how
    // each match was checked. Removing an attachment only marks the row, so the record of what was attached stays.
    sql: `
CREATE TABLE annotation(
  id TEXT PRIMARY KEY, digest TEXT NOT NULL, size INTEGER NOT NULL, file_name TEXT NOT NULL, format TEXT NOT NULL,
  parser_version TEXT NOT NULL, mapping_json TEXT NOT NULL, issues_json TEXT NOT NULL,
  attached_at TEXT NOT NULL, removed_at TEXT);
`,
  },
  {
    version: 5,
    // The quality the instrument measured for each base of a record, as it was in the first revision (one byte per base, a Phred
    // value 0 to 93). It is written once, when the case is made, and never changed: the quality of any later revision is worked out
    // from it by walking the operation log (domain/quality.ts). A case with no sequencing quality has no rows here and is unchanged
    // by this version. Where the values came from is kept as JSON under meta 'quality_origin'.
    sql: `
CREATE TABLE quality(record_id TEXT PRIMARY KEY, bases INTEGER NOT NULL, phred BLOB NOT NULL);
`,
  },
  {
    version: 6,
    // Analysis runs: what was asked of the program, on which revision and which rows, which program ran, what it answered and a digest of
    // the answer. A run is never changed and never replaced: running again adds a row. The result is kept as JSON unless it is larger than
    // the limit of the application; then `result_json` is null and `result_bytes` says how large it was. A case made before this version
    // has no rows here and is otherwise unchanged. Runs are not part of the revision history: Undo and Redo do not touch them.
    sql: `
CREATE TABLE analysis_run(
  id TEXT PRIMARY KEY, task TEXT NOT NULL, revision_id TEXT NOT NULL, request_json TEXT NOT NULL,
  input_digest TEXT NOT NULL, inputs_json TEXT NOT NULL, algorithm TEXT NOT NULL,
  engine TEXT NOT NULL, engine_version TEXT NOT NULL, program_version TEXT NOT NULL,
  parameters_json TEXT NOT NULL, warnings_json TEXT NOT NULL, elapsed_ms INTEGER NOT NULL,
  result_digest TEXT NOT NULL, result_json TEXT, result_bytes INTEGER NOT NULL,
  rerun_of TEXT, created_at TEXT NOT NULL);
`,
  },
  {
    version: 7,
    // What a person decided about a step of the guided workflow: done or skipped, on which revision, with a note. The facts a step shows
    // are read from the case when the panel is opened and are not stored. A decision is not a revision: Undo and Redo do not touch it,
    // and taking it back removes the row. A case made before this version has no rows and is otherwise unchanged.
    sql: `
CREATE TABLE pipeline_step(
  step INTEGER PRIMARY KEY CHECK(step BETWEEN 1 AND 7), state TEXT NOT NULL CHECK(state IN ('done','skipped')),
  revision_id TEXT NOT NULL, note TEXT NOT NULL, decided_at TEXT NOT NULL);
`,
  },
];

/** A decision about one step of the guided workflow, as stored. */
export interface StoredPipelineStep {
  step: number;
  state: 'done' | 'skipped';
  revisionId: string;
  note: string;
  decidedAt: string;
}

/** One file written from a case, as logged. */
export interface StoredExport {
  id: string;
  revisionId: string;
  kind: string;
  digest: string;
  bytes: number;
  createdAt: string;
}

/** One analysis run as stored. */
export interface StoredRun {
  id: string;
  task: string;
  revisionId: string;
  /** The request exactly as it was made, as JSON. */
  requestJson: string;
  /** SHA-256 of the exact input rows (headers and text, in order). */
  inputDigest: string;
  /** The records the run read, in order, each with a digest of its header and row. */
  inputs: { id: string; digest: string }[];
  algorithm: string;
  engine: string;
  engineVersion: string;
  programVersion: string;
  parametersJson: string;
  warnings: string[];
  elapsedMs: number;
  /** SHA-256 of the result without the case, the revision and the time it took. */
  resultDigest: string;
  /** The result as JSON, or null when it was too large to keep (and in a list, where the text is left out). */
  resultJson: string | null;
  /** Whether the result was kept. A list leaves the text out and still says. */
  resultKept: boolean;
  resultBytes: number;
  rerunOf: string | null;
  createdAt: string;
}

/** Where the stored quality values came from. Written once with the case. */
export interface QualityOrigin {
  /** The ASCII offset the values were read with: 33 (Sanger/Illumina 1.8+) or 64 (Illumina 1.3 to 1.7). */
  encoding: 'phred33' | 'phred64';
  fileName: string;
  /** SHA-256 of the FASTQ file the reads were taken from. */
  digest: string;
  /** Where that file was when the case was made, so that an export can never be written over it; null when not known. */
  path: string | null;
  /** Reads in that file, and reads in this case (a read cut to nothing is not a record). */
  readsInFile: number;
  readsInCase: number;
  /** The trimming that was applied before the case was made, in words, or null when the reads are whole. */
  trimming: string | null;
  /**
   * Present when the case was made from the base calls of a sequencing trace (AB1 or SCF) instead of a FASTQ file: then `fileName`,
   * `digest` and `path` are those of the trace file, `encoding` is only a placeholder (the values are Phred values as the file holds
   * them), and an exact copy of the file is kept with the case (`SourceStore`, under `digest`) so the trace can be drawn under the text.
   */
  trace?: TraceOrigin;
}

export interface TraceOrigin {
  format: 'abif' | 'scf';
  /** The version the file states: the ABIF version number divided by 100, or the SCF version text. */
  version: string;
  sampleCount: number;
  sampleName: string | null;
  /** Which record of the file the base calls came from (`PBAS2`, `PBAS1`) or `SCF`. */
  basesFrom: string;
  /** Where the quality values came from (`PCON2`, `PCON1`, `SCF probability of the called base`). */
  qualityFrom: string;
  /** Calls written as "-" in the file (the SCF mark for a base the caller did not call) that were written as N in the case. */
  dashesAsN: number;
  /** Calls with no probability in the file (SCF: any call other than A, C, G or T) that were given quality 0. */
  noProbability: number;
}

export interface NewQuality {
  origin: QualityOrigin;
  /** In the order of the case's records; `phred.length` equals the length of the record's sequence. */
  records: { recordId: string; phred: Uint8Array }[];
}

export interface CaseMeta {
  caseId: string;
  alias: string;
  createdAt: string;
}

export interface SourceInfo {
  digest: string;
  size: number;
  fileName: string;
  format: string;
  parserVersion: string;
  aligned: boolean;
  alphabet: AlphabetKind;
  issues: ImportIssue[];
  originPath: string | null;
  originIdentity: string | null;
  createdAt: string;
}

export interface NewCase {
  caseId: string;
  alias: string;
  rootRevisionId: string;
  rootDigest: string;
  rootState: CaseState;
  source: SourceInfo;
  originalHeaders: { id: string; header: string }[];
  now: string;
  /** The measured quality of every record of the first revision, for a case made from sequencing reads. */
  quality?: NewQuality | undefined;
  /** Which part of the source file this case was made from, when the file holds several (for example `alignment:2` of a Stockholm file). */
  selection?: string | undefined;
  /** The annotation of the source file as read when the case was made, kept as its own verified file next to the source. */
  annotationSnapshot?: AnnotationSnapshotInfo | undefined;
  /** Present when the case is an unaligned copy of another case. */
  derivation?: {
    parentCaseId: string;
    parentRevision: string;
    kind: 'ungapped-copy' | 'aligned-copy' | 'blast-hit';
    events: InheritedRow[];
    /** JSON text: engine, version, parameters, input digest. Stored with the case, never edited. */
    provenance?: string | undefined;
  } | undefined;
}

export interface InheritedRow {
  id: string;
  recordId: string;
  boundary: number;
  gaps: number;
  parentCaseId: string;
  parentRevision: string;
  parentStart: number;
  parentEnd: number;
}

/** How a sequence name of an attached annotation file was tied to a record of the case. */
export interface AnnotationMapping {
  seqid: string;
  recordId: string;
  /** sequence: the file carries the sequence and it equals the record's. length: the file's ##sequence-region length equals the record's. none: nothing in the file could be checked. */
  checked: 'sequence' | 'length' | 'none';
  /** name: the names are equal. chosen: the person tied them. only: the one sequence of the file and the one record of the case. */
  by: 'name' | 'chosen' | 'only';
}

export interface AnnotationRow {
  id: string;
  digest: string;
  size: number;
  fileName: string;
  format: string;
  parserVersion: string;
  mapping: AnnotationMapping[];
  issues: ImportIssue[];
  attachedAt: string;
  removedAt: string | null;
}

export interface ProtectionRow {
  id: string;
  recordId: string;
  start: number;
  end: number;
  level: 'lock' | 'caution';
  createdRevision: string;
  createdAt: string;
}

interface RevRow {
  id: string; seq: number; parent_id: string | null; kind: string; summary: string; patches_json: string;
  seq_edits_json: string; effects_json: string; author: string; reason: string | null; label: string | null;
  redo_child: string | null; content_digest: string; created_at: string;
}

export const CHECKPOINT_EVERY = 50;

function stateToJson(s: CaseState): string {
  return JSON.stringify({ a: s.alphabet, g: s.aligned, r: s.records.map((r) => [r.id, r.header, r.row]) });
}
function stateFromJson(json: string): CaseState {
  const v = JSON.parse(json) as { a: AlphabetKind; g: boolean; r: [string, string, string][] };
  return makeState(v.a, v.g, v.r.map(([id, header, row]) => ({ id, header, row })));
}

/** One case, one SQLite file. A damaged case cannot affect another. */
export class CaseStore {
  private constructor(readonly db: Db, readonly dir: string) {}

  /** Quality is stored only for a whole case: one entry for each record, one value 0 to 93 for each base. */
  private static checkQuality(state: CaseState, q: NewQuality): void {
    const byId = new Map(q.records.map((r) => [r.recordId, r.phred] as const));
    if (byId.size !== q.records.length || byId.size !== state.records.length) throw new Error('The quality does not cover exactly the records of the case.');
    for (const r of state.records) {
      const p = byId.get(r.id);
      if (!p || p.length !== ungap(r.row).length) throw new Error(`The quality of record ${r.id} does not have one value for each base.`);
      for (const v of p) if (v > 93) throw new Error('A quality value is outside 0 to 93.');
    }
  }

  static create(dir: string, backupsDir: string, c: NewCase): CaseStore {
    if (c.quality) CaseStore.checkQuality(c.rootState, c.quality);
    mkdirSync(dir, { recursive: true });
    const db = openMigrated(join(dir, 'case.db'), CASE_MIGRATIONS, backupsDir);
    const store = new CaseStore(db, dir);
    try {
      db.tx(() => {
        db.run("INSERT INTO meta(key,value) VALUES('case_id',?),('alias',?),('created_at',?)", c.caseId, c.alias, c.now);
        if (c.selection) db.run("INSERT INTO meta(key,value) VALUES('source_selection',?)", c.selection);
        if (c.annotationSnapshot) db.run("INSERT INTO meta(key,value) VALUES('annotation_snapshot',?)", JSON.stringify(c.annotationSnapshot));
        const s = c.source;
        db.run(
          `INSERT INTO source(id,digest,size,file_name,format,parser_version,aligned,alphabet,issues_json,origin_path,origin_identity,created_at)
           VALUES(1,?,?,?,?,?,?,?,?,?,?,?)`,
          s.digest, s.size, s.fileName, s.format, s.parserVersion, s.aligned ? 1 : 0, s.alphabet,
          JSON.stringify(s.issues), s.originPath, s.originIdentity, s.createdAt,
        );
        c.originalHeaders.forEach((h, i) => db.run('INSERT INTO record(id,ordinal,header_original) VALUES(?,?,?)', h.id, i, h.header));
        db.run(
          `INSERT INTO revision(id,seq,parent_id,kind,summary,patches_json,seq_edits_json,effects_json,author,reason,label,redo_child,content_digest,created_at)
           VALUES(?,0,NULL,'import','Imported source','[]','[]','[]','system',NULL,'Original',NULL,?,?)`,
          c.rootRevisionId, c.rootDigest, c.now,
        );
        db.run('INSERT INTO checkpoint(revision_id,state_json) VALUES(?,?)', c.rootRevisionId, stateToJson(c.rootState));
        db.run('INSERT INTO case_head(id,revision_id,updated_at) VALUES(1,?,?)', c.rootRevisionId, c.now);
        if (c.quality) {
          db.run("INSERT INTO meta(key,value) VALUES('quality_origin',?)", JSON.stringify(c.quality.origin));
          for (const q of c.quality.records) db.run('INSERT INTO quality(record_id,bases,phred) VALUES(?,?,?)', q.recordId, q.phred.length, q.phred);
        }
        if (c.derivation) {
          const d = c.derivation;
          db.run("INSERT INTO meta(key,value) VALUES('parent_case_id',?),('parent_revision',?),('derivation',?)", d.parentCaseId, d.parentRevision, d.kind);
          if (d.provenance) db.run("INSERT INTO meta(key,value) VALUES('provenance',?)", d.provenance);
          for (const e of d.events) {
            db.run(
              'INSERT INTO inherited_event(id,record_id,boundary,gaps,parent_case_id,parent_revision,parent_start,parent_end) VALUES(?,?,?,?,?,?,?,?)',
              e.id, e.recordId, e.boundary, e.gaps, e.parentCaseId, e.parentRevision, e.parentStart, e.parentEnd,
            );
          }
        }
      });
    } catch (e) {
      // a case that could not be written is not left open: on Windows the folder could not be removed while the file was held
      try { db.close(); } catch { /* the first error is the useful one */ }
      throw e;
    }
    return store;
  }

  static open(dir: string, backupsDir: string): CaseStore {
    const file = join(dir, 'case.db');
    if (!existsSync(file)) throw new Error('This case has no database file.');
    return new CaseStore(openMigrated(file, CASE_MIGRATIONS, backupsDir), dir);
  }

  close(): void {
    this.db.close();
  }

  meta(): CaseMeta {
    const m = new Map(this.db.all<{ key: string; value: string }>('SELECT key,value FROM meta').map((r) => [r.key, r.value]));
    return { caseId: m.get('case_id') ?? '', alias: m.get('alias') ?? '', createdAt: m.get('created_at') ?? '' };
  }
  /** Where an unaligned copy came from, or null for a case made by importing a file. */
  derivation(): { parentCaseId: string; parentRevision: string; kind: string } | null {
    const m = new Map(this.db.all<{ key: string; value: string }>('SELECT key,value FROM meta').map((r) => [r.key, r.value]));
    const p = m.get('parent_case_id');
    return p ? { parentCaseId: p, parentRevision: m.get('parent_revision') ?? '', kind: m.get('derivation') ?? '' } : null;
  }
  /**
   * Where a case on disk says it was made from, read without opening the case: no migration, no write, no check of its head. Null for a
   * case made by importing a file and for a folder that holds no readable case; a project only displays this, it never acts on it.
   */
  static peekDerivation(caseDir: string): { parentCaseId: string; parentRevision: string; kind: string } | null {
    const file = join(caseDir, 'case.db');
    if (!existsSync(file)) return null;
    let raw: DatabaseSync | null = null;
    try {
      raw = new DatabaseSync(file, { readOnly: true });
      const m = new Map((raw.prepare("SELECT key,value FROM meta WHERE key IN ('parent_case_id','parent_revision','derivation')").all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
      const p = m.get('parent_case_id');
      return p ? { parentCaseId: p, parentRevision: m.get('parent_revision') ?? '', kind: m.get('derivation') ?? '' } : null;
    } catch {
      return null;
    } finally {
      try { raw?.close(); } catch { /* nothing to close */ }
    }
  }
  provenance(): string | null {
    const r = this.db.all<{ value: string }>("SELECT value FROM meta WHERE key='provenance'")[0];
    return r ? r.value : null;
  }

  /** The snapshot of the annotation of the source file kept with this case, or null (the annotation is then read from the source file). */
  annotationSnapshot(): AnnotationSnapshotInfo | null {
    const r = this.db.get<{ value: string }>("SELECT value FROM meta WHERE key='annotation_snapshot'");
    return r ? (JSON.parse(r.value) as AnnotationSnapshotInfo) : null;
  }
  /** Which part of a source file that holds several this case was made from, or null. */
  sourceSelection(): string | null {
    const r = this.db.get<{ value: string }>("SELECT value FROM meta WHERE key='source_selection'");
    return r ? r.value : null;
  }

  /** Where the quality of this case came from, or null when the case has none. */
  qualityOrigin(): QualityOrigin | null {
    const r = this.db.get<{ value: string }>("SELECT value FROM meta WHERE key='quality_origin'");
    return r ? (JSON.parse(r.value) as QualityOrigin) : null;
  }
  /** The measured quality of one record in the first revision, or null when it has none. */
  rootQuality(recordId: string): Uint8Array | null {
    const r = this.db.get<{ bases: number; phred: Uint8Array }>('SELECT bases,phred FROM quality WHERE record_id=?', recordId);
    if (!r) return null;
    const out = new Uint8Array(r.phred);
    if (out.length !== Number(r.bases)) throw new Error('The stored quality of a record is damaged.');
    return out;
  }

  inheritedEvents(): InheritedRow[] {
    return this.db
      .all<{ id: string; record_id: string; boundary: number; gaps: number; parent_case_id: string; parent_revision: string; parent_start: number; parent_end: number }>(
        'SELECT * FROM inherited_event ORDER BY record_id, boundary, id',
      )
      .map((r) => ({
        id: r.id, recordId: r.record_id, boundary: Number(r.boundary), gaps: Number(r.gaps), parentCaseId: r.parent_case_id,
        parentRevision: r.parent_revision, parentStart: Number(r.parent_start), parentEnd: Number(r.parent_end),
      }));
  }

  protections(): ProtectionRow[] {
    return this.db
      .all<{ id: string; record_id: string; start_col: number; end_col: number; level: 'lock' | 'caution'; created_revision: string; created_at: string }>(
        'SELECT * FROM protection ORDER BY created_at, id',
      )
      .map((r) => ({
        id: r.id, recordId: r.record_id, start: Number(r.start_col), end: Number(r.end_col), level: r.level,
        createdRevision: r.created_revision, createdAt: r.created_at,
      }));
  }
  addProtection(p: ProtectionRow): void {
    this.db.run(
      'INSERT INTO protection(id,record_id,start_col,end_col,level,created_revision,created_at) VALUES(?,?,?,?,?,?,?)',
      p.id, p.recordId, p.start, p.end, p.level, p.createdRevision, p.createdAt,
    );
  }
  removeProtection(id: string): boolean {
    const before = this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM protection WHERE id=?', id);
    this.db.run('DELETE FROM protection WHERE id=?', id);
    return Number(before?.n ?? 0) > 0;
  }

  annotations(includeRemoved = false): AnnotationRow[] {
    return this.db
      .all<{ id: string; digest: string; size: number; file_name: string; format: string; parser_version: string; mapping_json: string; issues_json: string; attached_at: string; removed_at: string | null }>(
        `SELECT * FROM annotation ${includeRemoved ? '' : 'WHERE removed_at IS NULL '}ORDER BY attached_at, id`,
      )
      .map((r) => ({
        id: r.id, digest: r.digest, size: Number(r.size), fileName: r.file_name, format: r.format, parserVersion: r.parser_version,
        mapping: JSON.parse(r.mapping_json) as AnnotationMapping[], issues: JSON.parse(r.issues_json) as ImportIssue[],
        attachedAt: r.attached_at, removedAt: r.removed_at,
      }));
  }
  addAnnotation(a: AnnotationRow): void {
    this.db.run(
      'INSERT INTO annotation(id,digest,size,file_name,format,parser_version,mapping_json,issues_json,attached_at,removed_at) VALUES(?,?,?,?,?,?,?,?,?,NULL)',
      a.id, a.digest, a.size, a.fileName, a.format, a.parserVersion, JSON.stringify(a.mapping), JSON.stringify(a.issues), a.attachedAt,
    );
  }
  /** Marks an attachment as removed. Returns false when there is no such active attachment. */
  removeAnnotation(id: string, at: string): boolean {
    const before = this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM annotation WHERE id=? AND removed_at IS NULL', id);
    this.db.run('UPDATE annotation SET removed_at=? WHERE id=? AND removed_at IS NULL', at, id);
    return Number(before?.n ?? 0) > 0;
  }

  setAlias(alias: string): void {
    this.db.run("UPDATE meta SET value=? WHERE key='alias'", alias);
  }

  source(): SourceInfo {
    const r = this.db.get<Record<string, unknown>>('SELECT * FROM source WHERE id=1');
    if (!r) throw new Error('Case has no source.');
    return {
      digest: String(r.digest), size: Number(r.size), fileName: String(r.file_name), format: String(r.format),
      parserVersion: String(r.parser_version), aligned: r.aligned === 1, alphabet: String(r.alphabet) as AlphabetKind,
      issues: JSON.parse(String(r.issues_json)) as ImportIssue[],
      originPath: r.origin_path === null ? null : String(r.origin_path),
      originIdentity: r.origin_identity === null ? null : String(r.origin_identity),
      createdAt: String(r.created_at),
    };
  }

  originalHeaders(): Map<string, string> {
    return new Map(this.db.all<{ id: string; header_original: string }>('SELECT id,header_original FROM record').map((r) => [r.id, r.header_original]));
  }

  rootState(): CaseState {
    const r = this.db.get<{ state_json: string }>(
      'SELECT c.state_json FROM checkpoint c JOIN revision v ON v.id=c.revision_id WHERE v.seq=0',
    );
    if (!r) throw new Error('Case has no root snapshot.');
    return stateFromJson(r.state_json);
  }

  nodes(): RevisionNode[] {
    return this.db.all<RevRow & Record<string, unknown>>('SELECT * FROM revision ORDER BY seq').map((r) => ({
      id: r.id,
      parent: r.parent_id,
      kind: r.kind as RevisionNode['kind'],
      summary: r.summary,
      patches: JSON.parse(r.patches_json) as Patch[],
      seqEdits: JSON.parse(r.seq_edits_json) as SeqEdit[],
      effects: JSON.parse(r.effects_json) as Effect[],
      author: r.author as RevisionNode['author'],
      createdAt: r.created_at,
      ...(r.reason !== null ? { reason: r.reason } : {}),
      ...(r.label !== null ? { label: r.label } : {}),
      redoChild: r.redo_child,
    }));
  }

  digestOf(revisionId: string): string {
    const r = this.db.get<{ content_digest: string }>('SELECT content_digest FROM revision WHERE id=?', revisionId);
    return r?.content_digest ?? '';
  }
  numberOf(revisionId: string): number {
    const r = this.db.get<{ seq: number }>('SELECT seq FROM revision WHERE id=?', revisionId);
    return r ? Number(r.seq) : -1;
  }
  head(): string {
    const r = this.db.get<{ revision_id: string }>('SELECT revision_id FROM case_head WHERE id=1');
    if (!r) throw new Error('Case has no head.');
    return r.revision_id;
  }

  /** Persist a revision and move the head in one transaction. `extra` runs inside it (decisions, request log). */
  commitRevision(args: {
    node: RevisionNode;
    digest: string;
    now: string;
    relabel?: { id: string; label: string } | undefined;
    checkpoint?: CaseState | undefined;
    /** Runs first inside the transaction; throw to abandon the commit (stale head check). */
    guard?: (() => void) | undefined;
    extra?: (() => void) | undefined;
  }): number {
    const { node } = args;
    return this.db.tx(() => {
      args.guard?.();
      const seqRow = this.db.get<{ m: number | null }>('SELECT MAX(seq) AS m FROM revision');
      const seq = (seqRow?.m ?? -1) + 1;
      this.db.run(
        `INSERT INTO revision(id,seq,parent_id,kind,summary,patches_json,seq_edits_json,effects_json,author,reason,label,redo_child,content_digest,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL,?,?)`,
        node.id, seq, node.parent, node.kind, node.summary, JSON.stringify(node.patches), JSON.stringify(node.seqEdits),
        JSON.stringify(node.effects), node.author, node.reason ?? null, node.label ?? null, args.digest, node.createdAt,
      );
      if (node.parent) this.db.run('UPDATE revision SET redo_child=? WHERE id=?', node.id, node.parent);
      if (args.relabel) this.db.run('UPDATE revision SET label=? WHERE id=? AND label IS NULL', args.relabel.label, args.relabel.id);
      if (args.checkpoint) this.db.run('INSERT OR REPLACE INTO checkpoint(revision_id,state_json) VALUES(?,?)', node.id, stateToJson(args.checkpoint));
      this.db.run('UPDATE case_head SET revision_id=?, updated_at=? WHERE id=1', node.id, args.now);
      args.extra?.();
      return seq;
    });
  }

  /** Undo or redo: move the head and record which child Redo returns to. */
  moveHead(headId: string, redoParent: { id: string; redoChild: string } | null, now: string): void {
    this.db.tx(() => {
      if (redoParent) this.db.run('UPDATE revision SET redo_child=? WHERE id=?', redoParent.redoChild, redoParent.id);
      this.db.run('UPDATE case_head SET revision_id=?, updated_at=? WHERE id=1', headId, now);
    });
  }

  setLabel(revisionId: string, label: string | null): void {
    this.db.run('UPDATE revision SET label=? WHERE id=?', label, revisionId);
  }

  request(requestId: string): { payloadHash: string; result: unknown } | undefined {
    const r = this.db.get<{ payload_hash: string; result_json: string }>('SELECT payload_hash,result_json FROM request_log WHERE request_id=?', requestId);
    return r ? { payloadHash: r.payload_hash, result: JSON.parse(r.result_json) as unknown } : undefined;
  }
  logRequest(requestId: string, payloadHash: string, result: unknown, now: string): void {
    this.db.run('INSERT INTO request_log(request_id,payload_hash,result_json,created_at) VALUES(?,?,?,?)', requestId, payloadHash, JSON.stringify(result), now);
  }

  viewState(): ViewStateInput | null {
    const r = this.db.get<{ json: string }>('SELECT json FROM view_state WHERE id=1');
    return r ? (JSON.parse(r.json) as ViewStateInput) : null;
  }
  saveViewState(v: ViewStateInput): void {
    this.db.run('INSERT INTO view_state(id,json) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json', JSON.stringify(v));
  }

  reviewCounts(): { pending: number; deferred: number } {
    const r = this.db.all<{ status: string; n: number }>("SELECT status, COUNT(*) AS n FROM review_item WHERE status IN ('pending','deferred') GROUP BY status");
    const get = (k: string) => Number(r.find((x) => x.status === k)?.n ?? 0);
    return { pending: get('pending'), deferred: get('deferred') };
  }

  /** Adds a run. Never changes or replaces an earlier one. */
  addRun(r: StoredRun): void {
    this.db.run(
      `INSERT INTO analysis_run(id,task,revision_id,request_json,input_digest,inputs_json,algorithm,engine,engine_version,program_version,parameters_json,warnings_json,elapsed_ms,result_digest,result_json,result_bytes,rerun_of,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      r.id, r.task, r.revisionId, r.requestJson, r.inputDigest, JSON.stringify(r.inputs), r.algorithm, r.engine, r.engineVersion, r.programVersion,
      r.parametersJson, JSON.stringify(r.warnings), r.elapsedMs, r.resultDigest, r.resultKept ? r.resultJson : null, r.resultBytes, r.rerunOf, r.createdAt,
    );
  }
  private runFrom(x: Record<string, unknown>): StoredRun {
    return {
      id: String(x['id']), task: String(x['task']), revisionId: String(x['revision_id']), requestJson: String(x['request_json']),
      inputDigest: String(x['input_digest']), inputs: JSON.parse(String(x['inputs_json'])) as StoredRun['inputs'], algorithm: String(x['algorithm']),
      engine: String(x['engine']), engineVersion: String(x['engine_version']), programVersion: String(x['program_version']),
      parametersJson: String(x['parameters_json']), warnings: JSON.parse(String(x['warnings_json'])) as string[], elapsedMs: Number(x['elapsed_ms']),
      resultDigest: String(x['result_digest']), resultJson: x['result_json'] === null || x['result_json'] === undefined ? null : String(x['result_json']), resultKept: Number(x['kept']) === 1, resultBytes: Number(x['result_bytes']),
      rerunOf: x['rerun_of'] === null ? null : String(x['rerun_of']), createdAt: String(x['created_at']),
    };
  }
  /** Every run, the latest first. The result text is left out of the list (it can be large): `runResult` reads it. */
  listRuns(): StoredRun[] {
    return this.db.all<Record<string, unknown>>(
      `SELECT id,task,revision_id,request_json,input_digest,inputs_json,algorithm,engine,engine_version,program_version,parameters_json,warnings_json,elapsed_ms,result_digest,NULL AS result_json,(result_json IS NOT NULL) AS kept,result_bytes,rerun_of,created_at
       FROM analysis_run ORDER BY rowid DESC`,
    ).map((x) => this.runFrom(x));
  }
  getRun(id: string): StoredRun | null {
    const x = this.db.get<Record<string, unknown>>('SELECT *, (result_json IS NOT NULL) AS kept FROM analysis_run WHERE id=?', id);
    return x ? this.runFrom(x) : null;
  }

  logExport(id: string, revisionId: string, kind: string, digest: string, bytes: number, now: string): void {
    this.db.run('INSERT INTO export_log(id,revision_id,kind,digest,bytes,created_at) VALUES(?,?,?,?,?,?)', id, revisionId, kind, digest, bytes, now);
  }
  /** Every file written from this case, oldest first. */
  exportLog(): StoredExport[] {
    return this.db.all<Record<string, unknown>>('SELECT id,revision_id,kind,digest,bytes,created_at FROM export_log ORDER BY rowid').map((r) => ({
      id: String(r.id), revisionId: String(r.revision_id), kind: String(r.kind), digest: String(r.digest), bytes: Number(r.bytes), createdAt: String(r.created_at),
    }));
  }
  /** How many times a check was run on this case. */
  reviewRunCount(): number {
    return Number(this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM review_run')?.n ?? 0);
  }
  pipelineSteps(): StoredPipelineStep[] {
    return this.db.all<Record<string, unknown>>('SELECT step,state,revision_id,note,decided_at FROM pipeline_step ORDER BY step').map((r) => ({
      step: Number(r.step), state: r.state === 'skipped' ? 'skipped' : 'done', revisionId: String(r.revision_id), note: String(r.note), decidedAt: String(r.decided_at),
    }));
  }
  /** Keep a decision about a step; a later one for the same step replaces it. */
  setPipelineStep(step: number, state: 'done' | 'skipped', revisionId: string, note: string, now: string): void {
    this.db.run(
      'INSERT INTO pipeline_step(step,state,revision_id,note,decided_at) VALUES(?,?,?,?,?) ON CONFLICT(step) DO UPDATE SET state=excluded.state, revision_id=excluded.revision_id, note=excluded.note, decided_at=excluded.decided_at',
      step, state, revisionId, note, now,
    );
  }
  clearPipelineStep(step: number): void {
    this.db.run('DELETE FROM pipeline_step WHERE step=?', step);
  }
  exportedRevisions(): Set<string> {
    return new Set(this.db.all<{ revision_id: string }>('SELECT DISTINCT revision_id FROM export_log').map((r) => r.revision_id));
  }

  checkpointRevisions(): string[] {
    return this.db.all<{ revision_id: string }>('SELECT revision_id FROM checkpoint').map((r) => r.revision_id);
  }
  checkpointState(revisionId: string): CaseState | null {
    const r = this.db.get<{ state_json: string }>('SELECT state_json FROM checkpoint WHERE revision_id=?', revisionId);
    return r ? stateFromJson(r.state_json) : null;
  }
}
