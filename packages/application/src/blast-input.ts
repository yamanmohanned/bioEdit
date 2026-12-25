import { readFileSync, statSync } from 'node:fs';
import { parseFasta, sha256 } from '@seqstudio/adapters';
import { AppFailure } from './errors.js';

/** The largest FASTA file read whole, for a search or for building a database. */
export const MAX_SUBJECT_BYTES = 256 * 1024 * 1024;

/** nucleotide when nearly every letter is a nucleotide code, protein otherwise */
export function moleculeOf(seqs: string[]): 'nucleotide' | 'protein' {
  let nuc = 0, all = 0;
  for (const s of seqs) for (const ch of s) {
    const c = ch.toUpperCase();
    if (c === '-' || c === '*' || c === '.') continue;
    all++;
    if ('ACGTUN'.includes(c)) nuc++;
  }
  return all > 0 && nuc / all >= 0.9 ? 'nucleotide' : 'protein';
}

/**
 * Read a FASTA file of sequences the person chose, whole, and refuse what BLAST+ must not be given: a file that is too large,
 * not FASTA, has an error, or holds an empty sequence. Gaps and white space are taken out of the sequences.
 */
export function readFastaFile(path: string, tooLargeAction: string): { seqs: { name: string; seq: string }[]; molecule: 'nucleotide' | 'protein'; sha256: string; bytes: number } {
  let bytes: Buffer;
  try {
    if (statSync(path).size > MAX_SUBJECT_BYTES) throw new AppFailure('TOO_LARGE', 'That FASTA file is larger than 256 MB, which is the most this takes directly.', tooLargeAction);
    bytes = readFileSync(path);
  } catch (e) {
    if (e instanceof AppFailure) throw e;
    throw new AppFailure('IO_ERROR', 'The FASTA file could not be read.', 'Check that it still exists and that you may open it.');
  }
  const parsed = parseFasta(bytes);
  if (parsed.format !== 'fasta' || parsed.records.length === 0) throw new AppFailure('UNSUPPORTED', 'That file is not a FASTA file of sequences.', 'Choose a FASTA file.');
  if (parsed.issues.some((i) => i.severity === 'error')) throw new AppFailure('PARSE_ERROR', `That FASTA file has a problem: ${parsed.issues.find((i) => i.severity === 'error')?.message ?? 'it cannot be read'}`, 'The file was not changed.');
  const seqs = parsed.records.map((r) => ({ name: r.header, seq: r.seq.replace(/[\s-]/g, '') }));
  if (seqs.some((x) => x.seq.length === 0)) throw new AppFailure('OUT_OF_RANGE', 'A sequence in that FASTA file is empty.');
  return { seqs, molecule: moleculeOf(seqs.map((x) => x.seq)), sha256: sha256(bytes), bytes: bytes.length };
}
