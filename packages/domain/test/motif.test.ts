import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DomainError, findMotif, makeState, normalizeMotif, reverseComplementMotif } from '@seqstudio/domain';
import { rng } from './helpers.js';

const dna = (...rows: string[]) => makeState('dna', true, rows.map((row, i) => ({ id: `r${i + 1}`, header: `s${i + 1}`, row })));
const both = { bothStrands: true, ambiguity: 'certain' } as const;
const fwd = { bothStrands: false, ambiguity: 'certain' } as const;
const starts = (r: ReturnType<typeof findMotif>, strand: string) => r.hits.filter((h) => h.strand === strand).map((h) => h.range.start);

describe('motif search against Biopython nt_search', () => {
  const oracle = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'oracle/motif_oracle.json'), 'utf8')) as {
    cases: { seq: string; pattern: string; reverse_pattern: string; forward: number[]; reverse: number[] }[];
  };
  it('finds the same places, overlaps included, on both strands in 400 seeded random cases', () => {
    let places = 0;
    for (const c of oracle.cases) {
      const s = dna(c.seq);
      expect(reverseComplementMotif(c.pattern), c.pattern).toBe(c.reverse_pattern);
      const r = findMotif(s, c.pattern, both);
      if (r.palindromic) {
        expect(c.forward, `${c.pattern} palindromic`).toEqual(c.reverse);
        expect(r.hits.map((h) => h.range.start)).toEqual(c.forward);
        expect(r.hits.every((h) => h.strand === '±')).toBe(true);
      } else {
        expect(starts(r, '+'), `${c.pattern} in ${c.seq} forward`).toEqual(c.forward);
        expect(starts(r, '-'), `${c.pattern} in ${c.seq} reverse`).toEqual(c.reverse);
      }
      expect(r.total).toBe(r.hits.length);
      places += r.total;
    }
    expect(places).toBeGreaterThan(300);
  });
});

/** A plain model written independently of the bit masks: each symbol is a Set of residues. */
const NUC_SETS: Record<string, string> = { A: 'A', C: 'C', G: 'G', T: 'T', U: 'T', R: 'AG', Y: 'CT', S: 'CG', W: 'AT', K: 'GT', M: 'AC', B: 'CGT', D: 'AGT', H: 'ACT', V: 'ACG', N: 'ACGT' };
function modelStarts(seq: string, pat: string, mode: 'certain' | 'possible'): number[] {
  const out: number[] = [];
  for (let i = 0; i + pat.length <= seq.length; i++) {
    let ok = true;
    for (let j = 0; j < pat.length && ok; j++) {
      const sset = new Set(NUC_SETS[seq[i + j] as string]);
      const pset = new Set(NUC_SETS[pat[j] as string]);
      const inter = [...sset].filter((x) => pset.has(x)).length;
      ok = mode === 'certain' ? inter === sset.size : inter > 0;
    }
    if (ok) out.push(i);
  }
  return out;
}

describe('ambiguity codes in the sequence', () => {
  it('certain: a sequence N matches only a motif that allows every base; possible: it matches whatever could fit', () => {
    const s = dna('ACNT');
    expect(findMotif(s, 'ACAT', fwd).total).toBe(0);
    expect(findMotif(s, 'ACNT', fwd).total).toBe(1);
    expect(findMotif(s, 'ACAT', { bothStrands: false, ambiguity: 'possible' }).total).toBe(1);
    expect(findMotif(s, 'ACRT', { bothStrands: false, ambiguity: 'possible' }).total).toBe(1);
    expect(findMotif(dna('ACRT'), 'ACAT', { bothStrands: false, ambiguity: 'possible' }).total).toBe(1);
    expect(findMotif(dna('ACRT'), 'ACCT', { bothStrands: false, ambiguity: 'possible' }).total).toBe(0);
    expect(findMotif(dna('ACRT'), 'ACRT', fwd).total).toBe(1);
    expect(findMotif(dna('ACRT'), 'ACNT', fwd).total).toBe(1); // R is A or G; N allows both
    expect(findMotif(dna('ACRT'), 'ACAT', fwd).total).toBe(0);
  });
  it('equals a set-based model on 300 random sequences with ambiguity codes, in both modes', () => {
    const rand = rng(5);
    const pick = (s: string) => s[Math.floor(rand() * s.length)] as string;
    for (let t = 0; t < 300; t++) {
      const seq = Array.from({ length: 5 + Math.floor(rand() * 40) }, () => (rand() < 0.2 ? pick('RYSWKMBDHVN') : pick('ACGT'))).join('');
      const pat = Array.from({ length: 1 + Math.floor(rand() * 5) }, () => (rand() < 0.4 ? pick('RYSWKMBDHVN') : pick('ACGT'))).join('');
      for (const mode of ['certain', 'possible'] as const) {
        const r = findMotif(dna(seq), pat, { bothStrands: false, ambiguity: mode });
        expect(r.hits.map((h) => h.range.start), `${mode} ${pat} in ${seq}`).toEqual(modelStarts(seq, pat, mode));
      }
    }
  });
});

