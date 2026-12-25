/**
 * GenBank and EMBL export. The files written are read back by Biopython SeqIO (an independent reader) and compared with what the case
 * holds at the revision exported: sequences, names, features, locations and qualifiers. Cases without Biopython still check this
 * program's own re-read and the notes; the Biopython comparisons are skipped when python3 with Bio is not installed.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { CommitResult, ExportResult, FeatureList, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const here = dirname(fileURLToPath(import.meta.url));
const dump = join(here, '..', '..', 'adapters', 'test', 'oracle', 'flat_dump.py');
const hasBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;

interface BioFeature { type: string; parts: [number, number, number | null, string, string, string | null][] | null; op: string | null; qualifiers: Record<string, string[]> }
interface BioRecord { id: string; name: string; description: string; seq: string | null; topology: string | null; molecule_type: string | null; accessions: string[] | null; version: number | null; comment: string | null; features: BioFeature[] }
function bio(path: string, fmt: 'genbank' | 'embl'): BioRecord[] {
  const r = spawnSync('python3', ['-I', dump, path, fmt], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout) as BioRecord[];
}
/** What a feature is, by Biopython's reading: type, every part with its end kinds, operator, qualifiers. */
const sig = (f: BioFeature) => JSON.stringify([f.type, f.parts?.map((p) => p.join(',')) ?? null, f.op, Object.entries(f.qualifiers).sort(([a], [b]) => a.localeCompare(b))]);
const geometry = (f: BioFeature) => (f.parts ?? []).map((p) => [p[0], p[1], p[2]]);

