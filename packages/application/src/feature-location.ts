import { formatLocation, parseLocation, type FlatPart, type GenbankFeature, type GenbankLocationPart } from '@seqstudio/adapters';
import type { FeaturePart } from '@seqstudio/contracts';

/** A part of a location in one comparable string, for checking that a location reads back as it was meant. */
export const canonPart = (p: { start: number; end: number; strand: number; startPartial: boolean; endPartial: boolean; betweenBases?: boolean; between?: boolean; remote: string | null }): string =>
  `${p.remote ?? ''}|${p.start}|${p.end}|${p.strand}|${p.startPartial ? 1 : 0}|${p.endPartial ? 1 : 0}|${(p.betweenBases ?? p.between) ? 1 : 0}`;

export type PlacedLocation = { ok: true; location: string; operator: string | null; expectedParts: string[] } | { ok: false; reason: string };

/**
 * The location text of one feature at a revision: the file's text as it was when nothing moved, otherwise a text written from the
 * places the features view gave its parts. The same rule serves the flat-file writers and the feature editor, so what a person
 * is shown to edit is what an export would write. `length` is the length of the record's sequence at that revision.
 */
export function locationAt(src: GenbankFeature, status: string, parts: FeaturePart[], length: number, topology: 'linear' | 'circular'): PlacedLocation {
  if (status === 'unreadable') return { ok: false, reason: `its location could not be read when the file was opened (${src.parsed.ok ? '' : src.parsed.reason})` };
  if (status === 'unplaced') return { ok: false, reason: 'an end symbol was removed by an edit, so it has no place in this revision' };
  if (!src.parsed.ok) return { ok: false, reason: 'its location cannot be read' };

  // (a.b) is an uncertain position and a.b the old "one base within" form; a remote reference such as J00194.1: is neither
  const fuzzy = src.parsed.parts.some((p: GenbankLocationPart) => p.fuzzy) || /\d\.[<>]?\d/.test(src.location.replace(/[A-Za-z_][A-Za-z0-9_.]*:/g, ''));
  const verbatim = src.location.replace(/\s+/g, '');
  const reread = parseLocation(verbatim, length, topology);
  if (status === 'unchanged' && reread.ok && reread.parts.map(canonPart).join(';') === src.parsed.parts.map(canonPart).join(';')) {
    // nothing moved: the location is written as it was read
    return { ok: true, location: verbatim, operator: reread.operator, expectedParts: reread.parts.map(canonPart) };
  }
  if (fuzzy) return { ok: false, reason: 'its location has an uncertain position, (a.b) or a.b, which cannot be carried through an edit' };
  const flat: FlatPart[] = [];
  for (const p of parts) {
    if (p.remote !== null) { flat.push({ start: p.originalStart, end: p.originalEnd, strand: p.strand, startPartial: p.startPartial, endPartial: p.endPartial, between: p.betweenBases, remote: p.remote }); continue; }
    if (p.start === null || p.end === null) return { ok: false, reason: 'a part of its location has no place in this revision' };
    if (p.betweenBases) {
      if (p.start + 2 <= length) flat.push({ start: p.start + 1, end: p.start + 2, strand: p.strand, startPartial: p.startPartial, endPartial: p.endPartial, between: true, remote: null });
      else if (topology === 'circular' && p.start + 1 === length) flat.push({ start: length, end: 1, strand: p.strand, startPartial: p.startPartial, endPartial: p.endPartial, between: true, remote: null });
      else return { ok: false, reason: 'its between-bases site now lies after the last base' };
      continue;
    }
    flat.push({ start: p.start + 1, end: p.end, strand: p.strand, startPartial: p.startPartial, endPartial: p.endPartial, between: false, remote: null });
  }
  const op = src.parsed.operator ?? (flat.length > 1 ? 'join' : null);
  const location = formatLocation(flat, src.parsed.operator);
  const check = parseLocation(location, length, topology);
  if (!check.ok) return { ok: false, reason: `its location after the edit cannot be written (${check.reason})` };
  return { ok: true, location, operator: op, expectedParts: check.parts.map(canonPart) };
}

/** The sentence an export adds when the annotation was edited in Sequence Studio, or null when it was not. */
export function editedAnnotationNote(n: { changed: number; added: number; removed: number }): string | null {
  const parts = [n.changed > 0 ? `${n.changed} changed` : '', n.added > 0 ? `${n.added} added` : '', n.removed > 0 ? `${n.removed} deleted` : ''].filter(Boolean);
  if (parts.length === 0) return null;
  return `The annotation was edited in Sequence Studio (features ${parts.join(', ')}); features deleted there are not written. The file this case was opened from is not changed.`;
}
