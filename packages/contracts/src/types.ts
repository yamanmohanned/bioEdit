import type { OperationInput, ViewStateInput } from './schema.js';

export type ErrorCode =
  | 'UNKNOWN_RECORD' | 'OUT_OF_RANGE' | 'INVALID_SYMBOL' | 'GAP_TARGET' | 'SYMBOL_TARGET' | 'NOOP'
  | 'NO_GAP_SPACE' | 'STRATEGY_REQUIRED' | 'COLUMN_NOT_EMPTY' | 'STALE_CONTENT' | 'INVARIANT'
  | 'UNSUPPORTED' | 'TOO_LARGE' | 'HISTORY'
  | 'BLANK_QUERY' | 'BLANK_REPLACEMENT' | 'LENGTH_POLICY' | 'PROTECTED' | 'EMPTY_RECORD' | 'ACK_REQUIRED' | 'INVALID_FEATURE'
  | 'BAD_REQUEST' | 'UNKNOWN_CHANNEL' | 'NOT_FOUND' | 'STALE_REVISION' | 'PREVIEW_MISMATCH'
  | 'REQUEST_REUSED' | 'GRANT_INVALID' | 'IO_ERROR' | 'PARSE_ERROR' | 'SOURCE_MISSING'
  | 'SOURCE_MISMATCH' | 'DESTINATION_EXISTS' | 'DESTINATION_CHANGED' | 'CANCELLED' | 'STORAGE_FAILED' | 'ENGINE_FAILED'
  | 'BACKUP_INVALID' | 'PROVIDER_FAILED' | 'ALREADY_DECIDED' | 'REVIEW_CONFLICT' | 'REVIEW_STALE' | 'INTERNAL';

export interface AppError {
  code: ErrorCode;
  message: string;
  /** What the person can do next. Always present for failures a person can act on. */
  action?: string;
  detail?: Record<string, unknown>;
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: AppError };

export interface Range { start: number; end: number }

export interface FileGrant {
  grantId: string;
  /** File name only. The renderer never receives a directory or full path. */
  name: string;
  size: number;
}
export type PickOpenResult = { cancelled: true } | { cancelled: false; grants: FileGrant[] };
export interface LaunchFiles { grants: FileGrant[] }
export type PickSaveResult = { cancelled: true } | { cancelled: false; grant: FileGrant };

export interface AppInfo {
  name: string;
  version: string;
  contract: string;
  runtime: { node: string; electron?: string; chrome?: string };
  offline: true;
  assistance: 'off';
  buildKind: 'production' | 'test';
  /** True when the program reopens the tabs that were open when it was closed (always in a production build). */
  resumeOnStart: boolean;
}

export interface ImportIssue {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  /** One-based line in the file, when known. */
  line?: number;
  recordIndex?: number;
  action?: string;
}

export interface ImportPreview {
  previewId: string;
  fileName: string;
  size: number;
  digest: string;
  format: 'fasta' | 'clustal' | 'phylip' | 'stockholm' | 'msf' | 'nexus' | 'genbank' | 'embl' | 'gff3';
  lineEnding: 'LF' | 'CRLF' | 'mixed' | 'none';
  recordCount: number;
  width: number | null;
  /** Every row has the same length, so it can be opened as an alignment. */
  rectangular: boolean;
  hasGaps: boolean;
  detection: { candidates: string[]; unambiguous: boolean; nucleotideShare: number };
  suggested: { aligned: boolean; alphabet: 'dna' | 'rna' | 'protein' | 'unknown' };
  records: { header: string; length: number; symbols: number }[];
  issues: ImportIssue[];
  /** False when an error blocks opening. */
  canOpen: boolean;
  /** Set when a case with identical source bytes is already stored. */
  existingCaseId?: string;
  /** For a file that holds several alignments (Stockholm): all of them, and which one the records above come from (one-based). */
  alignments?: ImportAlignment[];
  alignment?: number;
}

/** One alignment of a file that holds several. */
export interface ImportAlignment {
  index: number;
  id: string | null;
  accession: string | null;
  description: string | null;
  sequences: number;
  columns: number | null;
  line: number;
  /** Why this alignment cannot be opened; null when it can. */
  problem: string | null;
}

export interface BatchItem {
  grantId: string;
  fileName: string;
  status: 'ready' | 'duplicate' | 'failed' | 'opened' | 'skipped';
  message?: string;
  caseId?: string;
}

/**
 * Values for filtering the rows of a case, one entry per record in the order of the revision they were computed for. A list is
 * null when the measure does not exist for the case (gaps and identity need an alignment, ambiguity codes need a known alphabet,
 * identity needs a reference); a record with no value for a measure (no column shared with the reference) holds null.
 */
export interface RowMeasures {
  caseId: string;
  revision: string;
  recordIds: string[];
  symbols: number[];
  gapShare: number[] | null;
  ambiguous: number[] | null;
  identity: (number | null)[] | null;
}

/**
 * A way of splitting the residues of an alphabet into groups that share a property. `symbols` lists every symbol (upper case)
 * that falls in the group, ambiguity codes included, so a caller can draw without knowing the rules. Read-only.
 */
export interface GroupSchemeView {
  id: string;
  label: string;
  note: string;
  groups: { id: string; label: string; members: string; symbols: string }[];
}

/**
 * How many symbols of each group of a scheme a stored revision holds, over the whole case and over one record. Counts are of
 * symbols without gaps; `unclassified` are symbols that are in no group (ambiguity codes that straddle groups, stop signs).
 */
export interface GroupComposition {
  caseId: string;
  revision: string;
  schemeId: string;
  recordId: string | null;
  groups: { id: string; label: string; case: number; record: number | null }[];
  unclassified: { case: number; record: number | null };
  gaps: { case: number; record: number | null };
  residues: { case: number; record: number | null };
}

export interface RecordMeta {
  id: string;
  header: string;
  symbols: number;
}

