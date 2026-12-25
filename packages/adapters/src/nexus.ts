/**
 * NEXUS reader and writer for sequence matrices (DATA or CHARACTERS blocks) and a writer for one DATA block.
 *
 * Read: comments `[...]` (nested) are removed outside quotes, statements end at `;` outside quotes, names may be quoted with
 * `'` (a doubled `''` is one quote). Both interleaved and sequential matrices are read, and each name is matched to its row the
 * way the NEXUS definition says (a name written with underscores or with spaces is the same taxon). Names are kept exactly as
 * written; underscores are not turned into spaces. Nothing is repaired or guessed: morphological or continuous data, MATCHCHAR
 * abbreviations, transposed or token matrices, several matrices, counts that do not match and rows of different length are
 * refused with the statement they came from. Blocks without sequence data (TREES, SETS, ASSUMPTIONS, NOTES …) are named as
 * ignored, never silently dropped.
 */
import type { ImportIssue } from '@seqstudio/contracts';

export interface NexusRecord { header: string; seq: string; line: number }
export interface NexusParse { records: NexusRecord[]; issues: ImportIssue[]; datatype: string | null }

const fail = (message: string, line?: number, action = 'Check the file or export it again from the program that wrote it. The file was not changed.', code = 'NEXUS_FORMAT'): NexusParse =>
  ({ records: [], datatype: null, issues: [{ severity: 'error', code, message, ...(line !== undefined ? { line } : {}), action }] });

interface Statement { text: string; line: number }
interface Block { name: string; statements: Statement[]; line: number }

/** Split text into blocks of statements. Returns an error message with a line instead when the structure is broken. */
function blocks(text: string): { blocks: Block[] } | { error: string; line: number } {
  const out: Block[] = [];
  let cur: Block | null = null;
  let stmt = '';
  let stmtLine = 1;
  let line = 1;
  let depth = 0;
  let commentLine = 0;
  let quote = false;
  const flush = (): { error: string; line: number } | null => {
    const t = stmt.trim();
    const at = stmtLine;
    stmt = '';
    if (t === '') return null;
    const m = /^(begin)\s+([A-Za-z_][A-Za-z0-9_]*)$/i.exec(t);
    if (m) {
      if (cur) return { error: `A block starts at line ${at} before the previous block ended with END;.`, line: at };
      cur = { name: (m[2] as string).toUpperCase(), statements: [], line: at };
      return null;
    }
    if (/^(end|endblock)$/i.test(t)) {
      if (!cur) return { error: `END; at line ${at} has no block to end.`, line: at };
      out.push(cur);
      cur = null;
      return null;
    }
    if (!cur) return { error: `A statement outside a block was found at line ${at}.`, line: at };
    cur.statements.push({ text: t, line: at });
    return null;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (c === '\n') line++;
    if (depth > 0) {
      if (c === '[') depth++;
      else if (c === ']') depth--;
      if (c === '\n') stmt += c; // keep line structure of a matrix
      continue;
    }
    if (quote) {
      stmt += c;
      if (c === "'") {
        if (text[i + 1] === "'") { stmt += "'"; i++; } else quote = false;
      } else if (c === '\n') return { error: `A quoted name is not closed on its line (line ${line - 1}).`, line: line - 1 };
      continue;
    }
    if (c === '[') { depth = 1; commentLine = line; stmt += ' '; continue; }
    if (c === "'") { if (stmt.trim() === '') stmtLine = line; quote = true; stmt += c; continue; }
    if (c === ';') {
      const e = flush();
      if (e) return e;
      continue;
    }
    if (stmt.trim() === '' && !/\s/.test(c)) stmtLine = line;
    stmt += c;
  }
  if (depth > 0) return { error: `The comment that starts at line ${commentLine} is never closed.`, line: commentLine };
  if (quote) return { error: 'A quoted name is never closed.', line };
  if (stmt.trim() !== '') return { error: `The last statement (line ${stmtLine}) does not end with a semicolon.`, line: stmtLine };
  if (cur) return { error: `The block that starts at line ${(cur as Block).line} has no END;.`, line: (cur as Block).line };
  return { blocks: out };
}

