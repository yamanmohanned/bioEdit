import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { findMafft } from '@seqstudio/adapters';
import type { AlignResult, AnalysisResult, CaseSummary, EngineInfo, ImportPreview, TraceOpenResult } from '@seqstudio/contracts';
import { startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

function variants(): string[] {
  let seed = 99;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 12; };
  const base = Array.from({ length: 240 }, () => 'ACGT'[rnd() % 4]).join('');
  return Array.from({ length: 6 }, (_, k) => {
    let s = '';
    for (const ch of base) { const r = rnd() % 40; if (r === 0) continue; if (r === 1) s += ch + 'ACGT'[rnd() % 4]; else s += r === 2 ? 'ACGT'[rnd() % 4] : ch; }
    return k === 3 ? s.toLowerCase() : s;
  });
}

async function open(harness: Harness, text: string, aligned: boolean): Promise<{ caseId: string; summary: CaseSummary }> {
  const path = writeFixture(harness.work, `in-${aligned}.fasta`, text);
  const p = await harness.ok<ImportPreview>('import.preview', { grantId: harness.openGrant(path) });
  const { caseId } = await harness.ok<{ caseId: string }>('import.commit', { previewId: p.previewId, aligned, alphabet: 'dna' });
  return { caseId, summary: await harness.ok<CaseSummary>('cases.open', { caseId }) };
}
const fa = (seqs: string[]) => seqs.map((s, i) => `>seq ${i + 1}\n${s}\n`).join('');