export interface CaseSummary {
  caseId: string;
  alias: string;
  aligned: boolean;
  alphabet: 'dna' | 'rna' | 'protein' | 'unknown';
  width: number;
  records: RecordMeta[];
  revision: string;
  revisionNumber: number;
  sourceRevision: string;
  canUndo: boolean;
  canRedo: boolean;
  saveStatus: 'saved-locally' | 'saving' | 'save-failed';
  source: { digest: string; size: number; fileName: string; /** The format the case was opened from, for example `fasta` or `genbank`. */ format: string; verified: boolean };
  view: ViewStateInput | null;
  pendingReviewCount: number;
  changeCount: number;
  /** Where the measured quality of this case came from, or null when the case holds none (most cases). */
  quality: QualityInfo | null;
  /** Set when this case is an unaligned copy of another case. */
  derivedFrom: { parentCaseId: string; parentAlias: string | null; parentRevision: string; kind: string; provenance: string | null } | null;
}

/** A case made from sequencing reads keeps the quality the instrument measured; edits make the quality of the bases they touch unknown. */
export interface QualityInfo {
  encoding: 'phred33' | 'phred64';
  fileName: string;
  /** SHA-256 of the FASTQ file the reads were taken from. */
  digest: string;
  /** Where that file was when the case was made; null when not known. */
  path: string | null;
  readsInFile: number;
  readsInCase: number;
  trimming: string | null;
  /** Present when the case was made from the base calls of a trace file: `fileName`, `digest` and `path` are then those of the trace. */
  trace?: {
    format: 'abif' | 'scf';
    version: string;
    sampleCount: number;
    sampleName: string | null;
    basesFrom: string;
    qualityFrom: string;
    dashesAsN: number;
    noProbability: number;
  };
}

/** The four traces kept with a case made from a trace file. */
export interface TraceCaseSamples {
  caseId: string;
  fileName: string;
  digest: string;
  format: 'abif' | 'scf';
  sampleCount: number;
  /** `analysed` or `raw` for AB1; null for SCF. */
  channelKind: 'analysed' | 'raw' | null;
  channels: { base: string; samples: number[] }[];
}

/** One change of the base calls in a trace case, against the calls the base caller made. */
export interface TraceCaseChange {
  kind: 'changed' | 'inserted' | 'deleted';
  /** One-based position in the text of this revision (for a deleted call: the base that now stands where it was). */
  position: number;
  /** One-based number of the call in the trace file; null for an inserted base. */
  call: number | null;
  was: string | null;
  now: string | null;
  /** The revision that made the change: its number on the path from the first revision, its name, when and by whom, and the reason given. */
  revisionNumber: number;
  revisionId: string;
  summary: string;
  at: string;
  author: string;
  reason: string | null;
}

/** The base calls of one record of a trace case at one revision. Arrays are in the order of the bases of the text. */
export interface TraceCaseCalls {
  caseId: string;
  revision: string;
  recordId: string;
  length: number;
  /** The text of the record at this revision. */
  bases: string;
  /** The sample each base sits on (the peak of the call it descends from), or -1 for an inserted base. */
  peaks: number[];
  /** `u` unchanged, `c` changed from the call, `i` inserted. */
  status: string;
  /** What the base caller called where a base was changed (the same letter as the text where it was not; "-" for an inserted base). */
  calls: string;
  /** Measured quality of each base; -1 where it is unknown (changed or inserted). */
  quality: number[];
  /** Calls of the trace that are no longer in the text: their number, letter and peak. */
  gone: { call: number; base: string; peak: number }[];
  counts: { unchanged: number; changed: number; inserted: number; deleted: number; callsInFile: number };
  changes: TraceCaseChange[];
  changesShown: number;
  origin: { fileName: string; digest: string; format: 'abif' | 'scf'; version: string; sampleCount: number; path: string | null };
}

/** The quality of one record in one revision, base by base (the record's own sequence, not alignment columns). `null` = unknown. */
export interface QualityView {
  caseId: string;
  revision: string;
  recordId: string;
  /** Zero-based sequence positions of the first value and one past the last. */
  start: number;
  end: number;
  values: (number | null)[];
  /** The whole record, not only the range. */
  length: number;
  measured: number;
  unknown: number;
  mean: number | null;
  min: number | null;
  max: number | null;
}

export interface CaseListItem {
  caseId: string;
  alias: string;
  pinned: boolean;
  recordLengths: number[];
  reviewMarks: number;
  stateText: string;
  lastPosition: { recordAlias: string; column: number } | null;
  updatedAt: string;
  status: 'ok' | 'source-missing' | 'damaged';
}

export interface WindowData {
  caseId: string;
  revision: string;
  rowStart: number;
  colStart: number;
  rows: string[];
}

export interface Readout {
  text: string;
  column: number;
  kind: 'symbol' | 'gap';
  sequence: number | null;
  symbol: string | null;
  recordId: string;
  header: string;
  ambiguous: boolean;
  /** Present only in a case that holds sequencing quality: this base's quality (`null` = unknown) and what the record holds. */
  quality?: { value: number | null; measured: number; unknown: number };
}

export interface OverviewBin {
  start: number;
  end: number;
  changes: number;
  pending: number;
  deferred: number;
  accepted: number;
  modified: number;
  reversed: number;
  bookmarks: number;
}
export interface OverviewData { revision: string; width: number; bins: OverviewBin[] }

export interface EffectView {
  recordId: string;
  header: string;
  alignment: Range;
  sequenceBefore: Range;
  sequenceAfter: Range;
  before: string;
  after: string;
  label: string;
}

export interface PreviewResult {
  previewId: string;
  baseRevision: string;
  summary: string;
  kind: string;
  effects: EffectView[];
  warnings: string[];
  widthDelta: number;
  anchors: { total: number; unresolved: number; contentChanged: number };
  exportNote: string;
  operation: OperationInput;
  /** Present for a change made on the measured quality of the reads: what it would do to each kind of read. */
  qualityReport?: QualityOpReport;
}

