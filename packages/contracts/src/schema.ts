import { z } from 'zod';

export const CONTRACT_VERSION = '1.0.0';

const id = z.string().min(1).max(80);
const uuidish = z.string().min(1).max(80).regex(/^[A-Za-z0-9._:-]+$/);
const int = z.number().int().min(0).max(2_000_000_000);
/** A name a person gives a project or a saved filter: one line of text, not empty after trimming. */
const shortName = z.string().trim().min(1).max(80).regex(/^[^\u0000-\u001f\u007f]+$/);
const projectRole = z.enum(['input', 'reference', 'trace', 'derived', 'other']);
export const caseQuery = z.object({
  text: z.string().max(200),
  projectId: uuidish.nullable(),
  state: z.enum(['any', 'needs-recovery', 'original-missing', 'places-to-review']),
  pinned: z.boolean().nullable(),
});
/** The name of a residue-group scheme or of one of its groups. */
const groupName = z.string().min(1).max(40).regex(/^[a-z][a-z0-9-]*$/);
const alphabet = z.enum(['dna', 'rna', 'protein', 'unknown']);

const featureData = z.object({
  key: z.string().min(1).max(200),
  location: z.string().min(1).max(20_000),
  qualifiers: z.array(z.object({ name: z.string().min(1).max(200), value: z.string().max(100_000).nullable() })).max(200),
});

export const operationSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('overwrite'),
    recordId: id,
    start: int,
    text: z.string().min(1).max(1_000_000),
    policy: z.enum(['symbols-only', 'allow-gaps']).optional(),
  }),
  z.object({
    kind: z.literal('overwriteBlock'),
    recordId: id,
    start: int,
    rows: z.array(z.string().min(1).max(1_000_000)).min(1).max(1000),
    policy: z.enum(['symbols-only', 'allow-gaps']).optional(),
  }),
  z.object({
    kind: z.literal('insertSymbols'),
    recordId: id,
    at: int,
    text: z.string().min(1).max(1_000_000),
    strategy: z.enum(['consume-gaps', 'add-columns']).optional(),
  }),
  z.object({
    kind: z.literal('insertBlock'),
    recordId: id,
    at: int,
    rows: z.array(z.string().min(1).max(1_000_000)).min(1).max(1000),
    strategy: z.enum(['consume-gaps', 'add-columns']).optional(),
  }),
  z.object({
    kind: z.literal('insertBlockGaps'),
    recordId: id,
    rowCount: z.number().int().min(1).max(1000),
    at: int,
    count: z.number().int().min(1).max(10_000),
    strategy: z.enum(['consume-gaps', 'widen']).optional(),
  }),
  z.object({
    kind: z.literal('removeBlockGaps'),
    recordId: id,
    rowCount: z.number().int().min(1).max(1000),
    start: int,
    end: int,
  }),
  z.object({
    kind: z.literal('deleteSymbols'),
    recordId: id,
    start: int,
    end: int,
    strategy: z.enum(['leave-gaps', 'remove-columns']).optional(),
  }),
  z.object({
    kind: z.literal('insertGaps'),
    recordId: id,
    at: int,
    count: z.number().int().min(1).max(10_000),
    strategy: z.enum(['consume-gaps', 'add-columns']).optional(),
  }),
  z.object({
    kind: z.literal('slide'),
    recordId: id,
    start: int,
    end: int,
    delta: z.number().int().min(-2_000_000).max(2_000_000),
  }),
  z.object({ kind: z.literal('removeGapColumns'), start: int, end: int }),
  z.object({ kind: z.literal('renameRecord'), recordId: id, header: z.string().max(4000) }),
  z.object({ kind: z.literal('renameRecords'), recordId: id, headers: z.array(z.string().max(4000)).min(1).max(1000) }),
  z.object({ kind: z.literal('moveRecord'), recordId: id, toIndex: int }),
  z.object({
    kind: z.literal('setFeature'),
    recordId: id,
    /** Which feature (see the domain's `parseFeatureRef`), or null for a new one. */
    ref: z.string().min(1).max(200).nullable(),
    /** The feature as it should be; 'removed' to delete one; null to take an edit back (the file's version returns). */
    feature: z.union([featureData, z.literal('removed')]).nullable(),
    /** Filled in by the application from the revision; anything sent here is replaced. */
    before: z.union([featureData, z.literal('removed')]).nullable().optional(),
    label: z.string().max(200).optional(),
  }),
  z.object({ kind: z.literal('sortRecords'), by: z.enum(['name', 'file', 'length', 'gaps', 'ambiguous', 'identity']), direction: z.enum(['asc', 'desc']), referenceId: id.optional() }),
  z.object({ kind: z.literal('removeRecords'), recordIds: z.array(id).min(1).max(200_000) }),
  /**
   * Cut low-quality ends (and optionally a low-quality stretch) off the reads of a case that holds measured quality, with the rules
   * and settings of the FASTQ trimming tool. The program works out which bases go when it previews; the person never sends positions.
   */
  z.object({
    kind: z.literal('qualityTrim'),
    cut5: z.number().int().min(0).max(93),
    cut3: z.number().int().min(0).max(93),
    window: z.object({ size: z.number().int().min(1).max(1000), minMean: z.number().min(0).max(93) }).nullable(),
  }),
  /** Remove the reads that fail a rule on their measured quality, their length or their count of N. A rule that is null is not used. */
  z.object({
    kind: z.literal('qualityRemove'),
    belowMean: z.number().min(0).max(93).nullable(),
    shorterThan: z.number().int().min(1).max(100_000_000).nullable(),
    moreN: z.number().int().min(0).max(100_000_000).nullable(),
  }),
]);
export type OperationInput = z.infer<typeof operationSchema>;

