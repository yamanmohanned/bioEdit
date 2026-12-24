/**
 * Milestone 3, F3: `detectAlphabet` and `firstInvalidSymbol` look symbols up in tables instead of building a string for each one
 * (the profile of a 1,000 x 50,000 import put 93 percent of its time here). The functions below are the code they replace, kept
 * as the reference they must equal on every input.
 */
import { describe, expect, it } from 'vitest';
import { GAP, detectAlphabet, firstInvalidSymbol, isValidSymbol, type AlphabetKind } from '../src/index';

const DNA = new Set('ACGTRYSWKMBDHVN'.split(''));
const RNA = new Set('ACGURYSWKMBDHVN'.split(''));
const PROTEIN = new Set('ACDEFGHIKLMNPQRSTVWYBZXJUO*'.split(''));

function referenceFirstInvalid(kind: AlphabetKind, text: string, allowGap: boolean) {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (ch === GAP) {
      if (allowGap) continue;
      return { index: i, symbol: ch };
    }
    if (!isValidSymbol(kind, ch)) return { index: i, symbol: ch };
  }
  return null;
}

function referenceDetect(sequences: Iterable<string>) {
  const seen = new Set<string>();
  let total = 0, nuc = 0;
  for (const s of sequences) {
    for (let i = 0; i < s.length; i++) {
      const ch = (s[i] as string).toUpperCase();
      if (ch === GAP) continue;
      seen.add(ch);
      total++;
      if (ch === 'A' || ch === 'C' || ch === 'G' || ch === 'T' || ch === 'U' || ch === 'N') nuc++;
    }
  }
  const candidates: AlphabetKind[] = [];
  const fits = (set: ReadonlySet<string>) => [...seen].every((c) => set.has(c));
  if (fits(DNA)) candidates.push('dna');
  if (fits(RNA)) candidates.push('rna');
  if (fits(PROTEIN)) candidates.push('protein');
  if (candidates.length === 0) candidates.push('unknown');
  return { candidates, unambiguous: candidates.length === 1, nucleotideShare: total ? nuc / total : 0, symbolCount: total };
}

const seeded = (seed: number) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const ALPHABETS = [
  'ACGT', 'acgtn-', 'ACGU-', 'ACGTRYSWKMBDHVNacgtrywkmbdhvn-', 'ACDEFGHIKLMNPQRSTVWY*-', 'acdefghiklmnpqrstvwybzxjuo*-',
  'ACGT1 \t\n.?', 'ACGT\u007f\u0000\u0080\u00ff',                    // digits, white space, DEL, NUL: not residues
  'ACGTéßſıǆ😀',                                           // non-ASCII: ß becomes SS, ſ becomes S, ı becomes I, a surrogate pair is two units
];

describe('alphabet checks by table lookup equal the code they replace', () => {
  it('firstInvalidSymbol: same answer (index and symbol) for every alphabet, with and without gaps', () => {
    const r = seeded(5);
    for (let round = 0; round < 400; round++) {
      const alphabet = ALPHABETS[round % ALPHABETS.length] as string;
      const text = Array.from({ length: Math.floor(r() * 40) }, () => alphabet[Math.floor(r() * alphabet.length)]).join('');
      for (const kind of ['dna', 'rna', 'protein', 'unknown'] as const) for (const allowGap of [false, true]) {
        expect(firstInvalidSymbol(kind, text, allowGap), `${kind} ${allowGap} ${JSON.stringify(text)}`).toEqual(referenceFirstInvalid(kind, text, allowGap));
      }
    }
  });
  it('firstInvalidSymbol: the gap is invalid unless allowed, and the first bad symbol is reported with its position', () => {
    expect(firstInvalidSymbol('dna', 'AC-GT', false)).toEqual({ index: 2, symbol: '-' });
    expect(firstInvalidSymbol('dna', 'AC-GT', true)).toBeNull();
    expect(firstInvalidSymbol('dna', 'ACXGT', true)).toEqual({ index: 2, symbol: 'X' });
    expect(firstInvalidSymbol('protein', 'MK*X', true)).toBeNull();
    expect(firstInvalidSymbol('rna', 'ACGT', true)).toEqual({ index: 3, symbol: 'T' });
    expect(firstInvalidSymbol('dna', 'ACé', true)).toEqual({ index: 2, symbol: 'é' });
  });
  it('detectAlphabet: same candidates, share and count for every alphabet, over several sequences', () => {
    const r = seeded(8);
    for (let round = 0; round < 300; round++) {
      const alphabet = ALPHABETS[round % ALPHABETS.length] as string;
      const seqs = Array.from({ length: Math.floor(r() * 4) }, () => Array.from({ length: Math.floor(r() * 50) }, () => alphabet[Math.floor(r() * alphabet.length)]).join(''));
      expect(detectAlphabet(seqs), JSON.stringify(seqs)).toEqual(referenceDetect(seqs));
    }
    expect(detectAlphabet([])).toEqual(referenceDetect([]));
    expect(detectAlphabet(['---'])).toEqual(referenceDetect(['---']));
  });
  it('detectAlphabet: the share of A, C, G, T, U and N counts both cases; gaps are not symbols', () => {
    const d = detectAlphabet(['AcGt-N', 'xx--']);
    expect(d.symbolCount).toBe(7);
    expect(d.nucleotideShare).toBeCloseTo(5 / 7, 12);
    expect(d.candidates).toEqual(['protein']); // x is the protein symbol for any residue
  });
});