/**
 * What a change made on measured quality would do. A read is judged by its quality only when every one of its bases has a measured
 * value; a read with a base that an edit changed or added is listed as not judged and left as it is. Nothing here is a guess.
 */
export interface QualityOpReport {
  kind: 'trim' | 'remove';
  /** Reads in the case. */
  reads: number;
  /** Reads judged by quality (every base measured). */
  judged: number;
  /** Reads with a base that has no measured quality: not judged by the quality rules, left as they are. */
  notJudged: number;
  /** Reads the change would alter (trim) or remove (remove). */
  affected: number;
  /** Trim: bases cut at the start, at the end and by the low-quality stretch. */
  basesCut5: number;
  basesCut3: number;
  basesCutWindow: number;
  /** Trim: reads that the cut would have left without a base. They are left as they are. */
  wouldBeEmpty: number;
  /** Remove: reads that fail each rule (a read can fail several). */
  failMean: number;
  failLength: number;
  failN: number;
  /** A few reads for the person to look at: name, length now and length after (trim) or the value that failed (remove). */
  examples: { name: string; length: number; after: number | null; note: string }[];
}

export interface CommitResult {
  revision: string;
  revisionNumber: number;
  summary: string;
  effects: EffectView[];
  canUndo: boolean;
  canRedo: boolean;
  width: number;
  /** True if an identical earlier request was replayed. */
  replayed: boolean;
  /** Records whose header or symbol count changed. */
  changedRecords: RecordMeta[];
  /** Present when the row order changed. */
  order?: string[];
  /** Where displayed text may differ from what a screen cached before this change. */
  dirty: DirtyRegion;
  saveStatus: 'saved-locally' | 'save-failed';
}

/**
 * The part of the alignment a change touched. A record entry covers columns [start, end); `end: null` means every column
 * from `start` to the end of the row, which is what a change of length does to the text behind it.
 */
export interface DirtyRegion {
  all: boolean;
  records: { recordId: string; start: number; end: number | null }[];
}

export interface HistoryEntry {
  revision: string;
  number: number;
  parent: string | null;
  kind: string;
  summary: string;
  author: 'human' | 'review' | 'system';
  createdAt: string;
  label: string | null;
  reason: string | null;
  isHead: boolean;
  onHeadPath: boolean;
  effects: EffectView[];
  digest: string;
  decision: { id: string; reviewId: string; decision: string; differsFromProposal: boolean } | null;
}

export interface ComparisonView {
  revision: string;
  against: string;
  records: {
    recordId: string;
    header: string;
    headerChanged: boolean;
    gapsChanged: boolean;
    edits: {
      type: 'substitution' | 'insertion' | 'deletion' | 'gap-removal' | 'gap-insertion' | 'gap-shift';
      /** The committed change this comes from. Empty for an approximate comparison. */
      eventId: string;
      /** For a gap change: the hyphens in this one run. */
      gaps: number;
      source: Range;
      working: Range;
      sourceColumns: Range;
      workingColumns: Range;
      before: string;
      after: string;
    }[];
  }[];
  truncated: boolean;
  /**
   * False when every change was read from the operations that were committed. True only when the two revisions are on
   * different branches, where a text comparison is all that exists and equal neighbouring symbols can be placed ambiguously.
   */
  approximate: boolean;
}

/** The answer to "next gap" or "next ambiguity code" along one row: null `stop` means the row has none. */
export interface RowStep {
  stop: { start: number; end: number; wrapped: boolean } | null;
}

export interface MotifHitView {
  recordId: string;
  header: string;
  strand: '+' | '-' | '±';
  /** Sequence range [start, end) in the record as written. */
  range: Range;
  /** Alignment columns the hit covers (end is one past the last). */
  columns: Range;
  spansGap: boolean;
  /** The sequence as written under the hit. */
  matched: string;
  sequencePosition: string;
}

export interface MotifResultView {
  pattern: string;
  reversePattern: string | null;
  palindromic: boolean;
  ambiguity: 'certain' | 'possible';
  hits: MotifHitView[];
  /** Every occurrence, also those beyond the listed ones. */
  total: number;
  recordsWithHits: number;
  truncated: boolean;
}

export interface SearchResult {
  hits: { recordId: string; header: string; range: Range; columns: Range | null; spansGap: boolean; sequencePosition: string }[];
  truncated: boolean;
}

export interface BookmarkView {
  bookmarkId: string;
  recordId: string;
  header: string;
  column: number | null;
  sequence: number | null;
  note: string;
  status: 'ok' | 'content-changed' | 'unresolved';
  resolved: boolean;
  createdRevision: string;
}

/**
 * The annotation of a case that was opened from a GenBank file, read from the case's own copy of that file (never from the file on
 * disk) and carried to the revision asked for through the committed sequence edits. Read-only: nothing here changes a case.
 */
