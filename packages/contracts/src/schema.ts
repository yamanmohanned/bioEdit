import { z } from 'zod';

export const CONTRACT_VERSION = '1.0.0';

const id = z.string().min(1).max(80);
const uuidish = z.string().min(1).max(80).regex(/^[A-Za-z0-9._:-]+$/);
const int = z.number().int().min(0).max(2_000_000_000);
const alphabet = z.enum(['dna', 'rna', 'protein', 'unknown']);

export const operationSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('overwrite'),
    recordId: id,
    start: int,
    text: z.string().min(1).max(1_000_000),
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
  z.object({ kind: z.literal('moveRecord'), recordId: id, toIndex: int }),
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
  referenceId: id.nullable().optional(),
  dimMatching: z.boolean().optional(),
  filters: z.array(z.string().max(40)).max(10).optional(),
  /**
   * An unfinished edit. It is never a revision: it is kept beside the view so that a restart or a crash returns the
   * person to what they were typing. An invalid draft is dropped instead of failing the whole save.
   */
  draft: z.object({
    mode: z.enum(['overwrite', 'insert', 'delete', 'gaps', 'slide', 'rename']),
    text: z.string().max(100_000),
    strategy: z.enum(['consume-gaps', 'add-columns', 'leave-gaps', 'remove-columns', '']),
    count: z.number().finite().min(-1_000_000).max(1_000_000),
    header: z.string().max(4000),
    delta: z.number().finite().min(-2_000_000).max(2_000_000),
  }).nullable().optional().catch(null),
});
export type ViewStateInput = z.infer<typeof viewState>;

const caseRef = { caseId: uuidish };
const edit = { ...caseRef, baseRevision: uuidish };

/** Request schema per channel. The shell exposes exactly these names and nothing else. */
export const channels = {
  'app.info': z.object({}),
  'files.pickOpen': z.object({ multiple: z.boolean().optional() }),
  'files.takeLaunch': z.object({}),
  'files.pickSave': z.object({ suggestedName: z.string().max(200), kind: z.enum(['fasta', 'report', 'backup', 'case']) }),
  'cases.list': z.object({}),
  'cases.open': z.object({ ...caseRef }),
  'cases.rename': z.object({ ...caseRef, alias: z.string().min(1).max(120) }),
  'cases.pin': z.object({ ...caseRef, pinned: z.boolean() }),
  'cases.verifySource': z.object({ ...caseRef }),
  'cases.locateSource': z.object({ ...caseRef, grantId: uuidish }),
  'import.preview': z.object({ grantId: uuidish }),
  'import.revalidate': z.object({ previewId: uuidish, aligned: z.boolean(), alphabet }),
  'import.commit': z.object({
    previewId: uuidish,
    aligned: z.boolean(),
    alphabet,
    alias: z.string().min(1).max(120).optional(),
  }),
  'import.batch': z.object({ grantIds: z.array(uuidish).min(1).max(200), commit: z.boolean(), assumeAlphabet: alphabet.optional() }),
  'case.window': z.object({
    ...caseRef,
    revision: uuidish,
    rowStart: int,
    rowEnd: int,
    colStart: int,
    colEnd: int,
  }),
  'case.readout': z.object({ ...caseRef, revision: uuidish, recordId: id, column: int }),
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
  'search.run': z.object({
    ...caseRef,
    revision: uuidish,
    query: z.string().min(1).max(500),
    scope: z.enum(['headers', 'symbols']),
    caseSensitive: z.boolean(),
  }),
  'reference.differences': z.object({ ...caseRef, revision: uuidish, referenceId: id }),
  'bookmarks.list': z.object({ ...caseRef }),
  'bookmarks.add': z.object({ ...caseRef, revision: uuidish, recordId: id, column: int, note: z.string().max(1000) }),
  'bookmarks.update': z.object({ ...caseRef, bookmarkId: uuidish, note: z.string().max(1000), resolved: z.boolean().optional() }),
  'bookmarks.relocate': z.object({ ...caseRef, revision: uuidish, bookmarkId: uuidish, recordId: id, column: int }),
  'bookmarks.delete': z.object({ ...caseRef, bookmarkId: uuidish }),
  'export.run': z.object({
    ...caseRef,
    requestId: uuidish,
    revision: uuidish.optional(),
    grantId: uuidish,
    kind: z.enum(['aligned-fasta', 'original-copy', 'change-report']),
    includeSymbols: z.boolean().optional(),
    includeHeaders: z.boolean().optional(),
    overwrite: z.boolean().optional(),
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
