import { firstInvalidSymbol, type AlphabetKind } from '@seqstudio/domain';
import type { ImportIssue } from '@seqstudio/contracts';
import { looksLikeEmbl, parseEmbl } from './embl.js';
import { looksLikeGff3, parseGff3 } from './gff3.js';
import { featureSummary, looksLikeGenbank, parseGenbank } from './genbank.js';
import { parseAlignmentLines, sniffAlignmentFormat, type AlignmentChoice, type AlignmentFormat } from './alignment-formats.js';

export const FASTA_PARSER_VERSION = 'fasta-1';
export const GENBANK_PARSER_VERSION = 'genbank-1';
export const EMBL_PARSER_VERSION = 'embl-1';
export const GFF3_PARSER_VERSION = 'gff3-1';

export interface FastaLimits {
  maxBytes: number;
  maxRecords: number;
  maxHeaderBytes: number;
  maxIssues: number;
}
export const DEFAULT_FASTA_LIMITS: FastaLimits = {
  maxBytes: 1024 * 1024 * 1024,
  maxRecords: 200_000,
  maxHeaderBytes: 16_384,
  maxIssues: 50,
};

export interface RawRecord {
  /** Full header text after the `>`, exactly as written. */
  header: string;
  /** Concatenated sequence lines, exactly as written (no line breaks). */
  seq: string;
  /** One-based line of the header. */
  line: number;
}

export interface ParsedFasta {
  /** The file format that was read. Everything except `fasta` is an alignment written by another program. */
  format: 'fasta' | AlignmentFormat | 'genbank' | 'embl' | 'gff3';
  records: RawRecord[];
  lineEnding: 'LF' | 'CRLF' | 'mixed' | 'none';
  bom: boolean;
  finalNewline: boolean;
  issues: ImportIssue[];
  /** Line width when every wrapped record uses the same one, else null. */
  wrapWidth: number | null;
  /** For a file that holds several alignments (Stockholm): every one of them, and which one `records` came from (one-based). */
  alignments?: AlignmentChoice[];
  alignment?: number;
}

class IssueList {
  readonly list: ImportIssue[] = [];
  suppressed = 0;
  constructor(private readonly max: number) {}
  add(i: ImportIssue): void {
    if (this.list.length < this.max) this.list.push(i);
    else this.suppressed++;
  }
  get errors(): number {
    return this.list.filter((i) => i.severity === 'error').length;
  }
}

/**
 * Strict FASTA reader. It never repairs or drops content: anything unexpected is reported with a location
 * and the safe next step. Bytes, not text, are read so that a bad byte is located exactly.
 */
function sniffOtherFormat(buf: Buffer, pos: number): { name: string; note: string } | null {
  if (buf.subarray(pos, pos + 4).toString('latin1') === '.scf') return { name: 'an SCF trace file', note: 'Trace files are viewed, not imported as sequences: use "Open trace or reads" (View).' };
  if (buf.subarray(pos, pos + 4).toString('latin1') === 'ABIF') return { name: 'an ABI trace file (ABIF)', note: 'Trace files are viewed, not imported as sequences: use "Open trace or reads" (View).' };
  let i = pos;
  while (i < buf.length && (buf[i] === 0x0a || buf[i] === 0x0d || buf[i] === 0x20 || buf[i] === 0x09)) i++;
  const head = buf.subarray(i, i + 12).toString('latin1');
  if (head.startsWith('@')) return { name: 'FASTQ (the first line starts with “@”)', note: 'FASTQ is not supported in this release, because quality scores cannot yet be kept tied to their positions.' };
  if (head.startsWith('##gff')) return { name: 'a GFF file', note: 'GFF holds features, not sequence records, and is not supported in this release.' };
  if (/^>(P1|F1|DL|DC|RL|RC|N3|N1|XX);/.test(head)) return { name: 'an NBRF/PIR file', note: 'NBRF/PIR is not supported in this release; its description lines would be lost.' };
  return null;
}