export interface FeaturePart {
  /** Zero-based, half-open, in the sequence of the revision without gaps; null when this part cannot be placed in the revision. */
  start: number | null;
  end: number | null;
  /** The same part as the file wrote it (one-based, inclusive). */
  originalStart: number;
  originalEnd: number;
  strand: 1 | -1;
  startPartial: boolean;
  endPartial: boolean;
  betweenBases: boolean;
  remote: string | null;
  /** First and last alignment column of the part in the revision, when it can be placed. */
  columnStart: number | null;
  columnEnd: number | null;
}
export type FeatureStatus = 'unchanged' | 'moved' | 'edited' | 'unplaced' | 'unreadable';
/** file: as the file wrote it. changed: a feature of a file that was edited here. added: a feature made here. */
export type FeatureOrigin = 'file' | 'changed' | 'added';
export interface FeatureEntry {
  index: number;
  /** Names the feature for the editor: where it comes from and its number (see the domain's `parseFeatureRef`). */
  ref: string;
  origin: FeatureOrigin;
  key: string;
  /** The location exactly as the file wrote it. */
  location: string;
  /** One-based line of the feature in the original file; 0 for a feature made here. */
  line: number;
  operator: 'join' | 'order' | 'bond' | null;
  parts: FeaturePart[];
  /** unchanged: same place, nothing inside edited. moved: same symbols at a new place. edited: edge symbols kept, symbols inside changed.
   * unplaced: an edge symbol was removed, so no place is shown. unreadable: the location in the file could not be read. */
  status: FeatureStatus;
  /** Why a feature is unreadable. */
  reason: string | null;
  qualifiers: { name: string; value: string | null }[];
  qualifiersTruncated: boolean;
}
/** A feature of a file that a person deleted here. It is not drawn or exported; the file's version can be put back. */
export interface DeletedFeature {
  ref: string;
  key: string;
  /** The location as the file wrote it. */
  location: string;
  /** One-based line of the feature in the file. */
  line: number;
}
export interface FeatureRecord {
  /** Null for the annotation of the file the case was opened from; the id of an attached annotation file otherwise. */
  annotationId: string | null;
  /** File name of the annotation this record's features come from. */
  sourceName: string | null;
  recordId: string;
  header: string;
  locus: string;
  topology: 'linear' | 'circular' | null;
  features: FeatureEntry[];
  /** Features of the file deleted here, in file order. */
  deleted: DeletedFeature[];
}
/** What the feature form starts from: one feature as it is at a revision, or a new one. */
export interface FeatureDraft {
  recordId: string;
  /** Length of the record's sequence without gaps, at the revision. */
  recordLength: number;
  topology: 'linear' | 'circular' | null;
  /** Null for a new feature. */
  ref: string | null;
  origin: FeatureOrigin | 'new';
  key: string;
  /** GenBank location text at this revision, one-based and inclusive; null when it cannot be worked out and the person has to write one. */
  location: string | null;
  /** Why the location is null, or a caution about it. */
  locationNote: string | null;
  /** The location as the file wrote it, shown for comparison. */
  fileLocation: string | null;
  qualifiers: { name: string; value: string | null }[];
  status: FeatureStatus | null;
  sourceName: string | null;
  /** The file's version of this feature has been edited here, so it can be put back. */
  restorable: boolean;
  /** How the feature is called, for example `gene 12..60`. */
  label: string;
}
/** An annotation file attached to a case after it was made (GFF3). Its bytes are kept unchanged in the case. */
export interface AttachedAnnotation {
  annotationId: string;
  fileName: string;
  format: string;
  size: number;
  digest: string;
  attachedAt: string;
  featureCount: number;
  sequences: { seqid: string; recordId: string; header: string | null; checked: 'sequence' | 'length' | 'none'; by: 'name' | 'chosen' | 'only' }[];
  /** Why its features cannot be shown now (the stored copy is missing or damaged). */
  problem: string | null;
}
export interface FeatureList {
  /** Annotation files attached to the case, in the order they were attached. */
  attachments: AttachedAnnotation[];
  available: boolean;
  /** Why there is nothing to show (not a GenBank case, copy missing, disagreement with the case). */
  reason: string | null;
  revision: string;
  sourceFileName: string | null;
  records: FeatureRecord[];
  truncated: boolean;
  counts: { unchanged: number; moved: number; edited: number; unplaced: number; unreadable: number };
}

export interface ExportCheck {
  name: string;
  passed: boolean;
  detail: string;
}
export interface ExportResult {
  fileName: string;
  bytes: number;
  digest: string;
  revision: string;
  verified: boolean;
  sourceUnchanged: boolean;
  checks: ExportCheck[];
  /** What was written and what was left out, in plain words (flat-file exports). */
  notes?: string[];
}

export interface BackupResult { fileName: string; bytes: number; digest: string; verified: boolean }

export interface ProviderInfo {
  id: 'deterministic' | 'test-fixture';
  label: string;
  kind: 'deterministic-check' | 'test-fixture';
  available: boolean;
  note: string;
}

export interface ReviewItemView {
  reviewId: string;
  runId: string;
  provider: string;
  providerKind: string;
  providerVersion: string;
  recordId: string;
  header: string;
  alignment: Range | null;
  sequence: Range | null;
  baseRevision: string;
  stale: boolean;
  status: 'pending' | 'deferred' | 'accepted' | 'modified' | 'rejected' | 'resolved' | 'reversed';
  title: string;
  explanation: string;
  observation: string;
  limitations: string;
  action: 'flag' | 'abstain' | 'propose';
  proposal: OperationInput | null;
  conflictWith: string[];
  uncertainty: { score: number; meaning: string; calibration: string } | null;
  decision: { decision: string; reason: string | null; resultingRevision: string | null; differsFromProposal: boolean; finalOperation: OperationInput | null } | null;
}

export interface ReviewDecisionResult {
  item: ReviewItemView;
  commit: CommitResult | null;
}

export interface BackupInfo { caseId: string; alias: string; revisions: number }

export type ProgressEvent = { channel: 'job.progress'; jobId: string; label: string; done: number; total: number };
export type ChangedEvent = { channel: 'case.changed'; caseId: string; revision: string };
/** Files the program was started with (a command-line argument or a second start). Fetch them with files.takeLaunch. */
export type LaunchEvent = { channel: 'launch.files' };
export type PushEvent = ProgressEvent | ChangedEvent | LaunchEvent;

export interface SourceCheck {
  ok: boolean;
  expectedDigest: string;
  storedSnapshot: 'verified' | 'missing' | 'mismatch';
  originalFile: 'unchanged' | 'changed' | 'missing' | 'unknown';
  message: string;
  action?: string;
}

// ---- literal search, bulk edits, protection, copies and deletion marks ----

export type ScopeInput =
  | { kind: 'selection'; recordId: string; start: number; end: number }
  | { kind: 'record'; recordId: string }
  | { kind: 'records'; recordIds: string[] }
  | { kind: 'file' };