/** Whitespace-separated tokens of a line; a quoted token keeps its spaces and loses its quotes (`''` → `'`). */
function tokens(line: string): { text: string; quoted: boolean }[] | null {
  const out: { text: string; quoted: boolean }[] = [];
  let i = 0;
  while (i < line.length) {
    const c = line[i] as string;
    if (/\s/.test(c)) { i++; continue; }
    if (c === "'") {
      let s = '';
      i++;
      let closed = false;
      while (i < line.length) {
        if (line[i] === "'") {
          if (line[i + 1] === "'") { s += "'"; i += 2; continue; }
          i++;
          closed = true;
          break;
        }
        s += line[i];
        i++;
      }
      if (!closed) return null;
      out.push({ text: s, quoted: true });
      continue;
    }
    let s = '';
    while (i < line.length && !/\s/.test(line[i] as string)) { s += line[i]; i++; }
    out.push({ text: s, quoted: false });
  }
  return out;
}

/** KEY=value pairs of a FORMAT or DIMENSIONS statement; values may be quoted. */
function pairs(rest: string): Map<string, string> {
  const m = new Map<string, string>();
  const re = /([A-Za-z]+)\s*=\s*("[^"]*"|'(?:[^']|'')*'|[^\s;]+)/g;
  let x: RegExpExecArray | null;
  while ((x = re.exec(rest))) m.set((x[1] as string).toLowerCase(), (x[2] as string).replace(/^["']|["']$/g, ''));
  return m;
}
const flags = (rest: string): Set<string> => new Set(rest.toLowerCase().replace(/[A-Za-z]+\s*=\s*("[^"]*"|'(?:[^']|'')*'|[^\s;]+)/g, ' ').split(/\s+/).filter(Boolean));

const key = (name: string, quoted: boolean): string => (quoted ? name : name.replace(/_/g, ' ')).toLowerCase();

export function parseNexus(text: string): NexusParse {
  const first = text.split(/\r\n|\n|\r/).find((l) => l.trim() !== '');
  if (!first || !/^#NEXUS\b/i.test(first.trim())) return fail('This file does not start with #NEXUS.', 1);
  const body = text.replace(/\r\n|\r/g, '\n');
  const b = blocks(body.slice(body.search(/#NEXUS/i) + 6));
  if ('error' in b) return fail(b.error, b.line + (body.slice(0, body.search(/#NEXUS/i)).split('\n').length - 1));
  const issues: ImportIssue[] = [];
  const matrixBlocks = b.blocks.filter((x) => (x.name === 'DATA' || x.name === 'CHARACTERS') && x.statements.some((s) => /^matrix\b/i.test(s.text)));
  const ignored = [...new Set(b.blocks.filter((x) => !matrixBlocks.includes(x)).map((x) => x.name))];
  if (matrixBlocks.length === 0) return fail('This NEXUS file has no sequence matrix (no DATA or CHARACTERS block with a MATRIX).', undefined, 'It may hold only trees or sets, which this program does not open as a case.', 'NEXUS_NO_MATRIX');
  if (matrixBlocks.length > 1) return fail(`This NEXUS file has ${matrixBlocks.length} sequence matrices (blocks at lines ${matrixBlocks.map((x) => x.line).join(', ')}). A case holds one alignment.`, matrixBlocks[1]?.line, 'Save each matrix in its own file and open them one at a time.', 'NEXUS_SEVERAL');
  const blk = matrixBlocks[0] as Block;
  // taxa from a TAXA block, used when the matrix block has no TAXLABELS of its own
  const stmtOf = (bl: Block, name: string) => bl.statements.find((s) => new RegExp(`^${name}\\b`, 'i').test(s.text));
  const taxaBlock = b.blocks.find((x) => x.name === 'TAXA');
  const dim = stmtOf(blk, 'dimensions');
  const taxaDim = taxaBlock ? stmtOf(taxaBlock, 'dimensions') : undefined;
  const dims = pairs(dim?.text ?? '');
  const ntax = Number(dims.get('ntax') ?? pairs(taxaDim?.text ?? '').get('ntax') ?? NaN);
  const nchar = Number(dims.get('nchar') ?? NaN);
  if (!Number.isInteger(nchar) || nchar < 1) return fail('The block has no usable NCHAR in its DIMENSIONS statement.', dim?.line ?? blk.line);
  const fmtS = stmtOf(blk, 'format');
  const fmt = pairs(fmtS?.text ?? '');
  const fl = flags((fmtS?.text ?? '').replace(/^format/i, ''));
  const datatype = (fmt.get('datatype') ?? 'standard').toLowerCase();
  if (!['dna', 'rna', 'nucleotide', 'protein'].includes(datatype)) {
    return fail(`The data type is ${datatype.toUpperCase()}, which is not DNA, RNA, nucleotide or protein sequence data.`, fmtS?.line ?? blk.line, 'Morphological, continuous and mixed matrices are not sequences and are not opened.', 'NEXUS_DATATYPE');
  }
  if (fmt.get('matchchar')) return fail(`The matrix uses MATCHCHAR="${fmt.get('matchchar')}" (a dot stands for the symbol of the first row). Sequences are never reconstructed from such shorthand.`, fmtS?.line, 'Export the file again with full sequences.', 'NEXUS_MATCHCHAR');
  if (fl.has('transpose') || fmt.get('transpose') === 'yes') return fail('The matrix is transposed (TRANSPOSE), which is not supported.', fmtS?.line);
  if ((fmt.get('tokens') ?? '').toLowerCase() === 'yes' || fl.has('tokens')) return fail('The matrix uses TOKENS, which is not supported.', fmtS?.line);
  if ((fmt.get('labels') ?? 'yes').toLowerCase() === 'no') return fail('The matrix has no row names (LABELS=NO).', fmtS?.line);
  const interleave = (fmt.get('interleave') ?? (fl.has('interleave') ? 'yes' : 'no')).toLowerCase() === 'yes';
  const gap = fmt.get('gap');
  if (gap !== undefined && gap !== '-') {
    issues.push({ severity: 'warning', code: 'NEXUS_GAP', message: `The file declares ${gap} as its gap symbol. Symbols are kept as written, and only "-" is accepted as a gap, so the next check will name any other.` });
  }
  const missing = fmt.get('missing');
  if (missing) issues.push({ severity: 'info', code: 'NEXUS_MISSING', message: `The file declares ${missing} for missing data. It is kept as written and is not a gap; the next check says whether it is accepted.` });
  // optional TAXLABELS fix the order of the rows
  const labelsStmt = stmtOf(blk, 'taxlabels') ?? (taxaBlock ? stmtOf(taxaBlock, 'taxlabels') : undefined);
  let labels: { name: string; quoted: boolean }[] | null = null;
  if (labelsStmt) {
    const t = tokens(labelsStmt.text.replace(/^taxlabels/i, ''));
    if (!t) return fail('A quoted taxon label is not closed.', labelsStmt.line);
    labels = t.map((x) => ({ name: x.text, quoted: x.quoted }));
    if (Number.isInteger(ntax) && labels.length !== ntax) return fail(`NTAX=${ntax} but ${labels.length} taxon labels are listed.`, labelsStmt.line);
  }
  const mStmt = stmtOf(blk, 'matrix') as Statement;
  const rowsText = mStmt.text.replace(/^matrix/i, '');
  const rawLines = rowsText.split('\n');
  const rows: { name: string; quoted: boolean; seq: string; line: number }[] = [];
  const index = new Map<string, number>();
  let cur: { name: string; quoted: boolean; seq: string; line: number } | null = null;
  for (let li = 0; li < rawLines.length; li++) {
    const ln = mStmt.line + li; // comments keep their line breaks, so line numbers stay true
    const t = tokens(rawLines[li] as string);
    if (t === null) return fail('A quoted name is not closed.', ln);
    if (t.length === 0) continue;
    const startsRow = interleave || cur === null || cur.seq.length >= nchar;
    if (startsRow) {
      const [n, ...chunks] = t as { text: string; quoted: boolean }[];
      const k = key((n as { text: string }).text, (n as { quoted: boolean }).quoted);
      if (chunks.length === 0) return fail(`The row “${(n as { text: string }).text.slice(0, 40)}” has no sequence on its line.`, ln);
      const found = index.get(k);
      if (found !== undefined) {
        if (!interleave) return fail(`The name “${(n as { text: string }).text.slice(0, 40)}” appears twice in a matrix that is not interleaved.`, ln);
        const r = rows[found] as { seq: string };
        r.seq += chunks.map((c) => c.text).join('');
        continue;
      }
      cur = { name: (n as { text: string }).text, quoted: (n as { quoted: boolean }).quoted, seq: chunks.map((c) => c.text).join(''), line: ln };
      index.set(k, rows.length);
      rows.push(cur);
    } else if (cur) {
      cur.seq += t.map((c) => c.text).join('');
    }
  }
  if (Number.isInteger(ntax) && rows.length !== ntax) return fail(`NTAX=${ntax} but the matrix has ${rows.length} rows.`, mStmt.line);
  if (labels) {
    // The taxon labels name the rows; a row must carry a listed name and each label is used once.
    const order = new Map(labels.map((l, i) => [key(l.name, l.quoted), i] as const));
    for (const r of rows) {
      if (!order.has(key(r.name, r.quoted))) return fail(`The row “${r.name.slice(0, 40)}” is not in the taxon list.`, r.line);
    }
    rows.sort((a, c) => (order.get(key(a.name, a.quoted)) as number) - (order.get(key(c.name, c.quoted)) as number));
    rows.forEach((r) => { const l = labels[order.get(key(r.name, r.quoted)) as number]; if (l && !r.quoted && l.quoted) r.name = l.name; });
  }
  for (const r of rows) {
    if (/\s/.test(r.seq)) return fail(`The row “${r.name.slice(0, 40)}” contains white space inside its sequence.`, r.line);
    if (r.seq.length !== nchar) return fail(`NCHAR=${nchar} but the row “${r.name.slice(0, 40)}” has ${r.seq.length} symbols.`, r.line, 'Check that every row is complete, or export the file again. The file was not changed.');
  }
  const names = rows.map((r) => r.name);
  if (ignored.length > 0) issues.push({ severity: 'info', code: 'NEXUS_IGNORED', message: `Blocks without sequence data were not read and are kept only in the source snapshot: ${ignored.join(', ')}.` });
  const extra = blk.statements.map((s) => s.text.split(/\s+/)[0]?.toUpperCase() ?? '').filter((w) => ['CHARSTATELABELS', 'CHARLABELS', 'CHARSET', 'OPTIONS', 'ELIMINATE', 'STATELABELS'].includes(w));
  if (extra.length > 0) issues.push({ severity: 'info', code: 'NEXUS_IGNORED', message: `Character annotations in the matrix block were not read: ${[...new Set(extra)].join(', ')}.` });
  if (names.some((n, i) => names.indexOf(n) !== i)) issues.push({ severity: 'warning', code: 'DUPLICATE_HEADERS', message: 'Two rows have the same name. They stay separate records.' });
  return { records: rows.map((r) => ({ header: r.name, seq: r.seq, line: r.line })), issues, datatype };
}

/** A name as a NEXUS token: quoted whenever a reader could split it, misread it as punctuation, or turn `_` into a space. */
export function nexusToken(name: string): string {
  if (/^[A-Za-z0-9.]+$/.test(name)) return name;
  return `'${name.replace(/'/g, "''")}'`;
}

/** One DATA block: the datatype comes from the case's alphabet. Names are quoted when needed, so any name round-trips exactly. */
export function serializeNexus(names: readonly string[], rows: readonly string[], datatype: 'dna' | 'rna' | 'protein'): Buffer {
  const w = rows[0]?.length ?? 0;
  if (rows.length === 0 || w === 0) throw new Error('There is nothing to write.');
  const tok = names.map(nexusToken);
  const pad = tok.reduce((m, n) => Math.max(m, n.length), 0) + 2;
  const out = ['#NEXUS', '', '[Written by Sequence Studio. One matrix; symbols and names exactly as in the case.]', '', 'BEGIN DATA;', `  DIMENSIONS NTAX=${rows.length} NCHAR=${w};`, `  FORMAT DATATYPE=${datatype.toUpperCase()} MISSING=? GAP=-;`, '  MATRIX'];
  rows.forEach((r, i) => out.push(`    ${(tok[i] as string).padEnd(pad)}${r}`));
  out.push('  ;', 'END;', '');
  return Buffer.from(out.join('\n'), 'utf8');
}