/** `alignment`: which alignment of a file that holds several to read (one-based; the first when not given). */
export function parseFasta(bytes: Uint8Array, limits: FastaLimits = DEFAULT_FASTA_LIMITS, options: { alignment?: number } = {}): ParsedFasta {
  const issues = new IssueList(limits.maxIssues);
  const out: ParsedFasta = {
    format: 'fasta',
    records: [],
    lineEnding: 'none',
    bom: false,
    finalNewline: false,
    issues: issues.list,
    wrapWidth: null,
  };
  if (bytes.length === 0) {
    issues.add({
      severity: 'error',
      code: 'EMPTY_FILE',
      message: 'The file is empty.',
      action: 'Choose a file that contains at least one “>” header line.',
    });
    return out;
  }
  if (bytes.length > limits.maxBytes) {
    issues.add({
      severity: 'error',
      code: 'TOO_LARGE',
      message: `The file is ${(bytes.length / 1048576).toFixed(0)} MiB; the limit is ${(limits.maxBytes / 1048576).toFixed(0)} MiB.`,
      action: 'Split the file, or open a smaller one.',
    });
    return out;
  }
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0;
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    out.bom = true;
    pos = 3;
    issues.add({
      severity: 'info',
      code: 'BOM',
      message: 'The file starts with a UTF-8 byte-order mark. It is ignored for display and kept in the source snapshot.',
    });
  }
  // Alignment files from other programs are read by their own strict readers.
  {
    let text: string | null = null;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(pos, Math.min(buf.length, pos + 4096))); } catch { text = null; }
    const head = text === null ? null : sniffAlignmentFormat(text.split(/\r\n|\n|\r/).slice(0, 30));
    if (head !== null) {
      let all: string;
      try { all = new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(pos)); } catch {
        issues.add({ severity: 'error', code: 'INVALID_UTF8', message: 'The file is not valid UTF-8 text.', action: 'Save the file as UTF-8 text and open it again. The file was not changed.' });
        return out;
      }
      const lines = all.split(/\r\n|\n|\r/);
      if (lines[lines.length - 1] === '') lines.pop();
      const parsed = parseAlignmentLines(head, lines, options.alignment);
      out.format = head;
      if (parsed.alignments && parsed.alignments.length > 1) { out.alignments = parsed.alignments; if (parsed.alignment !== undefined) out.alignment = parsed.alignment; }
      let lf = 0, crlf = 0;
      for (let k = 0; k < buf.length; k++) if (buf[k] === 0x0a) { if (k > 0 && buf[k - 1] === 0x0d) crlf++; else lf++; }
      out.lineEnding = lf > 0 && crlf > 0 ? 'mixed' : crlf > 0 ? 'CRLF' : lf > 0 ? 'LF' : 'none';
      out.finalNewline = buf.length > 0 && buf[buf.length - 1] === 0x0a;
      for (const i of parsed.issues) issues.add(i);
      if (parsed.issues.some((i) => i.severity === 'error')) return out;
      out.records = parsed.records.map((r) => ({ header: r.header, seq: r.seq, line: r.line }));
      issues.add({ severity: 'info', code: 'ALIGNMENT_FILE', message: `Read as a ${parsed.label}. ${out.records.length} sequences, ${out.records[0]?.seq.length ?? 0} columns.` });
      return out;
    }
  }
  // GenBank, EMBL and GFF3 files: sequences are read, annotations are named as not carried.
  {
    let text: string | null = null;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(pos)); } catch { text = null; }
    const kind: 'genbank' | 'embl' | 'gff3' | null = text === null ? null : looksLikeGenbank(text) ? 'genbank' : looksLikeEmbl(text) ? 'embl' : looksLikeGff3(text) ? 'gff3' : null;
    if (text !== null && kind !== null) {
      const g = kind === 'genbank' ? parseGenbank(text) : kind === 'embl' ? parseEmbl(text) : parseGff3(text);
      const name = kind === 'genbank' ? 'GenBank' : kind === 'embl' ? 'EMBL' : 'GFF3';
      out.format = kind;
      let lf = 0, crlf = 0;
      for (let k = 0; k < buf.length; k++) if (buf[k] === 0x0a) { if (k > 0 && buf[k - 1] === 0x0d) crlf++; else lf++; }
      out.lineEnding = lf > 0 && crlf > 0 ? 'mixed' : crlf > 0 ? 'CRLF' : lf > 0 ? 'LF' : 'none';
      out.finalNewline = buf.length > 0 && buf[buf.length - 1] === 0x0a;
      for (const i of g.issues) issues.add(i);
      if (g.issues.some((i) => i.severity === 'error') || g.records.length === 0) return out;
      if (g.records.length > limits.maxRecords) {
        issues.add({ severity: 'error', code: 'TOO_MANY_RECORDS', message: `The file has ${g.records.length} records; the limit is ${limits.maxRecords}.`, action: 'Split the file. It was not changed.' });
        return out;
      }
      out.records = g.records.map((r) => ({ header: r.description ? `${r.id} ${r.description}` : r.id, seq: r.seq, line: r.line }));
      const parts = g.records.slice(0, 3).map((r) => `${r.locus}: ${r.features.length} feature${r.features.length === 1 ? '' : 's'}${r.features.length ? ` (${featureSummary(r).split(', ').slice(0, 6).join(', ')})` : ''}`);
      issues.add({
        severity: 'info', code: kind === 'genbank' ? 'GENBANK_ANNOTATIONS' : kind === 'embl' ? 'EMBL_ANNOTATIONS' : 'GFF3_ANNOTATIONS',
        message: kind === 'gff3'
          ? `Read ${g.records.length} sequence${g.records.length === 1 ? '' : 's'} from the ##FASTA section of a GFF3 file: sequences exactly as written (case kept), named by the first word of their FASTA name line. Annotations are not carried into the case: ${parts.join('; ')}${g.records.length > 3 ? `; and ${g.records.length - 3} more sequence(s)` : ''}. Lines that share an ID are one feature; attribute values are decoded. They stay in the original file, which the case keeps unchanged. The Annotated features panel shows them, FASTA export writes sequences only, and GenBank or EMBL export writes them with the sequence.`
          : `Read ${g.records.length} ${name} record${g.records.length === 1 ? '' : 's'}: sequences exactly as written (case kept), name from the version (else the accession) and the description line. Annotations are not carried into the case: ${parts.join('; ')}${g.records.length > 3 ? `; and ${g.records.length - 3} more record(s)` : ''}, plus the header fields (references, source organism, comments) and any circular topology. They stay in the original file, which the case keeps unchanged. The Annotated features panel shows them, FASTA export writes sequences only, and GenBank or EMBL export writes them with the sequence.`,
      });
      return out;
    }
  }
  // Other formats are named, not mis-read as FASTA with a pile of "unexpected byte" notices.
  const other = sniffOtherFormat(buf, pos);
  if (other) {
    issues.add({
      severity: 'error',
      code: 'UNSUPPORTED_FORMAT',
      message: `This looks like ${other.name}. ${other.note}`,
      action: 'Open a FASTA file instead. The file was not changed.',
    });
    return out;
  }
  let lf = 0;
  let crlf = 0;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let current: { header: string; parts: string[]; line: number; lens: number[] } | null = null;
  const wraps = new Set<number>();
  let lineNo = 0;
  const finish = () => {
    if (!current) return;
    const seq = current.parts.length === 1 ? (current.parts[0] as string) : current.parts.join('');
    out.records.push({ header: current.header, seq, line: current.line });
    // wrap width: all full lines except the last must equal the first line's length
    const lens = current.lens;
    if (lens.length > 1) {
      const w = lens[0] as number;
      if (lens.slice(0, -1).every((l) => l === w) && (lens[lens.length - 1] as number) <= w) wraps.add(w);
      else wraps.add(-1);
    } else if (lens.length === 1) wraps.add(0);
    current = null;
  };
  let nextCr = buf.indexOf(13, pos);
  while (pos < buf.length) {
    let nl = buf.indexOf(10, pos);
    const hasNl = nl >= 0;
    if (!hasNl) nl = buf.length;
    lineNo++;
    let end = nl;
    if (hasNl && end > pos && buf[end - 1] === 13) {
      crlf++;
      end--;
    } else if (hasNl) {
      lf++;
    }
    // The next carriage return is searched for once and reused: searching from `pos` on every line made the
    // parse time grow with lines × file size (a 6 MB alignment took 9 s; a 50 MB one never finished).
    if (nextCr >= 0 && nextCr < pos) nextCr = buf.indexOf(13, pos);
    const cr = nextCr;
    if (cr >= 0 && cr < end) {
      issues.add({
        severity: 'error',
        code: 'BARE_CR',
        message: `Line ${lineNo} contains a lone carriage return (classic Mac line ending).`,
        line: lineNo,
        action: 'Convert the file to LF or CRLF line endings, then open it again.',
      });
      return out;
    }
    if (end > pos && buf[pos] === 0x3e) {
      finish();
      if (end - pos - 1 > limits.maxHeaderBytes) {
        issues.add({
          severity: 'error',
          code: 'HEADER_TOO_LONG',
          message: `The header on line ${lineNo} is longer than ${limits.maxHeaderBytes} bytes.`,
          line: lineNo,
          action: 'Shorten the header in the source file.',
        });
        return out;
      }
      let header: string;
      try {
        header = decoder.decode(buf.subarray(pos + 1, end));
      } catch {
        issues.add({
          severity: 'error',
          code: 'BAD_ENCODING',
          message: `The header on line ${lineNo} is not valid UTF-8.`,
          line: lineNo,
          action: 'Re-save the file as UTF-8 (or ASCII).',
        });
        return out;
      }
      if (out.records.length >= limits.maxRecords) {
        issues.add({
          severity: 'error',
          code: 'TOO_MANY_RECORDS',
          message: `More than ${limits.maxRecords} records.`,
          line: lineNo,
          action: 'Split the file.',
        });
        return out;
      }
      if (header.length === 0) {
        issues.add({
          severity: 'warning',
          code: 'EMPTY_HEADER',
          message: `Record ${out.records.length + 1} (line ${lineNo}) has an empty header.`,
          line: lineNo,
          recordIndex: out.records.length,
        });
      }
      current = { header, parts: [], line: lineNo, lens: [] };
    } else if (end === pos) {
      // blank line
      issues.add({
        severity: 'warning',
        code: 'BLANK_LINE',
        message: `Line ${lineNo} is blank. It is skipped; the source bytes are kept unchanged.`,
        line: lineNo,
      });
    } else {
      const line = buf.toString('latin1', pos, end);
      if (!current) {
        issues.add({
          severity: 'error',
          code: 'MISSING_HEADER',
          message: `Line ${lineNo} holds sequence text before any “>” header line.`,
          line: lineNo,
          action: 'Add a header line starting with “>” above the first sequence.',
        });
        return out;
      }
      const bad = /[^\x21-\x7e]/.exec(line);
      if (bad) {
        const code = line.charCodeAt(bad.index);
        const trailing = /^[ \t]+$/.test(line.slice(bad.index));
        if (trailing) {
          issues.add({
            severity: 'warning',
            code: 'TRAILING_WHITESPACE',
            message: `Line ${lineNo} ends with whitespace. It is ignored; the source bytes are kept unchanged.`,
            line: lineNo,
          });
          current.parts.push(line.slice(0, bad.index));
          current.lens.push(bad.index);
        } else {
          issues.add({
            severity: 'error',
            code: 'UNEXPECTED_BYTE',
            message:
              code === 0x20 || code === 0x09
                ? `Line ${lineNo}, column ${bad.index + 1}: a space or tab inside a sequence.`
                : `Line ${lineNo}, column ${bad.index + 1}: unexpected byte 0x${code.toString(16).padStart(2, '0')}.`,
            line: lineNo,
            recordIndex: out.records.length,
            action: 'Remove or correct the character in the source file; nothing is dropped automatically.',
          });
          if (issues.errors >= 20) return finalize(out, issues, buf, lf, crlf, wraps);
        }
      } else {
        current.parts.push(line);
        current.lens.push(line.length);
      }
    }
    pos = nl + 1;
  }
  finish();
  return finalize(out, issues, buf, lf, crlf, wraps);
}

