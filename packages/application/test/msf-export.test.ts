/**
 * MSF and Stockholm export through the application layer: bytes, the checks the export makes on its own file (including the
 * checksum re-computation), every refusal, the repeated request, an edited revision, and the files read back as new cases and by
 * Biopython. Without python3 and Biopython only the comparisons with Biopython are skipped.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gcgChecksum, serializeMsf, serializeStockholm } from '@seqstudio/adapters';
import type { CaseSummary, CommitResult, ExportResult, ImportPreview, PreviewResult } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });
const hasBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;

let n = 0;
const DNA = '>s1 first\nACGT-ACGTAC' + 'GT'.repeat(30) + '\n>s2 second\nACGTTACG--A' + 'GT'.repeat(30) + '\n>third\nNNGT-ACGTAC' + 'CA'.repeat(30) + '\n';
const DUP = DNA.replace('>s1 first', '>seq one').replace('>s2 second', '>seq two');
const rowsOf = async (harness: Harness, caseId: string, s: Pick<CaseSummary, 'revision' | 'records' | 'width'>) =>
  (await harness.ok<{ rows: string[] }>('case.window', { caseId, revision: s.revision, rowStart: 0, rowEnd: s.records.length, colStart: 0, colEnd: s.width })).rows;
const exportTo = async (harness: Harness, caseId: string, file: string, kind: 'msf' | 'stockholm', extra: Record<string, unknown> = {}) => {
  const path = join(harness.work, file);
  const result = await harness.ok<ExportResult>('export.run', { caseId, requestId: `mx-${++n}`, grantId: harness.saveGrant(path), kind, nameMode: 'first-word', ...extra });
  return { path, result, text: readFileSync(path, 'utf8') };
};
const failed = (r: ExportResult) => r.checks.filter((c) => !c.passed).map((c) => c.name);

describe('MSF export', () => {
  it('writes the file, verifies it by reading it again (checksums included) and leaves the case and its source untouched', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'a.fasta', DNA);
    const rows = await rowsOf(h, caseId, summary);
    const { result, text } = await exportTo(h, caseId, 'a.msf', 'msf');
    expect(result.verified).toBe(true);
    expect(failed(result)).toEqual([]);
    expect(result.sourceUnchanged).toBe(true);
    expect(result.checks.map((c) => c.name)).toEqual(expect.arrayContaining(['Names usable in this format', 'Sequence checksums verified on re-reading', 'Rows, order and headers match the revision', 'Gap columns preserved']));
    expect(result.checks.find((c) => c.name === 'Names usable in this format')?.detail).toMatch(/2 of 3 names were shortened to their first word/);
    expect(text).toBe(serializeMsf(['s1', 's2', 'third'], rows, 'N').toString());
    expect(text.startsWith('!!NA_MULTIPLE_ALIGNMENT 1.0\n\n   MSF: 71  Type: N  Check: 0  ..\n')).toBe(true);
    expect(result.notes?.join(' ')).toMatch(/Gaps are written as “\.”/);
    expect(await rowsOf(h, caseId, await h.ok<CaseSummary>('cases.open', { caseId }))).toEqual(rows);
  });
  it('refuses two names that are the same after the first word, and a name with a space unless the first word is asked for', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'a.fasta', DUP);
    const dup = await h.call('export.run', { caseId, requestId: 'mx-dup', grantId: h.saveGrant(join(h.work, 'dup.msf')), kind: 'msf', nameMode: 'first-word' });
    expect(dup.ok).toBe(false);
    if (!dup.ok) { expect(dup.error.code).toBe('UNSUPPORTED'); expect(dup.error.message).toMatch(/Records 1 and 2 would both be named “seq”/); }
    const whole = await h.call('export.run', { caseId, requestId: 'mx-whole', grantId: h.saveGrant(join(h.work, 'whole.msf')), kind: 'msf' });
    expect(whole.ok).toBe(false);
    if (!whole.ok) expect(whole.error.message).toMatch(/contains a space/);
  });
  it('writes a protein alignment as Type P with AA in the first line, and refuses an unspecified alphabet', async () => {
    h = await startHarness();
    const p = await importText(h, 'p.fasta', '>p1\nMKV-LAAGTRSE\n>p2\nMKVILAAGTRSE\n', { alphabet: 'protein' });
    const { result, text } = await exportTo(h, p.caseId, 'p.msf', 'msf');
    expect(result.verified).toBe(true);
    expect(text.split('\n')[0]).toBe('!!AA_MULTIPLE_ALIGNMENT 1.0');
    expect(text).toContain('Type: P');
    expect(text).toContain('p1  MKV.LAAGTR SE');
    const u = await importText(h, 'u.fasta', '>a\nACGT-\n>b\nACGTA\n', { alphabet: 'unknown' });
    const r = await h.call('export.run', { caseId: u.caseId, requestId: 'mx-unk', grantId: h.saveGrant(join(h.work, 'u.msf')), kind: 'msf' });
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.error.code).toBe('UNSUPPORTED'); expect(r.error.message).toMatch(/nucleotide or protein/); expect(r.error.action).toMatch(/DNA, RNA or protein/); }
    // Stockholm does not need a type
    const s = await exportTo(h, u.caseId, 'u.sto', 'stockholm');
    expect(s.result.verified).toBe(true);
  });
  it('refuses a case that is not aligned, for both formats, and writes nothing', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'x.fasta', '>a\nACGT\n>b\nACG\n', { aligned: false });
    for (const [kind, file, msg] of [['msf', 'x.msf', /An MSF file holds an alignment/], ['stockholm', 'x.sto', /A Stockholm file holds an alignment/]] as const) {
      const r = await h.call('export.run', { caseId, requestId: `mx-${file}`, grantId: h.saveGrant(join(h.work, file)), kind });
      expect(r.ok).toBe(false);
      if (!r.ok) { expect(r.error.code).toBe('UNSUPPORTED'); expect(r.error.message).toMatch(msg); expect(r.error.action).toMatch(/Export FASTA instead/); }
    }
  });
  it('exports the revision asked for, and a repeated request returns the same result while another payload is refused', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'a.fasta', '>one\nACGTACGT\n>two\nACGTACGT\n');
    const before = await rowsOf(h, caseId, summary);
    const p = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'insertGaps', recordId: summary.records[0]!.id, at: 2, count: 2, strategy: 'add-columns' } });
    await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'mx-e1', previewId: p.previewId });
    const now = await h.ok<CaseSummary>('cases.open', { caseId });
    const after = await rowsOf(h, caseId, now);
    expect(after).not.toEqual(before);
    const cur = await exportTo(h, caseId, 'cur.msf', 'msf');
    expect(cur.text).toBe(serializeMsf(['one', 'two'], after, 'N').toString());
    const old = await exportTo(h, caseId, 'old.sto', 'stockholm', { revision: summary.revision });
    expect(old.text).toBe(serializeStockholm(['one', 'two'], before).toString());
    const grantId = h.saveGrant(join(h.work, 'rep.msf'));
    const a = await h.ok<ExportResult>('export.run', { caseId, requestId: 'mx-rep', grantId, kind: 'msf' });
    const b = await h.ok<ExportResult>('export.run', { caseId, requestId: 'mx-rep', grantId, kind: 'msf' });
    expect(b).toEqual(a);
    const c = await h.call('export.run', { caseId, requestId: 'mx-rep', grantId, kind: 'stockholm' });
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.error.code).toBe('REQUEST_REUSED');
  });
  it('writes a file that opens again as the same alignment: names, rows, and an MSF checksum verdict of "all match"', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'a.fasta', '>x1\nACGT-ACGTAC\n>x2\nACGTTAC--AC\n>x3\nacgtNACGT-C\n');
    const rows = await rowsOf(h, caseId, summary);
    for (const [kind, file, format] of [['msf', 'rt.msf', 'msf'], ['stockholm', 'rt.sto', 'stockholm']] as const) {
      const out = await exportTo(h, caseId, file, kind);
      const back = await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(out.path) });
      expect(back.format).toBe(format);
      expect(back.canOpen).toBe(true);
      expect(back.records.map((r) => r.header)).toEqual(['x1', 'x2', 'x3']);
      expect(back.recordCount).toBe(3);
      if (kind === 'msf') expect(back.issues.map((i) => i.code)).toEqual(expect.arrayContaining(['MSF_CHECKSUM_OK', 'MSF_GAPS']));
      const { caseId: id2 } = await h.ok<{ caseId: string }>('import.commit', { previewId: back.previewId, aligned: true, alphabet: 'dna' });
      const s2 = await h.ok<CaseSummary>('cases.open', { caseId: id2 });
      expect(await rowsOf(h, id2, s2)).toEqual(rows);
    }
  });
  it.skipIf(!hasBio)('writes files that Biopython MsfIO and StockholmIO read to the same names and rows, with its own gcg() checksums', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'a.fasta', DNA.replace(/>s1 first/, '>s1').replace(/>s2 second/, '>s2'));
    const rows = await rowsOf(h, caseId, summary);
    const code = [
      'import sys,json,re', 'from Bio import AlignIO', 'from Bio.SeqUtils.CheckSum import gcg',
      'a=AlignIO.read(sys.argv[1],sys.argv[2])', 'raw=open(sys.argv[1]).read()',
      'checks=[int(m.group(1)) for m in re.finditer(r"^ Name: \\S+\\s+Len:\\s+\\d+\\s+Check:\\s+(\\d+)", raw, re.M)]',
      'ok=(sys.argv[2]!="msf") or checks==[gcg(str(r.seq).replace("-",".")) for r in a]',
      'print(json.dumps([[r.id for r in a],[str(r.seq) for r in a],ok]))',
    ].join('\n');
    for (const [kind, file, fmt] of [['msf', 'bio.msf', 'msf'], ['stockholm', 'bio.sto', 'stockholm']] as const) {
      const out = await exportTo(h, caseId, file, kind);
      const r = spawnSync('python3', ['-I', '-c', code, out.path, fmt], { encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(0);
      const [ids, seqs, ok] = JSON.parse(r.stdout) as [string[], string[], boolean];
      expect(ids).toEqual(['s1', 's2', 'third']);
      expect(seqs).toEqual(rows);
      expect(ok).toBe(true);
    }
  });
});

describe('Stockholm export', () => {
  it('writes the file exactly as the writer defines it, verified, with no note about ignored lines when it is read again', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'a.fasta', '>one\nACGT-A\n>two\nACGTTA\n');
    const rows = await rowsOf(h, caseId, summary);
    const { result, text } = await exportTo(h, caseId, 'a.sto', 'stockholm');
    expect(result.verified).toBe(true);
    expect(failed(result)).toEqual([]);
    expect(result.notes).toBeUndefined();
    expect(text).toBe(serializeStockholm(['one', 'two'], rows).toString());
    expect(text).toBe('# STOCKHOLM 1.0\n\none  ACGT-A\ntwo  ACGTTA\n//\n');
    expect(result.checks.map((c) => c.name)).not.toContain('Sequence checksums verified on re-reading');
  });
  it('refuses a name that would be read as markup', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'a.fasta', '>#=GF note\nACGT\n>two\nACGA\n');
    const r = await h.call('export.run', { caseId, requestId: 'mx-hash', grantId: h.saveGrant(join(h.work, 'hash.sto')), kind: 'stockholm', nameMode: 'first-word' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toMatch(/comment or as the end of the alignment/);
  });
});

describe('the checksum is the one the export itself checks', () => {
  it('equals gcgChecksum over the text as written', () => {
    const t = serializeMsf(['a'], ['AC-GT'], 'N').toString();
    expect(t).toContain(`Check: ${String(gcgChecksum('AC.GT')).padStart(4)}`);
  });
});
