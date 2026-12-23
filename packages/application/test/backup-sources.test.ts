/**
 * A backup of a case holds every file the case keeps (the original, a GFF3 file attached later, the trace file under base calls, the
 * annotation snapshot), not only the original: a case restored from it shows what the case showed.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import type { AnnotationPreview, FeatureList } from '@seqstudio/contracts';
import { importText, startHarness, writeFixture, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const sources = (harness: Harness, caseId: string) => readdirSync(join(harness.profile, 'cases', caseId, 'sources')).filter((f) => f.endsWith('.src')).sort();
const T = '\t';
const FASTA = '>chr1 first\nACGTACGTACGTACGTACGTACGTACGTACGTACGTACGT\n';
const GFF = `##gff-version 3\nchr1${T}src${T}gene${T}5${T}20${T}.${T}+${T}.${T}ID=g1;Name=aaa\n`;
const GB = 'LOCUS       BK1                       20 bp    DNA     linear   SYN 01-JAN-2000\nACCESSION   B00001\nVERSION     B00001.1\nFEATURES             Location/Qualifiers\n     gene            2..9\n                     /gene="a"\nORIGIN\n        1 acgtacgtac gtacgtacgt\n//\n';
const db_meta = (harness: Harness, caseId: string): string => {
  const db = new DatabaseSync(join(harness.profile, 'cases', caseId, 'case.db'), { readOnly: true });
  try { return (db.prepare("SELECT value FROM meta WHERE key='annotation_snapshot'").get() as { value: string }).value; } finally { db.close(); }
};
const keys = (f: FeatureList) => f.records.flatMap((r) => r.features.map((x) => `${x.key}:${x.location}:${x.status}`));

async function roundTrip(harness: Harness, caseId: string): Promise<string> {
  const dest = join(harness.work, `bk-${caseId}.sqbackup`);
  await harness.ok('backup.create', { caseId, grantId: harness.saveGrant(dest) });
  const r = await harness.ok<{ caseId: string }>('backup.restore', { grantId: harness.openGrant(dest) });
  return r.caseId;
}

describe('backup and restore keep every file the case keeps', () => {
  it('a GFF3 file attached to a case is still there, byte for byte, after restoring from a backup', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'c.fasta', FASTA, { aligned: false });
    const p = await h.ok<AnnotationPreview>('annotation.preview', { caseId, grantId: h.openGrant(writeFixture(h.work, 'a.gff3', GFF)) });
    await h.ok('annotation.attach', { caseId, previewId: p.previewId, choices: {} });
    const before = keys(await h.ok<FeatureList>('features.list', { caseId, revision: summary.revision }));
    expect(before).toEqual(['gene:5..20:unchanged']);
    const restored = await roundTrip(h, caseId);
    expect(restored).not.toBe(caseId);
    expect(sources(h, restored)).toEqual(sources(h, caseId));
    const s = await h.ok<{ revision: string }>('cases.open', { caseId: restored });
    const f = await h.ok<FeatureList>('features.list', { caseId: restored, revision: s.revision });
    expect(f.attachments[0]).toMatchObject({ fileName: 'a.gff3', problem: null });
    expect(keys(f)).toEqual(before);
    expect(readFileSync(join(h.profile, 'cases', restored, 'sources', `${sha(GFF)}.src`)).toString('utf8')).toBe(GFF);
  });

  it('the annotation snapshot of a GenBank case comes with it', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'b.gb', GB, { aligned: false });
    const restored = await roundTrip(h, caseId);
    expect(sources(h, restored)).toEqual(sources(h, caseId));
    expect(sources(h, restored).length).toBe(2);
  });

  it('a backup written before this (one file in it) still restores', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'c.fasta', FASTA, { aligned: false });
    const restored = await roundTrip(h, caseId);
    expect(sources(h, restored)).toEqual([`${sha(FASTA)}.src`]);
  });

  it('a backup with a kept file that does not match its digest is refused, and nothing is restored', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'b.gb', GB, { aligned: false });
    const dest = join(h.work, 'bad.sqbackup');
    await h.ok('backup.create', { caseId, grantId: h.saveGrant(dest) });
    const bytes = readFileSync(dest);
    // flip a byte inside the stored annotation snapshot (found by its own bytes) to break its digest
    const info = JSON.parse(db_meta(h, caseId)) as { digest: string };
    const snap = readFileSync(join(h.profile, 'cases', caseId, 'sources', `${info.digest}.src`));
    const at = bytes.indexOf(snap);
    expect(at).toBeGreaterThan(0);
    const broken = Buffer.from(bytes); const mid = at + Math.floor(snap.length / 2); broken[mid] = (broken[mid] ?? 0) ^ 0x55;
    writeFileSync(dest, broken);
    const r = await h.call('backup.restore', { grantId: h.openGrant(dest) });
    expect(r).toMatchObject({ ok: false, error: { code: 'BACKUP_INVALID', message: expect.stringMatching(/does not match its digest/) } });
    expect((await h.ok<unknown[]>('cases.list')).length).toBe(1);
  });
});
