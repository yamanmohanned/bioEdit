/**
 * The snapshot of the annotation that a case keeps: what is stored is exactly what the reader read, on small files written out by hand
 * and on every real GenBank, EMBL and GFF3 file of the test suites (SEQSTUDIO_GENBANK_DIR, SEQSTUDIO_EMBL_DIR, SEQSTUDIO_GFF3_DIR).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ANNOTATION_SNAPSHOT_MAX_BYTES, makeAnnotationSnapshot, parseEmbl, parseGenbank, parseGff3, readAnnotationSnapshot, sha256 } from '../src/index';

const GB = 'LOCUS       T1                        20 bp    DNA     linear   SYN 01-JAN-2000\nACCESSION   T1\nVERSION     T1.1\nFEATURES             Location/Qualifiers\n     gene            2..9\n                     /gene="a"\n     CDS             join(3..5,8..12)\n                     /note="x"\nORIGIN\n        1 acgtacgtac gtacgtacgt\n//\n';

describe('annotation snapshot', () => {
  it('keeps the parse as compressed JSON under its own digest and reads back the same parse', () => {
    const s = makeAnnotationSnapshot(Buffer.from(GB), 'genbank');
    expect(s).not.toBeNull();
    expect(s!.info).toMatchObject({ sourceDigest: sha256(Buffer.from(GB)), format: 'genbank', reader: 'genbank-1', version: 1 });
    expect(s!.info.digest).toBe(sha256(s!.bytes));
    expect(s!.bytes[0]).toBe(0x1f); expect(s!.bytes[1]).toBe(0x8b); // gzip
    expect(readAnnotationSnapshot(s!.bytes)).toEqual(parseGenbank(GB));
  });
  it('is not made for a file that cannot be read, is not text, or is too large; and a damaged or foreign snapshot is not read', () => {
    expect(makeAnnotationSnapshot(Buffer.from('not a genbank file'), 'genbank')).toBeNull();
    expect(makeAnnotationSnapshot(Buffer.from([0xff, 0xfe, 0x00]), 'genbank')).toBeNull();
    expect(makeAnnotationSnapshot(Buffer.alloc(ANNOTATION_SNAPSHOT_MAX_BYTES + 1, 0x20), 'genbank')).toBeNull();
    const pack = (text: string) => gzipSync(Buffer.from(text, 'utf8'));
    expect(readAnnotationSnapshot(pack('{"snapshot":2,"parse":{"records":[],"issues":[]}}'))).toBeNull(); // a version this program does not know
    expect(readAnnotationSnapshot(pack('{"snapshot":1,"parse":{"records":[],"issues":[]}}'))).toEqual({ records: [], issues: [] });
    expect(readAnnotationSnapshot(pack('{"snapshot":1,"parse":{"records":1}}'))).toBeNull();
    expect(readAnnotationSnapshot(pack('not json'))).toBeNull();
    expect(readAnnotationSnapshot(Buffer.from('{"snapshot":1,"parse":{"records":[],"issues":[]}}'))).toBeNull(); // not compressed
    const good = makeAnnotationSnapshot(Buffer.from(GB), 'genbank')!.bytes;
    expect(readAnnotationSnapshot(good.subarray(0, good.length - 8))).toBeNull(); // cut short
  });
});

const dirs: [string, string | undefined, string, (t: string) => ReturnType<typeof parseGenbank>, 'genbank' | 'embl' | 'gff3', RegExp][] = [
  ['GenBank', process.env['SEQSTUDIO_GENBANK_DIR'], 'GenBank', parseGenbank, 'genbank', /^LOCUS\s/m],
  ['EMBL', process.env['SEQSTUDIO_EMBL_DIR'], 'EMBL', parseEmbl, 'embl', /^ID\s/m],
  ['GFF3', process.env['SEQSTUDIO_GFF3_DIR'], '', parseGff3, 'gff3', /^##gff-version/m],
];
for (const [label, root, sub, parse, format, looks] of dirs) {
  const folder = root ? join(root, sub) : '';
  describe.skipIf(!root || !existsSync(folder))(`${label} files of the test suites`, () => {
    it('every file that reads without error has a snapshot that reads back to the same parse', () => {
      let made = 0, none = 0;
      for (const f of readdirSync(folder)) {
        let bytes: Buffer;
        try { bytes = readFileSync(join(folder, f)); } catch { continue; }
        if (!looks.test(bytes.toString('utf8', 0, Math.min(bytes.length, 4096)))) continue;
        const text = bytes.toString('utf8');
        const direct = parse(text);
        const s = makeAnnotationSnapshot(bytes, format);
        if (direct.issues.some((i) => i.severity === 'error') || direct.records.length === 0) { expect(s, f).toBeNull(); none++; continue; }
        expect(s, f).not.toBeNull();
        expect(readAnnotationSnapshot(s!.bytes), f).toEqual(direct);
        made++;
      }
      expect(made).toBeGreaterThan(label === 'GFF3' ? 5 : 10);
      expect(none).toBeGreaterThanOrEqual(0);
    }, 120_000);
  });
}
