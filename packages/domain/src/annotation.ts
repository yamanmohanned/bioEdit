import { DomainError } from './errors.js';
import type { RevisionNode } from './history.js';
import { parseLocation } from './location.js';
import type { Plan } from './ops.js';
import { getRecord, ungap, type CaseState } from './state.js';

/**
 * Edits to the annotation of a case. The annotation itself is never rewritten: the file a case was opened from, and any GFF3 file
 * attached to it, stay exactly as they were. A person's change to one feature is a revision of its own, a patch of kind
 * `annotation`, that says what the feature is from then on: new data, or removed. Undo and Redo move over it like any other revision,
 * and the annotation of any revision is the original annotation with the patches on the way to that revision applied in order.
 *
 * The location in the data is written in the coordinates of the ungapped sequence of the revision that holds the patch; the features
 * view carries it forward through the sequence edits that follow, by the same rule it uses for features read from a file.
 */

/** GenBank feature keys: at most 15 letters, digits and `_ - ' *` (what the flat-file writers can write). */
export const FEATURE_KEY = /^[A-Za-z0-9_'*-]{1,15}$/;
export const FEATURE_QUALIFIER_NAME = /^[A-Za-z0-9_-]{1,40}$/;
export const MAX_FEATURE_QUALIFIERS = 200;
export const MAX_QUALIFIER_VALUE = 100_000;
export const MAX_LOCATION_TEXT = 20_000;
export const MAX_LOCATION_PARTS = 2_000;

export interface FeatureQualifier {
  readonly name: string;
  /** Null for a flag qualifier (written `/name` with no value). */
  readonly value: string | null;
}
/** One feature as a person left it. `location` is GenBank location text, one-based and inclusive, of the ungapped sequence. */
export interface FeatureData {
  readonly key: string;
  readonly location: string;
  readonly qualifiers: readonly FeatureQualifier[];
}
/**
 * What a feature is, as far as the person's edits go. `null` means no edit: for a feature of a file, the file's version stands; for
 * a feature made here, it does not exist. `'removed'` hides a feature of a file.
 */
export type FeatureOverride = FeatureData | 'removed' | null;

export interface AnnotationPatch {
  readonly t: 'annotation';
  readonly recordId: string;
  /** Which feature: see `parseFeatureRef`. */
  readonly ref: string;
  readonly before: FeatureOverride;
  readonly after: FeatureOverride;
}

export type FeatureRef =
  | { readonly kind: 'own'; readonly recordId: string; readonly index: number }
  | { readonly kind: 'att'; readonly annotationId: string; readonly recordId: string; readonly index: number }
  | { readonly kind: 'new'; readonly id: string };

const REF = /^(?:own:([A-Za-z0-9._-]{1,80}):(\d{1,7})|att:([A-Za-z0-9._-]{1,80}):([A-Za-z0-9._-]{1,80}):(\d{1,7})|new:([A-Za-z0-9._-]{1,80}))$/;

/**
 * A feature is named by where it comes from: `own:<record>:<n>` is the n-th feature (zero-based, as the file lists them) of the
 * file the case was opened from, `att:<annotation>:<record>:<n>` the n-th of an attached file, and `new:<id>` one made here.
 */
export function parseFeatureRef(ref: string): FeatureRef | null {
  const m = REF.exec(ref);
  if (!m) return null;
  if (m[1] !== undefined) return { kind: 'own', recordId: m[1], index: Number(m[2]) };
  if (m[3] !== undefined) return { kind: 'att', annotationId: m[3], recordId: m[4] as string, index: Number(m[5]) };
  return { kind: 'new', id: m[6] as string };
}
export const ownRef = (recordId: string, index: number): string => `own:${recordId}:${index}`;
export const attachedRef = (annotationId: string, recordId: string, index: number): string => `att:${annotationId}:${recordId}:${index}`;
export const newRef = (id: string): string => `new:${id}`;

const invalid = (message: string, details?: Record<string, unknown>): DomainError => new DomainError('INVALID_FEATURE', message, details);

/** The text of a location without white space, as stored. */
export const normalLocation = (text: string): string => text.replace(/\s+/g, '');

/** Check one feature against the sequence it is on and return it as it will be stored. Throws `INVALID_FEATURE` with the reason. */
export function checkFeatureData(data: FeatureData, length: number): FeatureData {
  if (!FEATURE_KEY.test(data.key)) throw invalid(`The feature key “${data.key.slice(0, 20)}” cannot be written: use at most 15 letters, digits and _ - ' * (for example gene, CDS, misc_feature).`);
  if (data.qualifiers.length > MAX_FEATURE_QUALIFIERS) throw invalid(`A feature can have at most ${MAX_FEATURE_QUALIFIERS} qualifiers.`);
  for (const q of data.qualifiers) {
    if (!FEATURE_QUALIFIER_NAME.test(q.name)) throw invalid(`The qualifier name “${q.name.slice(0, 40)}” cannot be written: use letters, digits, _ and - only (at most 40).`, { qualifier: q.name });
    if (q.value !== null) {
      if (q.value.length > MAX_QUALIFIER_VALUE) throw invalid(`The value of /${q.name} is longer than ${MAX_QUALIFIER_VALUE.toLocaleString('en-US')} characters.`, { qualifier: q.name });
      if (/[\u0000-\u001f\u007f]/.test(q.value)) throw invalid(`The value of /${q.name} holds a line break or another control character. Write it as one line of text.`, { qualifier: q.name });
    }
  }
  const location = normalLocation(data.location);
  if (location.length > MAX_LOCATION_TEXT) throw invalid(`The location is longer than ${MAX_LOCATION_TEXT.toLocaleString('en-US')} characters.`);
  if (length < 1) throw invalid('This record has no sequence to put a feature on.');
  const parsed = parseLocation(location, length, null);
  if (!parsed.ok) {
    const across = /start of a range is after its end/.test(parsed.reason);
    throw invalid(`The location “${location.slice(0, 60)}${location.length > 60 ? '…' : ''}” cannot be used: ${parsed.reason}.${across ? ' A feature across the origin of a circular sequence is written join(start..length,1..end).' : ''} Positions run from 1 to ${length}.`);
  }
  if (parsed.parts.length > MAX_LOCATION_PARTS) throw invalid(`A location can have at most ${MAX_LOCATION_PARTS.toLocaleString('en-US')} parts.`);
  return { key: data.key, location, qualifiers: data.qualifiers.map((q) => ({ name: q.name, value: q.value })) };
}

export function featureDataEqual(a: FeatureData, b: FeatureData): boolean {
  if (a.key !== b.key || normalLocation(a.location) !== normalLocation(b.location) || a.qualifiers.length !== b.qualifiers.length) return false;
  return a.qualifiers.every((q, i) => q.name === (b.qualifiers[i] as FeatureQualifier).name && q.value === (b.qualifiers[i] as FeatureQualifier).value);
}
export function overrideEqual(a: FeatureOverride, b: FeatureOverride): boolean {
  if (a === null || b === null || a === 'removed' || b === 'removed') return a === b;
  return featureDataEqual(a, b);
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const nameOf = (header: string, id: string): string => clip(header.trim().split(/\s+/)[0] || id, 40);

export interface SetFeatureOp {
  readonly recordId: string;
  readonly ref: string;
  /** What the feature becomes: new data; `'removed'` to take a feature of a file out; `null` to drop the edit (the file's version returns, or a feature made here goes). */
  readonly feature: FeatureData | 'removed' | null;
  /** What the feature was, as far as edits go, when this change was made (the application reads it from the revision). */
  readonly before: FeatureOverride;
  /** What the person sees the feature called now, such as `gene 12..60`; used for the summary of a removal. */
  readonly label: string;
}

export function planSetFeature(state: CaseState, op: SetFeatureOp): Plan {
  const rec = getRecord(state, op.recordId);
  const ref = parseFeatureRef(op.ref);
  if (!ref) throw invalid('That feature cannot be found: its reference is not valid.', { ref: op.ref });
  if (ref.kind !== 'new' && ref.recordId !== rec.id) throw invalid('That feature belongs to another record.', { ref: op.ref });
  const length = ungap(rec.row).length;
  // A feature made here has nothing to hide: taking it out is dropping it.
  const wanted: FeatureOverride = ref.kind === 'new' && op.feature === 'removed' ? null : op.feature;
  const after: FeatureOverride = wanted !== null && wanted !== 'removed' ? checkFeatureData(wanted, length) : wanted;
  const before = op.before;
  if (overrideEqual(before, after)) throw new DomainError('NOOP', after === null ? 'There is no edit of this feature to take back.' : 'The feature is unchanged.');
  if (ref.kind === 'new' && after === null && before === null) throw new DomainError('NOOP', 'There is no such feature.');

  const name = nameOf(rec.header, rec.id);
  const warnings: string[] = [];
  let summary: string;
  if (after !== null && after !== 'removed') {
    const what = `${after.key} ${clip(after.location, 40)}`;
    const isNew = ref.kind === 'new' && before === null;
    summary = `${isNew ? 'Add' : 'Change'} feature ${what} ${isNew ? 'to' : 'of'} ${name}`;
    const hadTranslation = after.qualifiers.some((q) => q.name === 'translation');
    if (hadTranslation && (before === null || before === 'removed' || before.location !== after.location)) {
      warnings.push('This feature has a /translation. It is kept as written and is not recomputed from the sequence or the location.');
    }
    if (ref.kind === 'new') warnings.push('A feature added here is kept in this case and written to GenBank, EMBL and GFF3 files exported from it; no original file changes.');
  } else if (after === 'removed') {
    summary = `Delete feature ${clip(op.label, 60)} of ${name}`;
    warnings.push('The feature is taken out of this case\'s annotation and of files exported from it. The original file is not changed, and Undo brings it back.');
  } else {
    summary = ref.kind === 'new'
      ? `Delete feature ${clip(before !== null && before !== 'removed' ? `${before.key} ${before.location}` : op.label, 60)} of ${name}`
      : `Restore the file's version of ${clip(op.label, 60)} of ${name}`;
  }
  const patch: AnnotationPatch = { t: 'annotation', recordId: rec.id, ref: op.ref, before, after };
  return { kind: 'setFeature', summary, patches: [patch], seqEdits: [], effects: [], warnings, widthDelta: 0 };
}

/** One edit in force at a revision: the latest patch for a feature on the way from the root to it. */
export interface AnnotationEdit {
  readonly ref: string;
  readonly recordId: string;
  readonly value: FeatureData | 'removed';
  /** Index in the chain of the revision that holds it; the nodes after it are the sequence edits the location is carried through. */
  readonly at: number;
}

/**
 * The annotation edits in force at the last revision of `chain` (root first). An undone edit is not on the chain, so it is not in
 * force; redoing returns it. Edits on an abandoned branch are never on it. The order is the order features were first edited.
 */
export function annotationEdits(chain: readonly RevisionNode[]): Map<string, AnnotationEdit> {
  const out = new Map<string, AnnotationEdit>();
  chain.forEach((node, at) => {
    for (const p of node.patches) {
      if (p.t !== 'annotation') continue;
      if (p.after === null) out.delete(p.ref);
      else out.set(p.ref, { ref: p.ref, recordId: p.recordId, value: p.after, at });
    }
  });
  return out;
}
