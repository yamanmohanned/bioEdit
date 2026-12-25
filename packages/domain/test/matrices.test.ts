/**
 * Protein substitution matrices. The tables are generated from Biopython's copy of the NCBI tables, so they are not trusted
 * because of where they came from: published values are spelled out here by hand (BLOSUM62 as printed by NCBI), the tables are
 * checked for symmetry, and optimal pairwise scores (global and local, affine gaps) are compared with Biopython's
 * PairwiseAligner on random protein pairs, with every alignment re-scored independently.
 */
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { MATRICES, MATRIX_ALPHABET, MATRIX_NAMES, alignPair, matrixScorer, scoreAlignment } from '../src/index';

describe('substitution matrices', () => {
  it('BLOSUM62 holds the published values', () => {
    const s = matrixScorer('BLOSUM62');
    // diagonal and a few off-diagonal values as printed in the NCBI BLOSUM62 table
    expect([s('A', 'A'), s('W', 'W'), s('C', 'C'), s('R', 'R'), s('P', 'P')]).toEqual([4, 11, 9, 5, 7]);
    expect([s('A', 'R'), s('W', 'C'), s('I', 'V'), s('D', 'E'), s('F', 'Y'), s('L', 'M'), s('K', 'R')]).toEqual([-1, -2, 3, 2, 3, 2, 2]);
    expect([s('A', '*'), s('*', '*'), s('B', 'D'), s('Z', 'E'), s('X', 'X')]).toEqual([-4, 1, 4, 4, -1]);
  });
  it('PAM250 holds published values', () => {
    const s = matrixScorer('PAM250');
    expect([s('W', 'W'), s('C', 'C'), s('A', 'A'), s('W', 'C'), s('F', 'Y')]).toEqual([17, 12, 2, -8, 7]);
  });
  it('every table is square, symmetric and complete, and symbols outside it are scored as X', () => {
    const n = MATRIX_ALPHABET.length;
    expect(n).toBe(24);
    for (const name of MATRIX_NAMES) {
      const t = MATRICES[name];
      expect(t).toHaveLength(n);
      for (let i = 0; i < n; i++) {
        expect(t[i]).toHaveLength(n);
        for (let j = 0; j < n; j++) expect(t[i]![j], `${name} ${MATRIX_ALPHABET[i]}${MATRIX_ALPHABET[j]}`).toBe(t[j]![i]);
      }
    }
    const s = matrixScorer('BLOSUM62');
    expect(s('U', 'A')).toBe(s('X', 'A'));
    expect(s('a', 'a')).toBe(-1); // the scorer expects upper case (alignPair folds case first); lower case would be read as X, which scores -1 against itself
    expect(alignPair('acd', 'ACD', { mode: 'global', matrix: 'BLOSUM62' }).score).toBe(4 + 9 + 6); // alignPair folds case
  });
});

describe('pairwise protein alignment with a matrix', () => {
  it('a hand-worked local alignment: HEAGAWGHEE vs PAWHEAE with BLOSUM62 and gap 11/1 scores 17 (the Durbin/Biopython textbook example)', () => {
    const r = alignPair('HEAGAWGHEE', 'PAWHEAE', { mode: 'local', matrix: 'BLOSUM62', gapOpen: 11, gapExtend: 1 });
    // AWGHE aligned with AW-HE: 4 + 11 - 11 + 8 + 5 = 17
    expect(r.score).toBe(17);
    expect(r.params.matrix).toBe('BLOSUM62');
    expect(scoreAlignment(r.alignedA, r.alignedB, { match: 0, mismatch: 0, gapOpen: 11, gapExtend: 1, score: matrixScorer('BLOSUM62') })).toBe(17);
  });

  const hasBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;
  it.skipIf(!hasBio)('optimal scores equal Biopython PairwiseAligner on 120 random protein pairs, all four matrices, global and local', () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 8; };
    const AA = 'ACDEFGHIKLMNPQRSTVWY';
    const rand = (n: number) => Array.from({ length: n }, () => AA[rnd() % 20]).join('');
    const jobs: { a: string; b: string; matrix: string; mode: string; open: number; ext: number }[] = [];
    for (let k = 0; k < 120; k++) {
      const a = rand(5 + (rnd() % 60));
      // b is a mutated copy of a part of a, so that the alignments are non-trivial
      let b = a.slice(rnd() % 5, a.length - (rnd() % 5));
      b = [...b].map((c) => (rnd() % 4 === 0 ? AA[rnd() % 20] : c)).join('');
      if (rnd() % 3 === 0) b = b.slice(0, 3) + rand(1 + (rnd() % 4)) + b.slice(3);
      if (rnd() % 3 === 0) b = b.slice(0, 7) + b.slice(7 + (rnd() % 4));
      if (b.length === 0) b = rand(5);
      jobs.push({ a, b, matrix: ['BLOSUM62', 'BLOSUM45', 'BLOSUM80', 'PAM250'][k % 4] as string, mode: k % 2 === 0 ? 'global' : 'local', open: [11, 10, 8, 5][k % 4] as number, ext: [1, 1, 2, 1][(k >> 2) % 4] as number });
    }
    const code = [
      'import sys, json',
      'from Bio import Align',
      'from Bio.Align import substitution_matrices as sm',
      'out = []',
      'for j in json.load(sys.stdin):',
      '    al = Align.PairwiseAligner()',
      '    al.substitution_matrix = sm.load(j["matrix"])',
      '    al.mode = j["mode"]',
      '    al.open_gap_score = -j["open"]',
      '    al.extend_gap_score = -j["ext"]',
      '    out.append(al.score(j["a"], j["b"]))',
      'print(json.dumps(out))',
    ].join('\n');
    const r = spawnSync('python3', ['-I', '-c', code], { input: JSON.stringify(jobs), encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    const expected = JSON.parse(r.stdout) as number[];
    jobs.forEach((j, i) => {
      const got = alignPair(j.a, j.b, { mode: j.mode as 'global' | 'local', matrix: j.matrix as 'BLOSUM62', gapOpen: j.open, gapExtend: j.ext });
      expect(got.score, JSON.stringify(j)).toBe(expected[i]);
      // the alignment that was returned has exactly that score under an independent re-scoring
      expect(scoreAlignment(got.alignedA, got.alignedB, { match: 0, mismatch: 0, gapOpen: j.open, gapExtend: j.ext, score: matrixScorer(j.matrix as 'BLOSUM62') }), JSON.stringify(j)).toBe(got.score);
      expect(got.alignedA.replace(/-/g, '')).toBe(j.mode === 'global' ? j.a : j.a.slice(got.aStart, got.aEnd));
      expect(got.alignedB.replace(/-/g, '')).toBe(j.mode === 'global' ? j.b : j.b.slice(got.bStart, got.bEnd));
    });
  });
});
