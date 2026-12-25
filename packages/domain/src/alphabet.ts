export type AlphabetKind = 'dna' | 'rna' | 'protein' | 'unknown';

/** The only gap symbol of the aligned profile. Other gap spellings are rejected, never rewritten. */
export const GAP = '-';

const DNA = new Set('ACGTRYSWKMBDHVN'.split(''));
const RNA = new Set('ACGURYSWKMBDHVN'.split(''));
const PROTEIN = new Set('ACDEFGHIKLMNPQRSTVWYBZXJUO*'.split(''));
const DNA_AMBIGUOUS = new Set('RYSWKMBDHVN'.split(''));
const PROTEIN_AMBIGUOUS = new Set('BZXJ'.split(''));

function table(kind: AlphabetKind): ReadonlySet<string> | null {
  switch (kind) {
    case 'dna':
      return DNA;
    case 'rna':
      return RNA;
    case 'protein':
      return PROTEIN;
    default:
      return null;
  }
}

/** Is `ch` (any case) a valid residue symbol for this alphabet? Gaps are handled separately. */
export function isValidSymbol(kind: AlphabetKind, ch: string): boolean {
  if (ch.length !== 1 || ch === GAP) return false;
  const t = table(kind);
  if (t) return t.has(ch.toUpperCase());
  const c = ch.charCodeAt(0);
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || ch === '*';
}

/** Symbols that mean "one of several". Never inferred for the `unknown` alphabet. */
export function isAmbiguousSymbol(kind: AlphabetKind, ch: string): boolean {
  const u = ch.toUpperCase();
  if (kind === 'dna' || kind === 'rna') return DNA_AMBIGUOUS.has(u);
  if (kind === 'protein') return PROTEIN_AMBIGUOUS.has(u);
  return false;
}

export interface InvalidSymbol {
  index: number;
  symbol: string;
}

/**
 * Whether each of the 128 ASCII symbols is a valid residue of each alphabet, taken from `isValidSymbol` itself so that the fast
 * loops below cannot disagree with it. A symbol that is not ASCII always goes through `isValidSymbol`.
 */
const ASCII_VALID: Record<AlphabetKind, Uint8Array> = Object.fromEntries(
  (['dna', 'rna', 'protein', 'unknown'] as const).map((kind) => [kind, Uint8Array.from({ length: 128 }, (_, c) => (isValidSymbol(kind, String.fromCharCode(c)) ? 1 : 0))]),
) as Record<AlphabetKind, Uint8Array>;

/** First invalid symbol in `text`, or null. `allowGap` admits the aligned gap symbol. */
export function firstInvalidSymbol(kind: AlphabetKind, text: string, allowGap: boolean): InvalidSymbol | null {
  const valid = ASCII_VALID[kind];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 128) {
      if (valid[c] === 1) continue;
      if (c === 45 /* GAP */ && allowGap) continue;
      return { index: i, symbol: text[i] as string };
    }
    const ch = text[i] as string;
    if (!isValidSymbol(kind, ch)) return { index: i, symbol: ch };
  }
  return null;
}

export interface AlphabetDetection {
  /** Every alphabet that accepts every symbol of the whole input (not a prefix). */
  candidates: AlphabetKind[];
  /** True only if exactly one alphabet remains possible. */
  unambiguous: boolean;
  /** Share of A, C, G, T/U, N among residue symbols; shown to the user, never used to decide silently. */
  nucleotideShare: number;
  symbolCount: number;
}

/**
 * Detection looks at every symbol of the supplied text. It reports which alphabets are possible.
 * `ACGTN` is valid DNA and valid protein, so such input is reported as ambiguous and the user chooses.
 */
export function detectAlphabet(sequences: Iterable<string>): AlphabetDetection {
  // ASCII symbols are only counted (one table lookup per symbol); anything else is upper-cased and looked up as it always was
  const counts = new Float64Array(128);
  const seen = new Set<string>();
  let other = 0;
  let otherNuc = 0;
  for (const s of sequences) {
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 128) { counts[c] = (counts[c] as number) + 1; continue; }
      const ch = (s[i] as string).toUpperCase();
      seen.add(ch);
      other++;
      if (ch === 'A' || ch === 'C' || ch === 'G' || ch === 'T' || ch === 'U' || ch === 'N') otherNuc++;
    }
  }
  let total = other;
  let nuc = otherNuc;
  for (let c = 0; c < 128; c++) {
    const n = counts[c] as number;
    if (n === 0) continue;
    const ch = String.fromCharCode(c).toUpperCase();
    if (ch === GAP) continue;
    seen.add(ch);
    total += n;
    if (ch === 'A' || ch === 'C' || ch === 'G' || ch === 'T' || ch === 'U' || ch === 'N') nuc += n;
  }
  const candidates: AlphabetKind[] = [];
  const fits = (set: ReadonlySet<string>) => [...seen].every((c) => set.has(c));
  if (fits(DNA)) candidates.push('dna');
  if (fits(RNA)) candidates.push('rna');
  if (fits(PROTEIN)) candidates.push('protein');
  if (candidates.length === 0) candidates.push('unknown');
  return { candidates, unambiguous: candidates.length === 1, nucleotideShare: total ? nuc / total : 0, symbolCount: total };
}
