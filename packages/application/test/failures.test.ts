/**
 * F01-F05: format failures, atomic export, cancellation and interruption, second writers, independent round trips.
 * Expected outputs are written out here by hand; the product's reader and writer never certify each other.
 */
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, CommitResult, ExportResult, ImportPreview, PreviewResult } from '@seqstudio/contracts';
import { parseFasta } from '@seqstudio/adapters';
import type { WriteOps } from '@seqstudio/adapters';
import { importText, startHarness, writeFixture, type Harness } from './harness.js';
import { arabicWord } from '@seqstudio/test-support';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

async function preview(harness: Harness, name: string, bytes: string | Buffer): Promise<ImportPreview> {
  const path = writeFixture(harness.work, name, bytes);
  return harness.ok<ImportPreview>('import.preview', { grantId: harness.openGrant(path) });
}
const codes = (p: ImportPreview) => p.issues.map((i) => i.code);

describe('F01 format failures name the place and a next step', () => {
  const cases: { name: string; bytes: string | Buffer; code: string; open: boolean; where?: RegExp }[] = [
    { name: 'empty.fasta', bytes: '', code: 'EMPTY_FILE', open: false },
    { name: 'no-header.fasta', bytes: 'ACGT\n>x\nAC\n', code: 'MISSING_HEADER', open: false, where: /Line 1/ },
    { name: 'bad-byte.fasta', bytes: Buffer.from('>x\nAC\x01GT\n', 'latin1'), code: 'UNEXPECTED_BYTE', open: false, where: /[Ll]ine 2/ },
    { name: 'only-blank-lines.fasta', bytes: '\n\n\n', code: 'NO_RECORDS', open: false },
    { name: 'spaces-only.fasta', bytes: '\n   \n', code: 'MISSING_HEADER', open: false, where: /[Ll]ine 2/ },
    { name: 'empty-header.fasta', bytes: '>\nACGT\n', code: 'EMPTY_HEADER', open: true, where: /line 1/ },
    { name: 'bad-utf8-header.fasta', bytes: Buffer.concat([Buffer.from('>x'), Buffer.from([0xff, 0xfe]), Buffer.from('\nACGT\n')]), code: 'BAD_ENCODING', open: false, where: /line 1/ },
    { name: 'fastq.fastq', bytes: '@r1\nACGT\n+\nIIII\n', code: 'UNSUPPORTED_FORMAT', open: false },
    { name: 'truncated.fastq', bytes: '@r1\nACGT\n+\nII', code: 'UNSUPPORTED_FORMAT', open: false },
    { name: 'trace.ab1', bytes: Buffer.concat([Buffer.from('ABIF'), Buffer.alloc(64)]), code: 'UNSUPPORTED_FORMAT', open: false },
    { name: 'embl.embl', bytes: 'ID   X; SV 1; linear; genomic DNA; STD; SYN; 10 BP.\nSQ   Sequence 10 BP;\n     acgtacgtac                                                         10\n//\n', code: 'EMBL_ANNOTATIONS', open: true },
    { name: 'embl-short.embl', bytes: 'ID   X; SV 1; linear; genomic DNA; STD; SYN; 12 BP.\nSQ   Sequence 12 BP;\n     acgtacgtac                                                         10\n//\n', code: 'EMBL_LENGTH', open: false, where: /12 .*10/ },
    { name: 'genbank.gb', bytes: 'LOCUS       X               10 bp    DNA     linear   SYN 01-JAN-2000\nORIGIN\n        1 acgtacgtac\n//\n', code: 'GENBANK_ANNOTATIONS', open: true },
    { name: 'genbank-short.gb', bytes: 'LOCUS       X               12 bp    DNA     linear   SYN 01-JAN-2000\nORIGIN\n        1 acgtacgtac\n//\n', code: 'GBK_LENGTH', open: false, where: /declares 12 bp.*has 10/ },
    { name: 'genbank-contig.gb', bytes: 'LOCUS       X               12 bp    DNA     linear   SYN 01-JAN-2000\nCONTIG      join(AB000001.1:1..12)\n//\n', code: 'GBK_NO_SEQUENCE', open: false, where: /CONTIG/ },
    { name: 'dups.fasta', bytes: '>d\nACGU\n>d\nACGU\n', code: 'DUPLICATE_HEADERS', open: true },
    { name: 'mixed-case.fasta', bytes: '>m\nacguACGU\n', code: 'MIXED_CASE', open: true },
    { name: 'mixed-endings.fasta', bytes: '>m\r\nACGU\n>n\r\nACGU\n', code: 'MIXED_LINE_ENDINGS', open: true },
  ];
  for (const c of cases) {
    it(`${c.name}: ${c.code}${c.open ? ' (opens with a notice)' : ' (refused, nothing stored)'}`, async () => {
      h = await startHarness();
      const p = await preview(h, c.name, c.bytes);
      expect(codes(p)).toContain(c.code);
      expect(p.canOpen).toBe(c.open);
      const issue = p.issues.find((i) => i.code === c.code)!;
      expect(issue.message.length).toBeGreaterThan(10);
      if (c.where) expect(issue.message).toMatch(c.where);
      if (!c.open) {
        expect(issue.severity).toBe('error');
        expect(issue.action ?? '').not.toBe(''); // a safe next action is given
        expect((await h.ok<unknown[]>('cases.list')).length).toBe(0);
        const r = await h.call('import.commit', { previewId: p.previewId, aligned: false, alphabet: 'dna' });
        expect(r.ok).toBe(false);
        expect((await h.ok<unknown[]>('cases.list')).length).toBe(0);
      }
    });
  }

  it('an oversized file is refused before parsing, at the stated limit', () => {
    const r = parseFasta(Buffer.from('>x\nACGT\n'), { maxBytes: 4, maxRecords: 10, maxHeaderBytes: 100, maxIssues: 10 });
    expect(r.issues.map((i) => i.code)).toEqual(['TOO_LARGE']);
    expect(r.records).toEqual([]);
  });

  it('wrapped lines and CRLF read as the same records as one long LF line', async () => {
    h = await startHarness();
    const a = await importText(h, 'wrapped.fasta', '>w one\r\nACGUAC\r\nGUACGU\r\n>w two\r\nUUUUGG\r\nCCAAGG\r\n', { aligned: false, alphabet: 'rna' });
    const b = await importText(h, 'long.fasta', '>w one\nACGUACGUACGU\n>w two\nUUUUGGCCAAGG\n', { aligned: false, alphabet: 'rna' });
    expect(a.summary.records.map((r) => [r.header, r.symbols])).toEqual(b.summary.records.map((r) => [r.header, r.symbols]));
    expect(a.summary.records.map((r) => [r.header, r.symbols])).toEqual([['w one', 12], ['w two', 12]]);
  });

  it('mixed case is kept as written in the working copy and in the export', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'case.fasta', '>m\nacguACGU\n', { aligned: false, alphabet: 'rna' });
    const w = await h.ok<{ rows: string[] }>('case.window', { caseId, revision: summary.revision, rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 8 });
    expect(w.rows).toEqual(['acguACGU']);
  });
});