function finalize(
  out: ParsedFasta,
  issues: IssueList,
  buf: Buffer,
  lf: number,
  crlf: number,
  wraps: Set<number>,
): ParsedFasta {
  out.finalNewline = buf.length > 0 && buf[buf.length - 1] === 10;
  out.lineEnding = lf > 0 && crlf > 0 ? 'mixed' : crlf > 0 ? 'CRLF' : lf > 0 ? 'LF' : 'none';
  if (out.lineEnding === 'mixed') {
    issues.add({ severity: 'warning', code: 'MIXED_LINE_ENDINGS', message: 'The file mixes LF and CRLF line endings.' });
  }
  const positive = [...wraps].filter((w) => w > 0);
  out.wrapWidth = positive.length === 1 && !wraps.has(-1) ? (positive[0] as number) : null;
  if (out.records.length === 0 && issues.errors === 0) {
    issues.add({
      severity: 'error',
      code: 'NO_RECORDS',
      message: 'No “>” header line was found.',
      action: 'Open a FASTA file: each record starts with a line beginning with “>”.',
    });
  }
  if (issues.suppressed > 0) {
    issues.list.push({ severity: 'info', code: 'MORE_ISSUES', message: `${issues.suppressed} further notices are not shown.` });
  }
  return out;
}

export interface ProfileCheck {
  issues: ImportIssue[];
  rectangular: boolean;
  width: number | null;
  hasGaps: boolean;
}

