/**
 * The annotation of a case opened from a GenBank, EMBL or GFF3 file is kept with the case as it was read at import (a verified file
 * next to the copy of the original), and the case shows that. The copy of the original file is still what "Export original copy"
 * gives back, byte for byte. A case made without a snapshot, or whose snapshot no longer matches its digest, is read from the copy.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import type { FeatureList } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

const GB = `LOCUS       SNAP1                     40 bp    DNA     linear   SYN 01-JAN-2000
ACCESSION   S00001
VERSION     S00001.1
FEATURES             Location/Qualifiers
     source          1..40
                     /organism="synthetic"
     gene            5..20
                     /gene="aaa"
     CDS             join(25..30,35..40)
                     /gene="aaa"
                     /product="a product"
ORIGIN
        1 acgtacgtac gtacgtacgt acgtacgtac gtacgtacgt
//
`;
const GFF = '##gff-version 3\n##sequence-region chr1 1 40\nchr1\tsrc\tgene\t5\t20\t.\t+\t.\tID=g1;Name=aaa\nchr1\tsrc\tmRNA\t5\t20\t.\t+\t.\tID=m1;Parent=g1\n##FASTA\n>chr1\nacgtacgtacgtacgtacgtacgtacgtacgtacgtacgt\n';

const sourcesOf = (harness: Harness, caseId: string) => readdirSync(join(harness.profile, 'cases', caseId, 'sources')).filter((f) => f.endsWith('.src'));
const keys = (f: FeatureList) => f.records.flatMap((r) => r.features.map((x) => `${x.key}:${x.location}:${x.status}`));
const list = (harness: Harness, caseId: string, revision: string) => harness.ok<FeatureList>('features.list', { caseId, revision });
const meta = (harness: Harness, caseId: string, key: string): string | null => {
  const db = new DatabaseSync(join(harness.profile, 'cases', caseId, 'case.db'), { readOnly: true });
  try { return ((db.prepare('SELECT value FROM meta WHERE key=?').get(key) as { value: string } | undefined)?.value) ?? null; } finally { db.close(); }
};

describe('the annotation kept with a case', () => {
  it('is stored at import under its own digest, next to the unchanged copy of the file, and shows the same features as reading the file', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'snap.gb', GB, { aligned: false });
    const before = await list(h, caseId, summary.revision);
    expect(keys(before)).toEqual(['source:1..40:unchanged', 'gene:5..20:unchanged', 'CDS:join(25..30,35..40):unchanged']);
    const info = JSON.parse(meta(h, caseId, 'annotation_snapshot') as string) as { digest: string; sourceDigest: string; format: string; reader: string; version: number };
    expect(info).toMatchObject({ sourceDigest: sha(GB), format: 'genbank', reader: 'genbank-1', version: 1 });
    expect(sourcesOf(h, caseId).sort()).toEqual([`${sha(GB)}.src`, `${info.digest}.src`].sort());
    expect(sha(readFileSync(join(h.profile, 'cases', caseId, 'sources', `${info.digest}.src`)))).toBe(info.digest);
    expect(readFileSync(join(h.profile, 'cases', caseId, 'sources', `${sha(GB)}.src`)).toString('utf8')).toBe(GB);
  });

  it('is what the case shows, also after a restart: the features stay when the copy of the file is gone', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'snap2.gb', GB, { aligned: false });
    const before = keys(await list(h, caseId, summary.revision));
    await h.restart();
    rmSync(join(h.profile, 'cases', caseId, 'sources', `${sha(GB)}.src`));
    const after = await list(h, caseId, summary.revision);
    expect(after.available).toBe(true);
    expect(keys(after)).toEqual(before);
  });

  it('is checked on every read: a snapshot that no longer matches its digest is not used, the copy of the file is read instead', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'snap3.gb', GB, { aligned: false });
    const before = keys(await list(h, caseId, summary.revision));
    const info = JSON.parse(meta(h, caseId, 'annotation_snapshot') as string) as { digest: string };
    const path = join(h.profile, 'cases', caseId, 'sources', `${info.digest}.src`);
    const snap = readFileSync(path);
    await h.restart();
    // a snapshot that was changed (here: a byte in the middle, and a different one that still unpacks) must not be believed
    const changed = Buffer.from(snap); const mid = Math.floor(changed.length / 2); changed[mid] = (changed[mid] ?? 0) ^ 0x55;
    writeFileSync(path, changed);
    expect(keys(await list(h, caseId, summary.revision))).toEqual(before);
    const other = gzipSync(Buffer.from(gunzipSync(snap).toString('utf8').replace('"aaa"', '"bbb"')));
    writeFileSync(path, other);
    await h.restart();
    const f = await list(h, caseId, summary.revision);
    expect(keys(f)).toEqual(before);
    expect(JSON.stringify(f)).not.toContain('bbb');
    // a snapshot that is gone altogether
    await h.restart();
    rmSync(path);
    expect(keys(await list(h, caseId, summary.revision))).toEqual(before);
    // and with the snapshot and the copy both gone the panel says so, as before
    await h.restart();
    rmSync(join(h.profile, 'cases', caseId, 'sources', `${sha(GB)}.src`));
    const none = await list(h, caseId, summary.revision);
    expect(none.records.length).toBe(0);
    expect(JSON.stringify(none)).toMatch(/missing or does not match its fingerprint/);
  });

  it('a case made without a snapshot is read from the copy of the file, as every case was before', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'snap4.gb', GB, { aligned: false });
    const before = keys(await list(h, caseId, summary.revision));
    await h.restart();
    const db = new DatabaseSync(join(h.profile, 'cases', caseId, 'case.db'));
    try { db.prepare("DELETE FROM meta WHERE key='annotation_snapshot'").run(); } finally { db.close(); }
    await h.restart();
    expect(meta(h, caseId, 'annotation_snapshot')).toBeNull();
    expect(keys(await list(h, caseId, summary.revision))).toEqual(before);
    // with no snapshot and the copy gone, nothing is shown (the panel names the reason)
    await h.restart();
    rmSync(join(h.profile, 'cases', caseId, 'sources', `${sha(GB)}.src`));
    expect((await list(h, caseId, summary.revision)).records.length).toBe(0);
  });

  it('is kept for a GFF3 file too, and a file that is not annotation keeps none', async () => {
    h = await startHarness();
    const g = await importText(h, 'snap.gff3', GFF, { aligned: false });
    expect(JSON.parse(meta(h, g.caseId, 'annotation_snapshot') as string)).toMatchObject({ format: 'gff3', reader: 'gff3-1', sourceDigest: sha(GFF) });
    expect(keys(await list(h, g.caseId, g.summary.revision))).toEqual(['gene:chr1:5..20:unchanged', 'mRNA:chr1:5..20:unchanged'].map((x) => x.replace('chr1:', '')));
    const f = await importText(h, 'plain.fasta', '>a\nACGT\n', { aligned: false });
    expect(meta(h, f.caseId, 'annotation_snapshot')).toBeNull();
    expect(sourcesOf(h, f.caseId).length).toBe(1);
  });

  it('the original export is unchanged by it', async () => {
    h = await startHarness();
    const { caseId } = await importText(h, 'snap5.gb', GB, { aligned: false });
    const dest = join(h.work, 'orig.gb');
    await h.ok('export.run', { caseId, requestId: 'x-orig', grantId: h.saveGrant(dest), kind: 'original-copy' });
    expect(existsSync(dest)).toBe(true);
    expect(readFileSync(dest).toString('utf8')).toBe(GB);
  });
});