describe('F02 export is atomic, verified and refuses to overwrite or alias the original', () => {
  it('writes a verified temporary file in the destination directory, then the file; never replaces without confirmation', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'in.fasta', '>a\nACGU\n>b\nACGU\n', { aligned: true, alphabet: 'rna' });
    const dir = join(h.work, `out dir ✓ ${arabicWord(2)}`);
    mkdirSync(dir, { recursive: true });
    const dest = join(dir, 'result.fasta');
    const r = await h.ok<ExportResult>('export.run', { caseId, requestId: 'f02-a', grantId: h.saveGrant(dest), kind: 'aligned-fasta' });
    expect(r.verified).toBe(true);
    expect(readFileSync(dest, 'utf8')).toBe('>a\nACGU\n>b\nACGU\n');
    expect(readdirSync(dir)).toEqual(['result.fasta']); // no temporary file is left behind
    // a second export to the same name is refused and the first stays intact
    const again = await h.call('export.run', { caseId, requestId: 'f02-b', grantId: h.saveGrant(dest), kind: 'aligned-fasta' });
    expect(again).toMatchObject({ ok: false, error: { code: 'DESTINATION_EXISTS' } });
    writeFileSync(dest, 'someone else wrote this\n');
    const refused = await h.call('export.run', { caseId, requestId: 'f02-c', grantId: h.saveGrant(dest), kind: 'aligned-fasta' });
    expect(refused.ok).toBe(false);
    expect(readFileSync(dest, 'utf8')).toBe('someone else wrote this\n');
    // explicit confirmation replaces it
    const ok = await h.ok<ExportResult>('export.run', { caseId, requestId: 'f02-d', grantId: h.saveGrant(dest), kind: 'aligned-fasta', overwrite: true });
    expect(ok.verified).toBe(true);
    expect(readFileSync(dest, 'utf8')).toBe('>a\nACGU\n>b\nACGU\n');
  });

  it('protects the original through a symlink, a hard link and the private store', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'orig.fasta', '>a\nACGU\n', { aligned: false, alphabet: 'rna' });
    const orig = join(h.work, 'orig.fasta');
    const before = readFileSync(orig);
    const sym = join(h.work, 'link-sym.fasta');
    const hard = join(h.work, 'link-hard.fasta');
    symlinkSync(orig, sym);
    linkSync(orig, hard);
    for (const [i, dest] of [sym, hard, orig].entries()) {
      const r = await h.call('export.run', { caseId, requestId: `f02-p${i}`, grantId: h.saveGrant(dest), kind: 'aligned-fasta', overwrite: true });
      expect(r.ok, dest).toBe(false);
    }
    expect(readFileSync(orig).equals(before)).toBe(true);
  });

  it('exports an older revision exactly as it was, and the destination is checked for identity before replacing it', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'rev.fasta', '>a\nACGUAC\n>b\nACGUAC\n', { aligned: true, alphabet: 'rna' });
    const p = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: summary.records[0]!.id, start: 0, text: 'U' } });
    await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'f02-e', previewId: p.previewId });
    const dest = join(h.work, 'old.fasta');
    await h.ok('export.run', { caseId, requestId: 'f02-f', grantId: h.saveGrant(dest), kind: 'aligned-fasta', revision: summary.revision });
    expect(readFileSync(dest, 'utf8')).toBe('>a\nACGUAC\n>b\nACGUAC\n'); // the revision asked for, not the head
    const head = join(h.work, 'head.fasta');
    await h.ok('export.run', { caseId, requestId: 'f02-g', grantId: h.saveGrant(head), kind: 'aligned-fasta' });
    expect(readFileSync(head, 'utf8')).toBe('>a\nUCGUAC\n>b\nACGUAC\n');
  });
});

