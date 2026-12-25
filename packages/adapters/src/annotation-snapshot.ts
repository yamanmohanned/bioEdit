/**
 * The annotation of a case opened from a GenBank, EMBL or GFF3 file, as it was read when the case was made, kept with the case.
 *
 * Without it the annotation is read again from the case's copy of the file every time the case is opened, by whatever version of the
 * reader the program has by then: a reader that learns to read one more feature (or reads one differently) would move the feature
 * numbers that edits to the annotation refer to. The snapshot is stored like the copy of the file, under its own digest and checked
 * each time it is read, and it is what the case shows (compressed with gzip: the text of a parse is about as large as the file it
 * came from and compresses well); the copy of the file stays what it always was, the source of the original
 * export. A case made before snapshots existed has none and is read from the file as before.
 */
import { gunzipSync, gzipSync } from 'node:zlib';
import type { GenbankParse } from './genbank.js';
import { parseEmbl } from './embl.js';
import { parseGenbank } from './genbank.js';
import { parseGff3 } from './gff3.js';
import { sha256 } from './hash.js';
import { EMBL_PARSER_VERSION, GENBANK_PARSER_VERSION, GFF3_PARSER_VERSION } from './fasta.js';

export type AnnotatedFormat = 'genbank' | 'embl' | 'gff3';
export const ANNOTATION_SNAPSHOT_VERSION = 1;
/** Larger files are read again from the copy of the file: a second copy of the annotation of a very large file is not worth its size. */
export const ANNOTATION_SNAPSHOT_MAX_BYTES = 64 * 1024 * 1024;

export interface AnnotationSnapshotInfo {
  /** Digest of the snapshot's own bytes (where it is kept). */
  digest: string;
  /** Digest of the file it was read from. */
  sourceDigest: string;
  format: AnnotatedFormat;
  /** The reader that made it, for example `genbank-1`. */
  reader: string;
  version: number;
}

export function readerOf(format: AnnotatedFormat): string {
  return format === 'genbank' ? GENBANK_PARSER_VERSION : format === 'embl' ? EMBL_PARSER_VERSION : GFF3_PARSER_VERSION;
}

/** The snapshot of the annotation of a file, or null when there is none to keep (not UTF-8, too large, or the file cannot be read). */
export function makeAnnotationSnapshot(bytes: Uint8Array, format: AnnotatedFormat): { bytes: Buffer; info: AnnotationSnapshotInfo } | null {
  if (bytes.length > ANNOTATION_SNAPSHOT_MAX_BYTES) return null;
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return null; }
  const parse = format === 'embl' ? parseEmbl(text) : format === 'gff3' ? parseGff3(text) : parseGenbank(text);
  if (parse.issues.some((i) => i.severity === 'error') || parse.records.length === 0) return null;
  const out = gzipSync(Buffer.from(JSON.stringify({ snapshot: ANNOTATION_SNAPSHOT_VERSION, format, reader: readerOf(format), parse }), 'utf8'), { level: 1 });
  return { bytes: out, info: { digest: sha256(out), sourceDigest: sha256(bytes), format, reader: readerOf(format), version: ANNOTATION_SNAPSHOT_VERSION } };
}

/** The parse inside a snapshot, or null when the bytes are not a snapshot this program can read. */
export function readAnnotationSnapshot(bytes: Uint8Array): GenbankParse | null {
  try {
    const v = JSON.parse(gunzipSync(bytes, { maxOutputLength: 1024 * 1024 * 1024 }).toString('utf8')) as { snapshot?: number; parse?: GenbankParse };
    if (v.snapshot !== ANNOTATION_SNAPSHOT_VERSION || !v.parse || !Array.isArray(v.parse.records) || !Array.isArray(v.parse.issues)) return null;
    return v.parse;
  } catch { return null; }
}