const viewState = z.object({
  recordId: id.nullable(),
  column: int.nullable(),
  /** Selection extent in columns when more than one cell is selected. */
  columnEnd: int.nullable().optional(),
  scrollRow: int,
  scrollColumn: int,
  zoom: z.number().min(0.5).max(4),
  pinnedRecordIds: z.array(id).max(50),
  /** Records the person hid from the grid. They stay in the case, in exports and in every operation; only the view skips them. */
  hiddenRecordIds: z.array(id).max(50_000).optional(),
  /** The residue-group scheme the grid is coloured by, and the groups of it that are highlighted. A name that no longer exists is ignored on load. */
  residueScheme: groupName.nullable().optional().catch(null),
  residueGroups: z.array(groupName).max(40).optional().catch(undefined),
  referenceId: id.nullable().optional(),
  dimMatching: z.boolean().optional(),
  showMarks: z.boolean().optional(),
  /** The feature track above the grid is shown. */
  showFeatures: z.boolean().optional(),
  /**
   * What typing did in this tab. Only Review (which refuses every edit) is kept; Navigate is the default and Quick edit, which writes at once,
   * is never brought back by a restart.
   */
  mode: z.enum(['navigation', 'review']).optional().catch(undefined),
  /** The find box of this tab: the question, not the answer. The hits belong to one revision, so they are searched again when the case opens. */
  search: z.object({
    target: z.enum(['exact', 'ungapped', 'names', 'motif']),
    query: z.string().max(10_000),
    replacement: z.string().max(10_000),
    caseSensitive: z.boolean(),
    scope: z.enum(['selection', 'record', 'records', 'file']),
    scopeSelection: z.object({ recordId: id, start: int, end: int }).nullable(),
    scopeRecords: z.array(id).max(1000),
    action: z.enum(['replace', 'delete']),
    bothStrands: z.boolean(),
    ambiguity: z.enum(['certain', 'possible']),
    current: int,
  }).nullable().optional().catch(null),
  filters: z.array(z.string().max(40)).max(10).optional(),
  /**
   * An unfinished edit. It is never a revision: it is kept beside the view so that a restart or a crash returns the
   * person to what they were typing. An invalid draft is dropped instead of failing the whole save.
   */
  draft: z.object({
    mode: z.enum(['overwrite', 'insert', 'delete', 'gaps', 'slide', 'rename', 'renameRecords', 'move', 'paste', 'insertBlock', 'gapBlock', 'closeBlock', 'clearBlock', 'fillBlock']),
    /** Where the unfinished edit applies. Stored with it so a restart cannot attach it to a different place. `rows` is how many records a block covers. */
    target: z.object({ recordId: id, col: int, colEnd: int, rows: z.number().int().min(1).max(1000).optional() }).optional(),
    text: z.string().max(100_000),
    strategy: z.enum(['consume-gaps', 'add-columns', 'widen', 'leave-gaps', 'remove-columns', '']),
    count: z.number().finite().min(-1_000_000).max(1_000_000),
    header: z.string().max(4000),
    delta: z.number().finite().min(-2_000_000).max(2_000_000),
  }).nullable().optional().catch(null),
});
export type ViewStateInput = z.infer<typeof viewState>;