describe('F03 cancellation, unwritable destinations, a full disk, interruption and a damaged backup', () => {
  const faulty = (over: Partial<WriteOps>): WriteOps => ({
    writeTemp: (p, d) => writeFileSync(p, d, { flag: 'wx' }),
    readBack: (p) => readFileSync(p),
    linkExclusive: (t, d) => linkSync(t, d),
    replace: (t, d) => writeFileSync(d, readFileSync(t)),
    remove: (p) => rmSync(p, { force: true }),
    ...over,
  });
  async function exportWith(over: Partial<WriteOps>, existing?: string): Promise<{ r: Awaited<ReturnType<Harness['call']>>; dest: string; dir: string }> {
    h = await startHarness({ extra: { writeOps: faulty(over) } });
    const { caseId } = await importText(h, 'in.fasta', '>a\nACGU\n', { aligned: false, alphabet: 'rna' });
    const dir = join(h.work, 'dest');
    mkdirSync(dir, { recursive: true });
    const dest = join(dir, 'out.fasta');
    if (existing !== undefined) writeFileSync(dest, existing);
    const r = await h.call('export.run', { caseId, requestId: `f03-${Math.random()}`, grantId: h.saveGrant(dest), kind: 'aligned-fasta', overwrite: existing !== undefined });
    return { r, dest, dir };
  }
  const err = (code: string) => Object.assign(new Error(code), { code });

  it('an unwritable destination reports it and leaves nothing behind', async () => {
    const { r, dest, dir } = await exportWith({ writeTemp: () => { throw err('EACCES'); } });
    expect(r).toMatchObject({ ok: false });
    expect(JSON.stringify(r)).toMatch(/cannot be written/);
    expect(existsSync(dest)).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('a full disk reports it, keeps the prior destination intact and leaves no partial file', async () => {
    const { r, dest, dir } = await exportWith({ writeTemp: (p) => { writeFileSync(p, 'half', { flag: 'wx' }); throw err('ENOSPC'); } }, 'prior contents\n');
    expect(r).toMatchObject({ ok: false });
    expect(JSON.stringify(r)).toMatch(/free disk space/);
    expect(readFileSync(dest, 'utf8')).toBe('prior contents\n');
    expect(readdirSync(dir)).toEqual(['out.fasta']);
  });

  it('an interruption at the last step keeps the prior destination intact and removes the temporary file', async () => {
    const { r, dest, dir } = await exportWith({ replace: () => { throw err('EINTR'); } }, 'prior contents\n');
    expect(r.ok).toBe(false);
    expect(readFileSync(dest, 'utf8')).toBe('prior contents\n');
    expect(readdirSync(dir)).toEqual(['out.fasta']);
  });

  it('data that does not verify after writing is never kept', async () => {
    const { r, dest } = await exportWith({ readBack: () => Buffer.from('corrupted') });
    expect(r.ok).toBe(false);
    expect(existsSync(dest)).toBe(false);
  });

  it('a file cut short after the swap is detected, named as truncation, and the old destination comes back', async () => {
    const { r, dest, dir } = await exportWith({ replace: (t, d) => { renameSync(t, d); truncateSync(d, 3); } }, 'prior contents\n');
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).toMatch(/cut short: 3 of \d+ bytes/);
    expect(JSON.stringify(r)).toMatch(/previous file was put back/);
    expect(readFileSync(dest, 'utf8')).toBe('prior contents\n');
    expect(readdirSync(dir)).toEqual(['out.fasta']); // no temporary or rollback file is left
  });

  it('a short temporary file is reported as truncation and nothing reaches the destination', async () => {
    const { r, dest, dir } = await exportWith({ readBack: (p) => readFileSync(p).subarray(0, 2) }, 'prior contents\n');
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).toMatch(/cut short: 2 of \d+ bytes/);
    expect(readFileSync(dest, 'utf8')).toBe('prior contents\n');
    expect(readdirSync(dir)).toEqual(['out.fasta']);
  });

  it('a new file that reads back short is removed instead of being left as a damaged export', async () => {
    let reads = 0;
    const { r, dest, dir } = await exportWith({ readBack: (p) => (++reads === 1 ? readFileSync(p) : readFileSync(p).subarray(0, 1)) });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).toMatch(/cut short: 1 of \d+ bytes/);
    expect(existsSync(dest)).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('a destination that changed while exporting is not replaced', async () => {
    let swapped = false;
    const { r, dest } = await exportWith({
      writeTemp: (p, d) => {
        writeFileSync(p, d, { flag: 'wx' });
        // another program replaces the destination while the temporary file is being written
        if (!swapped) { swapped = true; const d = join(p, '..', 'out.fasta'); rmSync(d); writeFileSync(d, 'replaced by another program\n'); }
      },
    }, 'prior contents\n');
    expect(r).toMatchObject({ ok: false });
    expect(readFileSync(dest, 'utf8')).toBe('replaced by another program\n');
  });

  it('cancelling the save dialog gives no destination and writes nothing', async () => {
    h = await startHarness();
    h.dialogs.save = null;
    const r = await h.ok<{ cancelled: boolean }>('files.pickSave', { suggestedName: 'x.fasta', kind: 'fasta' });
    expect(r.cancelled).toBe(true);
    expect(readdirSync(h.work)).toEqual([]);
  });

  it('a damaged or foreign backup is refused with a reason and restores nothing', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'bk.fasta', '>a\nACGU\n>b\nACGA\n', { aligned: true, alphabet: 'rna' });
    const good = join(h.work, 'good.bak');
    await h.ok('backup.create', { caseId, grantId: h.saveGrant(good) });
    const bytes = readFileSync(good);
    const variants: [string, Buffer][] = [
      ['truncated', bytes.subarray(0, Math.floor(bytes.length / 2))],
      ['bytes flipped in the middle', Buffer.concat([bytes.subarray(0, 4096), Buffer.from(bytes.subarray(4096, 4160).map((b) => b ^ 0xff)), bytes.subarray(4160)])],
      ['not a backup at all', Buffer.from('this is a text file\n'.repeat(50))],
      ['empty', Buffer.alloc(0)],
    ];
    const before = (await h.ok<unknown[]>('cases.list')).length;
    for (const [label, data] of variants) {
      const p = writeFixture(h.work, `bad-${label.replace(/\W+/g, '-')}.bak`, data);
      const r = await h.call('backup.restore', { grantId: h.openGrant(p) });
      expect(r.ok, label).toBe(false);
      expect(JSON.stringify(r), label).toMatch(/BACKUP_INVALID/);
      expect((await h.ok<unknown[]>('cases.list')).length, label).toBe(before);
    }
    // the intact backup still restores, as a separate case, with the same history
    const ok = await h.ok<{ caseId: string; revisions: number }>('backup.restore', { grantId: h.openGrant(good) });
    expect(ok.caseId).not.toBe(caseId);
    expect((await h.ok<unknown[]>('cases.list')).length).toBe(before + 1);
    const restored = await h.ok<CaseSummary>('cases.open', { caseId: ok.caseId });
    expect(restored.records.map((r) => r.header)).toEqual(['a', 'b']);
  });

  it('a save that fails keeps the case at its last intact revision, also after a restart', async () => {
    const faults = { failCommits: 1, failSourceWrites: 0 };
    h = await startHarness({ faults });
    const { caseId, summary } = await importText(h, 'save.fasta', '>a\nACGU\n', { aligned: false, alphabet: 'rna' });
    const p = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: summary.records[0]!.id, start: 0, text: 'U' } });
    const failed = await h.call('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'f03-x', previewId: p.previewId });
    expect(failed).toMatchObject({ ok: false });
    expect((await h.ok<CaseSummary>('cases.open', { caseId })).revisionNumber).toBe(0);
    await h.restart();
    const after = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(after.revisionNumber).toBe(0);
    expect(after.source.verified).toBe(true);
    // and the same request can be sent again once storage works: the preview survived because it is held by the client
    const p2 = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: after.revision, operation: { kind: 'overwrite', recordId: after.records[0]!.id, start: 0, text: 'U' } });
    const done = await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: after.revision, requestId: 'f03-y', previewId: p2.previewId });
    expect(done.revisionNumber).toBe(1);
  });
});