// 120 bp: a repeating pattern so that every position can be told apart
const S120 = 'ACGTTGCAAC'.repeat(12);
const wrap = (seq: string, lowercase = true) => {
  const s = lowercase ? seq.toLowerCase() : seq;
  const lines: string[] = [];
  for (let i = 0; i < s.length; i += 60) lines.push(`${String(i + 1).padStart(9)} ${s.slice(i, i + 60).match(/.{1,10}/g)!.join(' ')}`);
  return lines.join('\n');
};
const longProduct = 'a product, with a long description that goes on and on until it wraps around the line more than once, and then some more words to be sure';
const translation = 'MKVLAAAAKKKKLLLLMMMMNNNNPPPPQQQQRRRRSSSSTTTTVVVVWWWWYYYYMKVLAAAAKKKKLLLLMMMMNNNN';
const rich = `LOCUS       RICH                     120 bp    DNA     circular SYN 01-JAN-2000
DEFINITION  Rich fixture for export.
ACCESSION   R00001
VERSION     R00001.2
KEYWORDS    test; fixture.
SOURCE      synthetic construct
  ORGANISM  synthetic construct
            other sequences; artificial sequences.
REFERENCE   1  (bases 1 to 120)
  AUTHORS   Nobody,A.
  TITLE     A title that continues
            over two lines
  JOURNAL   Unpublished
COMMENT     A comment line.
FEATURES             Location/Qualifiers
     source          1..120
                     /organism="synthetic construct"
                     /mol_type="other DNA"
     gene            <5..>20
                     /gene="aaa"
                     /locus_tag="X_0001"
     CDS             complement(join(25..30,35..40))
                     /codon_start=1
                     /transl_table=11
                     /product="${longProduct}"
                     /note="she said ""hi"" /not-a-qualifier here and
                     a www.example.org/aVeryLongWordWithoutAnySpaceInItThatIsLongerThanTheWholeLineAvailableForText
                     and  two spaces"
                     /translation="${translation.slice(0, 40)}
                     ${translation.slice(40)}"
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

const emblRich = `ID   ER00001; SV 3; linear; genomic DNA; STD; UNC; 120 BP.
XX
AC   ER00001;
XX
DE   An EMBL fixture for export.
XX
KW   test; fixture.
XX
OS   synthetic construct
OC   other sequences; artificial sequences.
XX
CC   An EMBL comment.
XX
FH   Key             Location/Qualifiers
FH
FT   source          1..120
FT                   /organism="synthetic construct"
FT   gene            5..20
FT                   /gene="eee"
FT   CDS             join(25..30,35..40)
FT                   /product="${longProduct}"
FT                   /translation="${translation}"
FT   misc_feature    complement(60..70)
XX
SQ   Sequence 120 BP; 36 A; 36 C; 24 G; 24 T; 0 other;
${S120.toLowerCase().match(/.{1,60}/g)!.map((l, i) => `     ${l.match(/.{1,10}/g)!.join(' ').padEnd(65)}${String(i * 60 + l.length).padStart(10)}`).join('\n')}
//
`;

let n = 0;
async function commit(harness: Harness, caseId: string, base: string, operation: Record<string, unknown>): Promise<CommitResult> {
  const p = await harness.ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation });
  return harness.ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId: `fx-${++n}`, previewId: p.previewId });
}
async function exportTo(harness: Harness, caseId: string, kind: 'genbank' | 'embl', name: string, revision?: string): Promise<{ result: ExportResult; path: string; text: string }> {
  const path = join(harness.work, name);
  const result = await harness.ok<ExportResult>('export.run', { caseId, requestId: `ex-${++n}`, grantId: harness.saveGrant(path), kind, ...(revision ? { revision } : {}) });
  return { result, path, text: readFileSync(path, 'utf8') };
}
/** The columns of the first LOCUS line, as the GenBank format description fixes them. */
const locus = (text: string) => {
  const line = text.split('\n').find((l) => l.startsWith('LOCUS')) as string;
  return { name: line.slice(12, 28).trim(), length: line.slice(29, 40).trim(), unit: line.slice(41, 43), mol: line.slice(44, 53).trim(), topology: line.slice(55, 63).trim(), division: line.slice(64, 67), date: line.slice(68, 79), width: line.length };
};
const locusNames = (text: string) => text.split('\n').filter((l) => l.startsWith('LOCUS')).map((l) => l.slice(12).trim().split(/\s+/)[0]);
const failed = (r: ExportResult) => r.checks.filter((c) => !c.passed).map((c) => `${c.name}: ${c.detail}`);

describe('GenBank export of a case opened from a GenBank file', () => {
  it('writes the same record: Biopython reads the same sequence, header, features, locations and qualifiers', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'rich.gb', rich);
    const x = await exportTo(h, caseId, 'genbank', 'rich-out.gb');
    expect(failed(x.result)).toEqual([]);
    expect(x.result).toMatchObject({ verified: true, revision: summary.revision });
    expect(x.result.notes?.some((t) => /features? written at their original place/.test(t))).toBe(true);
    // header, sections and sequence as in the original; the feature table is rebuilt
    expect(locus(x.text)).toEqual({ name: 'RICH', length: '120', unit: 'bp', mol: 'DNA', topology: 'circular', division: 'SYN', date: '01-JAN-2000', width: 79 });
    expect(x.text).toContain('ACCESSION   R00001\nVERSION     R00001.2\n');
    expect(x.text).toContain('KEYWORDS    test; fixture.\n');
    expect(x.text).toContain('REFERENCE   1  (bases 1 to 120)\n  AUTHORS   Nobody,A.\n');
    expect(x.text).toContain('COMMENT     A comment line.\n');
    expect(x.text.split('\n').filter((l) => l.length > 79 && !l.includes('aVeryLongWord'))).toEqual([]);
    expect(x.text.endsWith('//\n')).toBe(true);
    if (!hasBio) return;
    const orig = bio(join(h.work, 'rich.gb'), 'genbank')[0] as BioRecord;
    const out = bio(x.path, 'genbank')[0] as BioRecord;
    expect(out).toMatchObject({ id: orig.id, name: orig.name, description: orig.description, topology: orig.topology, molecule_type: orig.molecule_type, accessions: orig.accessions, version: orig.version, comment: orig.comment });
    // Biopython reports sequences in upper case; the case written is checked on the file's own text
    expect(out.seq).toBe(orig.seq);
    expect(out.seq).toBe(S120);
    expect(x.text).toContain('        1 acgttgcaac acgttgcaac');
    // every feature Biopython can read in the original is in the export, in order, identical; the one whose location lies outside is not
    const kept = orig.features.filter((f) => f.parts !== null);
    expect(out.features.map(sig)).toEqual(kept.map(sig));
    expect(out.features.length).toBeGreaterThanOrEqual(8);
    const cds = out.features.find((f) => f.type === 'CDS') as BioFeature;
    expect(cds.qualifiers['translation']?.[0]).toBe(translation);
    expect(cds.qualifiers['note']?.[0]).toContain('/not-a-qualifier');
    expect(cds.qualifiers['note']?.[0]).toContain('and  two spaces');
  });

  it('writes the same record to EMBL, and an EMBL case back to GenBank', async () => {
    h = await startHarness();
    const a = await importText(h, 'rich.gb', rich);
    const e = await exportTo(h, a.caseId, 'embl', 'rich-out.embl');
    expect(failed(e.result)).toEqual([]);
    expect(e.text).toMatch(/^ID {3}R00001; SV 2; circular; genomic DNA; STD; UNC; 120 BP\.\n/);
    expect(e.text).toContain('AC   R00001;');
    expect(e.text).toContain('SQ   Sequence 120 BP; 36 A; 36 C; 24 G; 24 T; 0 other;');
    expect(e.text.split('\n').filter((l) => l.length > 80 && !l.includes('aVeryLongWord'))).toEqual([]);
    expect(e.result.notes?.join(' ')).toMatch(/Header sections of the opening file that EMBL has no matching field for were not carried \(KEYWORDS, REFERENCE, COMMENT\); only the organism was/);
    const b = await importText(h, 'embl-rich.embl', emblRich);
    const g = await exportTo(h, b.caseId, 'genbank', 'embl-rich-out.gb');
    expect(failed(g.result)).toEqual([]);
    expect(g.result.notes?.join(' ')).toMatch(/GenBank has no matching field for were not carried \(KW, OC, CC\)/);
    expect(locus(g.text)).toMatchObject({ name: 'ER00001', length: '120', unit: 'bp', mol: 'DNA', topology: 'linear', division: 'UNA' });
    expect(locus(g.text).date).toMatch(/^\d\d-[A-Z]{3}-\d{4}$/);
    expect(g.text).toContain('VERSION     ER00001.3');
    if (!hasBio) return;
    const orig = bio(join(h.work, 'rich.gb'), 'genbank')[0] as BioRecord;
    const out = bio(e.path, 'embl')[0] as BioRecord;
    expect(out).toMatchObject({ id: 'R00001.2', topology: 'circular', molecule_type: 'genomic DNA', accessions: ['R00001'], version: 2 });
    expect(out.seq).toBe(orig.seq);
    expect(out.features.map(sig)).toEqual(orig.features.filter((f) => f.parts !== null).map(sig));
    const origE = bio(join(h.work, 'embl-rich.embl'), 'embl')[0] as BioRecord;
    const back = bio(g.path, 'genbank')[0] as BioRecord;
    expect(back).toMatchObject({ id: origE.id, description: origE.description, accessions: origE.accessions, version: origE.version });
    expect(back.seq).toBe(origE.seq);
    expect(back.features.map(sig)).toEqual(origE.features.map(sig));
  });

  it('leaves the original file, its stored copy and the revision untouched, and replays a repeated request', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'rich.gb', rich);
    const before = readFileSync(join(h.work, 'rich.gb'));
    const path = join(h.work, 'again.gb');
    const grantId = h.saveGrant(path);
    const first = await h.ok<ExportResult>('export.run', { caseId, requestId: 'same-1', grantId, kind: 'genbank' });
    const mtime = statSync(path).mtimeMs;
    const again = await h.ok<ExportResult>('export.run', { caseId, requestId: 'same-1', grantId, kind: 'genbank' });
    expect(again).toEqual(first);
    expect(statSync(path).mtimeMs).toBe(mtime);
    const other = await h.call('export.run', { caseId, requestId: 'same-1', grantId, kind: 'embl' });
    expect(other.ok).toBe(false);
    if (!other.ok) expect(other.error.code).toBe('REQUEST_REUSED');
    expect(readFileSync(join(h.work, 'rich.gb')).equals(before)).toBe(true);
    expect(first.sourceUnchanged).toBe(true);
    expect((await h.ok<{ revision: string }>('cases.open', { caseId })).revision).toBe(summary.revision);
    await h.restart();
    const after = await exportTo(h, caseId, 'genbank', 'after-restart.gb');
    expect(failed(after.result)).toEqual([]);
    expect(after.text).toBe(readFileSync(path, 'utf8'));
  });
});

describe('export of an edited revision', () => {
  const placed = async (harness: Harness, caseId: string, revision: string) => {
    const f = await harness.ok<FeatureList>('features.list', { caseId, revision });
    return (f.records[0]?.features ?? []).filter((x) => x.status === 'moved' || x.status === 'edited' || x.status === 'unchanged');
  };

  it('writes the features at the places the feature view gives for that revision (deletion before, insertion inside)', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'rich.gb', rich);
    const rec = summary.records[0]!.id;
    const d = await commit(h, caseId, summary.revision, { kind: 'deleteSymbols', recordId: rec, start: 2, end: 4, strategy: 'remove-columns' });
    const i = await commit(h, caseId, d.revision, { kind: 'insertSymbols', recordId: rec, at: 25, text: 'ttt', strategy: 'add-columns' });
    const x = await exportTo(h, caseId, 'genbank', 'edited.gb', i.revision);
    expect(failed(x.result)).toEqual([]);
    const list = await placed(h, caseId, i.revision);
    expect(list.some((f) => f.status === 'edited')).toBe(true);
    // identity: the sequence is no longer the entry, so no accession; a comment says so; the date is the export date
    expect(x.text).not.toMatch(/^ACCESSION/m);
    expect(x.text).not.toMatch(/^VERSION/m);
    expect(x.text).toMatch(/COMMENT {5}A comment line\.\n {12}\n {12}This record is derived from R00001\.2 \(rich\.gb\)/);
    expect(x.result.notes?.join(' ')).toMatch(/ACCESSION and VERSION were not written/);
    expect(x.result.notes?.join(' ')).toMatch(/edited inside lost its \/translation/);
    if (!hasBio) return;
    const out = bio(x.path, 'genbank')[0] as BioRecord;
    expect(out.accessions ?? []).not.toContain('R00001');
    const base = S120;
    const afterDelete = base.slice(0, 2) + base.slice(4);
    expect(out.seq?.toUpperCase()).toBe((afterDelete.slice(0, 25) + 'ttt' + afterDelete.slice(25)).toUpperCase());
    // positions: the same as the feature view, part by part
    const local = out.features.filter((f) => f.parts?.every((p) => p[5] === null));
    const own = list.filter((f) => f.parts.every((p) => p.remote === null));
    // Biopython gives a between-bases site a zero-width location at the coordinate between the two bases
    expect(local.map(geometry)).toEqual(own.map((f) => f.parts.map((p) => (p.betweenBases ? [p.end, p.end, p.strand] : [p.start, p.end, p.strand]))));
    expect(local.map((f) => f.type)).toEqual(own.map((f) => f.key));
    expect(out.features.length).toBe(list.length);
    const cds = out.features.find((f) => f.type === 'CDS') as BioFeature;
    expect(cds.qualifiers['translation']).toBeUndefined();
    expect(cds.qualifiers['note']?.join(' ')).toContain('was edited in Sequence Studio');
  });

  it('leaves out a feature whose end symbol was removed, names it, and writes the rest', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'rich.gb', rich);
    const rec = summary.records[0]!.id;
    const d = await commit(h, caseId, summary.revision, { kind: 'deleteSymbols', recordId: rec, start: 0, end: 1, strategy: 'remove-columns' });
    const x = await exportTo(h, caseId, 'genbank', 'edge.gb', d.revision);
    expect(failed(x.result)).toEqual([]);
    expect(x.result.notes?.join(' ')).toMatch(/left out: source 1\.\.120: an end symbol was removed/);
    expect(x.text).not.toMatch(/^ {5}source /m);
    expect(locus(x.text)).toMatchObject({ name: 'RICH', length: '119' });
  });

  it('names a record from its renamed header, and writes no accession for it', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'rich.gb', rich);
    const r = await commit(h, caseId, summary.revision, { kind: 'renameRecord', recordId: summary.records[0]!.id, header: 'plasmid_7 my renamed construct' });
    const x = await exportTo(h, caseId, 'genbank', 'renamed.gb', r.revision);
    expect(failed(x.result)).toEqual([]);
    expect(locus(x.text)).toMatchObject({ name: 'plasmid_7', length: '120' });
    expect(x.text).toContain('DEFINITION  my renamed construct.');
    expect(x.text).not.toMatch(/^ACCESSION/m);
    expect(x.text.replace(/\s+/g, ' ')).toContain('was renamed in Sequence Studio');
    if (!hasBio) return;
    const out = bio(x.path, 'genbank')[0] as BioRecord;
    expect(out).toMatchObject({ id: 'plasmid_7', name: 'plasmid_7', description: 'my renamed construct' });
    expect(out.features.length).toBeGreaterThanOrEqual(8); // an unedited sequence keeps every feature
  });
});

describe('export of cases made from other files', () => {
  const fasta = `>chr1 first sequence\n${S120}\n>other\n${S120.slice(0, 50)}\n`;
  const gff = ['##gff-version 3', ['chr1', 's', 'gene', 5, 20, '.', '+', '.', 'ID=g1;Name=aaa;Note=a%20note'].join('\t'), ['chr1', 's', 'CDS', 25, 30, '.', '-', '0', 'ID=c1;Parent=g1'].join('\t'), ['chr1', 's', 'CDS', 35, 40, '.', '-', '1', 'ID=c1;Parent=g1'].join('\t'), ''].join('\n');

  it('FASTA: names from the header, no annotation, says so; EMBL needs the version placeholder and says so', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'plain.fasta', fasta, { aligned: false });
    const g = await exportTo(h, caseId, 'genbank', 'plain.gb');
    expect(failed(g.result)).toEqual([]);
    expect(locus(g.text)).toMatchObject({ name: 'chr1', length: '120', unit: 'bp', mol: 'DNA', topology: 'linear', division: 'UNA' });
    expect(g.text).toContain('DEFINITION  first sequence.\n');
    expect(g.result.notes?.join(' ')).toMatch(/no annotation, so no features were written/);
    const e = await exportTo(h, caseId, 'embl', 'plain.embl');
    expect(failed(e.result)).toEqual([]);
    expect(e.result.notes?.join(' ')).toMatch(/“SV 1” was written/);
    if (!hasBio) return;
    const bg = bio(g.path, 'genbank');
    expect(bg.map((r) => [r.id, r.description, r.seq])).toEqual([['chr1', 'first sequence', S120], ['other', '', S120.slice(0, 50)]]);
    const be = bio(e.path, 'embl');
    expect(be.map((r) => [r.name, r.description, r.seq])).toEqual([['chr1', 'first sequence', S120], ['other', '', S120.slice(0, 50)]]);
  });

  it('FASTA with an attached GFF3: the features are written with their keys, strands and attributes', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'plain.fasta', fasta, { aligned: false });
    const p = await h.ok<{ previewId: string }>('annotation.preview', { caseId, grantId: h.openGrant(writeFixture(h.work, 'ann.gff3', gff)) });
    await h.ok('annotation.attach', { caseId, previewId: p.previewId, choices: {} });
    const x = await exportTo(h, caseId, 'genbank', 'annotated.gb');
    expect(failed(x.result)).toEqual([]);
    expect(x.result.notes?.join(' ')).toMatch(/2 features written at their original place/);
    if (!hasBio) return;
    const out = bio(x.path, 'genbank')[0] as BioRecord;
    expect(out.features.map((f) => [f.type, geometry(f)])).toEqual([['gene', [[4, 20, 1]]], ['CDS', [[34, 40, -1], [24, 30, -1]]]]);
    expect(out.features[0]?.qualifiers).toMatchObject({ ID: ['g1'], Name: ['aaa'], Note: ['a note'] });
    // after an edit the attached features follow the sequence into the file
    const rec = summary.records[0]!.id;
    const d = await commit(h, caseId, summary.revision, { kind: 'insertSymbols', recordId: rec, at: 0, text: 'tt' });
    const y = await exportTo(h, caseId, 'genbank', 'annotated-edited.gb', d.revision);
    expect(failed(y.result)).toEqual([]);
    const moved = bio(y.path, 'genbank')[0] as BioRecord;
    expect(moved.features.map((f) => [f.type, geometry(f)])).toEqual([['gene', [[6, 22, 1]]], ['CDS', [[36, 42, -1], [26, 32, -1]]]]);
  });

  it('an alignment is written without its gap symbols, and says how many were left out', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'aln.fasta', '>a one\nAC--GTAC\n>b two\nACGTGT-C\n', { aligned: true });
    const x = await exportTo(h, caseId, 'genbank', 'aln.gb');
    expect(failed(x.result)).toEqual([]);
    expect(x.result.notes?.join(' ')).toMatch(/3 gap symbols of the alignment were not written/);
    if (!hasBio) return;
    expect(bio(x.path, 'genbank').map((r) => [r.id, r.seq])).toEqual([['a', 'ACGTAC'], ['b', 'ACGTGTC']]);
  });

  it('protein goes to GenBank (aa) and not to EMBL; RNA and an unspecified alphabet are refused with the reason', async () => {
    h = await startHarness();
    const prot = await importText(h, 'p.fasta', '>sp1 a protein\nMKVLAAKKLL\n', { aligned: false, alphabet: 'protein' });
    const g = await exportTo(h, prot.caseId, 'genbank', 'p.gb');
    expect(failed(g.result)).toEqual([]);
    expect(locus(g.text)).toMatchObject({ name: 'sp1', length: '10', unit: 'aa', mol: '', topology: 'linear' });
    if (hasBio) expect(bio(g.path, 'genbank').map((r) => [r.id, r.seq, r.molecule_type])).toEqual([['sp1', 'MKVLAAKKLL', 'protein']]);
    const e = await h.call('export.run', { caseId: prot.caseId, requestId: 'p-e', grantId: h.saveGrant(join(h.work, 'p.embl')), kind: 'embl' });
    expect(e.ok).toBe(false);
    if (!e.ok) expect(e.error.message).toMatch(/nucleotide sequences, and this case is protein/);
    expect(existsSync(join(h.work, 'p.embl'))).toBe(false);
    const rna = await importText(h, 'r.fasta', '>r1\nACGUACGU\n', { aligned: false, alphabet: 'rna' });
    const r = await h.call('export.run', { caseId: rna.caseId, requestId: 'r-g', grantId: h.saveGrant(join(h.work, 'r.gb')), kind: 'genbank' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toMatch(/RNA with “t”/);
    const unk = await importText(h, 'u.fasta', '>u1\nACGTXZ\n', { aligned: false, alphabet: 'unknown' });
    const u = await h.call('export.run', { caseId: unk.caseId, requestId: 'u-g', grantId: h.saveGrant(join(h.work, 'u.gb')), kind: 'genbank' });
    expect(u.ok).toBe(false);
    if (!u.ok) expect(u.error.message).toMatch(/unspecified alphabet/);
    expect(existsSync(join(h.work, 'r.gb')) || existsSync(join(h.work, 'u.gb'))).toBe(false);
  });

  it('two records with the same first word get distinct names', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'dup.fasta', '>x one\nACGT\n>x two\nTTTT\n', { aligned: false });
    const g = await exportTo(h, caseId, 'genbank', 'dup.gb');
    expect(failed(g.result)).toEqual([]);
    expect(g.result.notes?.join(' ')).toMatch(/a name already used by an earlier record/);
    expect(locusNames(g.text)).toEqual(['x', 'x_2']);
  });
});

describe('export of a file with several records', () => {
  it('keeps each record\'s features with that record', async () => {
    const second = rich.replace('RICH ', 'TWO  ').replaceAll('R00001', 'R00002').replace('misc_feature    complement(90..95)', 'misc_feature    complement(91..96)');
    h = await startHarness();
    const { caseId } = await importText(h, 'two.gb', rich + second);
    const x = await exportTo(h, caseId, 'embl', 'two.embl');
    expect(failed(x.result)).toEqual([]);
    expect(x.result.notes?.[0]).toMatch(/^2 records written/);
    if (!hasBio) return;
    const o = bio(join(h.work, 'two.gb'), 'genbank');
    const out = bio(x.path, 'embl');
    expect(out.map((r) => r.id)).toEqual(['R00001.2', 'R00002.2']);
    expect(out.map((r) => r.features.map(sig))).toEqual(o.map((r) => r.features.filter((f) => f.parts !== null).map(sig)));
  });
});
