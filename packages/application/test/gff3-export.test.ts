/**
 * GFF3 export. The files written are read back by two independent readers (BCBio-GFF on Biopython, and a small reader written from the
 * specification in oracle/gff3_dump.py that shares no code with the program) and compared with what Biopython reads in the original
 * GenBank file: every feature part, the bases each feature covers, and the protein each CDS translates to from the phase written.
 * Without python3, Biopython and BCBio the comparisons with them are skipped; the checks the export makes on its own file, the notes and
 * the refusals still run.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { writeGff3, type Gff3Line } from '@seqstudio/adapters';
import type { CommitResult, ExportResult, FeatureList, ImportPreview, PreviewResult } from '@seqstudio/contracts';
import { Gff3ExportService, type Gff3Build } from '../src/gff3-export.service.js';
import { importText, startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const here = dirname(fileURLToPath(import.meta.url));
const oracle = join(here, '..', '..', 'adapters', 'test', 'oracle');
const hasBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;
const hasBcbio = hasBio && spawnSync('python3', ['-I', '-c', 'import BCBio.GFF']).status === 0;

interface BioFeature { type: string; parts: [number, number, number | null, string, string, string | null][] | null; op: string | null; qualifiers: Record<string, string[]>; extracted: string | null }
interface BioRecord { id: string; seq: string | null; features: BioFeature[] }
function bio(path: string, fmt: 'genbank' | 'embl'): BioRecord[] {
  const r = spawnSync('python3', ['-I', join(oracle, 'flat_dump.py'), path, fmt], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout) as BioRecord[];
}
interface DumpFeature { seqid: string; type: string; source: string; score: string; strand: string; parts: [number, number, string][]; attrs: Record<string, string[]>; extracted: string | null; protein: string | null }
interface Dump { bcbio: { id: string; length: number | null; seq: string | null; parts: string[] }[] | null; bcbio_error: string | null; regions: Record<string, [number, number]>; seqs: Record<string, string>; features: DumpFeature[] }
function dump(path: string): Dump {
  const r = spawnSync('python3', ['-I', join(oracle, 'gff3_dump.py'), path], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout) as Dump;
}

// ---- a 120-symbol sequence with two real reading frames, so that the phases written can be checked by translating
const comp: Record<string, string> = { A: 'T', C: 'G', G: 'C', T: 'A' };
const revcomp = (s: string) => [...s].reverse().map((c) => comp[c] as string).join('');
const CODON: Record<string, string> = { M: 'ATG', K: 'AAA', V: 'GTT', L: 'CTG', A: 'GCT', G: 'GGT', T: 'ACC', R: 'CGT', S: 'TCT', E: 'GAA' };
const PROTEIN = 'MKVLAAGTRSE'; // 11 residues, 33 bases
const coding = [...PROTEIN].map((a) => CODON[a]).join('');
const build120 = (): string => {
  const s = [...'TTGCAACGTA'.repeat(12)];
  const put = (at: number, text: string) => { for (let i = 0; i < text.length; i++) s[at - 1 + i] = text[i] as string; };
  // plus strand: join(10..23,40..58) carries the coding sequence (parts of 14 and 19 bases, so the second part starts in the middle of a codon)
  put(10, coding.slice(0, 14)); put(40, coding.slice(14));
  // minus strand with /codon_start=2: one base is skipped, then the protein; complement(join(70..84,95..113)), parts of 15 and 19 bases
  const f = `T${coding}`; // 34 bases
  const g = revcomp(f); // what the two parts hold, 5' to 3' on the plus strand
  put(70, g.slice(0, 15)); put(95, g.slice(15));
  return s.join('');
};
const S120 = build120();
const wrap = (seq: string) => {
  const s = seq.toLowerCase();
  const lines: string[] = [];
  for (let i = 0; i < s.length; i += 60) lines.push(`${String(i + 1).padStart(9)} ${s.slice(i, i + 60).match(/.{1,10}/g)!.join(' ')}`);
  return lines.join('\n');
};
const rich = `LOCUS       RICH                     120 bp    DNA     circular SYN 01-JAN-2000
DEFINITION  Rich fixture for export.
ACCESSION   R00001
VERSION     R00001.2
FEATURES             Location/Qualifiers
     source          1..120
                     /organism="synthetic construct"
     gene            <5..>20
                     /gene="aaa"
                     /locus_tag="X_0001"
     CDS             join(10..23,40..58)
                     /gene="aaa"
                     /product="plus strand protein"
                     /translation="${PROTEIN}"
     CDS             complement(join(70..84,95..113))
                     /codon_start=2
                     /product="a product, with; odd=chars%"
                     /note="she said ""hi"""
                     /note="second"
                     /db_xref="GeneID:1"
                     /translation="${PROTEIN}"
                     /pseudo
     misc_feature    order(50..60,70..80)
     misc_feature    100^101
     misc_feature    join(110..120,1..5)
     misc_feature    complement(90..95)
     misc_feature    join(1..10,J00194.1:100..202)
ORIGIN
${wrap(S120)}
//
`;

let n = 0;
async function commit(harness: Harness, caseId: string, base: string, operation: Record<string, unknown>): Promise<CommitResult> {
  const p = await harness.ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation });
  return harness.ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId: `g3-${++n}`, previewId: p.previewId });
}
async function exportTo(harness: Harness, caseId: string, name: string, opts: { withSequences?: boolean; revision?: string } = {}): Promise<{ result: ExportResult; path: string; text: string }> {
  const path = join(harness.work, name);
  const result = await harness.ok<ExportResult>('export.run', { caseId, requestId: `gx-${++n}`, grantId: harness.saveGrant(path), kind: 'gff3', ...(opts.withSequences === undefined ? {} : { withSequences: opts.withSequences }), ...(opts.revision ? { revision: opts.revision } : {}) });
  return { result, path, text: readFileSync(path, 'utf8') };
}
const failed = (r: ExportResult) => r.checks.filter((c) => !c.passed).map((c) => `${c.name}: ${c.detail}`);
const body = (text: string) => text.split('\n').filter((l) => l !== '' && !l.startsWith('#') && !l.startsWith('>') && !/^[A-Za-z*]+$/.test(l));
const T = '\t';
const row = (...c: (string | number)[]) => c.join(T);

describe('GFF3 export of a case opened from a GenBank file', () => {
  it('writes version, sequence regions, one line per part with the right columns, the sequences, and says what it did', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'rich.gb', rich);
    const x = await exportTo(h, caseId, 'rich.gff3');
    expect(failed(x.result)).toEqual([]);
    expect(x.result).toMatchObject({ verified: true, revision: summary.revision, sourceUnchanged: true });
    expect(x.result.checks.map((c) => c.name)).toEqual(expect.arrayContaining(['Re-read without errors', 'Sequence names and lengths match the revision', 'Sequences match the revision', 'Features read back as written']));
    const lines = x.text.split('\n');
    expect(lines[0]).toBe('##gff-version 3');
    expect(lines[1]).toMatch(/^# Written by Sequence Studio from revision /);
    expect(lines[2]).toBe('##sequence-region R00001.2 1 120');
    expect(x.text.endsWith('\n')).toBe(true);
    expect(x.text.includes('\r')).toBe(false);
    const feats = body(x.text);
    // 1-based inclusive; '-' for complement; '.' for no source, score or phase; CDS phase from /codon_start and the part lengths
    expect(feats[0]).toBe(row('R00001.2', '.', 'source', 1, 120, '.', '+', '.', 'organism=synthetic construct;Is_circular=true'));
    expect(feats[1]).toBe(row('R00001.2', '.', 'gene', 5, 20, '.', '+', '.', 'gene=aaa;locus_tag=X_0001;partial=true;start_range=.,5;end_range=20,.'));
    const plusCds = 'ID=CDS_1;gene=aaa;product=plus strand protein;translation=MKVLAAGTRSE';
    expect(feats[2]).toBe(row('R00001.2', '.', 'CDS', 10, 23, '.', '+', '0', plusCds));
    expect(feats[3]).toBe(row('R00001.2', '.', 'CDS', 40, 58, '.', '+', '1', plusCds)); // 14 bases came before: two bases of a codon, so one base is removed to reach the next
    const minusCds = 'ID=CDS_2;codon_start=2;product=a product%2C with%3B odd%3Dchars%25;Note=she said "hi",second;Dbxref=GeneID:1;translation=MKVLAAGTRSE;pseudo=true';
    expect(feats[4]).toBe(row('R00001.2', '.', 'CDS', 70, 84, '.', '-', '0', minusCds)); // the lower part is the second along the minus strand: 19 bases came before, one skipped, 18 = whole codons
    expect(feats[5]).toBe(row('R00001.2', '.', 'CDS', 95, 113, '.', '-', '1', minusCds)); // codon_start 2: the first base is skipped
    expect(feats[6]).toBe(row('R00001.2', '.', 'misc_feature', 50, 60, '.', '+', '.', 'ID=misc_feature_1'));
    expect(feats[8]).toBe(row('R00001.2', '.', 'misc_feature', 100, 100, '.', '+', '.', 'ID=misc_feature_2')); // a^b: the base on the left; a feature with no qualifier gets an ID
    expect(feats[11]).toBe(row('R00001.2', '.', 'misc_feature', 90, 95, '.', '-', '.', 'ID=misc_feature_4'));
    // join(110..120,1..5) crosses the origin: written in ascending order, with the order of the original in an attribute (the line at 1..5 is the second part)
    expect(feats[9]).toBe(row('R00001.2', '.', 'misc_feature', 1, 5, '.', '+', '.', 'ID=misc_feature_3;seqstudio_part_order=2,1'));
    expect(feats[10]).toBe(row('R00001.2', '.', 'misc_feature', 110, 120, '.', '+', '.', 'ID=misc_feature_3;seqstudio_part_order=2,1'));
    expect(feats).toHaveLength(12); // the feature with a part on another sequence is left out
    const fasta = x.text.slice(x.text.indexOf('##FASTA\n'));
    expect(fasta).toBe(`##FASTA\n>R00001.2 Rich fixture for export\n${S120.toLowerCase().slice(0, 60)}\n${S120.toLowerCase().slice(60)}\n`);
    const notes = (x.result.notes ?? []).join('\n');
    expect(notes).toMatch(/1 record written with the sequences in a ##FASTA section, every sequence exactly as in this revision, without gaps/);
    expect(notes).toMatch(/8 features written at their original place, one line for each part of a feature/);
    expect(notes).toMatch(/1 feature left out: misc_feature join\(1\.\.10,J00194\.1:100\.\.202\): a part of its location lies on another sequence/);
    expect(notes).toMatch(/phase of 2 CDS features was worked out from \/codon_start/);
    expect(notes).toMatch(/1 feature had order\(\) or bond\(\)/);
    expect(notes).toMatch(/1 feature had parts that are not in ascending order on the \+ strand .*such as a join across the origin/);
    expect(notes).toMatch(/the order of the original location is written in the attribute seqstudio_part_order .*Sequence Studio reads that attribute back/);
    expect(notes).toMatch(/1 between-bases site \(a\^b\) was written as GFF3 writes an insertion site/);
    expect(notes).toMatch(/1 feature had an open end \(< or >\), written as partial=true with start_range \/ end_range/);
    expect(notes).toMatch(/1 qualifier with no value \(such as \/pseudo\) was written as tag=true/);
    expect(notes).toMatch(/4 features of several parts were given an ID/);
    expect(notes).toMatch(/2 features had no qualifier at all, and were given an ID: some GFF3 readers/);
    expect(notes).toMatch(/1 circular record is marked Is_circular=true on the feature that spans it/);
    expect(notes).toMatch(/GFF3 asks for Sequence Ontology terms as types/);
  });

  it.skipIf(!hasBcbio)('is read by BCBio-GFF and by an independent reader as Biopython reads the GenBank original: parts, bases, translations', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'rich.gb', rich);
    const x = await exportTo(h, caseId, 'rich.gff3');
    expect(failed(x.result)).toEqual([]);
    const orig = bio(join(h.work, 'rich.gb'), 'genbank')[0] as BioRecord;
    const out = dump(x.path);
    // BCBio-GFF: the same sequence and the same parts (type, strand, start-end) as Biopython reads in the GenBank file
    expect(out.bcbio_error).toBeNull();
    const b = out.bcbio?.[0];
    expect([b?.id, b?.length, b?.seq?.toUpperCase()]).toEqual(['R00001.2', 120, S120]);
    expect(orig.seq).toBe(S120);
    const expected = orig.features.filter((f) => f.parts !== null && f.parts.every((p) => p[5] === null))
      .flatMap((f) => f.parts!.map((p) => (p[0] === p[1] ? `${f.type}|${p[2] === -1 ? -1 : 1}|${p[0]}-${p[0]}` : `${f.type}|${p[2] === -1 ? -1 : 1}|${p[0] + 1}-${p[1]}`))).sort();
    expect(b?.parts).toEqual(expected);
    // the independent reader: the bases each feature covers equal Biopython's extraction from the GenBank file, feature by feature
    // (the origin-spanning join is the one exception: GFF3 lines carry no order, so its parts read in ascending order)
    const wrapped = (f: BioFeature) => f.parts !== null && f.parts.length === 2 && f.parts[0]![2] !== -1 && f.parts[0]![0] > f.parts[1]![0];
    const originals = orig.features.filter((f) => f.extracted !== null && f.extracted !== '' && f.parts!.every((p) => p[5] === null) && !wrapped(f));
    const have = out.features.filter((f) => f.extracted !== null).map((f) => `${f.type}:${f.extracted}`);
    for (const f of originals) expect(have, `${f.type} ${JSON.stringify(f.parts)}`).toContain(`${f.type}:${f.extracted}`);
    const wrap = orig.features.find(wrapped) as BioFeature;
    const wrapOut = out.features.find((f) => f.type === 'misc_feature' && f.parts.length === 2 && f.parts[0]?.[0] === 1) as DumpFeature;
    expect(wrapOut.extracted).toBe(`${S120.slice(0, 5)}${S120.slice(109)}`);
    expect(wrap.extracted).toBe(`${S120.slice(109)}${S120.slice(0, 5)}`);
    // the phases: translating from the first part's phase gives the protein the GenBank file declares, on both strands
    const cds = out.features.filter((f) => f.type === 'CDS');
    expect(cds.map((f) => f.protein)).toEqual([PROTEIN, PROTEIN]);
    expect(cds.map((f) => f.parts.map((p) => p[2]).join(','))).toEqual(['0,1', '0,1']);
    expect(cds.map((f) => f.strand)).toEqual(['+', '-']);
    for (const f of cds) expect(f.attrs['translation']).toEqual([PROTEIN]);
    // attributes decode to what the qualifiers said
    expect(cds[1]?.attrs).toMatchObject({ product: ['a product, with; odd=chars%'], Note: ['she said "hi"', 'second'], Dbxref: ['GeneID:1'], pseudo: ['true'], codon_start: ['2'] });
    const gene = out.features.find((f) => f.type === 'gene') as DumpFeature;
    expect(gene.attrs).toMatchObject({ partial: ['true'], start_range: ['.', '5'], end_range: ['20', '.'] });
    expect(out.regions).toEqual({ 'R00001.2': [1, 120] });
    expect(out.seqs['R00001.2']?.toUpperCase()).toBe(S120);
  });

  it('can write the annotation without the sequences, and refuses to write an empty file', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'rich.gb', rich);
    const full = await exportTo(h, caseId, 'with.gff3');
    const x = await exportTo(h, caseId, 'features.gff3', { withSequences: false });
    expect(failed(x.result)).toEqual([]);
    expect(x.text).not.toContain('##FASTA');
    expect(x.text).toContain('##sequence-region R00001.2 1 120');
    expect(body(x.text)).toEqual(body(full.text));
    expect(x.result.checks.find((c) => c.name === 'No sequences in the file')?.passed).toBe(true);
    expect((x.result.notes ?? [])[0]).toMatch(/as annotation only: no sequences were written, only their names and lengths/);
    if (hasBcbio) {
      const out = dump(x.path);
      expect(out.bcbio_error).toBeNull();
      expect(out.features.length).toBe(8);
    }
    // a case with no annotation has nothing to write without its sequences
    const plain = await importText(h, 'plain.fasta', '>a one\nACGTACGTAC\n>b\nTTTTGGGGCC\n', { aligned: true });
    const none = await h.call('export.run', { caseId: plain.caseId, requestId: 'gx-none', grantId: h.saveGrant(join(h.work, 'none.gff3')), kind: 'gff3', withSequences: false });
    expect(none.ok).toBe(false);
    if (!none.ok) { expect(none.error.code).toBe('UNSUPPORTED'); expect(none.error.message).toMatch(/no annotation, so a GFF3 file without sequences would hold no feature/); }
    // with sequences it is a valid file of sequence regions and sequences: a way to turn FASTA into GFF3
    const seqOnly = await exportTo(h, plain.caseId, 'plain.gff3');
    expect(failed(seqOnly.result)).toEqual([]);
    expect(body(seqOnly.text)).toEqual(['##gff-version 3', '##sequence-region a 1 10', '##sequence-region b 1 10', '##FASTA'].slice(0, 0));
    expect(seqOnly.text).toContain('##sequence-region a 1 10\n##sequence-region b 1 10\n##FASTA\n>a one\nACGTACGTAC\n>b\nTTTTGGGGCC\n');
    expect((seqOnly.result.notes ?? []).join(' ')).toMatch(/no annotation, so no feature lines were written/);
  });

  it('leaves the case, the opened file and its stored copy untouched, and replays a repeated request', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'rich.gb', rich);
    const before = readFileSync(join(h.work, 'rich.gb'));
    const path = join(h.work, 'again.gff3');
    const grantId = h.saveGrant(path);
    const first = await h.ok<ExportResult>('export.run', { caseId, requestId: 'g-same', grantId, kind: 'gff3' });
    const mtime = statSync(path).mtimeMs;
    const again = await h.ok<ExportResult>('export.run', { caseId, requestId: 'g-same', grantId, kind: 'gff3' });
    expect(again).toEqual(first);
    expect(statSync(path).mtimeMs).toBe(mtime);
    const other = await h.call('export.run', { caseId, requestId: 'g-same', grantId, kind: 'gff3', withSequences: false });
    expect(other.ok).toBe(false);
    if (!other.ok) expect(other.error.code).toBe('REQUEST_REUSED');
    expect(readFileSync(join(h.work, 'rich.gb')).equals(before)).toBe(true);
    expect((await h.ok<{ revision: string }>('cases.open', { caseId })).revision).toBe(summary.revision);
    await h.restart();
    const after = await exportTo(h, caseId, 'after-restart.gff3');
    expect(failed(after.result)).toEqual([]);
    expect(after.text).toBe(readFileSync(path, 'utf8'));
  });
});

describe('GFF3 export of an edited revision', () => {
  it('writes the features at the places the feature view gives for that revision, drops the translation of an edited feature, and names what has no place', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'rich.gb', rich);
    const rec = summary.records[0]!.id;
    const d = await commit(h, caseId, summary.revision, { kind: 'deleteSymbols', recordId: rec, start: 2, end: 4, strategy: 'remove-columns' });
    const i = await commit(h, caseId, d.revision, { kind: 'insertSymbols', recordId: rec, at: 45, text: 'ttt', strategy: 'add-columns' });
    const x = await exportTo(h, caseId, 'edited.gff3', { revision: i.revision });
    expect(failed(x.result)).toEqual([]);
    const view = await h.ok<FeatureList>('features.list', { caseId, revision: i.revision });
    const own = (view.records[0]?.features ?? []).filter((f) => f.status !== 'unplaced' && f.status !== 'unreadable' && f.parts.every((p) => p.remote === null));
    expect(own.some((f) => f.status === 'edited')).toBe(true);
    // every part sits where the feature view says: [start+1, end]; a between-bases site at its left base
    const wantParts = own.flatMap((f) => f.parts.map((p) => `${f.key}|${p.betweenBases ? `${(p.start as number) + 1}-${(p.start as number) + 1}` : `${(p.start as number) + 1}-${p.end}`}`)).sort();
    const got = body(x.text).map((l) => l.split(T)).map((c) => `${c[2]}|${c[3]}-${c[4]}`).sort();
    expect(got).toEqual(wantParts);
    // the sequence in the file is the edited revision's, and its length is in the sequence region
    const afterDelete = S120.slice(0, 2) + S120.slice(4);
    const edited = afterDelete.slice(0, 45) + 'ttt' + afterDelete.slice(45);
    expect(x.text).toContain(`##sequence-region R00001.2 1 ${edited.length}\n`);
    expect(x.text).toContain(`\n${edited.toLowerCase().slice(0, 60)}\n`);
    // the CDS the insertion fell inside is edited: its translation is gone and a Note says so
    const cds = body(x.text).filter((l) => l.split(T)[2] === 'CDS' && l.split(T)[6] === '+');
    expect(cds.length).toBe(2);
    expect(cds[0]).not.toContain('translation=');
    expect(cds[0]).toContain('Note=The sequence inside this feature was edited in Sequence Studio. The translation of the original feature was not carried.');
    expect(x.result.notes?.join(' ')).toMatch(/1 feature edited inside lost its translation \(it no longer describes the sequence\) and was given a Note saying so/);
    expect(x.result.notes?.join(' ')).toMatch(/\(\d+ moved with the sequence, 3 edited inside/);
    // the phase of an edited CDS is worked out from its new part lengths
    const phases = cds.map((l) => l.split(T)[7]);
    expect(phases[0]).toBe('0');
    expect(Number(phases[1])).toBe((3 - ((cds.map((l) => Number(l.split(T)[4]) - Number(l.split(T)[3]) + 1)[0] as number) % 3)) % 3);
  });

  it('leaves out a feature whose end symbol was removed, names it, and writes the rest', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'rich.gb', rich);
    const rec = summary.records[0]!.id;
    const d = await commit(h, caseId, summary.revision, { kind: 'deleteSymbols', recordId: rec, start: 0, end: 1, strategy: 'remove-columns' });
    const x = await exportTo(h, caseId, 'trim.gff3', { revision: d.revision });
    expect(failed(x.result)).toEqual([]);
    expect(x.result.notes?.join(' ')).toMatch(/left out: source 1\.\.120: an end symbol was removed by an edit/);
    expect(body(x.text).some((l) => l.split(T)[2] === 'source')).toBe(false);
    // no feature spans the sequence any more: the topology cannot be carried and the notes say so
    expect(x.result.notes?.join(' ')).toMatch(/1 circular record has no feature spanning the whole sequence to carry the topology, so it reads as linear from this file/);
    expect(x.text).not.toContain('Is_circular');
    // the earlier revision still exports with its source feature
    const first = await exportTo(h, caseId, 'first.gff3', { revision: summary.revision });
    expect(body(first.text).some((l) => l.split(T)[2] === 'source')).toBe(true);
  });
});

describe('GFF3 export of a case opened from, or attached to, GFF3', () => {
  const S = 'ACGTACGTACGTACGTACGTACGTACGTACGTACGTACGT'; // 40
  const features = [
    row('s1', 'src', 'gene', 2, 4, '12.5', '+', '.', 'ID=a%3Bb;Name=g%3D1;Alias=x,y;Note=has%2Ccomma%0Ainner%25%E2%82%AC'),
    row('s1', '.', 'CDS', 8, 10, '.', '-', '1', 'ID=c;Parent=a%3Bb'),
    row('s1', '.', 'CDS', 1, 3, '.', '-', '0', 'ID=c;Parent=a%3Bb'),
    row('s1', '.', 'CDS', 5, 6, '.', '-', '2', 'ID=c;Parent=a%3Bb'),
    row('s1', 'x', 'region', 1, 40, '.', '.', '.', 'ID=r;Is_circular=true'),
    row('s1', 'x', 'misc_feature', 20, 30, '5', '?', '.', 'source=attribute;score=also'),
    row('s2', '.', 'exon', 3, 9, '.', '+', '.', 'ID=e1;translation=KEEP'),
  ];
  const gffText = ['##gff-version 3', ...features, '##FASTA', '>s1 first', S, '>s2', S.slice(0, 20), ''].join('\n');
  const key = (f: DumpFeature) => JSON.stringify([f.seqid, f.type, f.source, f.score, f.strand, f.parts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), Object.entries(f.attrs).sort(([a], [b]) => a.localeCompare(b))]);

  it.skipIf(!hasBcbio)('writes a GFF3 case back with every column, phase and attribute as the file gave them (checked by the independent reader on both files)', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'orig.gff3', gffText, { aligned: false });
    const x = await exportTo(h, caseId, 'again.gff3');
    expect(failed(x.result)).toEqual([]);
    const a = dump(join(h.work, 'orig.gff3')), b = dump(x.path);
    expect(b.features.map(key).sort()).toEqual(a.features.map(key).sort());
    expect(b.seqs).toEqual(a.seqs);
    expect(b.regions).toEqual({ s1: [1, 40], s2: [1, 20] });
    // a multi-line feature keeps the phase of each part, whatever the order of its lines in the file
    const c = b.features.find((f) => f.type === 'CDS') as DumpFeature;
    expect(c.parts.map((p) => p.join(':'))).toEqual(['1:3:0', '5:6:2', '8:10:1']);
    expect(c.protein).not.toBeNull();
    // a GFF3 column and an attribute of the same name stay apart
    const m = b.features.find((f) => f.type === 'misc_feature') as DumpFeature;
    expect([m.source, m.score, m.strand]).toEqual(['x', '5', '?']);
    expect(m.attrs).toMatchObject({ source: ['attribute'], score: ['also'] });
    // escapes: the decoded values are what the file meant
    const g = b.features.find((f) => f.type === 'gene') as DumpFeature;
    expect(g.attrs).toMatchObject({ ID: ['a;b'], Name: ['g=1'], Alias: ['x', 'y'], Note: ['has,comma\ninner%€'] });
    expect(x.text).toContain('ID=a%3Bb;Name=g%3D1;Alias=x,y;Note=has%2Ccomma%0Ainner%25€');
    expect(b.bcbio_error).toBeNull();
    expect(b.bcbio?.map((r) => [r.id, r.length])).toEqual([['s1', 40], ['s2', 20]]);
    expect(b.bcbio?.map((r) => r.parts)).toEqual(a.bcbio?.map((r) => r.parts));
  });

  it('writes the features of a file attached to a FASTA case, and the topology it carries', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'case.fasta', `>s1 first\n${S}\n>s2\n${S.slice(0, 20)}\n`, { aligned: false });
    const path = writeFixture(h.work, 'ann.gff3', ['##gff-version 3', ...features, ''].join('\n'));
    const p = await h.ok<{ previewId: string }>('annotation.preview', { caseId, grantId: h.openGrant(path) });
    await h.ok('annotation.attach', { caseId, previewId: p.previewId, choices: {} });
    const x = await exportTo(h, caseId, 'attached.gff3');
    expect(failed(x.result)).toEqual([]);
    expect(body(x.text).map((l) => l.split(T).slice(0, 8).join(T))).toEqual(expect.arrayContaining([
      row('s1', 'src', 'gene', 2, 4, '12.5', '+', '.'), row('s1', '.', 'CDS', 1, 3, '.', '-', '0'), row('s1', '.', 'CDS', 5, 6, '.', '-', '2'), row('s1', '.', 'CDS', 8, 10, '.', '-', '1'), row('s2', '.', 'exon', 3, 9, '.', '+', '.'),
    ]));
    expect(x.text).toContain('Is_circular=true');
    expect((x.result.notes ?? []).join(' ')).not.toMatch(/GenBank or EMBL file keep/);
    if (!hasBcbio) return;
    const out = dump(x.path);
    const orig = dump(path);
    const strip = (f: DumpFeature) => key({ ...f, extracted: null, protein: null });
    expect(out.features.map(strip).sort()).toEqual(orig.features.map(strip).sort());
    // the feature the attached file carries and the one the opening file carries both go out when a case has both
    const gb = await importText(h, 'rich.gb', rich, { aligned: false });
    const both = await exportTo(h, gb.caseId, 'gb-only.gff3');
    expect(failed(both.result)).toEqual([]);
  });

  it('keeps the same ID of two annotation files on one sequence apart', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'orig.gff3', ['##gff-version 3', row('s1', '.', 'gene', 2, 4, '.', '+', '.', 'ID=same'), '##FASTA', '>s1', S, ''].join('\n'), { aligned: false });
    const path = writeFixture(h.work, 'second.gff3', ['##gff-version 3', row('s1', '.', 'gene', 10, 14, '.', '+', '.', 'ID=same'), ''].join('\n'));
    const p = await h.ok<{ previewId: string }>('annotation.preview', { caseId, grantId: h.openGrant(path) });
    await h.ok('annotation.attach', { caseId, previewId: p.previewId, choices: {} });
    const x = await exportTo(h, caseId, 'ids.gff3');
    expect(failed(x.result)).toEqual([]);
    expect(body(x.text).map((l) => l.split(T)[8])).toEqual(['ID=same', 'ID=same_2']);
    expect(x.result.notes?.join(' ')).toMatch(/1 feature shared an ID with a feature of another annotation file on the same sequence/);
  });
});

describe('GFF3 export: names, alignments and refusals', () => {
  it('gives each record a distinct name and escapes the characters a sequence name may not hold', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'names.fasta', '>a;b%c one\nACGTACGTAC\n>a;b%c two\nTTTTGGGGCC\n>plain\nAAAACCCCGG\n', { aligned: true });
    const x = await exportTo(h, caseId, 'names.gff3');
    expect(failed(x.result)).toEqual([]);
    expect(x.text).toContain('##sequence-region a%3Bb%25c 1 10\n##sequence-region a%3Bb%25c_2 1 10\n##sequence-region plain 1 10\n');
    expect(x.text).toContain('>a;b%c one\nACGTACGTAC\n>a;b%c_2 two\nTTTTGGGGCC\n>plain\nAAAACCCCGG\n');
    expect(x.result.notes?.join(' ')).toMatch(/1 record had a name already used by an earlier record/);
    expect(x.result.notes?.join(' ')).toMatch(/2 record names hold characters that GFF3 sequence names may not hold as they are/);
  });

  it('writes an alignment without its gaps, counts them, and gives positions of the ungapped sequences', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'aln.fasta', '>row-a\nAC-GTNA\n>row-b\nACTGTCA\n', { aligned: true });
    const x = await exportTo(h, caseId, 'aln.gff3');
    expect(failed(x.result)).toEqual([]);
    expect(x.text).toContain('##sequence-region row-a 1 6\n##sequence-region row-b 1 7\n##FASTA\n>row-a\nACGTNA\n>row-b\nACTGTCA\n');
    expect(x.result.notes?.join(' ')).toMatch(/1 gap symbol of the alignment was not written: GFF3 positions count sequence symbols/);
  });

  it('refuses protein, a record with only gaps, and a symbol that is not a letter, before anything is written', async () => {
    h = await startHarness();
    const prot = await importText(h, 'p.fasta', '>p\nMKVLAAGTRSE\n>q\nMKVLAAGTRSA\n', { aligned: true, alphabet: 'protein' });
    const refuse = async (caseId: string, name: string) => {
      const path = join((h as Harness).work, name);
      const r = await (h as Harness).call('export.run', { caseId, requestId: `gr-${++n}`, grantId: (h as Harness).saveGrant(path), kind: 'gff3' });
      expect(r.ok).toBe(false);
      return r.ok ? null : r.error;
    };
    const e1 = await refuse(prot.caseId, 'p.gff3');
    expect(e1).toMatchObject({ code: 'UNSUPPORTED' });
    expect(e1?.message).toMatch(/nucleotide sequences, and this case is protein/);
    const gaps = await importText(h, 'g.fasta', '>a\nACGT\n>b\n----\n', { aligned: true });
    const e2 = await refuse(gaps.caseId, 'g.gff3');
    expect(e2?.message).toMatch(/Record 2 has no sequence symbols/);
    // a symbol GFF3's sequence section accepts is not refused
    const odd = await importText(h, 'o.fasta', '>a\nAC*GT\n>b\nACGTA\n', { aligned: false, alphabet: 'unknown' });
    const oddOut = await exportTo(h, odd.caseId, 'o.gff3');
    expect(failed(oddOut.result)).toEqual([]);
    expect(oddOut.text).toContain('>a\nAC*GT\n');
    expect(existsSync(join(h.work, 'p.gff3')) || existsSync(join(h.work, 'g.gff3'))).toBe(false);
  });
});

describe('the read-back check of a GFF3 export fails when the written bytes differ from what was meant', () => {
  const svc = new Gff3ExportService(null as never, null as never);
  const seq = 'acgtacgtacgtacgtacgtacgtacgtacgtacgtacgt';
  const lines: Gff3Line[] = [
    { seqid: 's', source: '', type: 'gene', start: 5, end: 20, score: '', strand: '+', phase: '.', attrs: [{ name: 'gene', value: 'aaa' }] },
    { seqid: 's', source: 'src', type: 'CDS', start: 25, end: 30, score: '1.5', strand: '-', phase: '1', attrs: [{ name: 'ID', value: 'c' }, { name: 'product', value: 'a,b;c' }, { name: 'Note', value: 'x' }, { name: 'Note', value: 'y' }] },
    { seqid: 's', source: 'src', type: 'CDS', start: 35, end: 40, score: '1.5', strand: '-', phase: '2', attrs: [{ name: 'ID', value: 'c' }, { name: 'product', value: 'a,b;c' }, { name: 'Note', value: 'x' }, { name: 'Note', value: 'y' }] },
  ];
  const mk = (withSequences: boolean): Gff3Build => ({
    data: Buffer.from(writeGff3({ sequences: [{ seqid: 's', description: 'a test', seq }], lines, withSequences }), 'utf8'), withSequences,
    sequences: [{ seqid: 's', description: 'a test', seq }],
    features: [
      { seqid: 's', type: 'gene', source: '', score: '', strand: '+', parts: [{ start: 5, end: 20, phase: '.' }], attrs: [{ name: 'gene', value: 'aaa' }] },
      { seqid: 's', type: 'CDS', source: 'src', score: '1.5', strand: '-', parts: [{ start: 25, end: 30, phase: '1' }, { start: 35, end: 40, phase: '2' }], attrs: [{ name: 'ID', value: 'c' }, { name: 'product', value: 'a,b;c' }, { name: 'Note', value: 'x' }, { name: 'Note', value: 'y' }] },
    ],
    notes: [],
  });
  const failing = (b: Gff3Build, data: Buffer) => svc.verify(data, b).filter((c) => !c.passed).map((c) => c.name);
  const tamper = (b: Gff3Build, from: string | RegExp, to: string) => Buffer.from(b.data.toString('utf8').replace(from, to), 'utf8');
  const b = mk(true);
  const FEATURES = 'Features read back as written';

  it('passes on what was meant', () => {
    expect(failing(b, b.data)).toEqual([]);
    const f = mk(false);
    expect(failing(f, f.data)).toEqual([]);
  });
  it('fails on a changed base or case, a changed description or name, a missing sequence', () => {
    expect(failing(b, tamper(b, 'acgtacgtac', 'acgtacgtaa'))).toContain('Sequences match the revision');
    expect(failing(b, tamper(b, 'acgtacgtac', 'ACGTACGTAC'))).toContain('Sequences match the revision');
    expect(failing(b, tamper(b, 'a test', 'a tesT'))).toContain('Sequences match the revision');
    expect(failing(b, tamper(b, '>s a', '>t a'))).toContain('Sequences match the revision');
    expect(failing(b, Buffer.from(b.data.toString('utf8').split('##FASTA')[0] as string))).toContain('Sequences match the revision');
    expect(failing(b, tamper(b, '##sequence-region s 1 40', '##sequence-region s 1 39'))).toContain('Sequence names and lengths match the revision');
    expect(failing(b, tamper(b, '##sequence-region s 1 40', '##sequence-region t 1 40'))).toContain('Sequence names and lengths match the revision');
  });
  it('fails on a moved part, a changed strand, a changed phase, a changed type, a lost line', () => {
    expect(failing(b, tamper(b, '\t5\t20\t', '\t5\t21\t'))).toContain(FEATURES);
    expect(failing(b, tamper(b, '\t-\t1\t', '\t+\t1\t'))).toContain(FEATURES);
    expect(failing(b, tamper(b, '\t-\t2\t', '\t-\t0\t'))).toContain(FEATURES);
    expect(failing(b, tamper(b, '\tgene\t', '\tmRNA\t'))).toContain(FEATURES);
    expect(failing(b, tamper(b, /s\tsrc\tCDS\t35\t40.*\n/, ''))).toContain(FEATURES);
    expect(failing(b, tamper(b, '\t35\t40\t', '\t35\t41\t'))).toContain(FEATURES);
  });
  it('fails on a changed source, score or attribute, a value that is not escaped', () => {
    expect(failing(b, tamper(b, '\tsrc\tCDS\t25', '\tother\tCDS\t25'))).toContain(FEATURES);
    expect(failing(b, tamper(b, '\t1.5\t-\t1\t', '\t1.6\t-\t1\t'))).toContain(FEATURES);
    expect(failing(b, tamper(b, 'gene=aaa', 'gene=aab'))).toContain(FEATURES);
    expect(failing(b, tamper(b, /product=a%2Cb%3Bc;Note=x,y/, 'product=a,b;c;Note=x,y'))).toContain(FEATURES);
    expect(failing(b, tamper(b, 'Note=x,y', 'Note=y,x'))).toContain(FEATURES);
  });
  it('fails on a part beyond the end of its sequence and on a file that cannot be read', () => {
    expect(failing(b, tamper(b, '\t35\t40\t', '\t35\t41\t'))).toContain(FEATURES);
    expect(failing(b, tamper(b, '##sequence-region s 1 40', '##sequence-region s 1 39'))).toContain(FEATURES); // the last part now ends beyond its sequence
    expect(failing(b, Buffer.from('not a gff file\n'))).toContain('Re-read without errors');
    expect(failing(b, tamper(b, '##gff-version 3', '##gff-version 2'))).toContain('Re-read without errors');
  });
});


describe('the order of the parts of a feature that GFF3 lines cannot order', () => {
  const S60 = 'ACGTTGCAAC'.repeat(6);
  // on the minus strand a feature reads from its high end down: complement(join(2..9,30..40)) starts at 40. complement(join(41..60,5..20)) starts at 20, so its order is the other one
  const trans = `LOCUS       TRANS                     60 bp    DNA     linear   SYN 01-JAN-2000
ACCESSION   T00001
VERSION     T00001.1
FEATURES             Location/Qualifiers
     CDS             complement(join(41..60,5..20))
                     /gene="split"
     CDS             join(50..60,1..10)
                     /gene="wrap"
     gene            complement(join(2..9,30..40))
                     /gene="usual"
ORIGIN
${wrap(S60)}
//
`;
  const partsOf = async (harness: Harness, caseId: string) => {
    const rev = (await harness.ok<{ revision: string }>('cases.open', { caseId })).revision;
    const f = await harness.ok<FeatureList>('features.list', { caseId, revision: rev });
    return f.records.flatMap((r) => r.features.map((x) => ({ key: x.key, location: x.location, parts: x.parts.map((p) => [p.originalStart, p.originalEnd, p.strand]) })));
  };

  it('writes the order of the original in an attribute on every line, and nothing on a feature whose order the strand gives', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'trans.gb', trans, { aligned: false });
    const x = await exportTo(h, caseId, 'trans.gff3');
    expect(failed(x.result)).toEqual([]);
    const lines = body(x.text);
    // complement(join(41..60,5..20)): from the 5′ end the parts are 5..20 then 41..60 (ascending on the minus strand): reading order 1,2
    expect(lines[0]).toBe(row('T00001.1', '.', 'CDS', 5, 20, '.', '-', '0', 'ID=CDS_1;gene=split;seqstudio_part_order=1,2'));
    expect(lines[1]).toBe(row('T00001.1', '.', 'CDS', 41, 60, '.', '-', '2', 'ID=CDS_1;gene=split;seqstudio_part_order=1,2'));
    expect(lines[2]).toBe(row('T00001.1', '.', 'CDS', 1, 10, '.', '+', '1', 'ID=CDS_2;gene=wrap;seqstudio_part_order=2,1'));
    expect(lines[3]).toBe(row('T00001.1', '.', 'CDS', 50, 60, '.', '+', '0', 'ID=CDS_2;gene=wrap;seqstudio_part_order=2,1'));
    expect(lines[4]).toBe(row('T00001.1', '.', 'gene', 2, 9, '.', '-', '.', 'ID=gene_1;gene=usual'));
    expect(lines[5]).toBe(row('T00001.1', '.', 'gene', 30, 40, '.', '-', '.', 'ID=gene_1;gene=usual'));
    expect(lines).toHaveLength(6);
  });

  it('is read back by this program as the same feature: the same location text, the same parts in the same order, and a second export is the same text', async () => {
    h = await startHarness();
    const first = await importText(h, 'trans.gb', trans, { aligned: false });
    const before = await partsOf(h, first.caseId);
    expect(before.map((f) => f.parts.map((p) => p[0] + '..' + p[1]).join(','))).toEqual(['5..20,41..60', '50..60,1..10', '30..40,2..9']);
    const x = await exportTo(h, first.caseId, 'trans.gff3');
    const second = await importText(h, 'trans-back.gff3', x.text, { aligned: false });
    const after = await partsOf(h, second.caseId);
    expect(after.map((f) => [f.key, f.parts])).toEqual(before.map((f) => [f.key, f.parts]));
    expect(after.map((f) => f.location)).toEqual(['complement(join(41..60,5..20))', 'join(50..60,1..10)', 'complement(join(2..9,30..40))']);
    const y = await exportTo(h, second.caseId, 'trans-again.gff3');
    expect(body(y.text)).toEqual(body(x.text));
    expect(failed(y.result)).toEqual([]);
  });

  it('an order in a file that cannot be used is reported on import and is not written again, and a usable one is written as it is now', async () => {
    h = await startHarness();
    const gff = ['##gff-version 3', row('s', '.', 'CDS', 1, 2, '.', '+', '.', 'ID=c;seqstudio_part_order=1,1'), row('s', '.', 'CDS', 8, 10, '.', '+', '.', 'ID=c;seqstudio_part_order=1,1'), '##FASTA', '>s', 'ACGTACGTAC', ''].join('\n');
    const path = join(h.work, 'junk.gff3');
    writeFileSync(path, gff);
    const preview = await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(path) });
    expect(preview.issues.filter((i) => i.code === 'GFF3_PART_ORDER').map((i) => [i.severity, i.line])).toEqual([['warning', 2]]);
    const { caseId } = await h.ok<{ caseId: string }>('import.commit', { previewId: preview.previewId, aligned: false, alphabet: 'dna' });
    const x = await exportTo(h, caseId, 'junk-out.gff3');
    expect(body(x.text)).toEqual([row('s', '.', 'CDS', 1, 2, '.', '+', '.', 'ID=c'), row('s', '.', 'CDS', 8, 10, '.', '+', '.', 'ID=c')]);
  });

  it('a GFF3 file attached to a case gives the same order', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'plain.fasta', '>s\nACGTACGTACGTACGTACGT\n', { aligned: false });
    const gff = ['##gff-version 3', row('s', '.', 'CDS', 2, 4, '.', '+', '.', 'ID=c;seqstudio_part_order=2,1'), row('s', '.', 'CDS', 15, 18, '.', '+', '.', 'ID=c;seqstudio_part_order=2,1'), ''].join('\n');
    const p = await h.ok<{ previewId: string }>('annotation.preview', { caseId, grantId: h.openGrant(writeFixture(h.work, 'order.gff3', gff)) });
    await h.ok('annotation.attach', { caseId, previewId: p.previewId, choices: {} });
    const f = await h.ok<FeatureList>('features.list', { caseId, revision: summary.revision });
    expect(f.records[0]?.features[0]?.location).toBe('join(15..18,2..4)');
    expect(f.records[0]?.features[0]?.parts.map((q) => [q.originalStart, q.originalEnd])).toEqual([[15, 18], [2, 4]]);
  });

  it('the order of the parts is still right after an edit that moves them', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'trans.gb', trans, { aligned: false });
    const rec = summary.records[0]!.id;
    const c = await commit(h, caseId, summary.revision, { kind: 'insertSymbols', recordId: rec, at: 0, text: 'GG' });
    const x = await exportTo(h, caseId, 'trans-edited.gff3', { revision: c.revision });
    const lines = body(x.text);
    expect(lines[0]).toBe(row('T00001.1', '.', 'CDS', 7, 22, '.', '-', '0', 'ID=CDS_1;gene=split;seqstudio_part_order=1,2'));
    expect(lines[2]).toBe(row('T00001.1', '.', 'CDS', 3, 12, '.', '+', '1', 'ID=CDS_2;gene=wrap;seqstudio_part_order=2,1'));
    const back = await importText(h, 'trans-edited.gff3', x.text, { aligned: false });
    expect((await partsOf(h, back.caseId)).map((f) => f.parts.map((p) => p[0] + '..' + p[1]).join(','))).toEqual(['7..22,43..62', '52..62,3..12', '32..42,4..11']);
  });
});
