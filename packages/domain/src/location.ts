/**
 * GenBank/INSDC feature locations: `complement`, `join`, `order`, `bond`, partial ends `<` `>`, uncertain positions `(a.b)`,
 * between-base sites `a^b` and remote references, read from the text the feature table gives. Pure; shared by the file readers and
 * by the annotation editor, so a location a person types is read by exactly the code that reads a file.
 */

export interface GenbankLocationPart { start: number; end: number; strand: 1 | -1; startPartial: boolean; endPartial: boolean; betweenBases: boolean; fuzzy: boolean; remote: string | null }
export type GenbankLocation =
  | { ok: true; operator: 'join' | 'order' | 'bond' | null; parts: GenbankLocationPart[]; strand: 1 | -1 | 0; text: string }
  | { ok: false; reason: string; text: string };


class Cursor {
  i = 0;
  constructor(readonly s: string) {}
  peek(n = 1): string { return this.s.slice(this.i, this.i + n); }
  eof(): boolean { return this.i >= this.s.length; }
  eat(t: string): boolean { if (this.s.startsWith(t, this.i)) { this.i += t.length; return true; } return false; }
}

/** Parse one location string. `length` is used only to check that exact positions lie inside the sequence. */
export function parseLocation(text: string, length: number | null, topology: 'linear' | 'circular' | null = null): GenbankLocation {
  const s = text.replace(/\s+/g, '');
  const c = new Cursor(s);
  const fail = (reason: string): GenbankLocation => ({ ok: false, reason, text });
  if (s === '') return fail('the location is empty');

  const num = (): number | null => {
    const m = /^\d+/.exec(c.s.slice(c.i));
    if (!m) return null;
    c.i += m[0].length;
    const v = Number(m[0]);
    return Number.isSafeInteger(v) ? v : null;
  };
  /** One position: [<|>]n, or (a.b) for "somewhere between a and b". Returns the number used and whether it is inexact. */
  const pos = (): { v: number; partial: boolean; fuzzy: boolean } | null => {
    let partial = false;
    if (c.eat('<') || c.eat('>')) partial = true;
    if (c.eat('(')) {
      const a = num();
      if (a === null || !c.eat('.')) return null;
      const b = num();
      if (b === null || !c.eat(')') || b < a) return null;
      return { v: a, partial, fuzzy: true };
    }
    const v = num();
    return v === null ? null : { v, partial, fuzzy: false };
  };

  const range = (strand: 1 | -1): GenbankLocationPart | null => {
    // optional remote reference: ACCESSION.version:
    let remote: string | null = null;
    const r = /^[A-Za-z_][A-Za-z0-9_.]*:/.exec(c.s.slice(c.i));
    if (r) { remote = r[0].slice(0, -1); c.i += r[0].length; }
    const a = pos();
    if (!a) return null;
    let end = a, between = false;
    if (c.eat('..')) { const b = pos(); if (!b) return null; end = b; }
    else if (c.eat('^')) { const b = pos(); if (!b) return null; end = b; between = true; }
    else if (c.peek() === '.' && c.peek(2) !== '..') { c.i++; const b = pos(); if (!b) return null; end = b; } // "a.b": one base within the range, kept as the range
    return { start: a.v, end: end.v, strand, startPartial: a.partial, endPartial: end.partial, betweenBases: between, fuzzy: a.fuzzy || end.fuzzy, remote };
  };

  const flip = (parts: GenbankLocationPart[]): GenbankLocationPart[] => parts.map((p) => ({ ...p, strand: (p.strand === 1 ? -1 : 1) as 1 | -1 })).reverse();
  let outer: 'join' | 'order' | 'bond' | null = null;
  let bad: string | null = null;

  const element = (strand: 1 | -1): GenbankLocationPart[] | null => {
    if (c.eat('complement(')) {
      const inner = list(strand);
      if (!inner || !c.eat(')')) return null;
      return flip(inner);
    }
    for (const op of ['join', 'order', 'bond'] as const) {
      if (c.eat(`${op}(`)) {
        outer ??= op; // nested operators (for example join(bond(84),bond(115))) are read; the outermost one is reported
        const inner = list(strand);
        if (!inner || !c.eat(')')) return null;
        return inner;
      }
    }
    if (c.peek(4) === 'gap(' || c.peek(7) === 'one-of(' || c.peek(7) === 'one_of(') { bad = 'a gap() or one-of() location is not supported'; return null; }
    const r = range(strand);
    return r ? [r] : null;
  };
  const list = (strand: 1 | -1): GenbankLocationPart[] | null => {
    const out: GenbankLocationPart[] = [];
    for (;;) {
      const e = element(strand);
      if (!e) return null;
      out.push(...e);
      if (!c.eat(',')) return out;
    }
  };

  const parts = element(1);
  if (!parts || !c.eof()) return fail(bad ?? 'the location text does not follow the GenBank location syntax');

  const top = parts.every((p) => p.strand === parts[0]?.strand) ? (parts[0]?.strand ?? 0) : 0;
  for (const p of parts) {
    if (p.remote !== null) continue;
    if (p.start < 1 || p.end < 1) return fail('a position is zero or negative');
    if (length !== null && (p.start > length || p.end > length)) return fail(`a position lies outside the sequence (length ${length})`);
    if (!p.betweenBases && p.start > p.end && !(topology === 'circular' && length !== null)) return fail('the start of a range is after its end (only a circular record can run across its origin)');
    if (p.betweenBases && p.end !== p.start + 1 && !(topology === 'circular' && length !== null && p.start === length && p.end === 1)) return fail('a between-bases site must name two neighbouring bases');
  }
  // A range whose start is after its end, in a circular record, runs across the origin: it is two parts (start..length, 1..end).
  const out: GenbankLocationPart[] = [];
  for (const p of parts) {
    if (p.remote === null && !p.betweenBases && p.start > p.end && length !== null) {
      const a = { ...p, end: length, endPartial: false }, b = { ...p, start: 1, startPartial: false };
      out.push(...(p.strand === 1 ? [a, b] : [b, a]));
    } else out.push(p);
  }
  return { ok: true, operator: outer, parts: out, strand: top, text };
}