export interface MatchPage {
  revision: string;
  query: string;
  caseSensitive: boolean;
  /** Length of every match in columns. */
  length: number;
  /** Matches counting overlaps, and the leftmost non-overlapping matches an edit would act on. Both are exact. */
  rawTotal: number;
  effectiveTotal: number;
  records: { recordId: string; header: string; recordIndex: number; raw: number; effective: number }[];
  page: { recordId: string; recordIndex: number; start: number }[];
  offset: number;
  hasMore: boolean;
}

export interface BulkPreviewView {
  previewId: string;
  baseRevision: string;
  kind: 'bulkDelete' | 'bulkReplace' | 'removeAllGapColumns';
  /** The sentence the confirm button repeats, for example "Delete 18 matches in 3 records". */
  actionLabel: string;
  summary: string;
  canApply: boolean;
  /** Why nothing can be applied yet, when canApply is false. */
  blockedReason: string | null;
  warnings: string[];
  acknowledgments: { code: string; message: string; count: number }[];
  widthDelta: number;
  counts: {
    rawMatches: number; effectiveMatches: number; eligible: number; excluded: number; blocked: number; unchanged: number;
    applied: number; caution: number; affectedRecords: number; lengthDelta: number; symbolsRemoved: number; symbolsAdded: number;
    gapsToSymbols: number; symbolsToGaps: number;
  } | null;
  perRecord: { recordId: string; header: string; matches: number; applied: number; blocked: number; lengthDelta: number }[];
  blockedMatches: { recordId: string; start: number; end: number; reason: string }[];
  gapReport: {
    candidateColumns: number; gapCells: number; eligibleColumns: number; eligibleCells: number; mixedColumns: number;
    remainingGapCells: number; runs: Range[]; mixed: { column: number; gapRecords: number; symbolRecords: number }[];
  } | null;
  effectsTruncated: boolean;
}

export interface ProtectionView {
  protectionId: string;
  recordId: string;
  header: string;
  start: number;
  end: number;
  level: 'lock' | 'caution';
  /** `collapsed`: everything inside was deleted. `unresolved`: the text inside was replaced by text of another length. */
  status: 'ok' | 'collapsed' | 'unresolved';
  createdRevision: string;
}

export interface CopyPreview {
  records: number;
  gapCellsRemoved: number;
  runs: number;
  perRecord: { recordId: string; header: string; symbols: number; gapsRemoved: number; runs: number }[];
}

export interface CopyResult {
  caseId: string;
  alias: string;
  records: number;
  gapCellsRemoved: number;
  parentCaseId: string;
  parentRevision: string;
}

export interface DeletionMarkEvent {
  eventId: string;
  revision: string;
  revisionNumber: number;
  operation: string;
  removedText: string;
  removedSymbols: number;
  removedGaps: number;
  inherited: boolean;
  summary: string;
}
export interface DeletionMarkView {
  markId: string;
  recordId: string;
  /** The mark sits on the left edge of this column. */
  boundary: number;
  removedSymbols: number;
  removedGaps: number;
  events: DeletionMarkEvent[];
}
export interface MarkWindow {
  revision: string;
  total: number;
  marks: DeletionMarkView[];
  /** Per-record mark counts for the whole case, keyed by record id; used by the overview. */
  perRecord: Record<string, number>;
}
export interface MarkStep {
  revision: string;
  total: number;
  /** True when the search ran off the end and continued from the other end. */
  wrapped: boolean;
  /** One-based position among all marks in reading order, or null when none. */
  index: number | null;
  mark: DeletionMarkView | null;
}

/** A table the analysis panel can show and copy. Cells are text or numbers; null is shown as an em dash. */
export interface AnalysisTable { columns: string[]; rows: (string | number | null)[][]; truncated: boolean }

export interface AnalysisResult {
  task: string;
  caseId: string;
  revision: string;
  /** SHA-256 of the exact input rows (headers and text, in order). */
  inputDigest: string;
  algorithm: string;
  parameters: Record<string, string | number | boolean>;
  elapsedMs: number;
  /** What the numbers are and what they are not. */
  definition: string;
  warnings: string[];
  table: AnalysisTable | null;
  /** Monospace blocks (consensus, an alignment, a protein), each with a heading. */
  blocks: { title: string; text: string }[];
  /** A tree result: the tree itself, for drawing. A leaf has a name and no children; the root has no branch length. */
  tree?: TreeView;
  /** The run this result was kept as (`analysis.runs` lists it), when it was kept with the case. */
  runId?: string;
}

/** An analysis run kept with a case, with whether the rows it read are still as they were. */
export interface AnalysisRunView {
  id: string;
  task: string;
  algorithm: string;
  parameters: Record<string, string | number | boolean>;
  /** The revision the run read. */
  revision: string;
  /** SHA-256 of the exact input rows (headers and text, in order). */
  inputDigest: string;
  /** SHA-256 of the result without the case, the revision and the time it took. Two runs of one deterministic task on the same rows have the same one. */
  resultDigest: string;
  /** The program that did the work (the built-in code, or an outside program) and its version, and the version of Sequence Studio. */
  engine: string;
  engineVersion: string;
  programVersion: string;
  warnings: string[];
  elapsedMs: number;
  /** When it was run. */
  createdAt: string;
  /** Whether the result itself was kept (it is not when it was larger than the limit); `resultBytes` is its size. */
  resultKept: boolean;
  resultBytes: number;
  /** The run this one repeats, or null. */
  rerunOf: string | null;
  /** current: the rows it read are as they were. stale: they are not; the lists say how. */
  state: 'current' | 'stale';
  changedRecords: string[];
  removedRecords: string[];
  addedRecords: string[];
  /** True when the same records are read in another order than they were. */
  reordered: boolean;
}
export interface TreeView {
  name: string | null;
  length: number | null;
  children: TreeView[];
  /** Support of the split above an inner node: a bootstrap percentage when the program computed it, otherwise the number as written in the file. */
  support?: number | null;
  /** The record of the open case this leaf is, when the program could tell. */
  recordId?: string;
}