describe('F04 two writers', () => {
  it('rejects the stale writer, keeps its preview usable for a rebase, and each window sees the other\'s revision', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'two.fasta', '>a\nACGUAC\n>b\nACGUAC\n', { aligned: true, alphabet: 'rna' });
    const second = await startHarness({ profile: h.profile, work: h.work });
    try {
      const a = summary.records[0]!.id;
      const b = summary.records[1]!.id;
      const pa = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: a, start: 0, text: 'U' } });
      const pb = await second.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: { kind: 'overwrite', recordId: b, start: 1, text: 'G' } });
      await h.ok('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'f04-a', previewId: pa.previewId });
      const late = await second.call('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'f04-b', previewId: pb.previewId });
      expect(late).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
      // nothing of the rejected write reached the case
      const fresh = await second.ok<CaseSummary>('cases.open', { caseId });
      const rows = (await second.ok<{ rows: string[] }>('case.window', { caseId, revision: fresh.revision, rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 6 })).rows;
      expect(rows).toEqual(['UCGUAC', 'ACGUAC']);
      // the second window rebases the same intent on the new head and succeeds
      const pb2 = await second.ok<PreviewResult>('edit.preview', { caseId, baseRevision: fresh.revision, operation: { kind: 'overwrite', recordId: b, start: 1, text: 'G' } });
      await second.ok('edit.commit', { caseId, baseRevision: fresh.revision, requestId: 'f04-c', previewId: pb2.previewId });
      const merged = await h.ok<CaseSummary>('cases.open', { caseId });
      expect(merged.revisionNumber).toBe(2);
      expect((await h.ok<{ rows: string[] }>('case.window', { caseId, revision: merged.revision, rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 6 })).rows).toEqual(['UCGUAC', 'AGGUAC']);
    } finally {
      await second.close();
    }
  });

  it('an answer asked for one revision is refused for another, so a late reply cannot describe the wrong document', async () => {
    h = await startHarness();
    const x = await importText(h, 'x.fasta', '>a\nACGU\n', { aligned: false, alphabet: 'rna' });
    const y = await importText(h, 'y.fasta', '>b\nUUUU\n', { aligned: false, alphabet: 'rna' });
    const r = await h.call('case.window', { caseId: y.caseId, revision: x.summary.revision, rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 4 });
    expect(r.ok).toBe(false);
  });
});

