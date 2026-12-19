/**
 * Attaching a GFF3 annotation file to a case made from other files: the tie between a sequence name and a record is checked
 * against what the file offers, nothing about the sequences changes, the file's bytes are kept, and the features follow later edits.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AnnotationPreview, CommitResult, FeatureList, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';
import { writeFixture } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const T = '\t';
const row = (...c: (string | number)[]) => c.join(T);
const S1 = 'ACGTACGTACGTACGTACGTACGTACGTACGTACGTACGT'; // 40
const S2 = 'TTTTGGGGCCCCAAAATTTT'; // 20
const fasta = `>chr1 first sequence\n${S1}\n>other\n${S2}\n`;
const gff = (extra: string[] = [], body: string[] = [row('chr1', 'src', 'gene', 5, 20, '.', '+', '.', 'ID=g1;Name=aaa'), row('chr1', 'src', 'CDS', 25, 30, '.', '-', '0', 'ID=c1;Parent=g1'), row('chr1', 'src', 'CDS', 35, 40, '.', '-', '1', 'ID=c1;Parent=g1')]) => ['##gff-version 3', ...extra, ...body, ''].join('\n');

async function setup(text = fasta, aligned = false) {
  h = await startHarness();
  return importText(h, 'case.fasta', text, { aligned });
}
const preview = async (caseId: string, gffText: string, name = 'ann.gff3'): Promise<AnnotationPreview> => {
  const path = writeFixture((h as Harness).work, name, gffText);
  return (h as Harness).ok<AnnotationPreview>('annotation.preview', { caseId, grantId: (h as Harness).openGrant(path) });
};
const list = (caseId: string, revision: string) => (h as Harness).ok<FeatureList>('features.list', { caseId, revision });
let n = 0;
async function commit(caseId: string, base: string, operation: Record<string, unknown>): Promise<CommitResult> {
  const p = await (h as Harness).ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation });
  return (h as Harness).ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId: `an-${++n}`, previewId: p.previewId });
}

describe('annotation.preview and annotation.attach', () => {
  it('ties a sequence name to the record of that name, says what it could not check, names what it leaves out, and attaches', async () => {
    const { caseId, summary } = await setup();
    const p = await preview(caseId, gff([], [row('chr1', 's', 'gene', 5, 20, '.', '+', '.', 'ID=g1'), row('zz', 's', 'gene', 1, 5, '.', '+', '.', 'ID=z1')]));
    expect(p.sequences.map((s) => [s.seqid, s.recordId, s.by, s.checked, s.featureCount])).toEqual([['chr1', 'r1', 'name', 'none', 1], ['zz', null, null, null, 1]]);
    expect(p.issues.map((i) => i.code).sort()).toEqual(['ANNOTATION_UNCHECKED', 'ANNOTATION_UNMATCHED']);
    expect(p.records.map((r) => [r.id, r.length])).toEqual([['r1', 40], ['r2', 20]]);
    expect(p.canAttach).toBe(true);
    const done = await (h as Harness).ok<{ annotationId: string; sequences: number; features: number }>('annotation.attach', { caseId, previewId: p.previewId, choices: {} });
    expect(done).toMatchObject({ sequences: 1, features: 1 });
    const f = await list(caseId, summary.revision);
    expect(f).toMatchObject({ available: true, sourceFileName: null, counts: { unchanged: 1 } });
    expect(f.attachments).toHaveLength(1);
    expect(f.attachments[0]).toMatchObject({ fileName: 'ann.gff3', format: 'gff3', featureCount: 1, problem: null, sequences: [{ seqid: 'chr1', recordId: 'r1', checked: 'none', by: 'name' }] });
    expect(f.records).toHaveLength(1);
    expect(f.records[0]).toMatchObject({ annotationId: done.annotationId, sourceName: 'ann.gff3', recordId: 'r1' });
    expect(f.records[0]?.features[0]).toMatchObject({ key: 'gene', location: '5..20', status: 'unchanged', parts: [{ start: 4, end: 20, columnStart: 4, columnEnd: 19 }] });
  });

  it('does not change the sequences or add a revision, and keeps the file byte for byte', async () => {
    const { caseId, summary } = await setup();
    const text = gff();
    const p = await preview(caseId, text);
    await (h as Harness).ok('annotation.attach', { caseId, previewId: p.previewId, choices: {} });
    const after = await (h as Harness).ok<import('@seqstudio/contracts').CaseSummary>('cases.open', { caseId });
    expect(after.revision).toBe(summary.revision);
    expect(after.records).toEqual(summary.records);
    const stored = readFileSync(join((h as Harness).profile, 'cases', caseId, 'sources', `${p.digest}.src`), 'utf8');
    expect(stored).toBe(text);
  });

  it('carries attached features through later edits and back through undo', async () => {
    const { caseId, summary } = await setup();
    const p = await preview(caseId, gff());
    await (h as Harness).ok('annotation.attach', { caseId, previewId: p.previewId, choices: {} });
    const ins = await commit(caseId, summary.revision, { kind: 'insertSymbols', recordId: 'r1', at: 0, text: 'ggg', strategy: 'add-columns' });
    const f = await list(caseId, ins.revision);
    const gene = f.records[0]?.features.find((x) => x.key === 'gene');
    expect(gene).toMatchObject({ status: 'moved', parts: [{ start: 7, end: 23 }] });
    const cds = f.records[0]?.features.find((x) => x.key === 'CDS');
    expect(cds?.parts.map((x) => [x.start, x.end, x.strand])).toEqual([[37, 43, -1], [27, 33, -1]]);
    expect((await list(caseId, summary.revision)).records[0]?.features[0]).toMatchObject({ status: 'unchanged', parts: [{ start: 4, end: 20 }] });
  });

  it('follows the gaps of an aligned case: positions count symbols, columns count gaps', async () => {
    const { caseId, summary } = await setup('>a\nAC--GTACGT\n>b\nACGTGTACGT\n', true);
    const p = await preview(caseId, gff([], [row('a', 's', 'gene', 3, 4, '.', '+', '.', 'ID=g')]));
    expect(p.sequences[0]).toMatchObject({ recordId: 'r1', by: 'name' });
    await (h as Harness).ok('annotation.attach', { caseId, previewId: p.previewId, choices: {} });
    const g = (await list(caseId, summary.revision)).records[0]?.features[0];
    expect(g?.parts[0]).toMatchObject({ start: 2, end: 4, columnStart: 4, columnEnd: 5 });
  });

  it('checks a ##sequence-region against the record: equal is checked, different is refused', async () => {
    const { caseId } = await setup();
    const ok = await preview(caseId, gff(['##sequence-region chr1 1 40']));
    expect(ok.sequences[0]).toMatchObject({ checked: 'length', problem: null });
    expect(ok.issues.some((i) => i.code === 'ANNOTATION_UNCHECKED')).toBe(false);
    const bad = await preview(caseId, gff(['##sequence-region chr1 1 41']), 'bad.gff3');
    expect(bad.sequences[0]?.problem).toMatch(/runs 1\.\.41.*40 symbols/);
    expect(bad.canAttach).toBe(false);
    const r = await (h as Harness).call('annotation.attach', { caseId, previewId: bad.previewId, choices: {} });
    expect(r).toMatchObject({ ok: false, error: { code: 'PARSE_ERROR' } });
    expect((await list(caseId, (await (h as Harness).ok<import('@seqstudio/contracts').CaseSummary>('cases.open', { caseId })).revision)).attachments).toEqual([]);
  });

  it('checks the sequence itself when the file carries it (case does not matter), and names the first difference', async () => {
    const { caseId } = await setup();
    const same = await preview(caseId, gff() + `##FASTA\n>chr1\n${S1.toLowerCase()}\n`);
    expect(same.sequences[0]).toMatchObject({ checked: 'sequence', hasSequence: true, problem: null });
    const changed = S1.slice(0, 9) + 'T' + S1.slice(10);
    const diff = await preview(caseId, gff() + `##FASTA\n>chr1\n${changed}\n`, 'diff.gff3');
    expect(diff.sequences[0]?.problem).toBe('The sequence in the file differs from this record, first at position 10.');
    expect(diff.canAttach).toBe(false);
    const short = await preview(caseId, gff() + `##FASTA\n>chr1\n${S1.slice(0, 30)}\n`, 'short.gff3');
    expect(short.sequences[0]?.problem).toBe('The sequence in the file has 30 symbols and this record has 40.');
  });

  it('ties the only sequence to the only record, lets the person choose or decline, and never ties two names to one record', async () => {
    const { caseId } = await setup('>bar\nACGTACGTAC\n');
    const text = gff([], [row('foo', 's', 'gene', 1, 5, '.', '+', '.', 'ID=a')]);
    const p = await preview(caseId, text);
    expect(p.sequences[0]).toMatchObject({ seqid: 'foo', recordId: 'r1', by: 'only' });
    const declined = await (h as Harness).ok<AnnotationPreview>('annotation.check', { caseId, previewId: p.previewId, choices: { foo: null } });
    expect(declined).toMatchObject({ canAttach: false, sequences: [{ recordId: null }] });
    expect(declined.issues.some((i) => i.code === 'ANNOTATION_NO_MATCH')).toBe(true);
    const chosen = await (h as Harness).ok<AnnotationPreview>('annotation.check', { caseId, previewId: p.previewId, choices: { foo: 'r1' } });
    expect(chosen).toMatchObject({ canAttach: true, sequences: [{ by: 'chosen' }] });

    const two = await preview(caseId, gff([], [row('x', 's', 'gene', 1, 5, '.', '+', '.', 'ID=a'), row('y', 's', 'gene', 1, 5, '.', '+', '.', 'ID=b')]), 'two.gff3');
    expect(two.sequences.every((s) => s.recordId === null)).toBe(true); // two names, one record, no name equal: nothing is guessed
    const both = await (h as Harness).ok<AnnotationPreview>('annotation.check', { caseId, previewId: two.previewId, choices: { x: 'r1', y: 'r1' } });
    expect(both.sequences[1]?.problem).toMatch(/already tied/);
    expect(both.canAttach).toBe(false);
  });

  it('shows a feature past the end of the record as unreadable and says so before attaching', async () => {
    const { caseId, summary } = await setup();
    const p = await preview(caseId, gff([], [row('chr1', 's', 'gene', 5, 20, '.', '+', '.', 'ID=a'), row('chr1', 's', 'gene', 30, 90, '.', '+', '.', 'ID=b')]));
    expect(p.sequences[0]?.beyond).toBe(1);
    expect(p.issues.some((i) => i.code === 'ANNOTATION_BEYOND')).toBe(true);
    await (h as Harness).ok('annotation.attach', { caseId, previewId: p.previewId, choices: {} });
    expect((await list(caseId, summary.revision)).counts).toMatchObject({ unchanged: 1, unreadable: 1 });
  });

  it('refuses the same file twice, then allows it again once the attachment is removed; removal keeps the case and the stored copy', async () => {
    const { caseId, summary } = await setup();
    const text = gff();
    const p = await preview(caseId, text);
    const a = await (h as Harness).ok<{ annotationId: string }>('annotation.attach', { caseId, previewId: p.previewId, choices: {} });
    const again = await preview(caseId, text, 'again.gff3');
    expect(again).toMatchObject({ alreadyAttached: true, canAttach: false });
    expect(again.issues.some((i) => i.code === 'ANNOTATION_DUPLICATE')).toBe(true);
    await (h as Harness).ok('annotation.remove', { caseId, annotationId: a.annotationId });
    const gone = await list(caseId, summary.revision);
    expect(gone).toMatchObject({ available: false, attachments: [] });
    expect(gone.reason).toMatch(/Attach a GFF3 file/);
    expect(await (h as Harness).call('annotation.remove', { caseId, annotationId: a.annotationId })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    const third = await preview(caseId, text, 'third.gff3');
    expect(third.canAttach).toBe(true);
    expect(readFileSync(join((h as Harness).profile, 'cases', caseId, 'sources', `${p.digest}.src`), 'utf8')).toBe(text);
  });

  it('keeps the attachment across a restart, and reports a damaged stored copy instead of guessing', async () => {
    const { caseId, summary } = await setup();
    const p = await preview(caseId, gff());
    await (h as Harness).ok('annotation.attach', { caseId, previewId: p.previewId, choices: {} });
    await (h as Harness).restart();
    const f = await list(caseId, summary.revision);
    expect(f.attachments[0]).toMatchObject({ featureCount: 2, problem: null }) // the two CDS lines share an ID, so they are one feature;
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join((h as Harness).profile, 'cases', caseId, 'sources', `${p.digest}.src`), 'tampered');
    const bad = await list(caseId, summary.revision);
    expect(bad.attachments[0]?.problem).toMatch(/missing or does not match/);
    expect(bad.records).toEqual([]);
  });

  it('shows the annotation of the opening file and of an attached file together', async () => {
    h = await startHarness();
    const seq = 'acgtacgtacgtacgtacgtacgtacgtacgtacgtacgt';
    const gb = `LOCUS       TESTFEAT                 40 bp    DNA     linear   SYN 01-JAN-2000\nACCESSION   F00001\nVERSION     F00001.1\nFEATURES             Location/Qualifiers\n     gene            5..20\n                     /gene="own"\nORIGIN\n        1 ${seq.slice(0, 10)} ${seq.slice(10, 20)} ${seq.slice(20, 30)} ${seq.slice(30, 40)}\n//\n`;
    const { caseId, summary } = await importText(h, 'own.gb', gb);
    const p = await preview(caseId, gff([], [row('F00001.1', 's', 'repeat_region', 1, 4, '.', '+', '.', 'ID=r')]));
    expect(p.sequences[0]).toMatchObject({ recordId: 'r1', by: 'name' });
    await h.ok('annotation.attach', { caseId, previewId: p.previewId, choices: {} });
    const f = await list(caseId, summary.revision);
    expect(f.records.map((r) => [r.annotationId === null ? 'file' : 'attached', r.features.map((x) => x.key)])).toEqual([['file', ['gene']], ['attached', ['repeat_region']]]);
    expect(f.sourceFileName).toBe('own.gb');
  });

  it('refuses a file that is not GFF3 and a preview that belongs to another case or has expired', async () => {
    const { caseId } = await setup();
    const path = writeFixture((h as Harness).work, 'plain.fasta', '>a\nACGT\n');
    expect(await (h as Harness).call('annotation.preview', { caseId, grantId: (h as Harness).openGrant(path) })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    const v2 = writeFixture((h as Harness).work, 'v2.gff', '##gff-version 2\n');
    expect(await (h as Harness).call('annotation.preview', { caseId, grantId: (h as Harness).openGrant(v2) })).toMatchObject({ ok: false, error: { code: 'PARSE_ERROR' } });
    expect(await (h as Harness).call('annotation.check', { caseId, previewId: 'n-nothing', choices: {} })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    const other = await importText(h as Harness, 'other.fasta', '>chr1\nACGT\n', { aligned: false });
    const p = await preview(caseId, gff());
    expect(await (h as Harness).call('annotation.attach', { caseId: other.caseId, previewId: p.previewId, choices: {} })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});

// Real annotation lines attached to cases made from the sequences: the parts the feature list reports equal the parts BCBio-GFF 0.7.1
// reports for the same file (the oracle JSON written by adapters/test/oracle/gff3_oracle.py). The files come from SEQSTUDIO_GFF3_DIR
// (made by gff3_prepare.py): each is split here into its sequences, opened as a case, and its annotation lines attached as a separate file.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const realDir = process.env['SEQSTUDIO_GFF3_DIR'];
const oracleFile = join(dirname(fileURLToPath(import.meta.url)), '../../adapters/test/oracle/gff3_real_oracle.json');
describe.skipIf(!realDir || !existsSync(oracleFile))('annotation attached to cases made from the sequences, against BCBio-GFF', () => {
  interface ORec { id: string; length: number | null; seq: string | null; featureCount: number; featureDigest: string; features: string[] | null }
  const oracle = JSON.parse(existsSync(oracleFile) ? readFileSync(oracleFile, 'utf8') : '{"files":{}}') as { files: Record<string, { ok: boolean; records?: ORec[] }> };
  // Files whose ##sequence-region lines disagree with the made-up sequences (they are as long as the last feature, the region says
  // more) are refused: that is the length check working. They are then attached again without those lines, unchecked, to compare features.
  const refusedByCheck = new Set(['glimmer_nokeyval.gff3', 'gms2_example.gff3']);
  for (const [name, exp] of Object.entries(oracle.files)) {
    if (!exp.ok || (exp.records ?? []).reduce((n, r) => n + r.featureCount, 0) > 5000) continue;
    it(name, async () => {
      const text = readFileSync(join(realDir as string, name), 'utf8');
      const cut = text.indexOf('\n##FASTA\n');
      const annotation = text.slice(0, cut + 1);
      const sequences = text.slice(cut + '\n##FASTA\n'.length);
      const { caseId, summary } = await setup(sequences, false);
      let p = await preview(caseId, annotation, `annotation-${name}`);
      if (refusedByCheck.has(name)) {
        expect(p.canAttach, 'the length check refuses it').toBe(false);
        expect(p.issues.filter((i) => i.severity === 'error').every((i) => i.code === 'ANNOTATION_MISMATCH' && /runs 1\.\./.test(i.message))).toBe(true);
        p = await preview(caseId, annotation.split('\n').filter((l) => !l.startsWith('##sequence-region')).join('\n'), `unchecked-${name}`);
      }
      expect(p.canAttach, JSON.stringify(p.issues.filter((i) => i.severity === 'error'))).toBe(true);
      await (h as Harness).ok('annotation.attach', { caseId, previewId: p.previewId, choices: {} });
      const f = await list(caseId, summary.revision);
      for (const o of (exp.records ?? []).filter((x) => x.seq !== null)) {
        const rec = f.records.find((r) => r.locus === o.id);
        const mine: string[] = [];
        for (const x of rec?.features ?? []) {
          const strand = x.location.startsWith('complement') ? -1 : 1;
          for (const m of x.location.matchAll(/(\d+)(?:\.\.(\d+))?/g)) mine.push(`${x.key}|${strand}|${m[1]}-${m[2] ?? m[1]}`);
        }
        mine.sort();
        expect(mine.length, `${o.id} parts`).toBe(o.featureCount);
        if (o.features) expect(mine).toEqual(o.features);
        else expect(createHash('sha256').update(mine.join('\n')).digest('hex')).toBe(o.featureDigest);
      }
    }, 120_000);
  }
});