/** A Newick file read against the open case. */
export interface TreeImport {
  fileName: string;
  fileSha256: string;
  treesInFile: number;
  tree: TreeView;
  /** The tree written again as Newick text (names quoted where needed). */
  newick: string;
  leaves: number;
  /** Leaves that are not the name of any record of the case. */
  unmatched: string[];
  /** Records of the case that are not leaves of the tree. */
  missingRecords: string[];
  hasLengths: boolean;
  hasSupport: boolean;
  negativeLengths: number;
  polytomies: number;
  warnings: string[];
}

export interface EngineInfo {
  id: 'centre-star' | 'mafft';
  name: string;
  available: boolean;
  version: string | null;
  note: string;
}

/** Whether local BLAST+ can be used, and what is wrong when it cannot. Nothing is searched to find out. */
export interface BlastStatus {
  available: boolean;
  version: string | null;
  programs: ('blastn' | 'blastp' | 'blastx' | 'tblastn')[];
  problems: string[];
  minVersion: string;
}

/** A tree with a root put on it by the person's choice of outgroup, or at the midpoint, and what that choice assumes. */
export interface TreeRooting {
  tree: TreeView;
  /** The rooted tree as Newick text. */
  newick: string;
  outline: string;
  method: 'outgroup' | 'midpoint';
  /** What the rooting assumes, in words. */
  definition: string;
  outgroup: string[] | null;
  /** The longest path between two leaves and the two leaves, for the midpoint. */
  diameter: number | null;
  between: [string, string] | null;
  warnings: string[];
}

/** Two trees with the same leaves compared as unrooted trees (Robinson-Foulds). Splits are written as leaf names. */
export interface TreeComparisonView {
  leaves: string[];
  splitsA: number;
  splitsB: number;
  shared: string[][];
  onlyA: string[][];
  onlyB: string[][];
  rf: number;
  maxRf: number;
  normalised: number | null;
  definition: string;
}

/** Whether IQ-TREE can be used for a maximum-likelihood tree, and what is wrong when it cannot. Nothing is run to find out except `--version`. */
export interface MlStatus {
  available: boolean;
  program: 'IQ-TREE';
  version: string | null;
  problems: string[];
  minVersion: string;
  nucleotideModels: string[];
  proteinModels: string[];
}

export interface BlastQueryInfo { recordId: string; name: string; residues: number; gapsRemoved: number; uracilsRead: number }

/** One local alignment (HSP) of a query against a subject. Positions are 1-based and inclusive, in the residues of the query or subject WITHOUT gaps; a start after the end means the minus strand or a minus frame. */
export interface BlastHitRow {
  query: number;
  queryRecordId: string;
  queryName: string;
  subjectId: string;
  subjectName: string;
  subjectLength: number;
  hsp: number;
  identityPct: number;
  alignLength: number;
  mismatches: number;
  gapOpens: number;
  qStart: number;
  qEnd: number;
  sStart: number;
  sEnd: number;
  queryFrame: number;
  subjectFrame: number;
  evalue: number;
  bitScore: number;
  score: number;
  /** The alignment columns of the case that hold the query residues of this hit, zero-based and half-open, or null when they cannot be named. */
  columns: { start: number; end: number } | null;
  qseq: string;
  hseq: string;
  midline: string;
}

export interface BlastResult {
  /** Names this result for saving it as a table; results are kept for the current session only. */
  resultId: string;
  caseId: string;
  revision: string;
  program: string;
  blastVersion: string;
  database: { kind: 'records' | 'fasta' | 'database'; name: string; molecule: 'nucleotide' | 'protein'; sequences: number; letters: number; date: string | null; integrity: string; sha256: string | null };
  parameters: Record<string, unknown>;
  argv: string[];
  queryDigest: string;
  queries: BlastQueryInfo[];
  /** Queries that had no hit under these settings. */
  noHits: string[];
  hits: BlastHitRow[];
  hitsTotal: number;
  warnings: string[];
  elapsedMs: number;
  createdAt: string;
  /** Set when the result was read from a BLAST+ XML file (a search run elsewhere) and not searched here; null for a search made here. */
  imported: { fileName: string; sha256: string; bytes: number; queries: number; matched: number; skipped: string[] } | null;
}

/**
 * Where the query residues of a hit lie in a revision other than the one that was searched. The place is carried through the recorded
 * edits like a feature position: `unchanged` (same place, nothing inside touched), `moved` (the same residues, a different place),
 * `edited` (both end residues survive, but residues between them were replaced, inserted or removed, so the alignment BLAST+ found no
 * longer describes the text), `lost` (an end residue was removed or replaced by text of another length: no place can be named
 * without a guess), `record-removed` (the record is not in that revision).
 */
export type BlastHitPlace = 'unchanged' | 'moved' | 'edited' | 'lost' | 'record-removed';
export interface BlastHitLocation {
  place: BlastHitPlace;
  /** Zero-based, inclusive positions of the first and last residue of the hit in the residues (without gaps) of the record; null when no place can be named. */
  first: number | null;
  last: number | null;
  /** The alignment columns of the revision that hold the hit, zero-based and half-open; null when no place can be named. */
  columns: { start: number; end: number } | null;
}
export interface BlastLocated {
  resultId: string;
  /** The revision that was searched. */
  resultRevision: string;
  /** The revision the places are for. */
  revision: string;
  /** One entry for each hit of the result, in the same order. */
  places: BlastHitLocation[];
  counts: Record<BlastHitPlace, number>;
}

/** A hit opened as a new case: two aligned rows, the query segment and the subject segment, exactly as BLAST+ aligned them. */
export interface BlastHitCaseResult {
  caseId: string;
  alias: string;
  records: number;
  columns: number;
  program: string;
  hit: number;
  parentCaseId: string;
  /** The revision that was searched: the query segment is its text. */
  parentRevision: string;
  warnings: string[];
}