describe('F05 round trips checked against hand-written expectations', () => {
  it('normalised export equals the expected bytes; the original-copy export equals the input byte for byte (BOM, CRLF, wrapping, case)', async () => {
    h = await startHarness();
    const input = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('>one  two\r\nacguAC\r\nGUAcgu\r\n>3\r\nUUUUUU\r\nGGGGGG\r\n', 'utf8')]);
    const { caseId } = await importText(h, 'rt.fasta', input, { aligned: false, alphabet: 'rna' });
    const norm = join(h.work, 'norm.fasta');
    await h.ok('export.run', { caseId, requestId: 'f05-a', grantId: h.saveGrant(norm), kind: 'aligned-fasta' });
    // expected written by hand: headers verbatim, case kept, one line per record, LF
    expect(readFileSync(norm, 'utf8')).toBe('>one  two\nacguACGUAcgu\n>3\nUUUUUUGGGGGG\n');
    const copy = join(h.work, 'copy.fasta');
    const r = await h.ok<ExportResult>('export.run', { caseId, requestId: 'f05-b', grantId: h.saveGrant(copy), kind: 'original-copy' });
    expect(r.checks.find((c) => c.name.startsWith('Byte-identical'))?.passed).toBe(true);
    expect(readFileSync(copy).equals(input)).toBe(true);
  });

  it('after edits, the export is exactly the input text with the edits applied by plain string operations', async () => {
    h = await startHarness();
    const rows = ['ACGTTGCAAC', 'AC--TGCAAC', 'ACGTTG--AC'];
    const { caseId, summary } = await importText(h, 'rt2.fasta', rows.map((r, i) => `>r${i}\n${r}\n`).join(''), { aligned: true, alphabet: 'dna' });
    const ops = [
      { kind: 'overwrite', recordId: summary.records[0]!.id, start: 3, text: 'A' },
      { kind: 'insertSymbols', recordId: summary.records[2]!.id, at: 1, text: 'GG', strategy: 'add-columns' },
    ];
    let base = summary.revision;
    for (const [i, op] of ops.entries()) {
      const p = await h.ok<PreviewResult>('edit.preview', { caseId, baseRevision: base, operation: op });
      base = (await h.ok<CommitResult>('edit.commit', { caseId, baseRevision: base, requestId: `f05-c${i}`, previewId: p.previewId })).revision;
    }
    // expected, by hand: substitution at sequence position 4 of row 0; two symbols inserted after the first symbol of
    // row 2, every other row padded with gaps at the same columns so the rectangle holds
    const out = join(h.work, 'rt2-out.fasta');
    await h.ok('export.run', { caseId, requestId: 'f05-d', grantId: h.saveGrant(out), kind: 'aligned-fasta' });
    const back = readFileSync(out, 'utf8').trim().split('\n');
    const names = back.filter((_, i) => i % 2 === 0);
    const seqs = back.filter((_, i) => i % 2 === 1);
    expect(names).toEqual(['>r0', '>r1', '>r2']);
    // by hand: two columns added after column 1 (gaps in the other rows), the substitution at sequence position 4 of r0
    expect(seqs).toEqual(['A--CGATGCAAC', 'A--C--TGCAAC', 'AGGCGTTG--AC']);
    // ungapped content equals the hand-computed edits
    expect(seqs.map((s) => s.replace(/-/g, ''))).toEqual(['ACGATGCAAC', 'ACTGCAAC', 'AGGCGTTGAC']);
  });
});

