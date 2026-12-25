/**
 * Editing the annotation through the editor store, against the real application core: the form starts from the selected columns,
 * what saving would do is looked up first, one confirmation writes one revision that Undo takes back, and the commands that act on
 * "the feature at the selection" never guess when there is no feature or more than one.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FeatureEntry, FeatureList } from '@seqstudio/contracts';
import {
  actOnFeatureAtSelection, closeFeatureForm, commitFeature, doRedo, doUndo, featureAtSelection, loadFeatureDraft, openCase, openFeatureForm, previewFeature, removeFeature, select, store, type Session,
} from '../src/store';
import { USER_FEATURES } from '../src/feature-track';
import { Env } from './env';

let env: Env;
beforeEach(async () => { env = await Env.start(); });
afterEach(async () => { await env.close(); });

const S120 = 'ACGTTGCAAC'.repeat(12);
const wrap = (seq: string) => {
  const s = seq.toLowerCase();
  const lines: string[] = [];
  for (let i = 0; i < s.length; i += 60) lines.push(`${String(i + 1).padStart(9)} ${s.slice(i, i + 60).match(/.{1,10}/g)!.join(' ')}`);
  return lines.join('\n');
};
const GB = `LOCUS       ANNOT                    120 bp    DNA     linear   SYN 01-JAN-2000
DEFINITION  Annotation editing fixture.
ACCESSION   E00001
VERSION     E00001.1
FEATURES             Location/Qualifiers
     source          1..120
                     /organism="synthetic construct"
     gene            5..20
                     /gene="aaa"
     CDS             join(25..30,35..40)
                     /gene="aaa"
                     /product="a product"
     misc_feature    complement(60..70)
                     /note="reverse"
ORIGIN
${wrap(S120)}
//
`;
const GENE = 'own:r1:1';
const REV = 'own:r1:3';

const session = (id: string): Session => store.state.sessions[id] as Session;
async function open(): Promise<{ caseId: string; record: string }> {
  const caseId = await env.importCase('annot.gb', GB);
  await openCase(caseId);
  return { caseId, record: session(caseId).summary.records[0]!.id };
}
const features = async (caseId: string): Promise<FeatureList> => env.ok<FeatureList>('features.list', { caseId, revision: session(caseId).summary.revision });
const find = (list: FeatureList, ref: string): FeatureEntry | undefined => list.records.flatMap((r) => r.features).find((f) => f.ref === ref);
const NEW = { key: 'primer_bind', location: '30..45', qualifiers: [{ name: 'note', value: 'forward primer' }, { name: 'pseudo', value: null }] };

describe('the feature form', () => {
  it('starts from the selected columns, or from nothing when nothing is selected', async () => {
    const { caseId, record } = await open();
    openFeatureForm(caseId);
    expect(store.state.featureEdit).toEqual({ caseId, recordId: record, ref: null });
    closeFeatureForm();
    expect(store.state.featureEdit).toBeNull();

    select(caseId, record, 59);
    select(caseId, record, 69, true);
    openFeatureForm(caseId);
    expect(store.state.featureEdit).toEqual({ caseId, recordId: record, ref: null, col: 59, colEnd: 69 });
    const r = await loadFeatureDraft(store.state.featureEdit!);
    expect(r.ok && r.draft).toMatchObject({ ref: null, origin: 'new', key: 'misc_feature', location: '60..70', locationNote: null, recordLength: 120, restorable: false });
  });

  it('opens an existing feature with its key, its location for this revision and every qualifier', async () => {
    const { caseId, record } = await open();
    openFeatureForm(caseId, GENE, record);
    expect(store.state.featureEdit).toEqual({ caseId, recordId: record, ref: GENE });
    const r = await loadFeatureDraft(store.state.featureEdit!);
    expect(r.ok && r.draft).toMatchObject({ ref: GENE, origin: 'file', key: 'gene', location: '5..20', fileLocation: '5..20', qualifiers: [{ name: 'gene', value: 'aaa' }], restorable: false });
    closeFeatureForm();
    // a feature that is not there is refused in words, not as a crash
    const gone = await loadFeatureDraft({ caseId, recordId: record, ref: 'own:r1:99' });
    expect(gone).toMatchObject({ ok: false });
    expect(!gone.ok && gone.message).toMatch(/not in this revision/);
  });
});

describe('saving a feature', () => {
  it('looks the effect up first, writes one revision on confirmation, tells the lists to read again, and Undo and Redo move it', async () => {
    const { caseId, record } = await open();
    const tick = store.state.annotationTick;
    const check = await previewFeature(caseId, record, null, NEW);
    expect(check.ok && check.preview.summary).toBe('Add feature primer_bind 30..45 to E00001.1');
    expect((await features(caseId)).records.flatMap((r) => r.features)).toHaveLength(4); // looking is not writing
    expect(session(caseId).summary.revisionNumber).toBe(0);
    expect(check.ok && (await commitFeature(caseId, check.preview))).toBe(true);
    expect(session(caseId).summary.revisionNumber).toBe(1);
    expect(store.state.annotationTick).toBe(tick + 1);
    expect(store.state.toasts.at(-1)?.message).toMatch(/Add feature primer_bind 30\.\.45 to E00001\.1\. Undo takes it back\./);
    let list = await features(caseId);
    const made = list.records.find((r) => r.annotationId === USER_FEATURES)!;
    expect(made.features).toHaveLength(1);
    expect(made.features[0]).toMatchObject({ key: 'primer_bind', origin: 'added', status: 'unchanged', location: '30..45', qualifiers: [{ name: 'note', value: 'forward primer' }, { name: 'pseudo', value: null }] });
    expect(made.features[0]!.parts[0]).toMatchObject({ columnStart: 29, columnEnd: 44 });
    await doUndo(caseId);
    list = await features(caseId);
    expect(list.records.some((r) => r.annotationId === USER_FEATURES)).toBe(false);
    await doRedo(caseId);
    expect((await features(caseId)).records.some((r) => r.annotationId === USER_FEATURES)).toBe(true);
  });

  it('takes the white space round a key and a location as typing, not as part of them', async () => {
    const { caseId, record } = await open();
    const check = await previewFeature(caseId, record, null, { key: ' primer_bind ', location: ' 30..45 ', qualifiers: [] });
    expect(check.ok && check.preview.summary).toBe('Add feature primer_bind 30..45 to E00001.1');
  });

  it('names what is wrong with a location in words and writes nothing', async () => {
    const { caseId, record } = await open();
    const bad = await previewFeature(caseId, record, null, { ...NEW, location: '100..300' });
    expect(bad).toMatchObject({ ok: false, code: 'INVALID_FEATURE' });
    expect(!bad.ok && bad.message).toMatch(/120/);
    const key = await previewFeature(caseId, record, null, { ...NEW, key: 'not a key' });
    expect(key).toMatchObject({ ok: false, code: 'INVALID_FEATURE' });
    expect(session(caseId).summary.revisionNumber).toBe(0);
  });

  it('changes a feature of the file, keeps the file version for the earlier revision, and puts it back in one step', async () => {
    const { caseId, record } = await open();
    const check = await previewFeature(caseId, record, GENE, { key: 'gene', location: '5..24', qualifiers: [{ name: 'gene', value: 'bbb' }] });
    expect(check.ok && (await commitFeature(caseId, check.preview))).toBe(true);
    let e = find(await features(caseId), GENE)!;
    expect(e).toMatchObject({ origin: 'changed', location: '5..24', qualifiers: [{ name: 'gene', value: 'bbb' }] });
    const d = await loadFeatureDraft({ caseId, recordId: record, ref: GENE });
    expect(d.ok && d.draft).toMatchObject({ origin: 'changed', restorable: true, fileLocation: null });
    // nothing changed: the application layer refuses it, so the form never has a button that does nothing
    const same = await previewFeature(caseId, record, GENE, { key: 'gene', location: '5..24', qualifiers: [{ name: 'gene', value: 'bbb' }] });
    expect(same).toMatchObject({ ok: false, code: 'NOOP' });
    expect(await removeFeature(caseId, record, GENE, 'restore')).toBe(true);
    e = find(await features(caseId), GENE)!;
    expect(e).toMatchObject({ origin: 'file', location: '5..20', qualifiers: [{ name: 'gene', value: 'aaa' }] });
    await doUndo(caseId);
    expect(find(await features(caseId), GENE)).toMatchObject({ origin: 'changed', location: '5..24' });
  });

  it('deletes a feature of the file, lists it as deleted with a way back, and Undo brings it back too', async () => {
    const { caseId, record } = await open();
    expect(await removeFeature(caseId, record, GENE, 'delete')).toBe(true);
    expect(store.state.toasts.at(-1)?.message).toMatch(/Delete feature gene 5\.\.20 of E00001\.1\. Undo \(Ctrl\+Z\) brings it back\./);
    let list = await features(caseId);
    expect(find(list, GENE)).toBeUndefined();
    expect(list.records.find((r) => r.annotationId === null)!.deleted).toEqual([{ ref: GENE, key: 'gene', location: '5..20', line: expect.any(Number) }]);
    expect(await removeFeature(caseId, record, GENE, 'restore')).toBe(true);
    list = await features(caseId);
    expect(find(list, GENE)).toMatchObject({ origin: 'file', location: '5..20' });
    expect(list.records.find((r) => r.annotationId === null)!.deleted).toEqual([]);
    // a second delete of the same feature in a row is refused in words
    expect(await removeFeature(caseId, record, GENE, 'delete')).toBe(true);
    expect(await removeFeature(caseId, record, GENE, 'delete')).toBe(false);
    expect(store.state.toasts.at(-1)?.kind).toBe('error');
  });
});

describe('the feature at the selection', () => {
  it('finds exactly one, says when there is none, and says when there are several', async () => {
    const { caseId, record } = await open();
    select(caseId, record, 9);
    expect(await featureAtSelection(caseId)).toMatchObject({ recordId: record, ref: GENE, key: 'gene', origin: 'file' });
    select(caseId, record, 100);
    expect(await featureAtSelection(caseId)).toBe('none');
    const check = await previewFeature(caseId, record, null, { key: 'misc_feature', location: '8..12', qualifiers: [] });
    expect(check.ok && (await commitFeature(caseId, check.preview))).toBe(true);
    select(caseId, record, 9);
    expect(await featureAtSelection(caseId)).toBe('several');
  });

  it('opens the form without closing the side panel, deletes, or points to the panel — and does nothing without a selection', async () => {
    const { caseId, record } = await open();
    store.set({ panel: 'features' });
    await actOnFeatureAtSelection(caseId, 'edit');
    expect(store.state.featureEdit).toBeNull();
    expect(store.state.toasts.at(-1)?.message).toMatch(/Select a place inside the feature first/);

    select(caseId, record, 100);
    await actOnFeatureAtSelection(caseId, 'edit');
    expect(store.state.featureEdit).toBeNull();
    expect(store.state.toasts.at(-1)?.message).toMatch(/No feature covers the selected place/);

    select(caseId, record, 9);
    await actOnFeatureAtSelection(caseId, 'edit');
    expect(store.state.featureEdit).toEqual({ caseId, recordId: record, ref: GENE });
    expect(store.state.panel).toBe('features'); // the dialog opens over the panel and leaves it where it was
    closeFeatureForm();
    expect(store.state.panel).toBe('features');

    await actOnFeatureAtSelection(caseId, 'delete');
    expect(find(await features(caseId), GENE)).toBeUndefined();

    // the reverse-strand feature is found by its columns, not by the strand
    select(caseId, record, 64);
    expect(await featureAtSelection(caseId)).toMatchObject({ ref: REV });

    const check = await previewFeature(caseId, record, null, { key: 'misc_feature', location: '62..66', qualifiers: [] });
    expect(check.ok && (await commitFeature(caseId, check.preview))).toBe(true);
    await actOnFeatureAtSelection(caseId, 'edit');
    expect(store.state.panel).toBe('features');
    expect(store.state.toasts.at(-1)?.message).toMatch(/More than one feature covers the selected place/);
  });
});
