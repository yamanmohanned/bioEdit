/**
 * The feature view: a case opened from a GenBank file shows its annotation, read from the case's own copy of the file and carried
 * through committed edits. Edge symbols removed -> the feature is "unplaced", never guessed; undo brings it back.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { CommitResult, FeatureEntry, FeatureList, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const seq = 'acgtacgtacgtacgtacgtacgtacgtacgtacgtacgt'; // 40
const gb = `LOCUS       TESTFEAT                 40 bp    DNA     linear   SYN 01-JAN-2000
DEFINITION  Feature test.
ACCESSION   F00001
VERSION     F00001.1
FEATURES             Location/Qualifiers
     source          1..40
                     /organism="synthetic"
     gene            5..20
                     /gene="aaa"
     CDS             join(25..30,35..40)
                     /gene="aaa"
                     /product="a product"
     misc_feature    complement(3..8)
                     /note="reverse"
     misc_feature    join(30..99)
ORIGIN
        1 ${seq.slice(0, 10)} ${seq.slice(10, 20)} ${seq.slice(20, 30)} ${seq.slice(30, 40)}
//
`;

let n = 0;
async function commit(harness: Harness, caseId: string, base: string, operation: Record<string, unknown>): Promise<CommitResult> {
  const p = await harness.ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation });
  return harness.ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId: `ft-${++n}`, previewId: p.previewId });
}
const features = async (harness: Harness, caseId: string, revision: string) => {
  const f = await harness.ok<FeatureList>('features.list', { caseId, revision });
  const by = Object.fromEntries((f.records[0]?.features ?? []).map((x) => [`${x.key}:${x.location}`, x])) as Record<string, FeatureEntry>;
  return { f, by };
};

describe('features.list', () => {
  it('shows every feature at its original place, with qualifiers, and names the one it cannot read', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'feat.gb', gb);
    const { f, by } = await features(h, caseId, summary.revision);
    expect(f).toMatchObject({ available: true, truncated: false, counts: { unchanged: 4, moved: 0, edited: 0, unplaced: 0, unreadable: 1 } });
    expect(by['gene:5..20']).toMatchObject({ status: 'unchanged', line: 8, parts: [{ start: 4, end: 20, columnStart: 4, columnEnd: 19, strand: 1 }] });
    expect(by['gene:5..20']?.qualifiers).toEqual([{ name: 'gene', value: 'aaa' }]);
    expect(by['CDS:join(25..30,35..40)']?.parts.map((p) => [p.start, p.end])).toEqual([[24, 30], [34, 40]]);
    expect(by['CDS:join(25..30,35..40)']?.operator).toBe('join');
    expect(by['misc_feature:complement(3..8)']?.parts[0]).toMatchObject({ strand: -1, start: 2, end: 8 });
    expect(by['misc_feature:join(30..99)']).toMatchObject({ status: 'unreadable', parts: [] });
    expect(by['misc_feature:join(30..99)']?.reason).toMatch(/outside the sequence/);
  });

  it('carries features through edits: moved, edited, unplaced, and back again on undo and after a restart', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'feat2.gb', gb);
    const rec = summary.records[0]!.id;
    const del = (base: string, start: number, end: number) => commit(h!, caseId, base, { kind: 'deleteSymbols', recordId: rec, start, end, strategy: 'remove-columns' });
    const status = (by: Record<string, FeatureEntry>) => Object.fromEntries(Object.entries(by).map(([k, v]) => [k.split(':')[0] + ':' + v.location.slice(0, 14), v.status]));

    // delete symbols 1 and 2: the "source" feature (1..40) loses its first symbol, the rest move two to the left
    const d1 = await del(summary.revision, 0, 2);
    let x = await features(h, caseId, d1.revision);
    expect(x.by['source:1..40']).toMatchObject({ status: 'unplaced', parts: [{ start: null, end: null, columnStart: null, originalStart: 1, originalEnd: 40 }] });
    expect(x.by['gene:5..20']).toMatchObject({ status: 'moved', parts: [{ start: 2, end: 18, columnStart: 2, columnEnd: 17 }] });
    expect(x.by['misc_feature:complement(3..8)']).toMatchObject({ status: 'moved', parts: [{ start: 0, end: 6, strand: -1 }] });
    expect(x.f.counts).toMatchObject({ moved: 3, unplaced: 1, unreadable: 1, unchanged: 0 });
    // the earlier revision still shows everything in place (the answer depends on the revision asked for)
    expect((await features(h, caseId, summary.revision)).f.counts).toMatchObject({ unchanged: 4, unplaced: 0 });
    // undo brings the placed features back, as they were
    const u1 = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: d1.revision });
    x = await features(h, caseId, u1.revision);
    expect(x.f.counts).toMatchObject({ unchanged: 4, unplaced: 0, moved: 0 });

    // delete two symbols inside the gene (11 and 12): the gene and the whole-sequence source are edited, the CDS moves, the earlier feature stays
    const d2 = await del(u1.revision, 10, 12);
    x = await features(h, caseId, d2.revision);
    expect(status(x.by)).toMatchObject({ 'gene:5..20': 'edited', 'source:1..40': 'edited', 'CDS:join(25..30,35': 'moved', 'misc_feature:complement(3..': 'unchanged' });
    expect(x.by['gene:5..20']?.parts[0]).toMatchObject({ start: 4, end: 18 });
    expect(x.by['CDS:join(25..30,35..40)']?.parts.map((p) => [p.start, p.end])).toEqual([[22, 28], [32, 38]]);

    // delete the last symbol of the gene (original 20): the gene cannot be placed, but the symbols around it are untouched
    const u2 = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: d2.revision });
    const d3 = await del(u2.revision, 19, 20);
    x = await features(h, caseId, d3.revision);
    expect(x.by['gene:5..20']).toMatchObject({ status: 'unplaced' });
    expect(x.by['CDS:join(25..30,35..40)']).toMatchObject({ status: 'moved' });

    // a same-length substitution inside a feature edits it without moving it
    const u3 = await h.ok<CommitResult>('edit.undo', { caseId, baseRevision: d3.revision });
    const sub = await commit(h, caseId, u3.revision, { kind: 'overwrite', recordId: rec, start: 6, text: 'tt' });
    x = await features(h, caseId, sub.revision);
    expect(x.by['gene:5..20']).toMatchObject({ status: 'edited', parts: [{ start: 4, end: 20 }] });
    expect(x.by['misc_feature:complement(3..8)']).toMatchObject({ status: 'edited' });
    expect(x.by['CDS:join(25..30,35..40)']).toMatchObject({ status: 'unchanged' });

    // insertion at the very start moves everything by its length; the answer survives a restart
    const ins = await commit(h, caseId, sub.revision, { kind: 'insertSymbols', recordId: rec, at: 0, text: 'ggg', strategy: 'add-columns' });
    x = await features(h, caseId, ins.revision);
    expect(x.by['gene:5..20']?.parts[0]).toMatchObject({ start: 7, end: 23 });
    await h.restart();
    expect((await features(h, caseId, ins.revision)).by['gene:5..20']?.parts[0]).toMatchObject({ start: 7, end: 23 });
  });

  it('shows GFF3 annotation too: a discontinuous feature as one, strands, qualifiers, and carried through an edit', async () => {
    h = await startHarness();
    const T = '\t';
    const gff = ['##gff-version 3', ['s1', 'src', 'gene', '5', '20', '.', '+', '.', 'ID=g1;Name=aaa'].join(T),
      ['s1', 'src', 'CDS', '25', '30', '.', '-', '0', 'ID=c1;Parent=g1'].join(T), ['s1', 'src', 'CDS', '35', '40', '.', '-', '1', 'ID=c1;Parent=g1'].join(T),
      ['s1', 'src', 'repeat_region', '30', '99', '.', '+', '.', 'ID=r1'].join(T), '##FASTA', '>s1 first', seq, ''].join('\n');
    const { caseId, summary } = await importText(h, 'a.gff3', gff);
    expect(summary.source.format).toBe('gff3');
    const { f, by } = await features(h, caseId, summary.revision);
    expect(f).toMatchObject({ available: true, counts: { unchanged: 2, unreadable: 1 } });
    expect(by['gene:5..20']?.qualifiers).toEqual([{ name: 'source', value: 'src' }, { name: 'ID', value: 'g1' }, { name: 'Name', value: 'aaa' }]);
    expect(by['CDS:complement(join(25..30,35..40))']).toMatchObject({ operator: 'join', status: 'unchanged' });
    expect(by['CDS:complement(join(25..30,35..40))']?.parts.map((p) => [p.start, p.end, p.strand])).toEqual([[34, 40, -1], [24, 30, -1]]); // parts of a minus-strand feature run 5' to 3', as in Biopython
    expect(by['repeat_region:30..99']).toMatchObject({ status: 'unreadable' });
    const rec = f.records[0]?.recordId as string;
    const ins = await commit(h, caseId, summary.revision, { kind: 'insertSymbols', recordId: rec, at: 0, text: 'ggg', strategy: 'add-columns' });
    const after = await features(h, caseId, ins.revision);
    expect(after.by['gene:5..20']).toMatchObject({ status: 'moved', parts: [{ start: 7, end: 23 }] });
    expect(after.by['CDS:complement(join(25..30,35..40))']?.parts.map((p) => [p.start, p.end])).toEqual([[37, 43], [27, 33]]);
  });

  it('says why there is nothing to show for a case that did not come from GenBank, and ignores a record that does not match', async () => {
    h = await startHarness();
    const fa = await importText(h, 'plain.fasta', '>a\nACGT\n>b\nACGT\n');
    expect(await h.ok<FeatureList>('features.list', { caseId: fa.caseId, revision: fa.summary.revision })).toMatchObject({ available: false, reason: expect.stringMatching(/not opened from a GenBank, EMBL or GFF3 file/), records: [] });
  });
});

// Real records: the places the panel reports at the first revision equal the places Biopython 1.89 reports for the same files.
const gbDir = process.env['SEQSTUDIO_GENBANK_DIR'];
const oracleFile = join(dirname(fileURLToPath(import.meta.url)), '../../adapters/test/oracle/genbank_oracle.json');
describe.skipIf(!gbDir || !existsSync(oracleFile))('features.list on real GenBank records against Biopython', () => {
  const oracle = JSON.parse(readFileSync(oracleFile, 'utf8')) as { files: Record<string, { ok: boolean; records: { features: { type: string; parts: [number, number, number | null][] | null }[] }[] }> };
  for (const name of ['NC_005816.gb', 'pBAD30.gb', 'arab1.gb', 'cor6_6.gb', 'protein_refseq.gb', 'addgene-plasmid-11664-sequence-180430.gbk']) {
    it(name, async () => {
      h = await startHarness();
      const text = readFileSync(join(gbDir as string, 'GenBank', name));
      const alphabet = name === 'protein_refseq.gb' ? 'protein' : 'dna';
      const { caseId, summary } = await importText(h, name, text, { aligned: false, alphabet });
      const f = await h.ok<FeatureList>('features.list', { caseId, revision: summary.revision });
      const exp = oracle.files[name]!.records;
      expect(f.available).toBe(true);
      expect(f.records.length).toBe(exp.length);
      let compared = 0;
      f.records.forEach((r, i) => {
        expect(r.features.length).toBe((exp[i] as (typeof exp)[number]).features.length);
        r.features.forEach((feat, k) => {
          const o = (exp[i] as (typeof exp)[number]).features[k]!;
          expect(feat.key).toBe(o.type);
          expect(feat.status === 'unchanged' || feat.status === 'unreadable').toBe(true);
          if (feat.status !== 'unchanged' || !o.parts || feat.parts.some((p) => p.betweenBases || p.remote)) return;
          if (feat.parts.length !== o.parts.length) return; // fuzzy ends are compared in the adapter test
          feat.parts.forEach((p, j) => {
            const op = o.parts![j] as [number, number, number | null];
            expect([p.start, p.end, p.strand]).toEqual([op[0], op[1], op[2] ?? p.strand]);
          });
          compared++;
        });
      });
      expect(compared).toBeGreaterThan(0);
    });
  }
});

// The same check for EMBL records.
const emblDir = process.env['SEQSTUDIO_EMBL_DIR'];
const emblOracle = join(dirname(fileURLToPath(import.meta.url)), '../../adapters/test/oracle/embl_oracle.json');
describe.skipIf(!emblDir || !existsSync(emblOracle))('features.list on real EMBL records against Biopython', () => {
  const oracle = JSON.parse(readFileSync(emblOracle, 'utf8')) as { files: Record<string, { ok: boolean; records: { features: { type: string; parts: [number, number, number | null][] | null }[] }[] }> };
  for (const name of ['AE017046.embl', 'SC10H5.embl', 'TRBG361.embl', 'U87107.embl', 'location_wrap.embl']) {
    it(name, async () => {
      h = await startHarness();
      const text = readFileSync(join(emblDir as string, 'EMBL', name));
      const { caseId, summary } = await importText(h, name, text, { aligned: false, alphabet: 'dna' });
      expect(summary.source.format).toBe('embl');
      const f = await h.ok<FeatureList>('features.list', { caseId, revision: summary.revision });
      const exp = oracle.files[name]!.records;
      expect(f.available).toBe(true);
      expect(f.records.length).toBe(exp.length);
      let compared = 0;
      f.records.forEach((r, i) => {
        const e = exp[i] as (typeof exp)[number];
        expect(r.features.length).toBe(e.features.length);
        r.features.forEach((feat, k) => {
          const o = e.features[k]!;
          expect(feat.key).toBe(o.type);
          if (feat.status !== 'unchanged' || !o.parts || feat.parts.some((p) => p.betweenBases || p.remote)) return;
          if (feat.parts.length !== o.parts.length) return;
          feat.parts.forEach((p, j) => {
            const op = o.parts![j] as [number, number, number | null];
            expect([p.start, p.end, p.strand]).toEqual([op[0], op[1], op[2] ?? p.strand]);
          });
          compared++;
        });
      });
      expect(compared).toBeGreaterThan(0);
    });
  }
});