const scope = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('selection'), recordId: id, start: int, end: int }),
  z.object({ kind: z.literal('record'), recordId: id }),
  z.object({ kind: z.literal('records'), recordIds: z.array(id).min(1).max(100_000) }),
  z.object({ kind: z.literal('file') }),
]);
const matchRef = z.object({ recordId: id, start: int });
const bulkAction = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('delete') }),
  z.object({ kind: z.literal('replace'), replacement: z.string().max(500) }),
]);
const literalQuery = z.string().max(500);

const fastqTrimParams = z.object({
  cut5: z.number().int().min(0).max(93),
  cut3: z.number().int().min(0).max(93),
  window: z.object({ size: z.number().int().min(1).max(1000), minMean: z.number().min(0).max(93) }).nullable(),
  minLength: z.number().int().min(1).max(10_000_000),
  maxN: z.number().int().min(0).max(10_000_000).nullable(),
});
const fastqEditOp = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('substitute'), at: z.number().int().min(0), base: z.string().length(1) }),
  z.object({ kind: z.literal('insert'), at: z.number().int().min(0), bases: z.string().min(1).max(10_000) }),
  z.object({ kind: z.literal('delete'), at: z.number().int().min(0), count: z.number().int().min(1) }),
  z.object({ kind: z.literal('trim5'), count: z.number().int().min(1) }),
  z.object({ kind: z.literal('trim3'), count: z.number().int().min(1) }),
]);
const caseRef = { caseId: uuidish };
const edit = { ...caseRef, baseRevision: uuidish };