/** Facts and checks that depend on the profile the person selected. Errors block opening. */
export function checkProfile(records: readonly RawRecord[], aligned: boolean, alphabet: AlphabetKind, maxIssues = 50): ProfileCheck {
  const issues: ImportIssue[] = [];
  const widths = new Set(records.map((r) => r.seq.length));
  const rectangular = widths.size <= 1;
  const first = records[0];
  const width = first ? Math.max(...widths) : null;
  let hasGaps = false;
  let errorCount = 0;
  records.forEach((r, i) => {
    if (r.seq.includes('-')) hasGaps = true;
    const bad = firstInvalidSymbol(alphabet, r.seq, aligned);
    if (bad && errorCount < maxIssues) {
      errorCount++;
      const hint =
        bad.symbol === '.' || bad.symbol === '~'
          ? ` “${bad.symbol}” is not the gap symbol of this profile (“-”). It is not converted automatically.`
          : '';
      issues.push({
        severity: 'error',
        code: 'INVALID_SYMBOL',
        message: `Record ${i + 1} “${r.header.slice(0, 40)}” (line ${r.line}): “${bad.symbol}” at position ${bad.index + 1} is not valid for ${alphabet.toUpperCase()}${aligned ? ' alignment' : ''}.${hint}`,
        line: r.line,
        recordIndex: i,
        action: 'Choose another alphabet, or correct the source file. Nothing is changed for you.',
      });
    }
    if (r.seq.length === 0 || (aligned && r.seq.split('-').join('').length === 0)) {
      issues.push({
        severity: 'warning',
        code: 'NO_SYMBOLS',
        message: `Record ${i + 1} “${r.header.slice(0, 40)}” has no sequence symbols.`,
        line: r.line,
        recordIndex: i,
      });
    }
  });
  if (aligned && !rectangular) {
    const sample = records.find((r) => r.seq.length !== (first?.seq.length ?? 0));
    issues.push({
      severity: 'error',
      code: 'RAGGED_ALIGNMENT',
      message: `Rows have different lengths (${[...widths].sort((a, b) => a - b).slice(0, 5).join(', ')}${widths.size > 5 ? ', …' : ''}). For example “${sample?.header.slice(0, 40) ?? ''}” has ${sample?.seq.length ?? 0} columns and the first row has ${first?.seq.length ?? 0}. Rows are not padded automatically.`,
      action: 'Open as unaligned records, or fix the lengths in the source.',
    });
  }
  const seen = new Map<string, number>();
  records.forEach((r) => seen.set(r.header, (seen.get(r.header) ?? 0) + 1));
  const dups = [...seen.entries()].filter(([, n]) => n > 1);
  if (dups.length > 0) {
    issues.push({
      severity: 'warning',
      code: 'DUPLICATE_HEADERS',
      message: `${dups.length} header${dups.length === 1 ? ' is' : 's are'} used by more than one record (for example “${(dups[0] as [string, number])[0].slice(0, 40)}”). Records keep distinct internal IDs; nothing is renamed.`,
    });
  }
  const lowerAndUpper = records.some((r) => /[a-z]/.test(r.seq)) && records.some((r) => /[A-Z]/.test(r.seq));
  if (lowerAndUpper) {
    issues.push({ severity: 'info', code: 'MIXED_CASE', message: 'The file mixes upper and lower case symbols. Case is preserved.' });
  }
  return { issues, rectangular, width, hasGaps };
}

export interface SerializeOptions {
  lineEnding?: '\n' | '\r\n';
  /** Wrap sequence lines at this width; 0 writes each sequence on one line. */
  wrap?: number;
}

/** Normalized FASTA text. Full headers and case are written exactly as held. */
export function serializeFasta(records: readonly { header: string; row: string }[], opts: SerializeOptions = {}): Buffer {
  const eol = opts.lineEnding ?? '\n';
  const wrap = opts.wrap ?? 0;
  const chunks: string[] = [];
  for (const r of records) {
    chunks.push('>', r.header, eol);
    if (wrap > 0) {
      for (let i = 0; i < r.row.length; i += wrap) chunks.push(r.row.slice(i, i + wrap), eol);
      if (r.row.length === 0) chunks.push(eol);
    } else {
      chunks.push(r.row, eol);
    }
  }
  return Buffer.from(chunks.join(''), 'utf8');
}
