/**
 * EMBL flat-file reader (sequence records, header fields, feature table), written from the public EMBL-ENA flat-file description
 * and checked against Biopython SeqIO. It produces the same record shape as the GenBank reader, so the import preview, the
 * length check, the feature locations and the annotated-features panel work the same way for both.
 *
 * The sequence is taken exactly as written in the SQ block (case kept, spaces and trailing position numbers removed) and must have
 * the length the ID line declares. Records with no sequence (CO contigs, patent records with only an SQ count) are refused.
 */
import type { ImportIssue } from '@seqstudio/contracts';
import { err, splitFeatureTable, warn, type GenbankParse, type GenbankRecord } from './genbank.js';

export function looksLikeEmbl(text: string): boolean {
  return /^\s*ID {3}\S/.test(text.slice(0, 2048));
}

interface Line { code: string; text: string; raw: string; no: number }

const MOL = /\b((?:ss-|ds-|ms-)?(?:genomic |unassigned )?(?:DNA|RNA|mRNA|tRNA|rRNA|cRNA|uRNA|snRNA|snoRNA|scRNA|ncRNA|tmRNA|mtDNA|cDNA)|[A-Za-z]*RNA|PRT)\b/;

export function parseEmbl(text: string): GenbankParse {
  const issues: ImportIssue[] = [];
  const records: GenbankRecord[] = [];
  const all = text.split(/\r\n|\n|\r/);
  if (all.length > 0 && all[all.length - 1] === '') all.pop();
  let i = 0;
  while (i < all.length) {
    while (i < all.length && (all[i] as string).trim() === '') i++;
    if (i >= all.length) break;
    if (!/^ID {3}\S/.test(all[i] as string)) {
      err(issues, 'EMBL_FORMAT', `Expected an ID line at the start of a record, found “${(all[i] as string).slice(0, 40)}”.`, i + 1);
      return { records, issues };
    }
    const recs: Line[] = [];
    let terminated = false;
    for (; i < all.length; i++) {
      const ln = all[i] as string;
      if (ln.startsWith('//')) { terminated = true; i++; break; }
      if (recs.length > 0 && /^ID {3}\S/.test(ln)) break; // the next record starts without a terminator
      recs.push({ code: ln.slice(0, 2), text: ln.slice(5), raw: ln, no: i + 1 });
    }
    const rec = readRecord(recs, terminated, issues);
    if (rec) records.push(rec);
    if (!terminated && i >= all.length) break;
  }
  if (records.length === 0 && !issues.some((x) => x.severity === 'error')) err(issues, 'EMBL_FORMAT', 'No EMBL record was found.');
  return { records, issues };
}

