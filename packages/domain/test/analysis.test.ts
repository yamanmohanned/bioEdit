/**
 * Scientific checks of the analysis functions. Expected values are either computed by hand (written into the test) or by an
 * independent brute-force enumerator in this file; none comes from the code under test.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GENETIC_CODES, alignPair, centreStar, codonUsage, columnStats, complement, composition, consensus, findOrfs, findOrfsJob, identityMatrix, identityMatrixJob, pairwiseIdentity, reverseComplement,
  scoreAlignment, toDna, toRna, translate, translateCodon,
} from '../src/index';

describe('sequence tools (hand-computed)', () => {
  it('reverse complement of ACGTN-RYKM is its known value, case kept, gaps kept', () => {
    expect(reverseComplement('AACGT').text).toBe('ACGTT');
    expect(complement('ACGTRYKMBDHVNacgt-').text).toBe('TGCAYRMKVHDBNtgca-');
    expect(reverseComplement('aaCG').text).toBe('CGtt');
    expect(complement('ACGU', true).text).toBe('UGCA');
    expect(complement('AXG').unknown).toBe(1);
  });
  it('is its own inverse', () => {
    const s = 'ACGTRYSWKMBDHVNacgtn';
    expect(reverseComplement(reverseComplement(s).text).text).toBe(s);
  });
  it('reverse complement in one pass over bytes equals the general path on ASCII text, and non-ASCII text still takes the general path', () => {
    // the general path, as it was before Milestone 3 F1: complement every symbol, then reverse by code point
    const general = (t: string, rna: boolean) => { const r = complement(t, rna); return { text: [...r.text].reverse().join(''), unknown: r.unknown }; };
    let seed = 11;
    const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const alphabet = 'ACGTUacgtuRYSWKMBDHVNrywkmbdhvn-X*?.1 \n\u007f';
    for (let round = 0; round < 60; round++) {
      const t = Array.from({ length: Math.floor(rnd() * 80) }, () => alphabet[Math.floor(rnd() * alphabet.length)]).join('');
      for (const rna of [false, true]) expect(reverseComplement(t, rna), `${JSON.stringify(t)} rna=${rna}`).toEqual(general(t, rna));
    }
    expect(reverseComplement('', false)).toEqual({ text: '', unknown: 0 });
    for (const t of ['ACGé', 'ACG😀T', 'é', 'ACGT\u0100acgt']) expect(reverseComplement(t)).toEqual(general(t, false));
    expect(reverseComplement('AC😀GT').text).toBe('AC😀GT'); // a surrogate pair stays whole (and, in a palindrome, in place)
    const long = 'ACGTN'.repeat(5000) + 'a'; // longer than one block of the byte path
    expect(reverseComplement(long)).toEqual(general(long, false));
  });
  it('converts DNA and RNA keeping case', () => {
    expect(toRna('ACGTacgt')).toBe('ACGUacgu');
    expect(toDna('ACGUacgu')).toBe('ACGTacgt');
  });
  it('translates the standard code: known peptide, stops kept, incomplete codon reported', () => {
    const t = translate('ATGGCCTAAGG'); // M A * + 2 left over
    expect(t).toEqual({ protein: 'MA*', ambiguousCodons: 0, incompleteBases: 2, stops: 1 });
    expect(translate('ATGAAATTTGGG').protein).toBe('MKFG');
  });
  it('translation frames and strands', () => {
    expect(translate('GATGGCC', { frame: 2 }).protein).toBe('MA');
    // reverse complement of TTAGGCCAT is ATGGCCTAA
    expect(translate('TTAGGCCAT', { strand: '-' }).protein).toBe('MA*');
  });
  it('genetic codes differ where the tables say they do', () => {
    expect(translateCodon('TGA', 1)).toBe('*');
    expect(translateCodon('TGA', 2)).toBe('W');
    expect(translateCodon('AGA', 2)).toBe('*');
    expect(translateCodon('ATA', 2)).toBe('M');
    expect(translateCodon('ATA', 1)).toBe('I');
    expect(translateCodon('TGA', 4)).toBe('W');
    expect(translateCodon('CTG', 11)).toBe('L');
  });
  it('ambiguous codons resolve only when every expansion agrees', () => {
    expect(translateCodon('GGN')).toBe('G');
    expect(translateCodon('CTN')).toBe('L');
    expect(translateCodon('ATN')).toBe('X'); // ATA I, ATC I, ATG M, ATT I
    expect(translateCodon('AT-')).toBe('X');
    expect(translate('GGNATN').ambiguousCodons).toBe(1);
  });
  it('the standard table has the right counts: 21 distinct symbols, 3 stops, 64 codons', () => {
    const bases = 'TCAG';
    let stops = 0; const aa = new Set<string>();
    for (const a of bases) for (const b of bases) for (const c of bases) { const x = translateCodon(a + b + c); aa.add(x); if (x === '*') stops++; }
    expect(stops).toBe(3);
    expect(aa.size).toBe(21);
  });
  it('finds ORFs on both strands with correct forward coordinates', () => {
    const orf = 'ATGAAATTTGGGCCCTAA'; // M K F G P *  (18 bases)
    const seq = 'CC' + orf + 'GG';
    const f = findOrfs(seq, { minAminoAcids: 3 });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ strand: '+', frame: 3, start: 2, end: 20, length: 5, hasStop: true, protein: 'MKFGP' });
    const rc = reverseComplement(seq).text;
    const r = findOrfs(rc, { minAminoAcids: 3 });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ strand: '-', length: 5, start: 2, end: 20 });
    const both = findOrfs(seq, { minAminoAcids: 3, strands: ['-'] });
    expect(both).toHaveLength(0);
    // the same ORF found on the reverse strand reports forward-strand coordinates of the same 18 bases
    const back = findOrfs(rc, { minAminoAcids: 3, strands: ['-'] });
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ strand: '-', start: 2, end: 20, length: 5 });
    expect(rc.slice(2, 20)).toBe(reverseComplement(orf).text);
  });
  it('no stop, no ORF unless an open end is allowed', () => {
    expect(findOrfs('ATGAAATTT', { minAminoAcids: 1, strands: ['+'] })).toHaveLength(0);
    expect(findOrfs('ATGAAATTT', { minAminoAcids: 1, strands: ['+'], allowOpenEnd: true })[0]).toMatchObject({ hasStop: false, length: 3 });
  });
  describe('ORF scan that can be stopped (Milestone 3 F2)', () => {
    const random = (n: number, seed: number, alphabet = 'ACGT') => {
      let x = seed;
      const rnd = () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; };
      return Array.from({ length: n }, () => alphabet[Math.floor(rnd() * alphabet.length)]).join('');
    };
    it('finds exactly what findOrfs finds, for every code, both ends and both strands', async () => {
      for (const [n, seed, alphabet] of [[2000, 1, 'ACGT'], [2000, 2, 'acgtu'], [3000, 3, 'ACGTNRY'], [50, 4, 'ACGT'], [0, 5, 'ACGT'], [2, 6, 'ACGT']] as const) {
        const text = random(n, seed, alphabet);
        for (const code of [1, 2, 4, 11] as const) for (const allowOpenEnd of [false, true]) for (const strands of [['+', '-'], ['+'], ['-']] as ('+' | '-')[][]) {
          const opts = { code, minAminoAcids: 5, allowOpenEnd, strands };
          expect(await findOrfsJob(text, opts)).toEqual(findOrfs(text, opts));
        }
      }
    });
    it('reports progress that never goes back and ends at the total, gives other work a turn, and checks before every stretch', async () => {
      const text = random(1_200_000, 9);
      const seen: [number, number][] = [];
      let yields = 0, checks = 0;
      await findOrfsJob(text, { minAminoAcids: 30 }, { check: () => { checks++; }, progress: (d, t) => seen.push([d, t]), yieldNow: async () => { yields++; } });
      expect(seen.length).toBeGreaterThan(4);
      expect(new Set(seen.map((x) => x[1])).size).toBe(1);
      expect(seen.every((x, i) => i === 0 || x[0] >= (seen[i - 1] as [number, number])[0])).toBe(true);
      expect(seen[seen.length - 1]).toEqual([seen[0]![1], seen[0]![1]]);
      expect(yields).toBe(seen.length - 1);   // a turn after every stretch, none after the last
      expect(checks).toBe(seen.length);       // once before the scan, once per stretch
    });
    it('gives the scan its stretches inside one very long ORF too (600,000 codons, no stop)', async () => {
      const text = 'ATG' + 'GCC'.repeat(600_000);
      let inFirstFrame = 0;
      const orfs = await findOrfsJob(text, { strands: ['+'], allowOpenEnd: true }, { progress: (d) => { if (d < text.length) inFirstFrame++; } });
      expect(orfs).toHaveLength(1);
      expect(orfs[0]).toMatchObject({ strand: '+', frame: 1, start: 0, end: text.length, length: 600_001, hasStop: false });
      expect(inFirstFrame).toBeGreaterThanOrEqual(4); // the whole first frame is one ORF: stretches inside it, not only after it
    });
    it('stops at the first check that throws and returns nothing', async () => {
      const text = random(1_200_000, 9);
      let calls = 0;
      await expect(findOrfsJob(text, {}, { check: () => { if (++calls === 3) throw new Error('stopped'); } })).rejects.toThrow('stopped');
      expect(calls).toBe(3);
    });
  });
  it('counts codons and reports the ones it cannot count', () => {
    expect(codonUsage('ATGATGAAANNNTT')).toEqual({ codons: { ATG: 2, AAA: 1 }, total: 3, skipped: 1 });
  });
});

describe('composition, identity, conservation, consensus (hand-computed)', () => {
  it('GC percent has a stated denominator', () => {
    const c = composition('AACGTTNN--');
    expect(c).toMatchObject({ length: 8, gaps: 2 });
    expect(c.gcPercent).toBeCloseTo((100 * 2) / 6, 10); // C,G over A,A,C,G,T,T
    expect(c.ambiguousPercent).toBeCloseTo((100 * 2) / 8, 10);
    expect(composition('NNN').gcPercent).toBeNull();
    expect(composition('').ambiguousPercent).toBeNull();
  });
  it('identity depends on the named denominator', () => {
    const a = 'ACGT--AA', b = 'ACCTGGAA';
    expect(pairwiseIdentity(a, b)).toMatchObject({ identical: 5, denominator: 6 });                 // compared columns
    expect(pairwiseIdentity(a, b, { denominator: 'shorter' })).toMatchObject({ identical: 5, denominator: 6 }); // a has 6 residues
    expect(pairwiseIdentity(a, b, { denominator: 'alignment' })).toMatchObject({ identical: 5, denominator: 8 });
    expect(pairwiseIdentity('--', '--').percent).toBeNull();
    expect(pairwiseIdentity('acgt', 'ACGT').percent).toBe(100);
    expect(pairwiseIdentity('acgt', 'ACGT', { caseSensitive: true }).percent).toBe(0);
  });
  it('identity matrix is symmetric', () => {
    const m = identityMatrix(['ACGT', 'ACGA', 'TCGA']);
    expect(m[0]![1]).toBe(75); expect(m[1]![0]).toBe(75); expect(m[0]![2]).toBe(50); expect(m[1]![2]).toBe(75);
    expect(m.every((r, i) => r[i] === 100)).toBe(true);
  });
  it('column conservation and entropy match hand values', () => {
    const s = columnStats(['AAC-', 'AAG-', 'ATG-', 'A-G-']);
    expect(s[0]).toMatchObject({ residues: 4, top: 'A', conservation: 1, entropy: 0, tie: false });
    expect(s[1]!.residues).toBe(3);
    expect(s[1]!.entropy).toBeCloseTo(-(2 / 3) * Math.log2(2 / 3) - (1 / 3) * Math.log2(1 / 3), 12);
    expect(s[2]).toMatchObject({ top: 'G', tie: false });
    expect(s[2]!.conservation).toBeCloseTo(0.75, 12);
    expect(s[3]).toMatchObject({ residues: 0, top: null, conservation: null, entropy: null });
    expect(columnStats(['A', 'C'])[0]).toMatchObject({ tie: true, top: 'A' });
    expect(columnStats(['A', 'C'])[0]!.entropy).toBeCloseTo(1, 12);
  });
  it('consensus policy: majority, ambiguity on disagreement, gap when gaps dominate', () => {
    expect(consensus(['ACGT', 'ACGT', 'ACGA'])).toBe('ACGT');
    expect(consensus(['AC', 'GC'])).toBe('RC');          // tie: A/G
    expect(consensus(['A', 'C', 'G', 'T'])).toBe('N');
    expect(consensus(['A-', 'A-', 'AC'])).toBe('A-');    // 2/3 gaps in column 2
    expect(consensus(['AC', 'A-'])).toBe('AC');          // gap share 0.5 is not more than 0.5
    expect(consensus(['R', 'R', 'A'])).toBe('A');        // R votes half A, half G: A 2.5, G 1.5 of 3
    expect(consensus(['A', 'A', 'C'], { threshold: 0.8 })).toBe('M');
    expect(consensus(['-', '-'])).toBe('-');
  });
});

// ---- independent oracle: exhaustive enumeration of every alignment of two short strings
function scoreRows(x: string, y: string, p: { match: number; mismatch: number; open: number; ext: number }): number {
  let total = 0; let run = '';
  for (let c = 0; c < x.length; c++) {
    if (x[c] === '-' || y[c] === '-') { const w = x[c] === '-' ? 'a' : 'b'; total -= run === w ? p.ext : p.open; run = w; }
    else { run = ''; total += x[c] === y[c] ? p.match : p.mismatch; }
  }
  return total;
}
function bruteGlobal(a: string, b: string, p: { match: number; mismatch: number; open: number; ext: number }): number {
  let best = -Infinity;
  const go = (i: number, j: number, x: string, y: string) => {
    if (i === a.length && j === b.length) { best = Math.max(best, scoreRows(x, y, p)); return; }
    if (i < a.length && j < b.length) go(i + 1, j + 1, x + a[i], y + b[j]);
    if (i < a.length) go(i + 1, j, x + a[i], y + '-');
    if (j < b.length) go(i, j + 1, x + '-', y + b[j]);
  };
  go(0, 0, '', '');
  return best;
}
function bruteLocal(a: string, b: string, p: { match: number; mismatch: number; open: number; ext: number }): number {
  let best = 0;
  for (let i1 = 0; i1 < a.length; i1++) for (let i2 = i1 + 1; i2 <= a.length; i2++)
    for (let j1 = 0; j1 < b.length; j1++) for (let j2 = j1 + 1; j2 <= b.length; j2++) best = Math.max(best, bruteGlobal(a.slice(i1, i2), b.slice(j1, j2), p));
  return best;
}
function rng(seed: number) { let s = seed; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s >> 8; }; }

describe('pairwise alignment', () => {
  it('textbook global example with linear gaps (hand-computed)', () => {
    // GATTACA vs GCATGCU, match +1, mismatch -1, gap -1: the optimal score is 0 (Wikipedia worked example)
    const r = alignPair('GATTACA', 'GCATGCU', { mode: 'global', match: 1, mismatch: -1, gapOpen: 1, gapExtend: 1 });
    expect(r.score).toBe(0);
    expect(scoreAlignment(r.alignedA, r.alignedB, { match: 1, mismatch: -1, gapOpen: 1, gapExtend: 1 })).toBe(0);
  });
  it('local alignment finds the shared core', () => {
    const r = alignPair('TTTTACGTACGTTTTT', 'GGACGTACGGG', { mode: 'local', match: 2, mismatch: -3, gapOpen: 5, gapExtend: 2 });
    expect(r.score).toBe(2 * 7);
    expect(r.alignedA).toBe('ACGTACG');
    expect(r.alignedA.replace(/-/g, '')).toBe('ACGTACG');
    expect(r).toMatchObject({ aStart: 4, aEnd: 11, bStart: 2, bEnd: 9 });
  });
  it('affine gaps: one long gap is cheaper than two short ones', () => {
    const r = alignPair('AAAACCCC', 'AAAAGGGGCCCC', { mode: 'global', match: 2, mismatch: -2, gapOpen: 4, gapExtend: 1 });
    expect(r.alignedA).toBe('AAAA----CCCC');
    expect(r.score).toBe(16 - (4 + 3));
  });
  it('score equals the optimum found by exhaustive enumeration (global, 300 random pairs, affine)', () => {
    const next = rng(7);
    for (let t = 0; t < 300; t++) {
      const a = Array.from({ length: next() % 6 }, () => 'ACGT'[next() % 4]).join('');
      const b = Array.from({ length: next() % 6 }, () => 'ACGT'[next() % 4]).join('');
      const p = { match: 1 + (next() % 3), mismatch: -(1 + (next() % 3)), open: 1 + (next() % 4), ext: 1 + (next() % 2) };
      if (p.ext > p.open) p.ext = p.open;
      const r = alignPair(a, b, { mode: 'global', match: p.match, mismatch: p.mismatch, gapOpen: p.open, gapExtend: p.ext });
      const brute = bruteGlobal(a, b, p);
      expect(r.score, `${a} / ${b} ${JSON.stringify(p)}`).toBe(brute);
      expect(r.alignedA.replace(/-/g, '')).toBe(a);
      expect(r.alignedB.replace(/-/g, '')).toBe(b);
      expect(scoreAlignment(r.alignedA, r.alignedB, { match: p.match, mismatch: p.mismatch, gapOpen: p.open, gapExtend: p.ext })).toBe(r.score);
    }
  });
  it('score equals the optimum found by exhaustive enumeration (local, 150 random pairs)', () => {
    const next = rng(11);
    for (let t = 0; t < 150; t++) {
      const a = Array.from({ length: 1 + (next() % 5) }, () => 'ACGT'[next() % 4]).join('');
      const b = Array.from({ length: 1 + (next() % 5) }, () => 'ACGT'[next() % 4]).join('');
      const p = { match: 2, mismatch: -1 - (next() % 2), open: 1 + (next() % 3), ext: 1 };
      const r = alignPair(a, b, { mode: 'local', match: p.match, mismatch: p.mismatch, gapOpen: p.open, gapExtend: p.ext });
      expect(r.score, `${a} / ${b}`).toBe(bruteLocal(a, b, p));
      if (r.score > 0) {
        expect(a.slice(r.aStart, r.aEnd)).toBe(r.alignedA.replace(/-/g, ''));
        expect(b.slice(r.bStart, r.bEnd)).toBe(r.alignedB.replace(/-/g, ''));
        expect(scoreAlignment(r.alignedA, r.alignedB, { match: p.match, mismatch: p.mismatch, gapOpen: p.open, gapExtend: p.ext })).toBe(r.score);
      }
    }
  });
  it('is deterministic, keeps the case of the input, and refuses an oversized matrix', () => {
    const x = alignPair('acgtACGT', 'ACGTacgt', { mode: 'global' });
    const y = alignPair('acgtACGT', 'ACGTacgt', { mode: 'global' });
    expect(x).toEqual(y);
    expect(x.alignedA.replace(/-/g, '')).toBe('acgtACGT');
    expect(() => alignPair('A'.repeat(100), 'A'.repeat(100), { mode: 'global', maxCells: 1000 })).toThrow(/too long/);
  });
  it('empty inputs align to pure gaps', () => {
    expect(alignPair('', 'ACG', { mode: 'global', gapOpen: 3, gapExtend: 1 })).toMatchObject({ alignedA: '---', alignedB: 'ACG', score: -(3 + 2) });
  });
});

describe('centre-star multiple alignment', () => {
  it('keeps every input sequence exactly (ungapped, case, order) and returns a rectangle without empty columns', () => {
    const next = rng(3);
    for (let t = 0; t < 40; t++) {
      const base = Array.from({ length: 30 + (next() % 20) }, () => 'ACGT'[next() % 4]).join('');
      const seqs = Array.from({ length: 2 + (next() % 7) }, () => {
        let s = '';
        for (const ch of base) { const r = next() % 20; if (r === 0) continue; if (r === 1) s += ch + 'ACGT'[next() % 4]; else s += r === 2 ? 'ACGT'[next() % 4] : ch; }
        return next() % 3 === 0 ? s.toLowerCase() : s;
      });
      const m = centreStar(seqs);
      expect(m.rows).toHaveLength(seqs.length);
      expect(new Set(m.rows.map((r) => r.length)).size).toBe(1);
      m.rows.forEach((r, i) => expect(r.replace(/-/g, '')).toBe(seqs[i]));
      const w = m.rows[0]!.length;
      for (let c = 0; c < w; c++) expect(m.rows.some((r) => r[c] !== '-')).toBe(true);
    }
  });
  it('aligns a known insertion into one shared gap column', () => {
    const m = centreStar(['ACGTACGTAC', 'ACGTTTACGTAC', 'ACGTACGTAC']);
    expect(m.rows.map((r) => r.replace(/-/g, ''))).toEqual(['ACGTACGTAC', 'ACGTTTACGTAC', 'ACGTACGTAC']);
    expect(m.rows[0]).toBe(m.rows[2]);
    expect(m.rows[0]!.length).toBe(12);
    expect([...m.rows[0]!].filter((c) => c === '-')).toHaveLength(2);
  });
  it('one sequence is returned as is; gaps in the input are refused', () => {
    expect(centreStar(['ACGT']).rows).toEqual(['ACGT']);
    expect(() => centreStar(['AC-GT', 'ACGT'])).toThrow(/gaps/);
    expect(() => centreStar([])).toThrow();
  });
});

describe('codon translation against Biopython 1.89 (all 3,375 IUPAC triples, tables 1, 2, 4, 11)', () => {
  const o = JSON.parse(readFileSync(join(__dirname, 'oracle', 'codon_oracle.json'), 'utf8')) as { alphabet: string; tables: Record<string, { translation: string; starts: string[]; stops: string[] }> };
  const triples: string[] = [];
  for (const a of o.alphabet) for (const b of o.alphabet) for (const c of o.alphabet) triples.push(a + b + c);
  for (const id of [1, 2, 4, 11] as const) {
    it(`table ${id}: every codon Biopython resolves to one amino acid is translated identically; a group (B, Z, J) is X here`, () => {
      const exp = (o.tables[String(id)] as { translation: string }).translation;
      let same = 0, grouped = 0;
      triples.forEach((t, i) => {
        const bp = exp[i] as string, ours = translateCodon(t, id);
        if ('BZJ'.includes(bp)) { grouped++; expect(ours, `${t} (Biopython ${bp})`).toBe('X'); } // we never name a group of amino acids
        else { expect(ours, t).toBe(bp); same++; }
      });
      expect(same + grouped).toBe(3375);
      expect(same).toBeGreaterThan(3000);
    });
    it(`table ${id}: the start codons used are NCBI start codons of that table`, () => {
      const bp = (o.tables[String(id)] as { starts: string[] }).starts;
      for (const s of GENETIC_CODES[id].starts) expect(bp, s).toContain(s);
    });
  }
});

describe('identity matrix that can be stopped', () => {
  const rows = ['ACGT-ACGTA', 'ACGA-ACG-A', 'TCGAAACGTT', '----ACGTAA', 'acgtnacgta'];
  it('gives exactly the matrix of identityMatrix for every denominator and both case settings', async () => {
    for (const denominator of ['compared', 'shorter', 'alignment'] as const) for (const caseSensitive of [false, true]) {
      expect(await identityMatrixJob(rows, { denominator, caseSensitive })).toEqual(identityMatrix(rows, { denominator, caseSensitive }));
    }
  });
  // The job counts on small integers instead of text (Milestone 3 F1). The plain `identityMatrix` is the reference it must equal.
  const same = async (rows: string[]) => {
    for (const denominator of ['compared', 'shorter', 'alignment'] as const) for (const caseSensitive of [false, true]) {
      expect(await identityMatrixJob(rows, { denominator, caseSensitive }), `${denominator} ${caseSensitive}`).toEqual(identityMatrix(rows, { denominator, caseSensitive }));
    }
  };
  const seeded = (seed: number) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  it('equals identityMatrix on random rows with gaps, mixed case, ambiguity codes, empty rows and all-gap rows', async () => {
    const r = seeded(42);
    for (let round = 0; round < 40; round++) {
      const len = Math.floor(r() * 60), n = 2 + Math.floor(r() * 6);
      const alphabet = round % 2 ? 'ACGTacgtNn-' : 'ACDEFGHIKLMNPQRSTVWYacdefghiklmnpqrstvwyX*-';
      const rows = Array.from({ length: n }, (_, i) => (i === 0 && round % 5 === 0 ? '-'.repeat(len) : Array.from({ length: len }, () => alphabet[Math.floor(r() * alphabet.length)]).join('')));
      await same(rows);
    }
  });
  it('equals identityMatrix when symbols are not ASCII: what upper-casing does to them, and more than 255 different symbols', async () => {
    // 'ß' becomes 'SS' and so is not 's'; 'ǆ' and 'ǅ' both become 'Ǆ'; 'ı' becomes 'I'; 'ſ' becomes 'S'
    await same(['ßsSſ-ǆǅǄıiIİ', 'ßsSſ-ǄǆǅiIıİ', 'SSsßǆ-Ǆǅİıi-', '-'.repeat(12)]);
    const r = seeded(7);
    const unit = () => String.fromCharCode(0x400 + Math.floor(r() * 400)); // Cyrillic and neighbours: 400 symbols with case pairs
    for (let round = 0; round < 6; round++) await same(Array.from({ length: 4 }, () => Array.from({ length: 300 }, () => (r() < 0.1 ? '-' : unit())).join('')));
  });
  it('switches from one byte to two bytes per column exactly at 255 and 256 different symbols', async () => {
    const symbols = (count: number) => Array.from({ length: count + 1 }, (_, k) => String.fromCharCode(0x100 + k)).filter((c) => c !== '-').slice(0, count);
    for (const count of [254, 255, 256, 257]) {
      const s = symbols(count);
      // case matters, so each symbol is its own number; every symbol appears, in two rows that agree on half of the columns
      const a = s.join('') + '-' + s.slice().reverse().join('');
      const b = s.join('') + 'x' + s.join('');
      await same([a, b, a]);
      const m = await identityMatrixJob([a, b, a], { caseSensitive: true });
      expect(m[0]![2]).toBe(100); // a row is identical to itself, however many symbols there are
    }
  });
  it('refuses rows of different lengths with the same message as pairwiseIdentity', async () => {
    await expect(identityMatrixJob(['ACGT', 'ACG'])).rejects.toThrow('Rows must have the same length.');
    expect(() => identityMatrix(['ACGT', 'ACG'])).toThrow('Rows must have the same length.');
  });
  it('reports every pair once, ends at the total, and gives other work a turn after each row', async () => {
    const seen: [number, number][] = [];
    let yields = 0;
    await identityMatrixJob(rows, {}, { progress: (d, t) => seen.push([d, t]), yieldNow: async () => { yields++; } });
    expect(seen.map((x) => x[0])).toEqual([5, 9, 12, 14, 15]);
    expect(new Set(seen.map((x) => x[1]))).toEqual(new Set([15]));
    expect(yields).toBe(5);
  });
  it('stops at the first check that throws and returns nothing', async () => {
    let calls = 0;
    await expect(identityMatrixJob(rows, {}, { check: () => { if (++calls === 7) throw new Error('stopped'); } })).rejects.toThrow('stopped');
    expect(calls).toBe(7);
  });
});