/**
 * A BLAST database this program built (never one it only found). `ok`: every file is there at the size it had when it was built.
 * `damaged`: a file is missing, has another size, or an unknown file is among them; it is not used. `incomplete`: its description is
 * missing or cannot be read (a build that was interrupted); it can be removed.
 */
export interface BlastDbView {
  id: string;
  name: string;
  molecule: 'nucleotide' | 'protein';
  sequences: number;
  letters: number;
  bytes: number;
  createdAt: string;
  /** The BLAST+ version that built it, and the one installed now (null when none). */
  builtWith: string;
  installed: string | null;
  sourceKind: 'records' | 'fasta' | null;
  /** A plain-language line: which records or file it was made from. */
  source: string;
  state: 'ok' | 'damaged' | 'incomplete';
  problem: string | null;
}
export interface BlastDbBuilt { db: BlastDbView; warnings: string[] }

export interface BlastSaveResult { fileName: string; bytes: number; sha256: string }
export type TreeSaveResult = BlastSaveResult;

export interface AlignResult {
  caseId: string;
  alias: string;
  records: number;
  columns: number;
  engine: string;
  engineVersion: string;
  elapsedMs: number;
  parentCaseId: string;
  parentRevision: string;
  inputDigest: string;
  warnings: string[];
}

/** A sequencing trace or read file opened read-only. Nothing here is written to any case; the file is never modified. */
export interface TraceChannel { base: string; tag: string; samples: number[] }
export interface TraceAbif {
  kind: 'abif';
  fileName: string;
  size: number;
  sha256: string;
  version: number;
  sampleName: string | null;
  bases: string;
  basesSource: 'PBAS2' | 'PBAS1';
  otherBases: { tag: 'PBAS1' | 'PBAS2'; text: string; differingPositions: number } | null;
  quality: number[] | null;
  qualitySource: 'PCON2' | 'PCON1' | null;
  peakPositions: number[] | null;
  channels: TraceChannel[];
  channelKind: 'analysed' | 'raw';
  sampleCount: number;
  warnings: string[];
  tags: string[];
}
export interface TraceFastqRead { id: string; description: string; sequence: string; quality: number[] }
export interface TraceFastq {
  kind: 'fastq';
  fileName: string;
  /** Bytes on disk (the compressed size for a .gz file); the SHA-256 is of those bytes. */
  size: number;
  sha256: string;
  /** The file is gzip-compressed; the reads are those of the expanded text. */
  compressed: boolean;
  /** Bytes of FASTQ text (equal to `size` for a plain file). */
  uncompressedSize: number;
  encoding: 'phred33' | 'phred64';
  reads: number;
  bases: number;
  minLength: number;
  maxLength: number;
  meanQuality: number;
  histogram: number[];
  minScore: number;
  maxScore: number;
  q20: number;
  q30: number;
  warnings: string[];
  /** The first reads, for display. `shown` of `reads` are included. */
  sample: TraceFastqRead[];
  shown: number;
  truncated: boolean;
}
/** An SCF chromatogram. Probabilities are the values the file stores for the called base; the four traces are in the fixed SCF order A, C, G, T. */
export interface TraceScf {
  kind: 'scf';
  fileName: string;
  size: number;
  sha256: string;
  version: string;
  sampleName: string | null;
  bases: string;
  quality: number[] | null;
  peakPositions: number[];
  channels: TraceChannel[];
  sampleCount: number;
  sampleSize: 1 | 2;
  comments: { key: string; value: string }[];
  clip: { left: number; right: number };
  warnings: string[];
}
export type TraceOpenResult = TraceAbif | TraceScf | TraceFastq;

/** Settings for trimming FASTQ reads (see `fastq-qc.ts` for the exact rules). */
export interface FastqTrimParams {
  cut5: number;
  cut3: number;
  window: { size: number; minMean: number } | null;
  minLength: number;
  maxN: number | null;
}
export interface FastqQcView {
  reads: number;
  bases: number;
  minLength: number;
  maxLength: number;
  meanLength: number;
  lengthHistogram: [number, number][];
  lengthStep: number;
  positionMeanQuality: number[];
  positionReads: number[];
  positionsShown: number;
  readMeanQualityHistogram: number[];
  gcPercent: number;
  gcBases: number;
  nCount: number;
  readsWithN: number;
  duplicateReads: number;
  distinctSequences: number;
  q20: number;
  q30: number;
}
export interface FastqTrimChange { index: number; id: string; lengthIn: number; start: number; end: number; kept: boolean; reason: 'short' | 'too-many-n' | 'mate' | null }
/** What trimming would do to a FASTQ file; nothing is written by asking. */
export interface FastqTrimReport {
  fileName: string;
  sha256: string;
  encoding: 'phred33' | 'phred64';
  params: FastqTrimParams;
  before: FastqQcView;
  after: FastqQcView;
  /**
   * `dropped` counts what this file's own settings drop. For one file of a pair, `readsKept` and `basesKept` are after the mate rule and
   * `droppedByMate` is how many reads this file's settings keep that were dropped only because their mate was dropped.
   */
  summary: { readsIn: number; readsKept: number; dropped: { short: number; 'too-many-n': number }; readsTrimmed: number; basesIn: number; basesKept: number; basesCut5: number; basesCut3: number; basesCutWindow: number; droppedByMate?: number };
  /** The first reads that were cut or dropped, in file order. `changesTotal` is how many there are in all. */
  changes: FastqTrimChange[];
  changesTotal: number;
  warnings: string[];
}
/** What trimming would do to two paired files, kept in step: a pair is kept only when both of its reads are. */
export interface PairTrimReport {
  encoding: 'phred33' | 'phred64';
  params: FastqTrimParams;
  /** How the files were matched: by "/1" and "/2" after the name, by "1:" and "2:" at the start of the description, or by equal names. */
  naming: 'slash' | 'casava' | 'same';
  pairs: number;
  pairsKept: number;
  /** Pairs lost because only read 1 was dropped, only read 2 was dropped, or both were. */
  lost: { first: number; second: number; both: number };
  first: FastqTrimReport;
  second: FastqTrimReport;
}
export interface PairSaveResult {
  pairs: number;
  files: { fileName: string; bytes: number; digest: string; reads: number }[];
  verified: boolean;
  sourceUnchanged: boolean;
  checks: ExportCheck[];
}
export type FastqEditOp =
  | { kind: 'substitute'; at: number; base: string }
  | { kind: 'insert'; at: number; bases: string }
  | { kind: 'delete'; at: number; count: number }
  | { kind: 'trim5'; count: number }
  | { kind: 'trim3'; count: number };
