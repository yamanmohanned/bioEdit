/**
 * FASTQ reader for existing reads. It validates structure strictly (header, sequence, "+" separator, quality; matching lengths, quality characters in
 * the declared range) and keeps the measured quality values as written. It never repairs or trims anything: a malformed file is
 * refused with the line number. Wrapped records (several sequence or quality lines) are read: quality lines are taken until they cover the sequence length exactly, because "@" can start a quality line.
 *
 * Quality encoding must be stated by the caller: Phred+33 (Sanger / Illumina 1.8+) is the default; Phred+64 is accepted only when
 * chosen. The encoding is never inferred silently.
 */
export class FastqError extends Error {
  constructor(message: string, readonly line: number | null = null) { super(message); this.name = 'FastqError'; }
}
export type FastqEncoding = 'phred33' | 'phred64';
export interface FastqRead { id: string; description: string; sequence: string; quality: number[] }
export interface FastqSummary {
  encoding: FastqEncoding;
  reads: number;
  bases: number;
  minLength: number;
  maxLength: number;
  meanQuality: number;
  /** Counts of per-base quality values: index = Phred score (0..93). */
  histogram: number[];
  /** Highest and lowest quality characters seen, as scores. */
  minScore: number;
  maxScore: number;
  /** Share of bases at or above Q20 and Q30 (0..1). */
  q20: number;
  q30: number;
  warnings: string[];
}

export function parseFastq(buf: Buffer, o: { encoding?: FastqEncoding; maxReads?: number } = {}): { reads: FastqRead[]; summary: FastqSummary; truncated: boolean } {
  const encoding = o.encoding ?? 'phred33';
  const offset = encoding === 'phred33' ? 33 : 64;
  const maxReads = o.maxReads ?? 200_000;
  if (buf.length === 0) throw new FastqError('The file is empty.');
  const text = buf.toString('latin1');
  if (text.includes('\u0000')) throw new FastqError('The file contains a null byte; it is not a FASTQ text file.');
  const lines = text.split(/\r\n|\n|\r/);
  if (lines[lines.length - 1] === '') lines.pop();
  const reads: FastqRead[] = [];
  const histogram = new Array<number>(94).fill(0);
  const warnings: string[] = [];
  let bases = 0, sum = 0, minLen = Infinity, maxLen = 0, minScore = Infinity, maxScore = -Infinity, q20 = 0, q30 = 0;
  let truncated = false;
  let i = 0;
  while (i < lines.length) {
    if (reads.length >= maxReads) { truncated = true; warnings.push(`Only the first ${maxReads.toLocaleString('en-US')} reads were read.`); break; }
    const start = i + 1; // 1-based line of the "@" header
    const h = lines[i] as string;
    if (!h.startsWith('@')) throw new FastqError(`Line ${start} should start with "@" (the read name).`, start);
    // Sequence lines (one or several) run until the "+" separator; a sequence symbol can never be "+".
    i++;
    const seqLines: string[] = [];
    while (i < lines.length && !(lines[i] as string).startsWith('+')) {
      const l = lines[i] as string;
      if (!/^[A-Za-z.*-]*$/.test(l)) throw new FastqError(`Line ${i + 1} contains a character that is not a sequence symbol.`, i + 1);
      seqLines.push(l); i++;
    }
    if (i >= lines.length) throw new FastqError(`The file ends in the middle of a record (record ${reads.length + 1} starts at line ${start}).`, start);
    const p = lines[i] as string;
    if (p.length > 1 && p.slice(1) !== h.slice(1)) throw new FastqError(`Line ${i + 1}: the name after "+" differs from the read name.`, i + 1);
    i++;
    const s = seqLines.join('');
    // Quality lines run until they cover the sequence exactly ("@" can legitimately start a quality line, so length decides).
    const qLines: string[] = [];
    let qLen = 0;
    while (qLen < s.length) {
      if (i >= lines.length) throw new FastqError(`The file ends in the middle of a record (record ${reads.length + 1} starts at line ${start}).`, start);
      const l = lines[i] as string;
      qLines.push(l); qLen += l.length; i++;
    }
    if (qLen !== s.length) throw new FastqError(`Record at line ${start}: the sequence has ${s.length} symbols and the quality has ${qLen}.`, i);
    if (s.length === 0 && i < lines.length && lines[i] === '') i++; // an empty read has one empty quality line
    const q = qLines.join('');
    const qLine = i; // 1-based line of the last quality line read
    const quality = new Array<number>(q.length);
    for (let k = 0; k < q.length; k++) {
      const v = q.charCodeAt(k) - offset;
      if (v < 0 || v > 93) throw new FastqError(`Line ${qLine}: quality character ${JSON.stringify(q[k])} is outside the ${encoding === 'phred33' ? 'Phred+33' : 'Phred+64'} range.`, qLine);
      quality[k] = v; histogram[v] = (histogram[v] as number) + 1; sum += v;
      if (v < minScore) minScore = v;
      if (v > maxScore) maxScore = v;
      if (v >= 20) q20++;
      if (v >= 30) q30++;
    }
    const sp = h.indexOf(' ');
    reads.push({ id: sp < 0 ? h.slice(1) : h.slice(1, sp), description: sp < 0 ? '' : h.slice(sp + 1), sequence: s, quality });
    bases += s.length;
    if (s.length < minLen) minLen = s.length;
    if (s.length > maxLen) maxLen = s.length;
  }
  if (reads.length === 0) throw new FastqError('The file has no reads.');
  if (encoding === 'phred33' && minScore >= 31) warnings.push('Every quality character is at or above "@": this may be Phred+64 data. The encoding was not changed; choose Phred+64 if that is what the file uses.');
  return {
    reads, truncated,
    summary: { encoding, reads: reads.length, bases, minLength: minLen, maxLength: maxLen, meanQuality: bases === 0 ? 0 : sum / bases, histogram, minScore: bases === 0 ? 0 : minScore, maxScore: bases === 0 ? 0 : maxScore, q20: bases === 0 ? 0 : q20 / bases, q30: bases === 0 ? 0 : q30 / bases, warnings },
  };
}
