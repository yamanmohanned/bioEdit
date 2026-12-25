import { DomainError } from './errors.js';
import { buildRowIndex, sequenceToColumn } from './coords.js';
import type { CaseState, Range } from './state.js';
import { ungap } from './state.js';

/**
 * Motif search with IUPAC codes. Navigation only: a hit is never turned into an edit.
 *
 * Every symbol, in the motif and in the sequence, stands for a set of residues. A motif position matches a sequence symbol in
 * one of two ways, chosen by the person and stated with the result:
 *  - `certain`  (default): every residue the sequence symbol could be is allowed by the motif position. A sequence N matches
 *    only a motif N, so a hit is a hit whatever the ambiguous symbol turns out to be.
 *  - `possible`: the two sets share at least one residue, so an ambiguous symbol in the sequence that could fit counts.
 * The search runs over the sequence without its gaps, so a hit may span gaps and reports the columns it covers. Letters are
 * matched without regard to case (a soft-masked run is still the same sequence). All occurrences are counted, overlapping ones
 * included; only the first `limit` are listed.
 */
export type MotifAmbiguity = 'certain' | 'possible';
export type MotifStrand = '+' | '-' | '±';

export interface MotifOptions {
  readonly bothStrands: boolean;
  readonly ambiguity: MotifAmbiguity;
  readonly limit?: number;
}

export interface MotifHit {
  readonly recordId: string;
  readonly strand: MotifStrand;
  /** Sequence range [start, end) on the strand the record is written in, whichever strand matched. */
  readonly range: Range;
  /** First column and one past the last column the hit covers; null only for an empty hit, which cannot occur. */
  readonly columns: Range;
  readonly spansGap: boolean;
  /** The sequence as written under the hit, at most 80 symbols. */
  readonly matched: string;
}

export interface MotifResult {
  /** The motif as searched: upper case, `U` written as `T` for nucleotides. */
  readonly pattern: string;
  /** The motif read on the other strand; null when that strand was not searched. */
  readonly reversePattern: string | null;
  /** True when the motif reads the same on both strands, so each place is reported once. */
  readonly palindromic: boolean;
  readonly hits: readonly MotifHit[];
  /** Every occurrence, including those beyond the list limit. */
  readonly total: number;
  readonly recordsWithHits: number;
  readonly truncated: boolean;
}

export const MAX_MOTIF_LENGTH = 200;
export const MAX_MOTIF_HITS = 1000;

// ---- residue sets -----------------------------------------------------------------------------------------------------

const NUC: Readonly<Record<string, number>> = (() => {
  const A = 1, C = 2, G = 4, T = 8;
  return {
    A, C, G, T, U: T,
    R: A | G, Y: C | T, S: G | C, W: A | T, K: G | T, M: A | C,
    B: C | G | T, D: A | G | T, H: A | C | T, V: A | C | G, N: A | C | G | T,
  };
})();

const PROT: Readonly<Record<string, number>> = (() => {
  const bit = (ch: string) => 1 << (ch.charCodeAt(0) - 65);
  const concrete = 'ACDEFGHIKLMNOPQRSTUVWY'; // 20 amino acids, selenocysteine (U) and pyrrolysine (O)
  const out: Record<string, number> = {};
  for (const ch of concrete) out[ch] = bit(ch);
  out['B'] = bit('D') | bit('N');
  out['Z'] = bit('E') | bit('Q');
  out['J'] = bit('I') | bit('L');
  out['X'] = concrete.split('').reduce((m, ch) => m | bit(ch), 0);
  out['*'] = 1 << 26;
  return out;
})();

const COMPLEMENT: Readonly<Record<string, string>> = {
  A: 'T', C: 'G', G: 'C', T: 'A', R: 'Y', Y: 'R', S: 'S', W: 'W', K: 'M', M: 'K', B: 'V', V: 'B', D: 'H', H: 'D', N: 'N',
};

/** The motif as read on the other strand: complemented symbol by symbol, in reverse order. Nucleotides only. */
export function reverseComplementMotif(pattern: string): string {
  let out = '';
  for (let i = pattern.length - 1; i >= 0; i--) out += COMPLEMENT[pattern[i] as string] ?? '';
  return out;
}

type Kind = 'nucleotide' | 'protein';

function kindOf(state: CaseState): Kind {
  if (state.alphabet === 'dna' || state.alphabet === 'rna') return 'nucleotide';
  if (state.alphabet === 'protein') return 'protein';
  throw new DomainError('UNSUPPORTED', 'Motif search needs the alphabet to be DNA, RNA or protein. This case uses "any letters".', { alphabet: state.alphabet });
}

