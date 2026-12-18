/**
 * P6 fault suite: every supported fixture crossed with every injected fault.
 * Invariants after each fault: the source file and its stored snapshot are byte-for-byte unchanged, no half-written
 * commit exists, a failed export leaves the prior destination intact and no temporary file, a damaged backup restores
 * nothing, and the case is the same after a restart. Expected export text is built here from the fixture text.
 */
import { createHash } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, CommitResult, PreviewResult } from '@seqstudio/contracts';
import type { WriteOps } from '@seqstudio/adapters';
import type { Faults } from '@seqstudio/application';
import { startHarness, writeFixture, type Harness } from './harness.js';

const root = join(import.meta.dirname, '..', '..', '..');
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

interface Fix { id: string; bytes: Buffer }
const fixtures: Fix[] = [
  { id: 'A01', bytes: readFileSync(join(root, 'fixtures', 'a01.fasta')) },
  { id: 'synthetic 24×600', bytes: readFileSync(join(root, 'fixtures', 'synthetic-24x600.fasta')) },
  { id: 'BOM + CRLF + wrapped + lower case', bytes: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('>one  two\r\nacgtAC\r\nGT-ACg\r\n>3\r\nTTTTTT\r\nGGGGGG\r\n')]) },
];
const study = join(root, 'bioedit_modernization_research', 'testdata', 'editing_small.fasta');
if (existsSync(study)) fixtures.push({ id: 'earlier study: editing_small', bytes: readFileSync(study) });

/** The expected normalised export of `bytes` after replacing the first symbol of the first row, by string operations only. */
function expectedAfterFirstEdit(bytes: Buffer, symbol: string): { text: string; column: number } {
  const text = bytes.toString('utf8').replace(/^\uFEFF/, '');
  const recs: { header: string; seq: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('>')) recs.push({ header: line.slice(1), seq: '' });
    else if (line.length > 0) recs[recs.length - 1]!.seq += line.trim();
  }
  const column = [...recs[0]!.seq].findIndex((c) => c !== '-' && c !== symbol);
  recs[0]!.seq = recs[0]!.seq.slice(0, column) + symbol + recs[0]!.seq.slice(column + 1);
  return { text: recs.map((r) => `>${r.header}\n${r.seq}\n`).join(''), column };
}

const err = (code: string) => Object.assign(new Error(code), { code });
const goodOps = (): WriteOps => ({
  writeTemp: (p, d) => writeFileSync(p, d, { flag: 'wx' }),
  readBack: (p) => readFileSync(p),
  linkExclusive: (t, d) => linkSync(t, d),
  replace: (t, d) => writeFileSync(d, readFileSync(t)),
  remove: (p) => rmSync(p, { force: true }),
});
const exportFaults: [string, Partial<WriteOps>][] = [
  ['unwritable destination (EACCES)', { writeTemp: () => { throw err('EACCES'); } }],
  ['disk full while writing (ENOSPC, partial temporary file)', { writeTemp: (p) => { writeFileSync(p, 'half', { flag: 'wx' }); throw err('ENOSPC'); } }],
  ['written data does not verify', { readBack: () => Buffer.from('corrupted') }],
  ['interrupted before the final step (EINTR)', { replace: () => { throw err('EINTR'); }, linkExclusive: () => { throw err('EINTR'); } }],
];