export interface FastqEditCell {
  base: string;
  /** The measured quality; null when the base was changed or added by an edit. */
  quality: number | null;
  /** Position in the original read (0-based); null for an inserted base. */
  source: number | null;
  change: 'none' | 'substituted' | 'inserted';
}
export interface FastqEditView {
  readIndex: number;
  id: string;
  description: string;
  originalLength: number;
  cells: FastqEditCell[];
  counts: { length: number; originalLength: number; substituted: number; inserted: number; removed: number; unknownQuality: number };
}
export interface FastqEditSaveResult {
  fileName: string;
  bytes: number;
  digest: string;
  reads: number;
  editedReads: number;
  substituted: number;
  inserted: number;
  removed: number;
  /** Bases written with the quality the person declared (not measured). */
  declaredBases: number;
  declaredQuality: number | null;
  reportFileName: string | null;
  verified: boolean;
  sourceUnchanged: boolean;
  checks: ExportCheck[];
}
export interface FastqSaveResult { fileName: string; bytes: number; digest: string; reads: number; verified: boolean; sourceUnchanged: boolean; checks: ExportCheck[] }

/** One sequence name of an annotation file to be attached, and the record of the case it would be tied to. */
export interface AnnotationSequencePreview {
  seqid: string;
  featureCount: number;
  /** The end of the file's ##sequence-region for this name, when it has one. */
  declaredLength: number | null;
  /** The file carries the sequence itself (a ##FASTA section). */
  hasSequence: boolean;
  recordId: string | null;
  by: 'name' | 'chosen' | 'only' | null;
  checked: 'sequence' | 'length' | 'none' | null;
  /** Why this name cannot be tied to the chosen record; the attachment cannot be made while it stands. */
  problem: string | null;
  /** Features of this name that end past the end of the chosen record (they will be shown as unreadable). */
  beyond: number;
}
export interface AnnotationPreview {
  previewId: string;
  fileName: string;
  size: number;
  digest: string;
  issues: ImportIssue[];
  sequences: AnnotationSequencePreview[];
  records: { id: string; header: string; length: number }[];
  /** The same file is already attached to this case. */
  alreadyAttached: boolean;
  canAttach: boolean;
}

/** The tabs of the last session, checked against the cases that exist now. */
export interface WorkspaceView {
  tabs: { caseId: string; alias: string }[];
  pinned: string[];
  active: string | null;
  panel: 'search' | 'history' | 'bookmarks' | 'features' | 'review' | null;
  /** Saved tabs that were left out, and why. */
  dropped: { caseId: string; reason: string }[];
}

/** One step of the guided workflow for one case. The facts are read from the case when asked; only a decision is stored. */
export interface PipelineStepView {
  step: number;
  id: 'import' | 'inspect' | 'review' | 'align' | 'analyse' | 'report' | 'resume';
  title: string;
  /** What the person does in this step, in one sentence. */
  purpose: string;
  /** done: a recorded outcome exists or it was marked done; open: nothing recorded; skipped: the person said so; changed: decided at an earlier revision; attention: a recorded fact needs a look. */
  state: 'done' | 'open' | 'skipped' | 'changed' | 'attention';
  /** Facts read from the case, in words. */
  facts: string[];
  /** What needs a look (missing evidence, stale runs, pending places). */
  warnings: string[];
  /** The command that does this step, by its id in the command list, or null when the step is only looked at. */
  command: string | null;
  /** The decision the person made, if any. `current` is false when the case has changed since. */
  decision: { state: 'done' | 'skipped'; revision: string; revisionNumber: number; note: string; at: string; current: boolean } | null;
  /** False for a step whose state is only what is recorded (step 1 and step 7). */
  canDecide: boolean;
}

/** The roles a person can give a case in a project. */
export type ProjectRole = 'input' | 'reference' | 'trace' | 'derived' | 'other';
export interface ProjectSummary { id: string; name: string; members: number; createdAt: string; updatedAt: string }
export interface ProjectMemberView {
  caseId: string;
  /** The name of the case, or null when the case is no longer in the list of cases. */
  alias: string | null;
  role: ProjectRole;
  /** 'not-found': the case is not in the list of cases any more; 'damaged' and 'source-missing' are the states of the Cases list. */
  status: 'ok' | 'source-missing' | 'damaged' | 'not-found';
  stateText: string;
  /** The other member this one is associated with, as the person said. Never inferred. */
  associatedWith: { caseId: string; alias: string | null } | null;
  /** What the case itself records about where it was made from (a fact of the case, apart from the associations above). */
  derivedFrom: { parentCaseId: string; parentAlias: string | null; parentRevision: string; kind: string; parentIsMember: boolean } | null;
  addedAt: string;
}
export interface ProjectDetail { id: string; name: string; members: ProjectMemberView[]; createdAt: string; updatedAt: string }
export interface CaseQueryView { text: string; projectId: string | null; state: 'any' | 'needs-recovery' | 'original-missing' | 'places-to-review'; pinned: boolean | null }
export interface FoundCase extends CaseListItem { projects: { id: string; name: string }[] }
export interface SavedFilterView { id: string; name: string; query: CaseQueryView; createdAt: string }

export interface PipelineView {
  caseId: string;
  revision: string;
  revisionNumber: number;
  steps: PipelineStepView[];
}
