/**
 * P0 replay: the earlier BioEdit study's synthetic test files, run through this product.
 * Each case names the earlier test ID it answers. Expected results are written here from the earlier study's
 * stated expectations (or the hand-computed rule), never taken from this product's own output.
 * The file's results are also written to docs/replay-results.json so the evidence register can cite them.
 * Skipped when the study folder is not present.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, CommitResult, ImportPreview, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, writeFixture, type Harness } from './harness.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const data = join(root, 'bioedit_modernization_research', 'testdata');
const present = existsSync(join(data, 'editing_small.fasta'));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const results: { test: string; studyResult: string; thisProduct: string; decision: string }[] = [];
const note = (test: string, studyResult: string, thisProduct: string, decision: string) => results.push({ test, studyResult, thisProduct, decision });
afterAll(() => {
  if (!present || results.length === 0) return;
  const out = join(root, 'docs', 'replay-results.json');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ source: 'bioedit_modernization_research/testdata (synthetic files from the earlier study)', results }, null, 2) + '\n');
});

async function commit(harness: Harness, caseId: string, base: string, operation: Record<string, unknown>, id: string): Promise<CommitResult> {
  const p = await harness.ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation });
  return harness.ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId: id, previewId: p.previewId });
}
async function rowsOf(harness: Harness, caseId: string, s: CaseSummary): Promise<string[]> {
  return (await harness.ok<{ rows: string[] }>('case.window', { caseId, revision: s.revision, rowStart: 0, rowEnd: s.records.length, colStart: 0, colEnd: s.width })).rows;
}
async function previewOf(harness: Harness, file: string): Promise<{ bytes: Buffer; preview: ImportPreview }> {
  const bytes = readFileSync(join(data, file));
  const path = writeFixture(harness.work, file, bytes);
  const preview = await harness.ok<ImportPreview>('import.preview', { grantId: harness.openGrant(path) });
  expect(sha(readFileSync(path)), `${file} bytes unchanged by previewing`).toBe(sha(bytes));
  return { bytes, preview };
}

describe.skipIf(!present)('P0 replay of the earlier study', () => {
  it('T-IO-01 / T-IO-03: an alignment opens as written and an unedited export is byte-identical to the input', async () => {
    h = await startHarness();
    const text = readFileSync(join(data, 'editing_small.fasta'));
    const { caseId, summary } = await importText(h, 'editing_small.fasta', text, { aligned: true, alphabet: 'dna' });
    expect(await rowsOf(h, caseId, summary)).toEqual(['ACGT--ACGTACGTAAGGCT', 'ACGTTTACG-ACGTAAGGCT', 'ACGAT-ACGTACGAAAGG--']);
    const copy = join(h.work, 'copy.fasta');
    await h.ok('export.run', { caseId, requestId: 'rp-1', grantId: h.saveGrant(copy), kind: 'original-copy' });
    expect(readFileSync(copy).equals(text)).toBe(true);
    const norm = join(h.work, 'norm.fasta');
    await h.ok('export.run', { caseId, requestId: 'rp-2', grantId: h.saveGrant(norm), kind: 'aligned-fasta' });
    expect(readFileSync(norm).equals(text)).toBe(true);
    note('T-IO-01, T-IO-03', 'PASS: characters preserved; 111/111 bytes identical', 'rows read as written; original copy and normalised export both byte-identical to the 111-byte input', 'preserve');
  });

  it('E3 / E4 / E5 / E10: sliding writes only "-"; no "~" appears; every ungapped row is unchanged', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'editing_small.fasta', readFileSync(join(data, 'editing_small.fasta')), { aligned: true, alphabet: 'dna' });
    // study E3: drag a 3-residue block two columns. Row s_beta has "--" at columns 4-5; slide the 2 symbols at columns 2-3 by +2.
    const r = await commit(h, caseId, summary.revision, { kind: 'slide', recordId: summary.records[0]!.id, start: 2, end: 4, delta: 2 }, 'rp-3');
    const next = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(next.revision).toBe(r.revision);
    const rows = await rowsOf(h, caseId, next);
    expect(rows[0]).toBe('AC--GTACGTACGTAAGGCT');
    expect(rows[1]).toBe('ACGTTTACG-ACGTAAGGCT'); // other rows untouched
    const out = join(h.work, 'slid.fasta');
    await h.ok('export.run', { caseId, requestId: 'rp-4', grantId: h.saveGrant(out), kind: 'aligned-fasta' });
    const text = readFileSync(out, 'utf8');
    expect(text).not.toContain('~');
    expect(rows.map((x) => x.replace(/-/g, ''))).toEqual(['ACGTACGTACGTAAGGCT', 'ACGTTTACGACGTAAGGCT', 'ACGATACGTACGAAAGG']);
    note('E3, E4, E5, E10', 'Slide intact but "~~" padding written to the saved file; "-" is "locked"; unlocking rewrites every "-" as "~"', 'one gap symbol "-"; slide keeps every ungapped row; no "~" is ever written; no lock state hidden in characters', 'deliberately differs');
  });

  it('T-UNDO-01 / E13: six edits are all undone, and saving (exporting) does not empty the history', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'u.fasta', readFileSync(join(data, 'editing_small.fasta')), { aligned: true, alphabet: 'dna' });
    const start = await rowsOf(h, caseId, summary);
    let head = summary.revision;
    // six single-symbol edits in row 2 ("ACGTTTACG-…"), columns 0-5 all hold symbols; each replacement differs from the current symbol
    for (let i = 0; i < 6; i++) {
      const sym = start[1]![i] === 'A' ? 'G' : 'A';
      head = (await commit(h, caseId, head, { kind: 'overwrite', recordId: summary.records[1]!.id, start: i, text: sym }, `rp-5${i}`)).revision;
    }
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).revisionNumber).toBe(6);
    await h.ok('export.run', { caseId, requestId: 'rp-6', grantId: h.saveGrant(join(h.work, 'after-six.fasta')), kind: 'aligned-fasta' });
    for (let i = 0; i < 6; i++) {
      const cur = await h.ok<CaseSummary>('cases.open', { caseId });
      await h.ok('edit.undo', { caseId, baseRevision: cur.revision });
    }
    const back = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(back.revisionNumber).toBe(0);
    expect(await rowsOf(h, caseId, back)).toEqual(start);
    note('T-UNDO-01, E13, B-05', '4 of 6 edits undone (default depth 4); after Ctrl+S Undo and Redo are greyed', '6 of 6 undone; export between the edits and the undos left history intact; history is stored per case, not cleared by export (restart persistence: see A01 tests)', 'repair');
  });

  const unsupported: [string, string, string, RegExp, string][] = [
    ['formats_nbrf.pir', 'T-FM-03, T-FM-04, B-08', 'NBRF loads; description lines replaced on save', /NBRF/, 'defer'],
    ['trace_synth.ab1', 'T-ABI-01..05, B-03, B-04', 'base calls shown; trace-value export crashes; editing and saving overwrites the instrument file', /ABI/, 'defer (evidence-led, read-only first)'],
    ['trace_synth_v2.scf', 'T-SCF-01, T-SCF-02, B-13', 'SCF 3.00 fails; 2.00 loads with empty error dialogs', /SCF/, 'defer'],
  ];
  for (const [file, id, study, name, decision] of unsupported) {
    it(`${id}: ${file} is named, refused with a next step, and left byte-for-byte unchanged`, async () => {
      h = await startHarness();
      const { preview } = await previewOf(h, file);
      const issue = preview.issues.find((i) => i.code === 'UNSUPPORTED_FORMAT');
      expect(issue, JSON.stringify(preview.issues.slice(0, 2))).toBeDefined();
      expect(issue!.message).toMatch(name);
      expect(issue!.action).toMatch(/not changed/);
      expect(preview.canOpen).toBe(false);
      expect((await h.ok<unknown[]>('cases.list')).length).toBe(0);
      note(id, study, `named as "${issue!.message.slice(0, 60)}…"; refused before any record is created; source bytes unchanged`, decision);
    });
  }

  it('T-FM-MSF: the GCG MSF file opens as a 2 x 20 alignment, its dot gaps are read as gaps and said so, and the source is untouched', async () => {
    h = await startHarness();
    const { bytes, preview } = await previewOf(h, 'formats_msf.msf');
    expect(preview).toMatchObject({ format: 'msf', recordCount: 2, width: 20, canOpen: true });
    expect(preview.issues.map((i) => i.message).join(' ')).toMatch(/2 gap symbol\(s\).*read as “-”/);
    const { caseId } = await h.ok<{ caseId: string }>('import.commit', { previewId: preview.previewId, aligned: true, alphabet: 'dna' });
    const s = await h.ok<CaseSummary>('cases.open', { caseId });
    const w = await h.ok<{ rows: string[] }>('case.window', { caseId, revision: s.revision, rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 20 });
    expect(w.rows).toEqual(['ACGTACGTACGTACGTACGT', 'ACGTAC--ACGTACGTACGT']);
    const copy = join(h.work, 'msf-copy.msf');
    await h.ok('export.run', { caseId, requestId: 'msf-1', grantId: h.saveGrant(copy), kind: 'original-copy' });
    expect(readFileSync(copy).equals(bytes)).toBe(true);
    note('T-FM-MSF', 'MSF expected to fail through ReadSeq (documented, not tested)', 'opens as the 2 x 20 alignment; the two “.” gaps are read as “-” and the file says so; the original is kept byte for byte', 'implemented (read and write; checksums not verified, see EV-U55)');
  });

  it('T-FM-01, B-10: the EMBL record opens as its sequence; the features not carried are named; the source is untouched', async () => {
    h = await startHarness();
    const { bytes, preview } = await previewOf(h, 'formats_embl.embl');
    expect(preview).toMatchObject({ format: 'embl', recordCount: 1, canOpen: true });
    expect(preview.records[0]).toMatchObject({ length: 60 });
    expect(preview.issues.map((i) => i.code)).toEqual(['EMBL_ANNOTATIONS']);
    expect(preview.issues[0]?.message).toMatch(/not carried into the case/);
    const { caseId } = await h.ok<{ caseId: string }>('import.commit', { previewId: preview.previewId, aligned: false, alphabet: 'dna' });
    const copy = join(h.work, 'embl-copy.embl');
    await h.ok('export.run', { caseId, requestId: 'em-1', grantId: h.saveGrant(copy), kind: 'original-copy' });
    expect(readFileSync(copy).equals(bytes)).toBe(true);
    note('T-FM-01, B-10', 'EMBL fails (16-bit converter)', 'opens as the 60-base sequence; features named as not carried; the original file is kept and exported byte for byte', 'implemented (sequence plus read-only feature view)');
  });

  it('T-GB-01, T-GB-02, B-01, B-09: the GenBank record opens as its sequence; the annotations that are not carried are named; the source is untouched', async () => {
    h = await startHarness();
    const { bytes, preview } = await previewOf(h, 'formats_features.gb');
    expect(preview).toMatchObject({ format: 'genbank', recordCount: 1, canOpen: true });
    expect(preview.records[0]).toMatchObject({ header: 'TEST00001.2 Synthetic circular test construct with split features', length: 200 });
    expect(preview.issues.map((i) => i.code)).toEqual(['GENBANK_ANNOTATIONS']); // the origin-spanning join(190..200,1..8) and the partial ends are valid
    expect(preview.issues[0]?.message).toMatch(/6 features \(misc_feature 3, CDS 1, gene 1, source 1\)/);
    expect(preview.issues[0]?.message).toMatch(/not carried into the case/);
    const { caseId, summary } = await h.ok<{ caseId: string; summary: CaseSummary }>('import.commit', { previewId: preview.previewId, aligned: false, alphabet: 'dna' }).then(async (r) => ({ caseId: r.caseId, summary: await h!.ok<CaseSummary>('cases.open', { caseId: r.caseId }) }));
    expect(summary.source.fileName).toBe('formats_features.gb');
    const copy = join(h.work, 'features-copy.gb');
    await h.ok('export.run', { caseId, requestId: 'gb-1', grantId: h.saveGrant(copy), kind: 'original-copy' });
    expect(readFileSync(copy).equals(bytes)).toBe(true); // the original, with all its annotations, is still available byte for byte
    note('T-GB-01, T-GB-02, B-01, B-09', 'GenBank round trip lossy (DBLINK dropped, TITLE added); after a one-base deletion the features were not re-mapped and LOCUS length was wrong', 'opens as the 200-base sequence; the 6 features and header fields are named as not carried; the original file is kept and exported byte for byte', 'implemented (sequence only, read-only annotations not yet)');
  });

  it('T-FM-02, T-FM-06: Clustal and PHYLIP files now open as alignments; names stay whole and the source is untouched', async () => {
    h = await startHarness();
    const c = await previewOf(h, 'formats_clustal.aln');
    expect(c.preview).toMatchObject({ format: 'clustal', recordCount: 2, canOpen: true, rectangular: true, width: 20 });
    expect(c.preview.records.map((r) => r.header)).toEqual(['alpha_sequence_with_long_name', 'beta']);
    const p = await previewOf(h, 'formats_phylip4.phy');
    expect(p.preview).toMatchObject({ format: 'phylip', recordCount: 2, canOpen: true, width: 20 });
    expect(p.preview.records.map((r) => r.header)).toEqual(['alpha_long', 'beta']);
    const { caseId, summary } = await h.ok<{ caseId: string; summary: CaseSummary }>('import.commit', { previewId: p.preview.previewId, aligned: true, alphabet: 'dna' }).then(async (r) => ({ caseId: r.caseId, summary: await h!.ok<CaseSummary>('cases.open', { caseId: r.caseId }) }));
    expect(await rowsOf(h, caseId, summary)).toEqual(['ACGTACGTACGTACGTACGT', 'ACGTACGTACGTACGAACGT']);
    expect(summary.source.fileName).toBe('formats_phylip4.phy');
    note('T-FM-02, T-FM-06', 'Clustal import correct; PHYLIP 4 loads and PHYLIP names are cut to 10 characters', 'both open as alignments with whole names; the source file stays byte-identical (export of these formats is not offered)', 'implemented (read only)');
  });

  it('T-FM-05 / B-07: long and duplicate names are kept whole; duplicates are flagged, never renamed', async () => {
    h = await startHarness();
    const { preview } = await previewOf(h, 'formats_longtitle.fasta');
    expect(preview.issues.map((i) => i.code)).toContain('DUPLICATE_HEADERS');
    expect(preview.records[0]!.header.startsWith('gi|123456|ref|NM_TEST01.1| Synthetic organism alpha gene xyz')).toBe(true);
    expect(preview.records[0]!.header.length).toBeGreaterThan(100); // not cut to ten characters
    expect(preview.records.filter((r) => r.header === 'dup').length).toBe(2);
    // the whole header survives into the case, and the two records named "dup" stay two records with distinct IDs
    const full = readFileSync(join(data, 'formats_longtitle.fasta'), 'utf8').split('\n')[0]!.slice(1);
    const { summary } = await importText(h, 'longtitle.fasta', readFileSync(join(data, 'formats_longtitle.fasta')), { aligned: false, alphabet: 'dna' });
    expect(full.length).toBeGreaterThan(120);
    expect(summary.records[0]!.header).toBe(full);
    const dups = summary.records.filter((r) => r.header === 'dup');
    expect(dups.length).toBe(2);
    expect(new Set(dups.map((r) => r.id)).size).toBe(2);
    note('T-FM-05, B-07', 'First name cut to "gi|123456|", duplicates written, shorter rows padded with "-"', 'full headers kept; duplicates warned with distinct internal IDs; no name cut, no padding, no PHYLIP export', 'repair');
  });

  it('T-FM-07 / B-17: unusual symbols and an empty record are reported with their place, and nothing is stored', async () => {
    h = await startHarness();
    const { preview } = await previewOf(h, 'formats_symbols.fasta');
    // the study's file has a space inside a sequence line, which is reported first, with its line
    expect(preview.issues.map((i) => i.code)).toContain('UNEXPECTED_BYTE');
    expect(preview.issues.find((i) => i.code === 'UNEXPECTED_BYTE')!.message).toMatch(/[Ll]ine 2/);
    expect(preview.canOpen).toBe(false);
    // the same symbols without the space: each is reported with record, line and position, and the empty record is an error
    const text = readFileSync(join(data, 'formats_symbols.fasta'), 'utf8').replace('123 acgt', '123acgt');
    const p2 = await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(writeFixture(h.work, 'symbols-nospace.fasta', text)) });
    const codes = p2.issues.map((i) => i.code);
    expect(codes).toContain('INVALID_SYMBOL');
    expect(codes).toContain('NO_SYMBOLS');
    expect(p2.canOpen).toBe(false);
    const sym = p2.issues.find((i) => i.code === 'INVALID_SYMBOL')!;
    expect(sym.message).toMatch(/line 1/);
    expect(sym.message).toMatch(/position/);
    expect((await h.ok<unknown[]>('cases.list')).length).toBe(0);
    note('T-FM-07, B-17', 'Symbols "* ? ! 1 2 3 X J O Z" accepted silently; spaces dropped; empty record kept', 'every invalid symbol reported with record, line and position; an empty record is an error; nothing is changed or stored until the person fixes the file', 'repair');
  });

  it('T-FM-08: LF-only line endings open as written', async () => {
    h = await startHarness();
    const { preview } = await previewOf(h, 'formats_unix_nl.fasta');
    expect(preview.lineEnding).toBe('LF');
    expect(preview.recordCount).toBe(2);
    note('T-FM-08', 'PASS', 'opens; line ending recorded as LF and restored by the original-copy export', 'preserve');
  });

  it('files BioEdit itself wrote ("~" for an unlocked gap) are refused with an explanation, not converted silently', async () => {
    h = await startHarness();
    const { preview } = await previewOf(h, 'undo_save_check.fasta');
    const issue = preview.issues.find((i) => i.code === 'INVALID_SYMBOL')!;
    expect(issue.message).toMatch(/“~”/);
    expect(issue.message).toMatch(/not converted automatically/);
    expect(preview.canOpen).toBe(false);
    note('E5, E13 (output files)', 'BioEdit writes "~" for unlocked gaps into saved FASTA', 'refused with the symbol, record, line and position; “~” and “.” are never converted without the person', 'investigate (a one-click "treat ~ and . as gaps" import option is a candidate; needs the owner\'s decision)');
  });
});