/** The motif in the form that is searched (upper case, U as T for nucleotides). Throws, naming the position, on a symbol the alphabet does not have. */
export function normalizeMotif(state: CaseState, motif: string): string {
  const kind = kindOf(state);
  if (motif.length === 0) throw new DomainError('BLANK_QUERY', 'Enter a motif to look for.');
  if (motif.length > MAX_MOTIF_LENGTH) throw new DomainError('TOO_LARGE', `A motif can be at most ${MAX_MOTIF_LENGTH} symbols long.`, { length: motif.length });
  const table = kind === 'nucleotide' ? NUC : PROT;
  let out = '';
  for (let i = 0; i < motif.length; i++) {
    const ch = (motif[i] as string).toUpperCase();
    if (ch === '-') throw new DomainError('INVALID_SYMBOL', `A gap at position ${i + 1} of the motif cannot be searched: motifs are matched in the sequence without its gaps.`, { index: i, symbol: ch });
    if (table[ch] === undefined || (state.alphabet === 'dna' && ch === 'U') || (state.alphabet === 'rna' && ch === 'T')) {
      const shown = ch.charCodeAt(0) >= 32 ? `'${motif[i]}'` : 'a control character';
      throw new DomainError('INVALID_SYMBOL', `${shown} at position ${i + 1} of the motif is not ${kind === 'nucleotide' ? `a ${state.alphabet.toUpperCase()} symbol` : 'a protein symbol'}. Nothing was searched.`, { index: i, symbol: ch });
    }
    out += kind === 'nucleotide' && ch === 'U' ? 'T' : ch;
  }
  return out;
}

function masks(text: string, table: Readonly<Record<string, number>>): Uint32Array {
  const m = new Uint32Array(text.length);
  for (let i = 0; i < text.length; i++) m[i] = table[text[i] as string] ?? 0;
  return m;
}

function sameMasks(a: Uint32Array, b: Uint32Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Start positions of every occurrence of the motif masks in the sequence masks (overlaps included). Symbols not in the table never match. */
function scan(seq: Uint32Array, pat: Uint32Array, certain: boolean): number[] {
  const out: number[] = [];
  const m = pat.length;
  for (let i = 0; i + m <= seq.length; i++) {
    let j = 0;
    for (; j < m; j++) {
      const s = seq[i + j] as number;
      const p = pat[j] as number;
      if (certain ? s === 0 || (s & ~p) !== 0 : (s & p) === 0) break;
    }
    if (j === m) out.push(i);
  }
  return out;
}

export function findMotif(state: CaseState, motif: string, opts: MotifOptions): MotifResult {
  const kind = kindOf(state);
  const pattern = normalizeMotif(state, motif);
  if (opts.bothStrands && kind === 'protein') {
    throw new DomainError('UNSUPPORTED', 'A protein has one strand; turn off "reverse strand".', { alphabet: state.alphabet });
  }
  const table = kind === 'nucleotide' ? NUC : PROT;
  const certain = opts.ambiguity === 'certain';
  const limit = Math.min(opts.limit ?? MAX_MOTIF_HITS, MAX_MOTIF_HITS);
  const fwd = masks(pattern, table);
  const reversePattern = opts.bothStrands ? reverseComplementMotif(pattern) : null;
  const rev = reversePattern === null ? null : masks(reversePattern, table);
  const palindromic = rev !== null && sameMasks(fwd, rev);
  const hits: MotifHit[] = [];
  let total = 0;
  let recordsWithHits = 0;
  for (const rec of state.records) {
    const seq = ungap(rec.row);
    const sm = masks(seq.toUpperCase(), table);
    const found: { at: number; strand: MotifStrand }[] = scan(sm, fwd, certain).map((at) => ({ at, strand: palindromic ? '±' : '+' }) as const);
    if (rev && !palindromic) for (const at of scan(sm, rev, certain)) found.push({ at, strand: '-' });
    if (found.length === 0) continue;
    found.sort((a, b) => a.at - b.at || (a.strand === b.strand ? 0 : a.strand === '+' ? -1 : 1));
    recordsWithHits++;
    total += found.length;
    const idx = buildRowIndex(rec.row);
    for (const f of found) {
      if (hits.length >= limit) break;
      const first = sequenceToColumn(rec.row, idx, f.at);
      const last = sequenceToColumn(rec.row, idx, f.at + pattern.length - 1);
      hits.push({
        recordId: rec.id, strand: f.strand, range: { start: f.at, end: f.at + pattern.length }, columns: { start: first, end: last + 1 },
        spansGap: last - first + 1 !== pattern.length, matched: seq.slice(f.at, f.at + Math.min(pattern.length, 80)),
      });
    }
  }
  return { pattern, reversePattern, palindromic, hits, total, recordsWithHits, truncated: total > hits.length };
}
