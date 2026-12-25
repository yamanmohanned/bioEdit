/**
 * Annotation editing through the application layer. A change to one feature is a revision of its own: previewed, written once,
 * kept over a restart, taken back by Undo and put back by Redo, carried through the sequence edits that follow, and never written
 * into the original file. The files written from an edited annotation are read back by Biopython (GenBank, EMBL) and BCBio-GFF and
 * a second GFF3 reader (GFF3); without them the comparisons with them are skipped and the rest still runs.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { AnnotationPreview, CaseSummary, CommitResult, ExportResult, FeatureDraft, FeatureEntry, FeatureList, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const here = dirname(fileURLToPath(import.meta.url));
const oracle = join(here, '..', '..', 'adapters', 'test', 'oracle');
const hasBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;

interface BioFeature { type: string; parts: [number, number, number | null, string, string, string | null][] | null; op: string | null; qualifiers: Record<string, string[]>; extracted: string | null }
interface BioRecord { id: string; seq: string | null; features: BioFeature[] }
function bio(path: string, fmt: 'genbank' | 'embl'): BioRecord[] {
  const r = spawnSync('python3', ['-I', join(oracle, 'flat_dump.py'), path, fmt], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout) as BioRecord[];
}
interface DumpFeature { seqid: string; type: string; strand: string; parts: [number, number, string][]; attrs: Record<string, string[]>; extracted: string | null }
interface Dump { features: DumpFeature[] }
function gff(path: string): Dump {
  const r = spawnSync('python3', ['-I', join(oracle, 'gff3_dump.py'), path], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout) as Dump;
}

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
                     /translation="MKV"
     misc_feature    complement(60..70)
                     /note="reverse"
ORIGIN
${wrap(S120)}
//
`;
// feature numbers in the file, as the references name them
const SOURCE = 'own:r1:0';
const GENE = 'own:r1:1';
const CDS = 'own:r1:2';
const REV = 'own:r1:3';

let n = 0;
const preview = (harness: Harness, caseId: string, revision: string, operation: Record<string, unknown>) =>
  harness.ok<PreviewResult>('edit.preview', { caseId, baseRevision: revision, operation });
async function commit(harness: Harness, caseId: string, revision: string, operation: Record<string, unknown>): Promise<{ done: CommitResult; preview: PreviewResult }> {
  const p = await preview(harness, caseId, revision, operation);
  const done = await harness.ok<CommitResult>('edit.commit', { caseId, baseRevision: revision, requestId: `ae-${++n}`, previewId: p.previewId });
  return { done, preview: p };
}
const head = (harness: Harness, caseId: string) => harness.ok<CaseSummary>('cases.open', { caseId });
const list = (harness: Harness, caseId: string, revision: string) => harness.ok<FeatureList>('features.list', { caseId, revision });
const all = (l: FeatureList): FeatureEntry[] => l.records.flatMap((r) => r.features);
const byRef = (l: FeatureList, ref: string): FeatureEntry | undefined => all(l).find((f) => f.ref === ref);
const made = (l: FeatureList): FeatureEntry[] => l.records.filter((r) => r.annotationId === 'user').flatMap((r) => r.features);
const failed = (r: ExportResult) => r.checks.filter((c) => !c.passed).map((c) => `${c.name}: ${c.detail}`);
const geneData = { key: 'gene', location: '10..20', qualifiers: [{ name: 'gene', value: 'abc' }, { name: 'note', value: 'made here' }] };

describe('adding a feature', () => {
  it('starts from the selected columns, is previewed without writing, is one revision, and Undo, Redo and a restart move it whole', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'ann.gb', GB);
    const rec = summary.records[0]!.id;
    const draft = await h.ok<FeatureDraft>('features.draft', { caseId, revision: summary.revision, recordId: rec, ref: null, colStart: 9, colEnd: 19 });
    expect(draft).toMatchObject({ ref: null, origin: 'new', key: 'misc_feature', location: '10..20', recordLength: 120, topology: 'linear', locationNote: null });
    const one = await h.ok<FeatureDraft>('features.draft', { caseId, revision: summary.revision, recordId: rec, ref: null, colStart: 49, colEnd: 49 });
    expect(one.location).toBe('50');

    const p = await preview(h, caseId, summary.revision, { kind: 'setFeature', recordId: rec, ref: null, feature: geneData });
    expect(p).toMatchObject({ kind: 'setFeature', widthDelta: 0, effects: [] });
    expect(p.summary).toMatch(/^Add feature gene 10\.\.20 to E00001.1$/);
    expect(p.warnings.join(' ')).toMatch(/no original file changes/);
    expect(all(await list(h, caseId, summary.revision))).toHaveLength(4); // a preview writes nothing
    expect((await head(h, caseId)).revisionNumber).toBe(0);

    const done = await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: `ae-${++n}`, previewId: p.previewId });
    expect(done).toMatchObject({ revisionNumber: 1, canUndo: true, canRedo: false, changedRecords: [], dirty: { all: false, records: [] } });
    const rev1 = (await head(h, caseId)).revision;
    const l1 = await list(h, caseId, rev1);
    expect(made(l1)).toHaveLength(1);
    expect(made(l1)[0]).toMatchObject({ key: 'gene', origin: 'added', status: 'unchanged', line: 0, location: '10..20', qualifiers: geneData.qualifiers, parts: [{ start: 9, end: 20, columnStart: 9, columnEnd: 19, strand: 1 }] });
    expect(made(l1)[0]!.ref).toMatch(/^new:/);
    expect(l1.records.find((r) => r.annotationId === 'user')).toMatchObject({ sourceName: 'Added in Sequence Studio', recordId: rec, topology: 'linear' });
    // the revision it was made against still has no such feature
    expect(made(await list(h, caseId, summary.revision))).toHaveLength(0);

    await h.restart();
    const again = await head(h, caseId);
    expect(made(await list(h, caseId, again.revision))).toHaveLength(1);
    await h.ok('edit.undo', { caseId, baseRevision: again.revision });
    const back = await head(h, caseId);
    expect(back.revisionNumber).toBe(0);
    expect(made(await list(h, caseId, back.revision))).toHaveLength(0);
    await h.ok('edit.redo', { caseId, baseRevision: back.revision });
    const redone = await head(h, caseId);
    expect(made(await list(h, caseId, redone.revision))).toHaveLength(1);
    expect(made(await list(h, caseId, redone.revision))[0]!.ref).toBe(made(l1)[0]!.ref);
  });

  it('works on a case with no annotation at all, and says what the draft cannot know', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'plain.fasta', '>one\nAC--GTACGT\n>two\nACGTACGTAC\n');
    const [one] = summary.records.map((r) => r.id) as [string];
    expect((await list(h, caseId, summary.revision))).toMatchObject({ available: false });
    expect((await list(h, caseId, summary.revision)).reason).toMatch(/add a feature/);
    // columns 2-3 are gaps in row one: no sequence position to take
    const gaps = await h.ok<FeatureDraft>('features.draft', { caseId, revision: summary.revision, recordId: one, ref: null, colStart: 2, colEnd: 3 });
    expect(gaps.location).toBeNull();
    expect(gaps.locationNote).toMatch(/only gaps/);
    // columns 1-4 hold residues 2..3 (a, c, then two gaps, then g): the sequence positions skip the gaps
    const span = await h.ok<FeatureDraft>('features.draft', { caseId, revision: summary.revision, recordId: one, ref: null, colStart: 1, colEnd: 4 });
    expect(span.location).toBe('2..3');
    const { done } = await commit(h, caseId, summary.revision, { kind: 'setFeature', recordId: one, ref: null, feature: { key: 'misc_feature', location: '2..3', qualifiers: [] } });
    expect(done.revisionNumber).toBe(1);
    const l = await list(h, caseId, (await head(h, caseId)).revision);
    expect(l.available).toBe(true);
    expect(made(l)[0]).toMatchObject({ location: '2..3', parts: [{ start: 1, end: 3, columnStart: 1, columnEnd: 4 }] });
  });
});

describe('changing and deleting a feature of the file', () => {
  it('changes key, location and qualifiers as one revision; the file version is still what the earlier revision shows', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'ann.gb', GB);
    const rec = summary.records[0]!.id;
    const draft = await h.ok<FeatureDraft>('features.draft', { caseId, revision: summary.revision, recordId: rec, ref: CDS });
    expect(draft).toMatchObject({ ref: CDS, origin: 'file', key: 'CDS', location: 'join(25..30,35..40)', fileLocation: 'join(25..30,35..40)', restorable: false, status: 'unchanged', sourceName: 'ann.gb' });
    expect(draft.qualifiers).toEqual([{ name: 'gene', value: 'aaa' }, { name: 'product', value: 'a product' }, { name: 'translation', value: 'MKV' }]);

    const next = { key: 'CDS', location: 'join(25..30,35..43)', qualifiers: [{ name: 'gene', value: 'bbb' }, { name: 'product', value: 'a longer product' }, { name: 'pseudo', value: null }] };
    const { done, preview: p } = await commit(h, caseId, summary.revision, { kind: 'setFeature', recordId: rec, ref: CDS, feature: next });
    expect(p.summary).toBe('Change feature CDS join(25..30,35..43) of E00001.1');
    expect(p.warnings.join(' ')).not.toMatch(/translation/); // the new data holds none, so there is nothing to warn about
    expect(done.revisionNumber).toBe(1);
    const rev = (await head(h, caseId)).revision;
    const now = byRef(await list(h, caseId, rev), CDS)!;
    expect(now).toMatchObject({ origin: 'changed', key: 'CDS', location: 'join(25..30,35..43)', line: 0, operator: 'join' });
    expect(now.qualifiers).toEqual(next.qualifiers);
    expect(now.parts.map((q) => [q.start, q.end])).toEqual([[24, 30], [34, 43]]);
    expect(byRef(await list(h, caseId, summary.revision), CDS)).toMatchObject({ origin: 'file', location: 'join(25..30,35..40)', line: 10 });
    const back = await h.ok<FeatureDraft>('features.draft', { caseId, revision: rev, recordId: rec, ref: CDS });
    expect(back).toMatchObject({ origin: 'changed', location: 'join(25..30,35..43)', restorable: true, fileLocation: null });
    // the others are untouched
    expect(byRef(await list(h, caseId, rev), GENE)).toMatchObject({ origin: 'file', location: '5..20' });
  });

  it('deletes a feature, and putting the file version back is one more revision', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'ann.gb', GB);
    const rec = summary.records[0]!.id;
    const del = await commit(h, caseId, summary.revision, { kind: 'setFeature', recordId: rec, ref: REV, feature: 'removed' });
    expect(del.preview.summary).toBe('Delete feature misc_feature complement(60..70) of E00001.1');
    expect(del.preview.warnings.join(' ')).toMatch(/original file is not changed/);
    const r1 = (await head(h, caseId)).revision;
    const l1 = await list(h, caseId, r1);
    expect(byRef(l1, REV)).toBeUndefined();
    expect(all(l1).map((f) => f.ref)).toEqual([SOURCE, GENE, CDS]);
    // the exports index features by their place in the file, so the others keep their numbers
    expect(l1.counts.unchanged).toBe(3);

    await h.restart();
    await h.ok('edit.undo', { caseId, baseRevision: (await head(h, caseId)).revision });
    expect(byRef(await list(h, caseId, (await head(h, caseId)).revision), REV)).toMatchObject({ origin: 'file' });
    await h.ok('edit.redo', { caseId, baseRevision: (await head(h, caseId)).revision });

    // a deleted feature cannot be listed to be edited, but its edit can be taken back
    const rev = (await head(h, caseId)).revision;
    const put = await commit(h, caseId, rev, { kind: 'setFeature', recordId: rec, ref: REV, feature: null });
    expect(put.preview.summary).toBe("Restore the file's version of misc_feature complement(60..70) of E00001.1");
    expect(byRef(await list(h, caseId, (await head(h, caseId)).revision), REV)).toMatchObject({ origin: 'file', location: 'complement(60..70)' });
  });

  it('putting back an edited feature shows the file version again; a feature made here is deleted outright', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'ann.gb', GB);
    const rec = summary.records[0]!.id;
    await commit(h, caseId, summary.revision, { kind: 'setFeature', recordId: rec, ref: GENE, feature: { key: 'gene', location: '5..22', qualifiers: [{ name: 'gene', value: 'zzz' }] } });
    let rev = (await head(h, caseId)).revision;
    expect(byRef(await list(h, caseId, rev), GENE)).toMatchObject({ origin: 'changed', location: '5..22' });
    const restore = await commit(h, caseId, rev, { kind: 'setFeature', recordId: rec, ref: GENE, feature: null });
    expect(restore.preview.summary).toMatch(/^Restore the file's version of gene 5\.\.22 of E00001.1$/);
    rev = (await head(h, caseId)).revision;
    expect(byRef(await list(h, caseId, rev), GENE)).toMatchObject({ origin: 'file', location: '5..20', qualifiers: [{ name: 'gene', value: 'aaa' }] });

    await commit(h, caseId, rev, { kind: 'setFeature', recordId: rec, ref: null, feature: geneData });
    rev = (await head(h, caseId)).revision;
    const ref = made(await list(h, caseId, rev))[0]!.ref;
    const gone = await commit(h, caseId, rev, { kind: 'setFeature', recordId: rec, ref, feature: 'removed' });
    expect(gone.preview.summary).toBe('Delete feature gene 10..20 of E00001.1');
    expect(made(await list(h, caseId, (await head(h, caseId)).revision))).toHaveLength(0);
  });
});

describe('features follow the sequence', () => {
  it('a feature made or changed here is carried from the revision that holds it: moved, edited inside, unplaced, and back on Undo', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'ann.gb', GB);
    const rec = summary.records[0]!.id;
    await commit(h, caseId, summary.revision, { kind: 'setFeature', recordId: rec, ref: null, feature: { key: 'misc_feature', location: '60..70', qualifiers: [] } });
    let rev = (await head(h, caseId)).revision;
    const mine = () => made(l)[0]!;
    let l = await list(h, caseId, rev);
    const ref = mine().ref;
    // the file's gene is moved to 60..70 as well, by an edit of its own
    await commit(h, caseId, rev, { kind: 'setFeature', recordId: rec, ref: GENE, feature: { key: 'gene', location: '60..70', qualifiers: [{ name: 'gene', value: 'aaa' }] } });
    rev = (await head(h, caseId)).revision;

    // five symbols are inserted at the start: everything moves five to the right; an edit made before it does not matter
    await commit(h, caseId, rev, { kind: 'insertSymbols', recordId: rec, at: 0, text: 'TTTTT', strategy: 'add-columns' });
    rev = (await head(h, caseId)).revision;
    l = await list(h, caseId, rev);
    expect(mine()).toMatchObject({ status: 'moved', parts: [{ start: 64, end: 75 }] });
    expect(byRef(l, GENE)).toMatchObject({ status: 'moved', origin: 'changed', parts: [{ start: 64, end: 75 }] });
    expect(byRef(l, CDS)).toMatchObject({ status: 'moved', origin: 'file', parts: [{ start: 29, end: 35 }, { start: 39, end: 45 }] });

    // a symbol inside is deleted: edited inside; one at the edge is deleted: no place, never guessed
    await commit(h, caseId, rev, { kind: 'deleteSymbols', recordId: rec, start: 70, end: 71, strategy: 'remove-columns' });
    rev = (await head(h, caseId)).revision;
    l = await list(h, caseId, rev);
    expect(byRef(l, ref)).toMatchObject({ status: 'edited', parts: [{ start: 64, end: 74 }] });
    await commit(h, caseId, rev, { kind: 'deleteSymbols', recordId: rec, start: 64, end: 65, strategy: 'remove-columns' });
    const cut = (await head(h, caseId)).revision;
    l = await list(h, caseId, cut);
    expect(byRef(l, ref)).toMatchObject({ status: 'unplaced', parts: [{ start: null, end: null }] });
    const draft = await h.ok<FeatureDraft>('features.draft', { caseId, revision: cut, recordId: rec, ref });
    expect(draft.location).toBeNull();
    expect(draft.locationNote).toMatch(/no place in this revision.*end symbol was removed/);
    expect(draft.status).toBe('unplaced');

    await h.ok('edit.undo', { caseId, baseRevision: cut });
    await h.ok('edit.undo', { caseId, baseRevision: (await head(h, caseId)).revision });
    l = await list(h, caseId, (await head(h, caseId)).revision);
    expect(mine()).toMatchObject({ status: 'moved', parts: [{ start: 64, end: 75 }] });
  });

  it('the draft of a feature that moved is written for the revision on screen, so saving it changes nothing it should not', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'ann.gb', GB);
    const rec = summary.records[0]!.id;
    await commit(h, caseId, summary.revision, { kind: 'insertSymbols', recordId: rec, at: 0, text: 'TTT', strategy: 'add-columns' });
    const rev = (await head(h, caseId)).revision;
    const d = await h.ok<FeatureDraft>('features.draft', { caseId, revision: rev, recordId: rec, ref: CDS });
    expect(d).toMatchObject({ location: 'join(28..33,38..43)', status: 'moved', fileLocation: 'join(25..30,35..40)' });
    // saving the form as it stands is no change at all
    const same = await h.call('edit.preview', { caseId, baseRevision: rev, operation: { kind: 'setFeature', recordId: rec, ref: CDS, feature: { key: d.key, location: d.location, qualifiers: d.qualifiers } } });
    expect(same.ok).toBe(false);
    if (!same.ok) expect(same.error).toMatchObject({ code: 'NOOP', message: 'The feature is unchanged.' });
    // a change to one qualifier is written at the place shown
    await commit(h, caseId, rev, { kind: 'setFeature', recordId: rec, ref: CDS, feature: { key: d.key, location: d.location, qualifiers: [{ name: 'gene', value: 'ccc' }] } });
    const l = await list(h, caseId, (await head(h, caseId)).revision);
    expect(byRef(l, CDS)).toMatchObject({ origin: 'changed', status: 'unchanged', location: 'join(28..33,38..43)', parts: [{ start: 27, end: 33 }, { start: 37, end: 43 }] });
  });

  it('every revision has its own annotation: a branch that was left keeps the feature, the new one does not', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'ann.gb', GB);
    const rec = summary.records[0]!.id;
    await commit(h, caseId, summary.revision, { kind: 'setFeature', recordId: rec, ref: null, feature: geneData });
    const withIt = (await head(h, caseId)).revision;
    await h.ok('edit.undo', { caseId, baseRevision: withIt });
    const root = (await head(h, caseId)).revision;
    await commit(h, caseId, root, { kind: 'insertSymbols', recordId: rec, at: 0, text: 'G', strategy: 'add-columns' });
    const other = (await head(h, caseId)).revision;
    expect(made(await list(h, caseId, other))).toHaveLength(0);
    expect(made(await list(h, caseId, withIt))).toHaveLength(1);
    expect(byRef(await list(h, caseId, other), GENE)).toMatchObject({ status: 'moved' });
  });

  it('putting an earlier revision back keeps the annotation edits and carries them across the sequence it restores', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'ann.gb', GB);
    const rec = summary.records[0]!.id;
    await commit(h, caseId, summary.revision, { kind: 'insertSymbols', recordId: rec, at: 0, text: 'TTTTT', strategy: 'add-columns' });
    const r1 = (await head(h, caseId)).revision;
    await commit(h, caseId, r1, { kind: 'setFeature', recordId: rec, ref: null, feature: { key: 'misc_feature', location: '30..40', qualifiers: [] } });
    const r2 = (await head(h, caseId)).revision;
    await commit(h, caseId, r2, { kind: 'insertSymbols', recordId: rec, at: 0, text: 'GG', strategy: 'add-columns' });
    const r3 = (await head(h, caseId)).revision;
    expect(made(await list(h, caseId, r3))[0]).toMatchObject({ parts: [{ start: 31, end: 42 }] });
    await h.ok('history.restore', { caseId, baseRevision: r3, requestId: `ae-${++n}`, toRevision: r1 });
    const r4 = await head(h, caseId);
    const l = await list(h, caseId, r4.revision);
    // the sequence is r1's again, so the feature is where it was made
    expect(made(l)[0]).toMatchObject({ location: '30..40', parts: [{ start: 29, end: 40 }] });
  });
});

describe('what is refused', () => {
  it('a feature that cannot be written is refused with the reason, and nothing is written', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'ann.gb', GB);
    const rec = summary.records[0]!.id;
    const ask = (feature: unknown, ref: string | null = null) => h!.call('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'setFeature', recordId: rec, ref, feature } });
    const ok = (over: Record<string, unknown>) => ({ ...geneData, ...over });
    const bad: [unknown, RegExp][] = [
      [ok({ key: 'a key with spaces' }), /feature key .*cannot be written/],
      [ok({ key: 'sixteen_letters__' }), /feature key/],
      [ok({ qualifiers: [{ name: 'has space', value: 'x' }] }), /qualifier name “has space”/],
      [ok({ qualifiers: [{ name: 'note', value: 'two\nlines' }] }), /control character/],
      [ok({ location: '10..121' }), /outside the sequence \(length 120\)/],
      [ok({ location: '0..5' }), /zero or negative/],
      [ok({ location: '20..10' }), /start of a range is after its end.*join\(start\.\.length,1\.\.end\)/],
      [ok({ location: 'banana' }), /does not follow the GenBank location syntax/],
      [ok({ location: 'join(1..5,' }), /GenBank location syntax/],
      [ok({ location: 'gap(10)' }), /gap\(\) or one-of\(\)/],
    ];
    for (const [feature, re] of bad) {
      const r = await ask(feature);
      expect(r.ok, JSON.stringify(feature).slice(0, 80)).toBe(false);
      if (!r.ok) expect(r.error.message, JSON.stringify(feature).slice(0, 80)).toMatch(re);
    }
    // the shape the channel accepts
    for (const feature of [{ key: 'gene' }, { key: 'gene', location: '1..2' }, 'deleted', 5, ok({ qualifiers: Array.from({ length: 201 }, (_, i) => ({ name: `q${i}`, value: 'x' })) })]) expect((await ask(feature)).ok).toBe(false);
    // unknown or foreign references
    const missing = await ask(geneData, 'own:r1:99');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe('NOT_FOUND');
    const foreign = await ask(geneData, 'own:r9:1');
    expect(foreign.ok).toBe(false);
    const junk = await ask(geneData, 'not a reference');
    expect(junk.ok).toBe(false);
    const nothing = await ask(null);
    expect(nothing.ok).toBe(false);
    // no such edit to take back, and a deleted feature cannot be edited twice
    const noEdit = await ask(null, GENE);
    expect(noEdit.ok).toBe(false);
    if (!noEdit.ok) expect(noEdit.error).toMatchObject({ code: 'NOOP' });
    expect((await head(h, caseId)).revisionNumber).toBe(0);
  });

  it('does not apply a preview to a case that changed since, and a request id is not reused', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'ann.gb', GB);
    const rec = summary.records[0]!.id;
    const p = await preview(h, caseId, summary.revision, { kind: 'setFeature', recordId: rec, ref: null, feature: geneData });
    await commit(h, caseId, summary.revision, { kind: 'overwrite', recordId: rec, start: 0, text: 'T' });
    const r = await h.call('edit.commit', { caseId, baseRevision: summary.revision, requestId: `ae-${++n}`, previewId: p.previewId });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('STALE_REVISION');

    const rev = (await head(h, caseId)).revision;
    const q = await preview(h, caseId, rev, { kind: 'setFeature', recordId: rec, ref: null, feature: geneData });
    const a = await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: rev, requestId: 'same-id', previewId: q.previewId });
    const b = await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: rev, requestId: 'same-id', previewId: q.previewId });
    expect(b).toMatchObject({ replayed: true, revision: a.revision });
    expect(made(await list(h, caseId, (await head(h, caseId)).revision))).toHaveLength(1);
  });

  it('two features made one after the other are two features, not one', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'ann.gb', GB);
    const rec = summary.records[0]!.id;
    await commit(h, caseId, summary.revision, { kind: 'setFeature', recordId: rec, ref: null, feature: geneData });
    await commit(h, caseId, (await head(h, caseId)).revision, { kind: 'setFeature', recordId: rec, ref: null, feature: geneData });
    const l = made(await list(h, caseId, (await head(h, caseId)).revision));
    expect(l).toHaveLength(2);
    expect(new Set(l.map((f) => f.ref)).size).toBe(2);
  });
});

describe('what is written from an edited annotation', () => {
  it('GenBank, EMBL and GFF3 carry the changed, added and deleted features; independent readers see the same', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'ann.gb', GB);
    const rec = summary.records[0]!.id;
    await commit(h, caseId, summary.revision, { kind: 'setFeature', recordId: rec, ref: GENE, feature: { key: 'gene', location: 'complement(8..22)', qualifiers: [{ name: 'gene', value: 'bbb' }, { name: 'locus_tag', value: 'X_1' }] } });
    await commit(h, caseId, (await head(h, caseId)).revision, { kind: 'setFeature', recordId: rec, ref: REV, feature: 'removed' });
    await commit(h, caseId, (await head(h, caseId)).revision, { kind: 'setFeature', recordId: rec, ref: null, feature: { key: 'misc_feature', location: 'join(80..90,100..110)', qualifiers: [{ name: 'note', value: 'a "quoted" note' }, { name: 'pseudo', value: null }] } });
    const rev = (await head(h, caseId)).revision;
    const grant = (name: string) => h!.saveGrant(join(h!.work, name));

    for (const [kind, name, fmt] of [['genbank', 'edited.gb', 'genbank'], ['embl', 'edited.embl', 'embl']] as const) {
      const r = await h.ok<ExportResult>('export.run', { caseId, requestId: `ae-${++n}`, grantId: grant(name), kind });
      expect(failed(r), kind).toEqual([]);
      expect(r.notes?.join(' ')).toMatch(/4 features written/);
      expect(r.notes?.join(' ')).toMatch(/edited in Sequence Studio \(features 1 changed, 1 added, 1 deleted\)/);
      if (!hasBio) continue;
      const out = bio(join(h.work, name), fmt)[0]!;
      expect(out.seq).toBe(S120);
      const q = (f: BioFeature, name: string) => f.qualifiers[name];
      expect(out.features.map((f) => [f.type, f.parts?.map((p) => [p[0], p[1], p[2]])])).toEqual([
        ['source', [[0, 120, 1]]],
        ['gene', [[7, 22, -1]]],
        ['CDS', [[24, 30, 1], [34, 40, 1]]],
        ['misc_feature', [[79, 90, 1], [99, 110, 1]]],
      ]);
      const [, gene, cds, made] = out.features as [BioFeature, BioFeature, BioFeature, BioFeature];
      expect(q(gene, 'gene')).toEqual(['bbb']);
      expect(q(gene, 'locus_tag')).toEqual(['X_1']);
      expect(q(cds, 'product')).toEqual(['a product']);
      expect(q(cds, 'translation')).toEqual(['MKV']);
      expect(q(made, 'note')).toEqual(['a "quoted" note']);
      expect('pseudo' in made.qualifiers).toBe(true);
      // the bases a reader takes for the added feature are the bases of the case at those positions, in the direction it names
      expect(made.extracted).toBe((S120.slice(79, 90) + S120.slice(99, 110)).toUpperCase());
      expect(gene.extracted).toBe([...S120.slice(7, 22)].reverse().map((c) => ({ A: 'T', C: 'G', G: 'C', T: 'A' } as Record<string, string>)[c]).join(''));
    }

    const g = await h.ok<ExportResult>('export.run', { caseId, requestId: `ae-${++n}`, grantId: grant('edited.gff3'), kind: 'gff3', revision: rev });
    expect(failed(g)).toEqual([]);
    expect(g.notes?.join(' ')).toMatch(/4 features written/);
    expect(g.notes?.join(' ')).toMatch(/edited in Sequence Studio \(features 1 changed, 1 added, 1 deleted\)/);
    if (hasBio) {
      const d = gff(join(h.work, 'edited.gff3'));
      const rows = d.features.map((f) => [f.type, f.strand, f.parts.map((p) => [p[0], p[1]]), f.extracted]);
      expect(rows.map((r) => [r[0], r[1], r[2]])).toEqual([
        ['source', '+', [[1, 120]]],
        ['gene', '-', [[8, 22]]],
        ['CDS', '+', [[25, 30], [35, 40]]],
        ['misc_feature', '+', [[80, 90], [100, 110]]],
      ]);
      expect(d.features[1]!.attrs).toMatchObject({ gene: ['bbb'], locus_tag: ['X_1'] });
    }
  });

  it('a case with no file at all writes the features made here', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'plain.fasta', `>seq1 something\n${S120}\n`);
    const rec = summary.records[0]!.id;
    await commit(h, caseId, summary.revision, { kind: 'setFeature', recordId: rec, ref: null, feature: { key: 'CDS', location: 'complement(10..30)', qualifiers: [{ name: 'product', value: 'p' }] } });
    const r = await h.ok<ExportResult>('export.run', { caseId, requestId: `ae-${++n}`, grantId: h.saveGrant(join(h.work, 'plain.gb')), kind: 'genbank' });
    expect(failed(r)).toEqual([]);
    if (!hasBio) return;
    const out = bio(join(h.work, 'plain.gb'), 'genbank')[0]!;
    expect(out.features.map((f) => [f.type, f.parts?.map((p) => [p[0], p[1], p[2]])])).toEqual([['CDS', [[9, 30, -1]]]]);
    expect(readFileSync(join(h.work, 'plain.gb'), 'utf8')).toMatch(/\/product="p"/);
  });

  it('the change report names the annotation change', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'ann.gb', GB);
    const rec = summary.records[0]!.id;
    await commit(h, caseId, summary.revision, { kind: 'setFeature', recordId: rec, ref: null, feature: geneData });
    const out = join(h.work, 'report.tsv');
    await h.ok<ExportResult>('export.run', { caseId, requestId: `ae-${++n}`, grantId: h.saveGrant(out), kind: 'change-report' });
    const text = readFileSync(out, 'utf8');
    // the report names the kind of change and, unless names are asked for, not the feature
    expect(text.split('\n')[1]).toMatch(/\tsetFeature\thuman\t.*\tChange annotation\t/);
    expect(text).not.toContain('gene 10..20');
  });
});

describe('features of an attached GFF3 file', () => {
  it('are changed and deleted like those of the opening file, written with their edits, and stop applying when the file is detached', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'case.fasta', `>chr1 first sequence\n${'ACGT'.repeat(10)}\n`, { aligned: false });
    const rec = summary.records[0]!.id;
    const T = '\t';
    const text = ['##gff-version 3', ['chr1', 'src', 'gene', 5, 20, '.', '+', '.', 'ID=g1;Name=aaa'].join(T), ['chr1', 'src', 'CDS', 25, 40, '.', '-', '0', 'ID=c1;Parent=g1'].join(T), ''].join('\n');
    const p = await h.ok<AnnotationPreview>('annotation.preview', { caseId, grantId: h.openGrant(writeFixture(h.work, 'ann.gff3', text)) });
    const { annotationId } = await h.ok<{ annotationId: string }>('annotation.attach', { caseId, previewId: p.previewId, choices: {} });
    const GENE_A = `att:${annotationId}:${rec}:0`;
    const CDS_A = `att:${annotationId}:${rec}:1`;
    const rev0 = (await head(h, caseId)).revision;

    const d = await h.ok<FeatureDraft>('features.draft', { caseId, revision: rev0, recordId: rec, ref: GENE_A });
    expect(d).toMatchObject({ origin: 'file', key: 'gene', location: '5..20', sourceName: 'ann.gff3', restorable: false });
    expect(d.qualifiers.map((q) => q.name)).toEqual(['source', 'ID', 'Name']);

    await commit(h, caseId, rev0, { kind: 'setFeature', recordId: rec, ref: GENE_A, feature: { key: 'gene', location: '5..24', qualifiers: [{ name: 'Name', value: 'bbb' }] } });
    await commit(h, caseId, (await head(h, caseId)).revision, { kind: 'setFeature', recordId: rec, ref: CDS_A, feature: 'removed' });
    const rev2 = (await head(h, caseId)).revision;
    const l = await list(h, caseId, rev2);
    expect(byRef(l, GENE_A)).toMatchObject({ origin: 'changed', location: '5..24', status: 'unchanged' });
    expect(byRef(l, CDS_A)).toBeUndefined();
    expect(l.records.find((r) => r.annotationId === annotationId)!.deleted).toMatchObject([{ ref: CDS_A, key: 'CDS', location: 'complement(25..40)' }]);
    // the earlier revision still shows the file's version
    expect(byRef(await list(h, caseId, rev0), GENE_A)).toMatchObject({ origin: 'file', location: '5..20' });

    const out = join(h.work, 'att-edited.gff3');
    const r = await h.ok<ExportResult>('export.run', { caseId, requestId: `ae-${++n}`, grantId: h.saveGrant(out), kind: 'gff3' });
    expect(failed(r)).toEqual([]);
    expect(r.notes?.join(' ')).toMatch(/edited in Sequence Studio \(features 1 changed, 1 deleted\)/);
    const rows = readFileSync(out, 'utf8').split('\n').map((x) => x.split(T));
    const gene = rows.find((x) => x[2] === 'gene')!;
    expect([gene[3], gene[4], gene[6]]).toEqual(['5', '24', '+']);
    expect(gene[8]).toContain('Name=bbb');
    expect(rows.some((x) => x[2] === 'CDS')).toBe(false);

    // detaching the file takes its features, and with them the edits tied to them, out of the annotation
    await h.ok('annotation.remove', { caseId, annotationId });
    const after = await list(h, caseId, rev2);
    expect(after.attachments).toEqual([]);
    expect(all(after)).toEqual([]);
  });
});