describe('strands, gaps and counts', () => {
  it('reports a reverse-strand hit at the place on the written strand, and a palindrome once', () => {
    const s = dna('TTGAATTCAA', 'AAGGATCCTT');
    const r = findMotif(s, 'GAATTC', both);
    expect(r.palindromic).toBe(true);
    expect(r.hits).toMatchObject([{ recordId: 'r1', strand: '±', range: { start: 2, end: 8 } }]);
    const x = findMotif(dna('CCCGGGTTT'), 'CCC', both);
    expect(x.reversePattern).toBe('GGG');
    expect(x.hits.map((h) => [h.strand, h.range.start])).toEqual([['+', 0], ['-', 3]]);
  });
  it('searches the sequence without its gaps, so a hit can span gaps, and names the columns', () => {
    const s = dna('AC--GT-A', 'ACGTACGT');
    const r = findMotif(s, 'CGTA', fwd);
    expect(r.hits).toMatchObject([
      { recordId: 'r1', range: { start: 1, end: 5 }, columns: { start: 1, end: 8 }, spansGap: true, matched: 'CGTA' },
      { recordId: 'r2', range: { start: 1, end: 5 }, columns: { start: 1, end: 5 }, spansGap: false },
    ]);
  });
  it('treats U as T in RNA, ignores case, and counts overlapping places', () => {
    const s = makeState('rna', false, [{ id: 'a', header: 'a', row: 'acgUUUUacg' }]);
    expect(findMotif(s, 'UUU', fwd).hits.map((h) => h.range.start)).toEqual([3, 4]);
    expect(findMotif(s, 'uuu', fwd).total).toBe(2); // the motif's case does not matter
    expect(findMotif(s, 'ACG', fwd).hits.map((h) => h.range.start)).toEqual([0, 7]); // nor the sequence's
  });
  it('lists at most 1000 places and still counts every one', () => {
    const s = dna('A'.repeat(2500));
    const r = findMotif(s, 'AA', fwd);
    expect(r.total).toBe(2499);
    expect(r.hits).toHaveLength(1000);
    expect(r.truncated).toBe(true);
    expect(r.recordsWithHits).toBe(1);
  });
});

describe('proteins', () => {
  const p = makeState('protein', false, [{ id: 'a', header: 'a', row: 'MKDNEQLIVXZB*' }]);
  it('uses the residue sets of B, Z, J and X', () => {
    // M0 K1 D2 N3 E4 Q5 L6 I7 V8 X9 Z10 B11 *12
    expect(findMotif(p, 'B', fwd).hits.map((h) => h.range.start)).toEqual([2, 3, 11]); // D, N, and the sequence's own B (D-or-N)
    expect(findMotif(p, 'Z', fwd).hits.map((h) => h.range.start)).toEqual([4, 5, 10]);
    expect(findMotif(p, 'J', fwd).hits.map((h) => h.range.start)).toEqual([6, 7]);
    expect(findMotif(p, 'D', fwd).hits.map((h) => h.range.start)).toEqual([2]); // a sequence B is not certainly D
    expect(findMotif(p, 'D', { bothStrands: false, ambiguity: 'possible' }).hits.map((h) => h.range.start)).toEqual([2, 9, 11]); // X could be D too
    expect(findMotif(p, 'X', fwd).total).toBe(12); // X allows every residue; the stop sign is not one
    expect(findMotif(p, '*', fwd).hits.map((h) => h.range.start)).toEqual([12]);
    expect(findMotif(p, 'DN', fwd).total).toBe(1);
    expect(findMotif(p, 'BE', fwd).hits.map((h) => h.range.start)).toEqual([3]);
  });
  it('refuses the reverse strand for a protein', () => {
    expect(() => findMotif(p, 'MK', both)).toThrowError(/one strand/);
  });
});

describe('what is refused', () => {
  const s = dna('ACGT');
  const refused = (motif: string, re: RegExp, state = s) => {
    let err: unknown;
    try { findMotif(state, motif, fwd); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(DomainError);
    expect((err as Error).message).toMatch(re);
  };
  it('names the position of a symbol that is not allowed, and the cases it cannot search', () => {
    refused('', /Enter a motif/);
    refused('AC1', /'1' at position 3/);
    refused('AC-', /gap at position 3/);
    refused('ACU', /'U' at position 3 .* DNA/);
    refused('A'.repeat(201), /at most 200/);
    refused('AC', /DNA, RNA or protein/, makeState('unknown', false, [{ id: 'a', header: 'a', row: 'ACGT' }]));
    refused('ACT', /'T' at position 3 .* RNA/, makeState('rna', false, [{ id: 'a', header: 'a', row: 'ACGU' }]));
  });
  it('normalises to upper case and U as T', () => {
    expect(normalizeMotif(makeState('rna', false, [{ id: 'a', header: 'a', row: 'ACGU' }]), 'acgu')).toBe('ACGT');
  });
});