/** Request schema per channel. The shell exposes exactly these names and nothing else. */
export const channels = {
  'app.info': z.object({}),
  'files.pickOpen': z.object({ multiple: z.boolean().optional(), kind: z.enum(['sequence', 'blast-database', 'fasta', 'newick', 'blast-xml']).optional() }),
  'files.takeLaunch': z.object({}),
  'files.pickSave': z.object({ suggestedName: z.string().max(200), kind: z.enum(['fasta', 'report', 'backup', 'case', 'clustal', 'phylip', 'stockholm', 'msf', 'nexus', 'genbank', 'embl', 'gff3', 'fastq', 'blast', 'newick', 'svg', 'png', 'html', 'csv']) }),
  'cases.list': z.object({}),
  'cases.open': z.object({ ...caseRef }),
  'cases.rename': z.object({ ...caseRef, alias: z.string().min(1).max(120) }),
  'cases.pin': z.object({ ...caseRef, pinned: z.boolean() }),
  'cases.verifySource': z.object({ ...caseRef }),
  'cases.locateSource': z.object({ ...caseRef, grantId: uuidish }),
  /** `jobId`, when given, names the job so that `job.cancel` can stop it and `job.progress` events can be matched to it. */
  'import.preview': z.object({ grantId: uuidish, jobId: uuidish.optional() }),
  'job.cancel': z.object({ jobId: uuidish }),
  'import.revalidate': z.object({ previewId: uuidish, aligned: z.boolean(), alphabet, alignment: z.number().int().min(1).max(1_000_000).optional() }),
  'import.commit': z.object({
    previewId: uuidish,
    aligned: z.boolean(),
    alphabet,
    alias: z.string().min(1).max(120).optional(),
    alignment: z.number().int().min(1).max(1_000_000).optional(),
  }),
  'sample.open': z.object({}),
  'import.batch': z.object({ grantIds: z.array(uuidish).min(1).max(200), commit: z.boolean(), assumeAlphabet: alphabet.optional(), jobId: uuidish.optional() }),
  'case.window': z.object({
    ...caseRef,
    revision: uuidish,
    rowStart: int,
    rowEnd: int,
    colStart: int,
    colEnd: int,
  }),
  'case.readout': z.object({ ...caseRef, revision: uuidish, recordId: id, column: int }),
  /** The measured quality of a record's bases in one revision (unknown where an edit made or changed the base), for a range of its own sequence. */
  'case.quality': z.object({ ...caseRef, revision: uuidish, recordId: id, start: int, end: int }),
  'case.locate': z.object({ ...caseRef, revision: uuidish, recordId: id, sequence: int }),
  'case.overview': z.object({ ...caseRef, revision: uuidish, bins: z.number().int().min(1).max(4000) }),
  'edit.preview': z.object({ ...edit, operation: operationSchema }),
  'edit.commit': z.object({ ...edit, requestId: uuidish, previewId: uuidish, reason: z.string().max(500).optional() }),
  'edit.undo': z.object({ ...edit }),
  'edit.redo': z.object({ ...edit }),
  'history.list': z.object({ ...caseRef }),
  'history.restore': z.object({ ...edit, requestId: uuidish, toRevision: uuidish }),
  'history.label': z.object({ ...caseRef, revision: uuidish, label: z.string().max(120).nullable() }),
  'history.compare': z.object({ ...caseRef, revision: uuidish, against: uuidish.optional() }),
  'view.save': z.object({ ...caseRef, view: viewState }),
  /** The tabs that are open, in order, which are pinned, which is active and which side panel is open (profile level, not part of any case). */
  'workspace.save': z.object({ tabs: z.array(id).max(60), pinned: z.array(id).max(60), active: id.nullable(), panel: z.enum(['search', 'history', 'bookmarks', 'features', 'review']).nullable() }),
  'workspace.load': z.object({}),
  /** Projects (G5): named sets of cases kept at profile level. Nothing in them is inferred, and none of them touches a case. */
  'projects.list': z.object({}),
  'projects.get': z.object({ projectId: uuidish }),
  'projects.create': z.object({ name: shortName }),
  'projects.rename': z.object({ projectId: uuidish, name: shortName }),
  'projects.delete': z.object({ projectId: uuidish }),
  'projects.addCase': z.object({ projectId: uuidish, caseId: uuidish, role: projectRole }),
  'projects.setMember': z.object({ projectId: uuidish, caseId: uuidish, role: projectRole, associatedWith: uuidish.nullable() }),
  'projects.removeCase': z.object({ projectId: uuidish, caseId: uuidish }),
  /** The Cases list narrowed by the text of a name, a project, a state and whether the case is pinned; run on the stored index. */
  'cases.find': z.object({ query: caseQuery }),
  'filters.list': z.object({}),
  'filters.save': z.object({ name: shortName, query: caseQuery }),
  'filters.delete': z.object({ filterId: uuidish }),
  /** Where the case stands in the guided workflow, from facts read from the case and the decisions a person made. */
  'pipeline.status': z.object({ ...caseRef }),
  'pipeline.set': z.object({ ...caseRef, step: z.number().int().min(1).max(7), state: z.enum(['done', 'skipped', 'open']), note: z.string().max(500).optional() }),
  'search.run': z.object({
    ...caseRef,
    revision: uuidish,
    query: z.string().min(1).max(500),
    scope: z.enum(['headers', 'symbols']),
    caseSensitive: z.boolean(),
  }),
  'case.step': z.object({ ...caseRef, revision: uuidish, recordId: id, from: int, direction: z.enum(['next', 'previous']), kind: z.enum(['gap', 'ambiguous']) }),
  'motif.find': z.object({
    ...caseRef,
    revision: uuidish,
    pattern: z.string().min(1).max(200),
    bothStrands: z.boolean(),
    ambiguity: z.enum(['certain', 'possible']),
  }),
  'match.find': z.object({
    ...caseRef, revision: uuidish, query: literalQuery, caseSensitive: z.boolean(), scope,
    offset: int.optional(), limit: z.number().int().min(1).max(2000).optional(),
  }),
  'bulk.preview': z.object({
    ...edit, query: literalQuery, caseSensitive: z.boolean(), scope, action: bulkAction,
    excluded: z.array(matchRef).max(500_000).optional(), only: z.array(matchRef).max(500_000).nullable().optional(),
    jobId: uuidish.optional(),
  }),
  'gaps.preview': z.object({ ...edit, scope }),
  'bulk.commit': z.object({
    ...edit, requestId: uuidish, previewId: uuidish, acknowledged: z.array(z.string().max(40)).max(20),
    reason: z.string().max(500).optional(),
    jobId: uuidish.optional(),
  }),
  'copy.preview': z.object({ ...caseRef, revision: uuidish, scope }),
  'copy.removeGaps': z.object({ ...caseRef, revision: uuidish, requestId: uuidish, scope, alias: z.string().min(1).max(120).optional() }),
  'protect.list': z.object({ ...caseRef, revision: uuidish }),
  'protect.add': z.object({ ...caseRef, revision: uuidish, recordId: id, start: int, end: int, level: z.enum(['lock', 'caution']) }),
  'protect.remove': z.object({ ...caseRef, protectionId: uuidish }),
  'marks.window': z.object({
    ...caseRef, revision: uuidish, rowStart: int.optional(), rowEnd: int.optional(), colStart: int.optional(), colEnd: int.optional(),
    limit: z.number().int().min(1).max(5000).optional(),
  }),
  'marks.step': z.object({
    ...caseRef, revision: uuidish, direction: z.enum(['next', 'previous']),
    from: z.object({ recordId: id, boundary: int }).nullable(),
  }),
  'reference.differences': z.object({ ...caseRef, revision: uuidish, referenceId: id }),
  'features.list': z.object({ ...caseRef, revision: uuidish }),
  /** What the feature form starts from: one feature as it is at the revision, or a new one at a range of columns. */
  'features.draft': z.object({ ...caseRef, revision: uuidish, recordId: id, ref: z.string().min(1).max(200).nullable(), colStart: int.optional(), colEnd: int.optional() }),
  'annotation.preview': z.object({ ...caseRef, grantId: uuidish }),
  'annotation.check': z.object({ ...caseRef, previewId: uuidish, choices: z.record(z.string().min(1).max(400), id.nullable()).refine((o) => Object.keys(o).length <= 5000) }),
  'annotation.attach': z.object({ ...caseRef, previewId: uuidish, choices: z.record(z.string().min(1).max(400), id.nullable()).refine((o) => Object.keys(o).length <= 5000) }),
  'annotation.remove': z.object({ ...caseRef, annotationId: uuidish }),
  'bookmarks.list': z.object({ ...caseRef }),
  'bookmarks.add': z.object({ ...caseRef, revision: uuidish, recordId: id, column: int, note: z.string().max(1000) }),
  'bookmarks.update': z.object({ ...caseRef, bookmarkId: uuidish, note: z.string().max(1000), resolved: z.boolean().optional() }),
  'bookmarks.relocate': z.object({ ...caseRef, revision: uuidish, bookmarkId: uuidish, recordId: id, column: int }),
  'bookmarks.delete': z.object({ ...caseRef, bookmarkId: uuidish }),
  'analysis.runs': z.object({ ...caseRef }),
  'analysis.runResult': z.object({ ...caseRef, runId: uuidish }),
  'analysis.rerun': z.object({ ...caseRef, runId: uuidish, jobId: uuidish.optional() }),
  'analysis.run': z.object({
    ...caseRef,
    revision: uuidish,
    jobId: uuidish.optional(),
    request: z.discriminatedUnion('task', [
      z.object({ task: z.literal('composition'), recordIds: z.array(id).max(5000).optional() }),
      z.object({ task: z.literal('identity'), recordIds: z.array(id).max(300).optional(), denominator: z.enum(['compared', 'shorter', 'alignment']), caseSensitive: z.boolean().optional() }),
      z.object({
        task: z.literal('tree'), recordIds: z.array(id).max(300).optional(), method: z.enum(['nj', 'upgma']),
        /** The distance: `p` (default), `jc` and `k2p` for nucleotides, `poisson`, `jtt` and `wag` for protein. */
        model: z.enum(['p', 'jc', 'k2p', 'poisson', 'jtt', 'wag']).optional(),
        /** What to do with a column that has a gap or an ambiguity code in some row: leave it out for that pair (default) or for every pair. */
        deletion: z.enum(['pairwise', 'complete']).optional(),
        /** Bootstrap: columns are drawn with replacement `replicates` times from the generator seeded with `seed`. */
        bootstrap: z.object({ replicates: z.number().int().min(10).max(1000), seed: z.number().int().min(0).max(2_147_483_647) }).optional(),
      }),
      z.object({ task: z.literal('columns'), recordIds: z.array(id).max(5000).optional(), threshold: z.number().min(0.3).max(1).optional(), gapShare: z.number().min(0).max(1).optional() }),
      z.object({ task: z.literal('translate'), recordId: id, code: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(11)]), frame: z.union([z.literal(1), z.literal(2), z.literal(3)]), strand: z.enum(['+', '-']) }),
      z.object({ task: z.literal('codons'), recordId: id, code: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(11)]), frame: z.union([z.literal(1), z.literal(2), z.literal(3)]) }),
      z.object({ task: z.literal('orfs'), recordId: id, code: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(11)]), minAminoAcids: z.number().int().min(1).max(10000), strands: z.array(z.enum(['+', '-'])).min(1).max(2), allowOpenEnd: z.boolean() }),
      z.object({ task: z.literal('pairwise'), aRecordId: id, bRecordId: id, mode: z.enum(['global', 'local']), match: z.number().int().min(0).max(100), mismatch: z.number().int().min(-100).max(0), gapOpen: z.number().int().min(0).max(100), gapExtend: z.number().int().min(0).max(100), matrix: z.enum(['BLOSUM62', 'BLOSUM45', 'BLOSUM80', 'PAM250']).optional() }),
    ]),
  }),
  'analysis.engines': z.object({}),
  /** Per-record values a row filter can use, for one stored revision. Read-only. */
  'analysis.measures': z.object({ ...caseRef, revision: uuidish, referenceId: id.optional() }),
  /** The residue-group schemes for an alphabet (constants of the program, no case needed). */
  'groups.schemes': z.object({ alphabet }),
  /** Counts per group over a stored revision. Read-only. */
  'groups.composition': z.object({ ...caseRef, revision: uuidish, schemeId: groupName, recordId: id.optional() }),
  /** The next or previous stretch of the chosen groups along one row. Navigation only. */
  'groups.step': z.object({ ...caseRef, revision: uuidish, recordId: id, from: int, direction: z.enum(['next', 'previous']), schemeId: groupName, groupIds: z.array(groupName).min(1).max(40) }),
  'trace.open': z.object({ grantId: uuidish, encoding: z.enum(['phred33', 'phred64']).optional() }),
  /** What trimming would do to a FASTQ file (read-only). */
  'trace.fastqTrim': z.object({ grantId: uuidish, encoding: z.enum(['phred33', 'phred64']).optional(), params: fastqTrimParams }),
  /** Write the trimmed reads to a new FASTQ file. The file that was read is never written. */
  'trace.fastqSave': z.object({ grantId: uuidish, saveGrantId: uuidish, encoding: z.enum(['phred33', 'phred64']).optional(), params: fastqTrimParams, overwrite: z.boolean().optional() }),
  /** What trimming would do to two paired FASTQ files, kept in step (read-only). The two files are refused unless they hold the same pairs in the same order. */
  'trace.pairTrim': z.object({ grantId: uuidish, mateGrantId: uuidish, encoding: z.enum(['phred33', 'phred64']).optional(), params: fastqTrimParams }),
  /** Write the trimmed pairs to two new FASTQ files (never over a file that exists, never over the files that were read). */
  'trace.pairSave': z.object({ grantId: uuidish, mateGrantId: uuidish, saveGrantId: uuidish, mateSaveGrantId: uuidish, encoding: z.enum(['phred33', 'phred64']).optional(), params: fastqTrimParams }),
  /** Offer the trimmed reads as a new case: returns the import preview of the reads (nothing is stored until it is confirmed). */
  'trace.fastqCase': z.object({ grantId: uuidish, encoding: z.enum(['phred33', 'phred64']).optional(), params: fastqTrimParams }),
  /**
   * Offer the base calls of a trace file (AB1 or SCF) as a new case: returns the import preview (nothing is stored until it is
   * confirmed). The case keeps the quality the file holds and an exact copy of the trace so that it can be drawn under the text.
   */
  'trace.baseCallCase': z.object({ grantId: uuidish }),
  /** The four traces of the trace file kept with a case, read back from the kept copy and checked against its digest. Read-only. */
  'trace.caseSamples': z.object({ ...caseRef }),
  /** The base calls of one record of a trace case at a revision, each with the peak it sits on and what became of it, and the list of changes. Read-only. */
  'trace.caseCalls': z.object({ ...caseRef, revision: z.string().min(1).max(80).regex(/^[A-Za-z0-9._:-]+$/), recordId: id }),
  /** One read of a FASTQ file with a list of edits applied: each base with its measured quality or none, and what the edits did. Read-only. */
  'trace.fastqEditView': z.object({ grantId: uuidish, encoding: z.enum(['phred33', 'phred64']).optional(), readIndex: z.number().int().min(0), ops: z.array(fastqEditOp).max(20_000) }),
  /** Write the whole file with the edits applied to a new FASTQ file, and optionally a tab-separated report of every edit. The file that was read is never written. */
  'trace.fastqEditSave': z.object({
    grantId: uuidish, saveGrantId: uuidish, reportGrantId: uuidish.optional(), encoding: z.enum(['phred33', 'phred64']).optional(),
    edits: z.array(z.object({ readIndex: z.number().int().min(0), ops: z.array(fastqEditOp).min(1).max(20_000) })).max(200_000),
    /** A quality the person declares for bases that have no measured one. Without it a file with such bases is not written. */
    declaredQuality: z.number().int().min(0).max(93).optional(),
    overwrite: z.boolean().optional(),
  }),
  'analysis.blastStatus': z.object({}),
  'analysis.blast': z.object({
    ...caseRef,
    revision: uuidish,
    jobId: uuidish.optional(),
    recordIds: z.array(id).min(1).max(2000),
    subject: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('records'), recordIds: z.array(id).min(1).max(5000) }),
      z.object({ kind: z.literal('fasta'), grantId: uuidish }),
      z.object({ kind: z.literal('database'), grantId: uuidish }),
      z.object({ kind: z.literal('built'), dbId: z.string().regex(/^db-[0-9a-f]{12}$/) }),
    ]),
    params: z.object({
      program: z.enum(['blastn', 'blastp', 'blastx', 'tblastn']),
      task: z.enum(['megablast', 'blastn', 'dc-megablast', 'blastn-short']).optional(),
      evalue: z.number().positive().max(1_000_000),
      maxTargets: z.number().int().min(1).max(5000),
      wordSize: z.number().int().min(2).max(64).optional(),
      filter: z.boolean(),
      strand: z.enum(['both', 'plus', 'minus']).optional(),
      geneticCode: z.number().int().optional(),
    }),
  }),
  /** Reads a Newick file the person chose (a file grant) and says which of its leaves are records of the case. Nothing is written. */
  'analysis.treeImport': z.object({ ...caseRef, grantId: uuidish }),
  /** Whether IQ-TREE is installed, its version, and the models that can be chosen. */
  'analysis.mlStatus': z.object({}),
  /**
   * A maximum-likelihood tree made by the installed IQ-TREE from the rows of an alignment (3 to 300 records). The result is an
   * ordinary analysis result (tree, Newick, definition) that names the program, its version, the model and the log-likelihood.
   */
  'analysis.mlTree': z.object({
    ...caseRef, revision: uuidish, jobId: uuidish.optional(), recordIds: z.array(id).max(300).optional(),
    model: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('auto') }),
      z.object({ kind: z.literal('fixed'), name: z.string().min(1).max(12), gamma: z.boolean(), invariant: z.boolean() }),
    ]),
    /** Ultrafast bootstrap (UFBoot2), 1,000 to 10,000 replicates. */
    bootstrap: z.object({ replicates: z.number().int().min(1000).max(10_000) }).optional(),
    seed: z.number().int().min(0).max(2_147_483_647),
  }),
  /** Writes Newick text as a file. The text is read again as a tree, and the file is read back, before it is reported saved. */
  /**
   * Puts a root on a tree the program showed (its Newick text). `leafRecords` says which record each leaf is, so that the rooted tree can
   * be drawn with the same links; ids that are not in the case are left unlinked. Nothing is written to the case.
   */
  'analysis.treeRoot': z.object({
    ...caseRef, newick: z.string().min(1).max(5_000_000), leafRecords: z.record(z.string().min(1).max(500), id).optional(),
    mode: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('outgroup'), leaves: z.array(z.string().min(1).max(500)).min(1).max(5000) }),
      z.object({ kind: z.literal('midpoint') }),
    ]),
  }),
  /** Robinson-Foulds comparison of two trees (Newick text) that have the same leaves. */
  'analysis.treeCompare': z.object({ a: z.string().min(1).max(5_000_000), b: z.string().min(1).max(5_000_000) }),
  /**
   * Writes the drawing of a tree as an SVG text or a PNG (base64) to a file the person chose. The program checks that the SVG is a
   * well-formed drawing and that the PNG is a valid picture of the stated size before writing, and reads the file back after.
   */
  'analysis.treeImage': z.object({
    saveGrantId: uuidish, overwrite: z.boolean().optional(),
    image: z.discriminatedUnion('format', [
      z.object({ format: z.literal('svg'), svg: z.string().min(1).max(20_000_000) }),
      z.object({ format: z.literal('png'), pngBase64: z.string().min(1).max(40_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/), width: z.number().int().min(1).max(16_384), height: z.number().int().min(1).max(16_384) }),
    ]),
  }),
  'analysis.treeSave': z.object({ newick: z.string().min(1).max(5_000_000), saveGrantId: uuidish, overwrite: z.boolean().optional() }),
  'analysis.blastSave': z.object({ resultId: uuidish, saveGrantId: uuidish, overwrite: z.boolean().optional() }),
  /** Read the XML (`-outfmt 5`) of a BLAST+ search run elsewhere and tie its queries to records of the case by name and length. Nothing is written to the case. */
  'analysis.blastImport': z.object({ ...caseRef, revision: uuidish, jobId: uuidish.optional(), grantId: uuidish }),
  /** The BLAST databases this program built, each with a size check of its files. Nothing is run except the clean-up of an interrupted build. */
  'analysis.blastDbList': z.object({}),
  /** Build a BLAST database from records of a case or from a FASTA file with makeblastdb (a stoppable job). The name must not be in use. */
  'analysis.blastDbBuild': z.object({
    jobId: uuidish.optional(),
    requestId: uuidish,
    name: z.string().min(1).max(80),
    source: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('records'), ...caseRef, revision: uuidish, recordIds: z.array(id).min(1).max(200_000) }),
      z.object({ kind: z.literal('fasta'), grantId: uuidish }),
    ]),
  }),
  /** Remove one database this program built (and nothing else), then list what is left. */
  'analysis.blastDbRemove': z.object({ dbId: z.string().regex(/^db-[0-9a-f]{12}$/) }),
  /** Open one hit of a kept result as a NEW case of two aligned rows (query segment, subject segment) with its provenance. The searched case is not changed. */
  'analysis.blastHitCase': z.object({ resultId: uuidish, hit: z.number().int().min(0).max(1_000_000), requestId: uuidish, alias: z.string().min(1).max(120).optional() }),
  /** Where the hits of a kept result lie in another revision of the case (the head when none is named). Nothing is written. */
  'analysis.blastLocate': z.object({ resultId: uuidish, revision: uuidish.optional() }),
  'analysis.align': z.object({
    ...caseRef,
    revision: uuidish,
    requestId: uuidish,
    jobId: uuidish.optional(),
    recordIds: z.array(id).min(2).max(2000).optional(),
    engine: z.enum(['centre-star', 'mafft']),
    alias: z.string().min(1).max(120).optional(),
  }),
  'export.run': z.object({
    ...caseRef,
    requestId: uuidish,
    revision: uuidish.optional(),
    grantId: uuidish,
    kind: z.enum(['aligned-fasta', 'original-copy', 'change-report', 'clustal', 'phylip', 'stockholm', 'msf', 'nexus', 'genbank', 'embl', 'gff3', 'fastq']),
    /** FASTQ only: the quality (0 to 93) to write for bases whose quality is unknown after edits. It is a declaration, written into the notes, never a measurement. */
    declaredQuality: z.number().int().min(0).max(93).optional(),
    nameMode: z.enum(['whole', 'first-word']).optional(),
    includeSymbols: z.boolean().optional(),
    /** GFF3 only: write the sequences (a ##FASTA section) after the annotation. Default: yes. */
    withSequences: z.boolean().optional(),
    includeHeaders: z.boolean().optional(),
    overwrite: z.boolean().optional(),
    jobId: uuidish.optional(),
  }),
  /**
   * A report of the head of the case: HTML (every table and the methods) or one table as CSV. Records are called R001, R002 … unless
   * `includeNames` is set; the text of the rows is in it only if `includeSequences` is set; the time of writing only if `includeTime` is
   * set. The same case, options and revision give the same bytes. The file is never written over an existing one.
   */
  'report.write': z.object({
    ...caseRef, requestId: uuidish, grantId: uuidish,
    format: z.enum(['html', 'records-csv', 'identity-csv', 'runs-csv']),
    includeNames: z.boolean().optional(), includeSequences: z.boolean().optional(), includeTime: z.boolean().optional(),
  }),
  'backup.create': z.object({ ...caseRef, grantId: uuidish }),
  'backup.restore': z.object({ grantId: uuidish }),
  'review.providers': z.object({}),
  'review.run': z.object({
    ...caseRef,
    revision: uuidish,
    provider: z.enum(['deterministic', 'test-fixture']),
    checks: z.array(z.enum(['ambiguous-symbols', 'duplicate-labels', 'label-whitespace', 'unresolved-anchors'])).max(10),
  }),
  'review.list': z.object({ ...caseRef }),
  'review.preview': z.object({ ...caseRef, reviewId: uuidish, baseRevision: uuidish, modified: operationSchema.optional() }),
  'review.decide': z.object({
    ...caseRef,
    requestId: uuidish,
    reviewId: uuidish,
    baseRevision: uuidish,
    decision: z.enum(['accept', 'modify', 'reject', 'defer', 'resolve']),
    modified: operationSchema.optional(),
    reason: z.string().max(500).optional(),
  }),
} as const;

export type ChannelName = keyof typeof channels;
export type Request<C extends ChannelName> = z.infer<(typeof channels)[C]>;
export const CHANNEL_NAMES = Object.keys(channels) as ChannelName[];

export function isChannel(name: unknown): name is ChannelName {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(channels, name);
}
