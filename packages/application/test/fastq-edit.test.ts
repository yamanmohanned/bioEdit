/**
 * Editing FASTQ reads through the application: the view of an edited read, the rule that a base without a measured quality is never
 * given one, the refusal to write such a file, the new file and the report, and a check of files written from real data with Biopython.
 * The file that is read is never written.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastqEditOp, FastqEditSaveResult, FastqEditView } from '@seqstudio/contracts';
import { startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

// I = 40, 5 = 20, # = 2
const FQ = '@r1 first read\nACGTACGTAA\n+\nIIII5555##\n@r2\nACGT\n+\nIIII\n@r3 third\nTTGCA\n+\n#5I5#\n';
const q = (s: string, off = 33) => [...s].map((c) => c.charCodeAt(0) - off);

describe('FASTQ editing', () => {
  it('shows an edited read base by base: measured qualities stay, changed and added bases have none', async () => {
    h = await startHarness();
    const g = h.openGrant(writeFixture(h.work, 'in.fastq', FQ));
    const ops: FastqEditOp[] = [{ kind: 'substitute', at: 2, base: 'T' }, { kind: 'insert', at: 5, bases: 'N' }, { kind: 'trim3', count: 2 }];
    const v = await h.ok<FastqEditView>('trace.fastqEditView', { grantId: g, readIndex: 0, ops });
    expect(v).toMatchObject({ readIndex: 0, id: 'r1', description: 'first read', originalLength: 10 });
    expect(v.cells.map((c) => c.base).join('')).toBe('ACTTANCGT');
    expect(v.cells.map((c) => c.quality)).toEqual([40, 40, null, 40, 20, null, 20, 20, 20]);
    expect(v.cells.map((c) => c.source)).toEqual([0, 1, 2, 3, 4, null, 5, 6, 7]);
    expect(v.cells.map((c) => c.change)).toEqual(['none', 'none', 'substituted', 'none', 'none', 'inserted', 'none', 'none', 'none']);
    expect(v.counts).toEqual({ length: 9, originalLength: 10, substituted: 1, inserted: 1, removed: 2, unknownQuality: 2 });
    // no ops: the read as measured
    const plain = await h.ok<FastqEditView>('trace.fastqEditView', { grantId: g, readIndex: 2, ops: [] });
    expect(plain.cells.map((c) => c.quality)).toEqual(q('#5I5#'));
    // refusals name the read and the edit, and say that nothing was changed
    const bad = await h.call('trace.fastqEditView', { grantId: g, readIndex: 1, ops: [{ kind: 'delete', at: 0, count: 1 }, { kind: 'substitute', at: 9, base: 'A' }] });
    expect(bad).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect((bad as { error: { message: string } }).error.message).toMatch(/Read 2 \(r2\): edit 2: Substitution: position 10 is outside the read \(it has 3 bases\)/);
    expect(await h.call('trace.fastqEditView', { grantId: g, readIndex: 3, ops: [] })).toMatchObject({ ok: false, error: { code: 'OUT_OF_RANGE' } });
  });

  it('refuses to write bases that have no measured quality, naming how many; writes nothing', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'in.fastq', FQ);
    const out = join(h.work, 'out.fastq');
    const r = await h.call('trace.fastqEditSave', { grantId: h.openGrant(src), saveGrantId: h.saveGrant(out), edits: [{ readIndex: 0, ops: [{ kind: 'substitute', at: 0, base: 'T' }] }, { readIndex: 2, ops: [{ kind: 'insert', at: 1, bases: 'GG' }] }] });
    expect(r).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect((r as { error: { message: string; action: string } }).error.message).toMatch(/3 edited bases have no measured quality \(r1 \(1\), r3 \(2\)\).*cannot hold an unknown quality\. Nothing was written/);
    expect((r as { error: { action: string } }).error.action).toMatch(/declared, not measured/);
    expect(existsSync(out)).toBe(false);
    expect(readFileSync(src, 'latin1')).toBe(FQ);
  });

  it('writes edits that need no invented quality exactly, with the other reads unchanged', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'in.fastq', FQ);
    const out = join(h.work, 'out.fastq');
    const edits = [
      { readIndex: 0, ops: [{ kind: 'trim5', count: 2 }, { kind: 'delete', at: 3, count: 1 }, { kind: 'trim3', count: 1 }] },
      // a substitution put back: the measured quality returns
      { readIndex: 2, ops: [{ kind: 'substitute', at: 0, base: 'A' }, { kind: 'substitute', at: 0, base: 'T' }] },
    ];
    const r = await h.ok<FastqEditSaveResult>('trace.fastqEditSave', { grantId: h.openGrant(src), saveGrantId: h.saveGrant(out), edits });
    expect(r).toMatchObject({ reads: 3, editedReads: 2, substituted: 0, inserted: 0, removed: 4, declaredBases: 0, declaredQuality: null, reportFileName: null, verified: true, sourceUnchanged: true });
    expect(r.checks.every((c) => c.passed)).toBe(true);
    // r1 ACGTACGTAA / IIII5555##: cut 2 at the start -> GTACGTAA, delete the 4th base (C) -> GTAGTAA, cut 1 at the end -> GTAGTA,
    // which are the bases 3, 4, 5, 7, 8, 9 of the read with their own qualities I I 5 5 5 #; r3's substitution was put back
    expect(readFileSync(out, 'latin1')).toBe('@r1 first read\nGTAGTA\n+\nII555#\n@r2\nACGT\n+\nIIII\n@r3 third\nTTGCA\n+\n#5I5#\n');
    expect(readFileSync(src, 'latin1')).toBe(FQ);
  });

  it('writes a declared quality for the bases that have none, counts them, keeps the encoding, and lists every edit in the report', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'in.fastq', FQ);
    const out = join(h.work, 'out.fastq');
    const report = join(h.work, 'report.tsv');
    const edits = [{ readIndex: 1, ops: [{ kind: 'substitute', at: 1, base: 'A' }, { kind: 'insert', at: 4, bases: 'NN' }, { kind: 'delete', at: 0, count: 1 }] }];
    const r = await h.ok<FastqEditSaveResult>('trace.fastqEditSave', { grantId: h.openGrant(src), saveGrantId: h.saveGrant(out), reportGrantId: h.saveGrant(report), edits, declaredQuality: 7 });
    expect(r).toMatchObject({ editedReads: 1, substituted: 1, inserted: 2, removed: 1, declaredBases: 3, declaredQuality: 7, reportFileName: 'report.tsv', verified: true });
    // r2 ACGT / IIII: C->A (unknown), NN appended (unknown), first base removed: A G T N N with qualities ?, I(G), I(T), ?, ? -> 7 40 40 7 7 ; hand check: ACGT -> AAGT -> AAGTNN -> AGTNN
    expect(readFileSync(out, 'latin1')).toBe('@r1 first read\nACGTACGTAA\n+\nIIII5555##\n@r2\nAGTNN\n+\n(II((\n@r3 third\nTTGCA\n+\n#5I5#\n');
    const lines = readFileSync(report, 'utf8').trimEnd().split('\n');
    expect(lines[0]).toBe('# Sequence Studio FASTQ edit report');
    expect(lines[1]).toMatch(/^# source\tin\.fastq\tsha256 [0-9a-f]{64}$/);
    expect(lines[2]).toBe(`# written\tout.fastq\tsha256 ${r.digest}`);
    expect(lines.slice(3, 7)).toEqual([
      '# encoding\tPhred+33',
      '# reads in file\t3\treads edited\t1',
      '# bases substituted\t1\tbases inserted\t2\tbases removed (deleted or trimmed)\t1',
      '# declared quality\tQ7\twritten for 3 bases that have no measured quality; this is a declaration, not a measurement',
    ]);
    expect(lines.slice(8)).toEqual([
      '2\tr2\t1\tsubstitute\t2\t1\tC\tA\t40\tunknown',
      '2\tr2\t2\tinsert\t5\t2\t\tNN\t\tunknown,unknown',
      '2\tr2\t3\tdelete\t1\t1\tA\t\t40', // the first base was measured at 40 (the report is trimmed of its last tab)
    ]);
    // the same file in Phred+64: only the characters change
    const out64 = join(h.work, 'out64.fastq');
    const src64 = writeFixture(h.work, 'in64.fastq', '@a\nACGT\n+\nhhhh\n');
    await h.ok<FastqEditSaveResult>('trace.fastqEditSave', { grantId: h.openGrant(src64), saveGrantId: h.saveGrant(out64), encoding: 'phred64', edits: [{ readIndex: 0, ops: [{ kind: 'insert', at: 0, bases: 'A' }] }], declaredQuality: 40 });
    expect(readFileSync(out64, 'latin1')).toBe('@a\nAACGT\n+\nhhhhh\n');
  });

  it('never writes over the file it read, an existing file, or the report over the FASTQ file', async () => {
    h = await startHarness();
    const src = writeFixture(h.work, 'in.fastq', FQ);
    const edits = [{ readIndex: 0, ops: [{ kind: 'trim3', count: 1 }] }];
    expect(await h.call('trace.fastqEditSave', { grantId: h.openGrant(src), saveGrantId: h.saveGrant(src), edits })).toMatchObject({ ok: false });
    expect(readFileSync(src, 'latin1')).toBe(FQ);
    const existing = writeFixture(h.work, 'existing.fastq', 'keep me');
    expect(await h.call('trace.fastqEditSave', { grantId: h.openGrant(src), saveGrantId: h.saveGrant(existing), edits })).toMatchObject({ ok: false });
    expect(readFileSync(existing, 'utf8')).toBe('keep me');
    const same = join(h.work, 'same.fastq');
    expect(await h.call('trace.fastqEditSave', { grantId: h.openGrant(src), saveGrantId: h.saveGrant(same), reportGrantId: h.saveGrant(same), edits })).toMatchObject({ ok: false });
    expect(await h.call('trace.fastqEditSave', { grantId: h.openGrant(src), saveGrantId: h.saveGrant(join(h.work, 'x.fastq')), edits: [] })).toMatchObject({ ok: false, error: { code: 'OUT_OF_RANGE' } });
    expect(await h.call('trace.fastqEditSave', { grantId: h.openGrant(src), saveGrantId: h.saveGrant(join(h.work, 'y.fastq')), edits: [{ readIndex: 9, ops: [{ kind: 'trim3', count: 1 }] }] })).toMatchObject({ ok: false, error: { code: 'OUT_OF_RANGE' } });
    expect(existsSync(join(h.work, 'y.fastq'))).toBe(false);
    // a file that is not FASTQ is refused
    const fa = writeFixture(h.work, 'x.fasta', '>a\nACGT\n');
    expect(await h.call('trace.fastqEditView', { grantId: h.openGrant(fa), readIndex: 0, ops: [] })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
  });
});

// Real files from Biopython's tests, edited, written, and read again by Biopython (an independent reader).
const dir = process.env['SEQSTUDIO_FASTQ_DIR'];
const py = spawnSync('python3', ['-I', '-c', 'import Bio']);
const haveBio = py.status === 0;
const FILES: [string, 'phred33' | 'phred64'][] = [['example.fastq', 'phred33'], ['sanger_full_range_original_sanger.fastq', 'phred33'], ['longreads_original_sanger.fastq', 'phred33'], ['misc_dna_original_sanger.fastq', 'phred33'], ['wrapping_original_sanger.fastq', 'phred33'], ['tricky.fastq', 'phred33']];
describe.skipIf(!dir || !haveBio)('FASTQ editing on real files, read back with Biopython', () => {
  for (const [name, enc] of FILES) {
    it(name, async () => {
      h = await startHarness();
      const src = join(dir as string, name);
      const g = h.openGrant(src);
      const first = await h.ok<FastqEditView>('trace.fastqEditView', { grantId: g, readIndex: 0, ops: [] });
      const n = first.originalLength;
      const edits: { readIndex: number; ops: FastqEditOp[] }[] = [];
      // trim both ends of the first read (when long enough), and delete a base of the second
      if (n >= 6) edits.push({ readIndex: 0, ops: [{ kind: 'trim5', count: 2 }, { kind: 'trim3', count: 1 }, { kind: 'delete', at: 1, count: 1 }] });
      const second = await h.call<FastqEditView>('trace.fastqEditView', { grantId: g, readIndex: 1, ops: [] });
      if (second.ok && second.data.originalLength >= 4) edits.push({ readIndex: 1, ops: [{ kind: 'delete', at: 0, count: 2 }] });
      expect(edits.length, `${name} has a read long enough to edit`).toBeGreaterThan(0);
      const out = join(h.work, 'edited.fastq');
      const r = await h.ok<FastqEditSaveResult>('trace.fastqEditSave', { grantId: g, saveGrantId: h.saveGrant(out), encoding: enc, edits });
      expect(r.verified).toBe(true);
      const script = `
import json, sys
from Bio import SeqIO
src = list(SeqIO.parse(sys.argv[1], "fastq"))
out = list(SeqIO.parse(sys.argv[2], "fastq"))
edits = json.loads(sys.argv[3])
bad = []
if len(src) != len(out): bad.append("read count")
for i, (a, b) in enumerate(zip(src, out)):
    if a.id != b.id or a.description != b.description: bad.append(f"name of read {i}")
    qa, qb = a.letter_annotations["phred_quality"], b.letter_annotations["phred_quality"]
    if str(b.seq) != "".join(a.seq[j] for j in range(len(a)) if j in edits.get(str(i), {"keep": list(range(len(a)))})["keep"]) :
        bad.append(f"sequence of read {i}")
    if qb != [qa[j] for j in range(len(a)) if j in edits.get(str(i), {"keep": list(range(len(a)))})["keep"]]:
        bad.append(f"quality of read {i}")
print(json.dumps(bad))
`;
      // the bases kept by the edits, worked out here by plain index arithmetic
      const keep: Record<string, { keep: number[] }> = {};
      if (edits.find((e) => e.readIndex === 0)) { const k = Array.from({ length: n }, (_, i) => i).slice(2, n - 1); k.splice(1, 1); keep['0'] = { keep: k }; }
      const e1 = edits.find((e) => e.readIndex === 1);
      if (e1) keep['1'] = { keep: Array.from({ length: (second as { ok: true; data: FastqEditView }).data.originalLength }, (_, i) => i).slice(2) };
      const res = spawnSync('python3', ['-I', '-c', script, src, out, JSON.stringify(keep)], { encoding: 'utf8' });
      expect(res.stderr).toBe('');
      expect(JSON.parse(res.stdout)).toEqual([]);
    }, 60_000);
  }
});