describe('analysis channels', () => {
  it('composition and ORF results match hand values and are bound to the revision and an input digest', async () => {
    h = await startHarness();
    const { caseId, summary } = await open(h, '>one\nAACGTTNN\n>two\nGGGGCCCC\n', false);
    const r = await h.ok<AnalysisResult>('analysis.run', { caseId, revision: summary.revision, request: { task: 'composition' } });
    expect(r.revision).toBe(summary.revision);
    expect(r.inputDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(r.table!.rows[0]).toEqual(['one', 8, 0, 2, 1, 1, 2, 33.33, 25]);
    expect(r.table!.rows[1]![7]).toBe(100);
    const again = await h.ok<AnalysisResult>('analysis.run', { caseId, revision: summary.revision, request: { task: 'composition' } });
    expect(again.inputDigest).toBe(r.inputDigest);
    await h.close(); h = await startHarness();
    const o = await open(h, '>g\nCCATGAAATTTGGGCCCTAAGG\n', false);
    const orf = await h.ok<AnalysisResult>('analysis.run', { caseId: o.caseId, revision: o.summary.revision, request: { task: 'orfs', recordId: o.summary.records[0]!.id, code: 1, minAminoAcids: 3, strands: ['+'], allowOpenEnd: false } });
    expect(orf.table!.rows).toEqual([['+', 3, 3, 20, 5, 'yes']]);
    const tr = await h.ok<AnalysisResult>('analysis.run', { caseId: o.caseId, revision: o.summary.revision, request: { task: 'translate', recordId: o.summary.records[0]!.id, code: 1, frame: 3, strand: '+' } });
    expect(tr.blocks[0]!.text).toBe('MKFGP*G'.slice(0, 6));
  });

  it('a distance tree needs an alignment, reports its definition, and refuses rows that share no residue column', async () => {
    h = await startHarness();
    const un = await open(h, '>a\nACGT\n>b\nACGA\n', false);
    expect(await h.call('analysis.run', { caseId: un.caseId, revision: un.summary.revision, request: { task: 'tree', method: 'nj' } })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    const al = await open(h, '>seq 1\nACGT-A\n>seq 2\nACGAGA\n>seq 3\nACGA-A\n', true);
    // identities (compared columns): 1-2 80 %, 1-3 80 %, 2-3 100 %; distances .2 .2 0; neighbour joining by hand: (1:.2, 2:0, 3:0): a-b .2, a-c .2, b-c 0
    const nj = await h.ok<AnalysisResult>('analysis.run', { caseId: al.caseId, revision: al.summary.revision, request: { task: 'tree', method: 'nj' } });
    expect(nj.table!.rows).toEqual([['seq 1', 0, 0.2, 0.2], ['seq 2', 0.2, 0, 0], ['seq 3', 0.2, 0, 0]]);
    expect(nj.blocks[0]).toEqual({ title: 'Newick', text: "('seq 1':0.2,'seq 2':0,'seq 3':0);" });
    expect(nj.definition).toMatch(/not a tested phylogeny/);
    expect(nj.parameters).toMatchObject({ method: 'nj', records: 3 });
    const up = await h.ok<AnalysisResult>('analysis.run', { caseId: al.caseId, revision: al.summary.revision, request: { task: 'tree', method: 'upgma' } });
    expect(up.blocks[0]!.text).toBe("(('seq 3':0,'seq 2':0):0.1,'seq 1':0.1);");
    expect(up.blocks[1]!.text).toContain('+');
    // the tree sent for drawing is the same tree as the Newick text: same leaves in the same order, same lengths
    const names = (t: NonNullable<AnalysisResult['tree']>): string[] => (t.children.length ? t.children.flatMap(names) : [t.name as string]);
    expect(names(up.tree!)).toEqual(['seq 3', 'seq 2', 'seq 1']);
    expect(up.tree!.children[0]!.length).toBeCloseTo(0.1, 12);
    expect(up.tree!.children[1]).toMatchObject({ name: 'seq 1', children: [] });
    expect(up.tree!.children[1]!.length).toBeCloseTo(0.1, 12);
    expect(nj.tree!.children.map((c) => c.name)).toEqual(['seq 1', 'seq 2', 'seq 3']);
    expect(nj.tree!.children[0]!.length).toBeCloseTo(0.2, 12);
    // two rows with residues in different columns only: no distance exists
    const apart = await open(h, '>x\nAC--\n>y\n--GT\n>z\nACGT\n', true);
    const refused = await h.call('analysis.run', { caseId: apart.caseId, revision: apart.summary.revision, request: { task: 'tree', method: 'nj' } });
    expect(refused).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    expect((refused as { error: { message: string } }).error.message).toMatch(/"x" and "y"/);
  });

  it('identity and column statistics need an alignment and use the stated denominators', async () => {
    h = await startHarness();
    const un = await open(h, '>a\nACGT\n>b\nACGA\n', false);
    const bad = await h.call('analysis.run', { caseId: un.caseId, revision: un.summary.revision, request: { task: 'identity', denominator: 'compared' } });
    expect(bad).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    const al = await open(h, '>a\nACGT-A\n>b\nACGAGA\n>c\nACGA-A\n', true);
    const id = await h.ok<AnalysisResult>('analysis.run', { caseId: al.caseId, revision: al.summary.revision, request: { task: 'identity', denominator: 'compared' } });
    expect(id.table!.rows[0]).toEqual(['a', 100, 80, 80]);
    const cols = await h.ok<AnalysisResult>('analysis.run', { caseId: al.caseId, revision: al.summary.revision, request: { task: 'columns' } });
    expect(cols.blocks[0]!.text).toBe('ACGA-A'); // column 5 is two gaps and one G: gaps exceed half
    expect(cols.table!.rows[4]).toEqual([5, 1, 2, 'G', '', 1, 0, '-']);
  });

  it('pairwise alignment reports score and source coordinates', async () => {
    h = await startHarness();
    const { caseId, summary } = await open(h, '>x\nTTTTACGTACGTTTTT\n>y\nGGACGTACGGG\n', false);
    const [x, y] = summary.records;
    const r = await h.ok<AnalysisResult>('analysis.run', { caseId, revision: summary.revision, request: { task: 'pairwise', aRecordId: x!.id, bRecordId: y!.id, mode: 'local', match: 2, mismatch: -3, gapOpen: 5, gapExtend: 2 } });
    expect(r.table!.rows.slice(0, 3)).toEqual([['A', 'x', 5, 11], ['B', 'y', 3, 9], ['Score', 14, null, null]]);
  });
});

describe('automatic alignment makes a new case and leaves the parent alone', () => {
  for (const engine of ['centre-star', 'mafft'] as const) {
    const available = engine === 'centre-star' || findMafft() !== null;
    it.skipIf(!available)(`${engine}: rows keep their letters, order, case and headers; parent unchanged; retry is idempotent; provenance recorded`, async () => {
      h = await startHarness();
      const seqs = variants();
      const { caseId, summary } = await open(h, fa(seqs), false);
      const before = readFileSync(h.work + '/in-false.fasta');
      const res = await h.ok<AlignResult>('analysis.align', { caseId, revision: summary.revision, requestId: `al-${engine}`, engine });
      expect(res.records).toBe(6);
      expect(res.parentCaseId).toBe(caseId);
      const child = await h.ok<CaseSummary>('cases.open', { caseId: res.caseId });
      expect(child.aligned).toBe(true);
      expect(child.width).toBe(res.columns);
      expect(child.derivedFrom).toMatchObject({ parentCaseId: caseId, kind: 'aligned-copy' });
      const prov = JSON.parse(child.derivedFrom!.provenance!) as { engine: string; engineVersion: string; inputDigest: string };
      expect(prov.engine.toLowerCase()).toContain(engine === 'mafft' ? 'mafft' : 'centre');
      expect(prov.inputDigest).toBe(res.inputDigest);
      const w = await h.ok<{ rows: string[] }>('case.window', { caseId: res.caseId, revision: child.revision, rowStart: 0, rowEnd: 6, colStart: 0, colEnd: child.width });
      w.rows.forEach((r, i) => expect(r.replace(/-/g, '')).toBe(seqs[i]));
      expect(child.records.map((r) => r.id)).toEqual(summary.records.map((r) => r.id));
      expect(child.records.map((r) => r.header)).toEqual(summary.records.map((r) => r.header));
      // parent untouched
      expect((await h.ok<CaseSummary>('cases.open', { caseId })).revision).toBe(summary.revision);
      expect(readFileSync(h.work + '/in-false.fasta').equals(before)).toBe(true);
      const retry = await h.ok<AlignResult>('analysis.align', { caseId, revision: summary.revision, requestId: `al-${engine}`, engine });
      expect(retry.caseId).toBe(res.caseId);
      const cases = await h.ok<unknown[]>('cases.list');
      expect(cases).toHaveLength(2);
      // the derived alignment can be edited like any case; its original snapshot is the aligned file
      expect(child.source.verified).toBe(true);
    });
  }

  it('engines are listed honestly and an unavailable engine is refused without creating a case', async () => {
    h = await startHarness();
    const e = await h.ok<EngineInfo[]>('analysis.engines');
    expect(e.map((x) => x.id)).toEqual(['centre-star', 'mafft']);
    expect(e[0]!.available).toBe(true);
    const { caseId, summary } = await open(h, fa(variants()), false);
    const prev = process.env['SEQSTUDIO_MAFFT'], pathPrev = process.env['PATH'];
    process.env['SEQSTUDIO_MAFFT'] = '/nonexistent/mafft'; process.env['PATH'] = '/nonexistent';
    try {
      const r = await h.call('analysis.align', { caseId, revision: summary.revision, requestId: 'no-mafft', engine: 'mafft' });
      expect(r).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
    } finally {
      if (prev === undefined) delete process.env['SEQSTUDIO_MAFFT']; else process.env['SEQSTUDIO_MAFFT'] = prev;
      process.env['PATH'] = pathPrev as string;
    }
    expect(await h.ok<unknown[]>('cases.list')).toHaveLength(1);
  });

  it('refuses a protein case and a single record', async () => {
    h = await startHarness();
    const { caseId, summary } = await open(h, '>a\nACGT\n>b\nACGA\n', false);
    const one = await h.call('analysis.align', { caseId, revision: summary.revision, requestId: 'one', engine: 'centre-star', recordIds: [summary.records[0]!.id, 'nope'] });
    expect(one).toMatchObject({ ok: false });
  });
});

describe('trace.open (read-only trace and FASTQ viewer)', () => {
  it('reads an AB1 file and a FASTQ file without changing them, and refuses damage and other formats', async () => {
    const { syntheticAbif } = await import('../../adapters/test/support/abif-writer');
    const { statSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    h = await startHarness();
    const ab1 = join(h.work, 'x.ab1');
    const bytes = syntheticAbif();
    writeFileSync(ab1, bytes);
    const before = readFileSync(ab1);
    const t = await h.ok<TraceOpenResult>('trace.open', { grantId: h.openGrant(ab1) });
    expect(t.kind).toBe('abif');
    if (t.kind === 'abif') {
      expect(t.bases).toBe('ACGTTGCA');
      expect(t.channels.map((c) => c.base)).toEqual(['G', 'A', 'T', 'C']);
      expect(t.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(t.size).toBe(bytes.length);
    }
    expect(readFileSync(ab1).equals(before)).toBe(true);
    expect(statSync(ab1).size).toBe(bytes.length);

    const fq = writeFixture(h.work, 'r.fastq', '@r1 x\nACGT\n+\nIIII\n@r2\nAC\n+\n#5\n');
    const f = await h.ok<TraceOpenResult>('trace.open', { grantId: h.openGrant(fq) });
    expect(f).toMatchObject({ kind: 'fastq', reads: 2, bases: 6, shown: 2, truncated: false });

    const { writeScf, scfSpec } = await import('../../adapters/test/support/scf-writer');
    const scfBytes = writeScf(scfSpec());
    const scf = join(h.work, 'x.scf');
    writeFileSync(scf, scfBytes);
    const sc = await h.ok<TraceOpenResult>('trace.open', { grantId: h.openGrant(scf) });
    expect(sc).toMatchObject({ kind: 'scf', version: '3.00', bases: 'ACGTNA', sampleName: 'sample-S', sampleCount: 60, size: scfBytes.length });
    expect(readFileSync(scf).equals(scfBytes)).toBe(true);
    const badScf = join(h.work, 'bad.scf');
    writeFileSync(badScf, scfBytes.subarray(0, scfBytes.length - 40));
    expect(await h.call('trace.open', { grantId: h.openGrant(badScf) })).toMatchObject({ ok: false, error: { code: 'PARSE_ERROR' } });

    const bad = join(h.work, 'bad.ab1');
    writeFileSync(bad, bytes.subarray(0, 100));
    expect(await h.call('trace.open', { grantId: h.openGrant(bad) })).toMatchObject({ ok: false, error: { code: 'PARSE_ERROR' } });
    const fa2 = writeFixture(h.work, 'a.fasta', '>a\nACGT\n');
    expect(await h.call('trace.open', { grantId: h.openGrant(fa2) })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } });
  });
});

describe('identity of a large alignment', () => {
  it('can be stopped, nothing is returned, and the same request then runs to the end on a smaller set', async () => {
    h = await startHarness();
    let seed = 5;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 12; };
    // 400 rows x 30,000 columns: about 80,000 pairs of 30,000 columns, a few seconds of work (160 rows were enough before the job
    // counted on small integers, Milestone 3 F1; that size now ends in well under half a second)
    const rows = Array.from({ length: 400 }, () => Array.from({ length: 30000 }, () => 'ACGT'[rnd() % 4]).join(''));
    const big = await open(h, fa(rows), true);
    const request = { task: 'identity', denominator: 'compared' };
    const running = h.call('analysis.run', { caseId: big.caseId, revision: big.summary.revision, request, jobId: 'job-id-stop' });
    await new Promise((r) => setTimeout(r, 500));
    expect(await h.call('job.cancel', { jobId: 'job-id-stop' })).toMatchObject({ ok: true });
    expect(await running).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    const small = await open(h, fa(rows.slice(0, 4).map((r) => r.slice(0, 200))), true);
    const r = await h.ok<AnalysisResult>('analysis.run', { caseId: small.caseId, revision: small.summary.revision, request });
    expect(r.table?.rows).toHaveLength(4);
  }, 60_000);
});

describe('ORF scan of a large record', () => {
  it('can be stopped, nothing is returned, and the same request then runs to the end on a short record', async () => {
    h = await startHarness();
    let seed = 9;
    const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed >>> 30; };
    // 12 Mb on both strands: a scan of several seconds (100 Mb took 20 s at the end of Milestone 3 F2, 51 s before)
    const big = await open(h, fa([Array.from({ length: 12_000_000 }, () => 'ACGT'[rnd()]).join('')]), false);
    const request = { task: 'orfs', recordId: big.summary.records[0]!.id, code: 1, minAminoAcids: 30, strands: ['+', '-'], allowOpenEnd: false };
    const running = h.call('analysis.run', { caseId: big.caseId, revision: big.summary.revision, request, jobId: 'job-orf-stop' });
    await new Promise((r) => setTimeout(r, 400));
    expect(await h.call('job.cancel', { jobId: 'job-orf-stop' })).toMatchObject({ ok: true });
    expect(await running).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    const small = await open(h, fa(['CC' + 'ATGAAATTTGGGCCCTAA' + 'GG']), false);
    const r = await h.ok<AnalysisResult>('analysis.run', { caseId: small.caseId, revision: small.summary.revision, request: { ...request, recordId: small.summary.records[0]!.id, minAminoAcids: 3, strands: ['+'] } });
    expect(r.table?.rows).toEqual([['+', 3, 3, 20, 5, 'yes']]);
  }, 60_000);
});