for (const fx of fixtures) {
  describe(`fault sweep: ${fx.id}`, () => {
    const open = async (opts: { faults?: Faults | null; writeOps?: WriteOps } = {}) => {
      h = await startHarness({ faults: opts.faults ?? null, ...(opts.writeOps ? { extra: { writeOps: opts.writeOps } } : {}) });
      const path = writeFixture(h.work, 'in.fasta', fx.bytes);
      const preview = await h.ok<{ previewId: string; suggested: { aligned: boolean } }>('import.preview', { grantId: h.openGrant(path) });
      const { caseId } = await h.ok<{ caseId: string }>('import.commit', { previewId: preview.previewId, aligned: true, alphabet: 'dna' });
      const summary = await h.ok<CaseSummary>('cases.open', { caseId });
      return { h, caseId, summary, path };
    };
    const sourceIntact = async (caseId: string, path: string) => {
      expect(sha(readFileSync(path))).toBe(sha(fx.bytes));
      const s = await h!.ok<CaseSummary>('cases.open', { caseId });
      expect(s.source.verified).toBe(true);
      expect(s.source.digest).toBe(sha(fx.bytes));
    };
    const firstSymbolOp = (summary: CaseSummary, symbol: string) => {
      const { column } = expectedAfterFirstEdit(fx.bytes, symbol);
      return { kind: 'overwrite', recordId: summary.records[0]!.id, start: column, text: symbol };
    };

    it('a failed commit writes nothing, keeps the draft usable, and the case is the same after a restart', async () => {
      const faults: Faults = { failCommits: 1, failSourceWrites: 0 };
      const { caseId, summary, path } = await open({ faults });
      const op = firstSymbolOp(summary, 'T');
      const p = await h!.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: op });
      const bad = await h!.call('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'fs-1', previewId: p.previewId });
      expect(bad.ok).toBe(false);
      expect((await h!.ok<CaseSummary>('cases.open', { caseId })).revisionNumber).toBe(0);
      expect((await h!.ok<unknown[]>('history.list', { caseId })).length).toBe(1);
      await h!.restart();
      const after = await h!.ok<CaseSummary>('cases.open', { caseId });
      expect(after.revision).toBe(summary.revision);
      await sourceIntact(caseId, path);
      // the same intent, sent again, now succeeds
      const p2 = await h!.ok<PreviewResult>('edit.preview', { caseId, baseRevision: after.revision, operation: op });
      const ok = await h!.ok<CommitResult>('edit.commit', { caseId, baseRevision: after.revision, requestId: 'fs-2', previewId: p2.previewId });
      expect(ok.revisionNumber).toBe(1);
    });

    it('a failed source write at import leaves no case behind', async () => {
      const faults: Faults = { failCommits: 0, failSourceWrites: 1 };
      h = await startHarness({ faults });
      const path = writeFixture(h.work, 'in.fasta', fx.bytes);
      const pv = await h.ok<{ previewId: string }>('import.preview', { grantId: h.openGrant(path) });
      const r = await h.call('import.commit', { previewId: pv.previewId, aligned: true, alphabet: 'dna' });
      expect(r.ok).toBe(false);
      expect(await h.ok<unknown[]>('cases.list')).toHaveLength(0);
      expect(sha(readFileSync(path))).toBe(sha(fx.bytes));
      await h.restart();
      expect(await h.ok<unknown[]>('cases.list')).toHaveLength(0);
    });

    for (const [label, over] of exportFaults) {
      it(`export: ${label}: the prior destination is intact, nothing half-written is left, the source is untouched`, async () => {
        const { caseId, path } = await open({ writeOps: { ...goodOps(), ...over } });
        const dir = join(h!.work, 'dest');
        mkdirSync(dir, { recursive: true });
        const dest = join(dir, 'out.fasta');
        writeFileSync(dest, 'prior contents\n');
        const r = await h!.call('export.run', { caseId, requestId: `fs-e-${label.length}`, grantId: h!.saveGrant(dest), kind: 'aligned-fasta', overwrite: true });
        expect(r.ok).toBe(false);
        expect(readFileSync(dest, 'utf8')).toBe('prior contents\n');
        expect(readdirSync(dir)).toEqual(['out.fasta']);
        await sourceIntact(caseId, path);
        // and to a new name the same fault leaves no file at all
        const fresh = join(dir, 'new.fasta');
        const r2 = await h!.call('export.run', { caseId, requestId: `fs-f-${label.length}`, grantId: h!.saveGrant(fresh), kind: 'aligned-fasta' });
        expect(r2.ok).toBe(false);
        expect(existsSync(fresh)).toBe(false);
        expect(readdirSync(dir)).toEqual(['out.fasta']);
      });
    }

    it('a successful export after an edit equals the text built independently from the fixture, and the original-copy export equals the input bytes', async () => {
      const { caseId, summary, path } = await open();
      const { text } = expectedAfterFirstEdit(fx.bytes, 'T');
      const p = await h!.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: firstSymbolOp(summary, 'T') });
      await h!.ok('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'fs-x', previewId: p.previewId });
      const out = join(h!.work, 'x.fasta');
      await h!.ok('export.run', { caseId, requestId: 'fs-y', grantId: h!.saveGrant(out), kind: 'aligned-fasta' });
      expect(readFileSync(out, 'utf8')).toBe(text);
      const copy = join(h!.work, 'copy.fasta');
      await h!.ok('export.run', { caseId, requestId: 'fs-z', grantId: h!.saveGrant(copy), kind: 'original-copy' });
      expect(readFileSync(copy).equals(fx.bytes)).toBe(true);
      await sourceIntact(caseId, path);
    });

    it('a damaged backup restores nothing; the intact one restores the same content and history', async () => {
      const { caseId, summary } = await open();
      const p = await h!.ok<PreviewResult>('edit.preview', { caseId, baseRevision: summary.revision, operation: firstSymbolOp(summary, 'T') });
      await h!.ok('edit.commit', { caseId, baseRevision: summary.revision, requestId: 'fs-b', previewId: p.previewId });
      const good = join(h!.work, 'b.bak');
      await h!.ok('backup.create', { caseId, grantId: h!.saveGrant(good) });
      const bytes = readFileSync(good);
      const before = (await h!.ok<unknown[]>('cases.list')).length;
      const damaged: Buffer[] = [bytes.subarray(0, bytes.length >> 1), Buffer.concat([bytes.subarray(0, 4096), Buffer.from(bytes.subarray(4096, 4160).map((b) => b ^ 0xff)), bytes.subarray(4160)]), Buffer.alloc(0)];
      for (const [i, d] of damaged.entries()) {
        const r = await h!.call('backup.restore', { grantId: h!.openGrant(writeFixture(h!.work, `d${i}.bak`, d)) });
        expect(r.ok, `variant ${i}`).toBe(false);
        expect((await h!.ok<unknown[]>('cases.list')).length).toBe(before);
      }
      const ok = await h!.ok<{ caseId: string }>('backup.restore', { grantId: h!.openGrant(good) });
      const restored = await h!.ok<CaseSummary>('cases.open', { caseId: ok.caseId });
      expect(restored.revisionNumber).toBe(1);
      expect(restored.source.digest).toBe(sha(fx.bytes));
      expect((await h!.ok<unknown[]>('history.list', { caseId: ok.caseId })).length).toBe(2);
    });
  });
}