function readRecord(lines: Line[], terminated: boolean, issues: ImportIssue[]): GenbankRecord | null {
  const startErrors = issues.filter((x) => x.severity === 'error').length;
  const idLine = lines[0] as Line;
  const idText = idLine.text;
  const name = (/^([^\s;]+)/.exec(idText)?.[1]) ?? '';
  const lenM = /(\d+)\s*(BP|AA|SQ)\b/i.exec(idText);
  let declared: number | null = lenM && lenM[2]!.toUpperCase() !== 'SQ' ? Number(lenM[1]) : null;
  let unit: 'bp' | 'aa' | null = lenM && lenM[2]!.toUpperCase() !== 'SQ' ? (lenM[2]!.toLowerCase() as 'bp' | 'aa') : null;
  const topology = /\b(linear|circular)\b/i.exec(idText)?.[1]?.toLowerCase() as 'linear' | 'circular' | undefined;
  const mol = MOL.exec(idText)?.[1] ?? null;
  const division = /;\s*([A-Z]{3})\s*;\s*\d+\s*(?:BP|AA)\b/i.exec(idText)?.[1] ?? null;
  const svInId = /\bSV\s+(\d+)\b/.exec(idText)?.[1] ?? null;

  const join = (code: string) => lines.filter((l) => l.code === code).map((l) => l.text.trim()).filter((t) => t !== '');
  const acLines = join('AC');
  const acc = (acLines[0]?.split(/[;\s]+/)[0] ?? '') || null;
  const accession = acc && acc !== '.' ? acc : null;
  const accessions = acLines.join(' ').split(/[;\s]+/).filter((a) => a !== '');
  const svLine = join('SV')[0]?.split(/\s+/)[0] ?? null;
  const version = svLine ?? (svInId ? `${accession ?? name}.${svInId}` : null);
  const description = join('DE').join(' ');
  const organism = join('OS')[0] ?? null;

  // sequence
  const sqAt = lines.findIndex((l) => l.code === 'SQ');
  const hasContig = lines.some((l) => l.code === 'CO');
  let seq = '';
  let numberingWarned = false;
  let sqDeclared: number | null = null;
  if (sqAt >= 0) {
    const sq = lines[sqAt] as Line;
    const m = /(\d+)\s*(BP|AA)\b/i.exec(sq.text);
    if (m) { sqDeclared = Number(m[1]); if (declared === null) { declared = sqDeclared; unit = m[2]!.toLowerCase() as 'bp' | 'aa'; } }
    for (const l of lines.slice(sqAt + 1)) {
      if (l.raw.trim() === '' || l.code === 'XX') continue;
      const m2 = /^(\s+)([^\d]*?)(?:\s+(\d+))?\s*$/.exec(l.raw);
      if (!m2) { err(issues, 'EMBL_SEQUENCE', 'A sequence line holds digits or symbols inside the sequence.', l.no); continue; }
      const letters = (m2[2] as string).replace(/[ \t]/g, '');
      if (/[^A-Za-z]/.test(letters)) { err(issues, 'EMBL_SEQUENCE', `A sequence line holds a symbol that is not a letter (“${(/[^A-Za-z]/.exec(letters) as RegExpExecArray)[0]}”).`, l.no); continue; }
      seq += letters;
      if (m2[3] !== undefined && Number(m2[3]) !== seq.length && !numberingWarned) { warn(issues, 'EMBL_NUMBERING', `The position number at the end of this sequence line is ${m2[3]}, but the sequence read so far has ${seq.length} symbols.`, l.no); numberingWarned = true; }
    }
  }
  if (seq === '') {
    if (hasContig) err(issues, 'EMBL_NO_SEQUENCE', `Record ${name} is built from other records (a CO line) and holds no sequence of its own.`, idLine.no, 'Download the full sequence record (with its SQ block) instead. The file was not changed.');
    else err(issues, 'EMBL_NO_SEQUENCE', `Record ${name} has no sequence (its SQ block is missing or empty).`, idLine.no, 'Download the record with its sequence. The file was not changed.');
  } else {
    if (declared !== null && seq.length !== declared) err(issues, 'EMBL_LENGTH', `Record ${name} declares ${declared} ${unit ?? 'bp'} on its ID line, but its sequence has ${seq.length} symbols.`, idLine.no, 'The file may be truncated or edited by hand. It was not changed and nothing was imported.');
    else if (sqDeclared !== null && sqDeclared !== seq.length) err(issues, 'EMBL_LENGTH', `Record ${name} declares ${sqDeclared} on its SQ line, but its sequence has ${seq.length} symbols.`, idLine.no, 'The file may be truncated or edited by hand. It was not changed and nothing was imported.');
  }
  if (!terminated) warn(issues, 'EMBL_NO_TERMINATOR', `Record ${name} does not end with “//”.`);

  const ft = lines.filter((l) => l.code === 'FT').map((l) => ({ text: l.raw.slice(2), no: l.no }));
  const features = splitFeatureTable({ lines: ft }, seq.length || declared, topology ?? null, issues);
  for (const f of features) if (!f.parsed.ok) warn(issues, 'EMBL_LOCATION', `The ${f.key} feature “${f.location.length > 60 ? f.location.slice(0, 57) + '…' : f.location}” cannot be used: ${f.parsed.reason}.`, f.line);
  if (issues.filter((x) => x.severity === 'error').length > startErrors) return null;

  // header lines as written, grouped by line code, for writing the record back out in EMBL
  const rebuilt = new Set(['ID', 'AC', 'SV', 'DE', 'FH', 'FT', 'SQ', 'XX', 'CO']);
  const headerRaw: { code: string; lines: string[] }[] = [];
  const sqIndex = sqAt >= 0 ? sqAt : lines.length;
  for (const l of lines.slice(1, sqIndex)) {
    if (rebuilt.has(l.code) || l.code.trim() === '') continue;
    const last = headerRaw[headerRaw.length - 1];
    if (last && last.code === l.code) last.lines.push(l.raw);
    else headerRaw.push({ code: l.code, lines: [l.raw] });
  }
  const other = [...new Set(lines.map((l) => l.code).filter((c) => !['ID', 'AC', 'SV', 'DE', 'FH', 'FT', 'SQ', 'XX', 'CO'].includes(c) && c.trim() !== ''))];
  const date = /\b(\d{1,2}-[A-Za-z]{3}-\d{4})\b/.exec(join('DT')[0] ?? '')?.[1] ?? null;
  return {
    id: version ?? accession ?? name, locus: name, accession, accessions, version, description, moleculeType: mol, topology: topology ?? null, division, date,
    declaredLength: declared, unit, organism, seq, features, line: idLine.no, otherSections: other, headerRaw,
  };
}

