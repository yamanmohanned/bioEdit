/**
 * Protein distances under JTT and WAG (Milestone 3, D4). Three kinds of evidence:
 *  1. the stored matrices: their own properties (symmetry, frequencies, rows summing to zero, mean rate one, reversibility, P(t)),
 *     and, when IQ-TREE is installed, every entry of the rate matrix it prints for the same model (400 entries per model);
 *  2. the distances: every pair of eight generated alignments against two programs that share nothing with this one's method: a
 *     SciPy maximisation of the same likelihood with matrix exponentials (oracle/protein_distance_oracle.py), and the `.mldist`
 *     files of IQ-TREE 2.0.7, which has its own copy of the models and its own optimiser;
 *  3. what is worked out by hand: identical sequences, one difference, a pair too far apart, gaps and ambiguity codes.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  AMINO_ORDER, distanceOf, distances, jacobiEigen, mlDistance, modelsFor, pairCounts, pairLogLikelihood, rateMatrix, siteTable, transitionMatrix,
} from '../src/index';
import type { ProteinModelId } from '../src/index';

interface Case { model: ProteinModelId; seed: number; rows: string[]; scipy: (number | null)[][]; iqtree?: number[][] }
const oracle = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'oracle', 'protein_distance_oracle.json'), 'utf8')) as {
  versions: Record<string, string>; cases: Case[]; qDifference?: Record<string, number>;
};
const MODELS: ProteinModelId[] = ['jtt', 'wag'];
const iqtree = spawnSync('iqtree2', ['--version']).status === 0;

describe('the stored JTT and WAG matrices', () => {
  it('are what the tools say they are: symmetric, positive, normalised, reversible', () => {
    for (const id of MODELS) {
      const { q, pi } = rateMatrix(id);
      expect(pi).toHaveLength(20);
      expect(pi.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
      expect(Math.min(...pi)).toBeGreaterThan(0);
      let mean = 0;
      for (let a = 0; a < 20; a++) {
        expect((q[a] as number[]).reduce((s, x) => s + x, 0), `${id} row ${a}`).toBeCloseTo(0, 12);
        expect((q[a] as number[])[a]).toBeLessThan(0);
        mean -= (pi[a] as number) * (q[a] as number[])[a]!;
        for (let b = 0; b < 20; b++) {
          if (a !== b) expect((q[a] as number[])[b]).toBeGreaterThan(0);
          // detailed balance: pi_a Q_ab = pi_b Q_ba
          expect((pi[a] as number) * (q[a] as number[])[b]!).toBeCloseTo((pi[b] as number) * (q[b] as number[])[a]!, 14);
        }
      }
      expect(mean).toBeCloseTo(1, 12); // the mean rate is one: t is in expected substitutions per site
    }
  });

  it('give transition probabilities that are probabilities, start at the identity and end at the frequencies', () => {
    for (const id of MODELS) {
      const { pi } = rateMatrix(id);
      const p0 = transitionMatrix(id, 0), p1 = transitionMatrix(id, 0.7), pInf = transitionMatrix(id, 200);
      for (let a = 0; a < 20; a++) {
        expect((p1[a] as number[]).reduce((s, x) => s + x, 0)).toBeCloseTo(1, 12);
        for (let b = 0; b < 20; b++) {
          expect((p0[a] as number[])[b]).toBeCloseTo(a === b ? 1 : 0, 12);
          expect((p1[a] as number[])[b]).toBeGreaterThan(0);
          expect((pInf[a] as number[])[b]).toBeCloseTo(pi[b] as number, 10);
        }
      }
      // Chapman-Kolmogorov: P(0.3) P(0.4) = P(0.7)
      const x = transitionMatrix(id, 0.3), y = transitionMatrix(id, 0.4);
      for (let a = 0; a < 20; a++) for (let b = 0; b < 20; b++) {
        let s = 0;
        for (let c = 0; c < 20; c++) s += (x[a] as number[])[c]! * (y[c] as number[])[b]!;
        expect(s).toBeCloseTo((p1[a] as number[])[b] as number, 12);
      }
    }
  });

  it('are the rate matrices IQ-TREE 2.0.7 prints for JTT and WAG, entry by entry (to the six decimals it prints)', () => {
    if (!iqtree) return; // only where IQ-TREE is installed; the committed oracle records the result of the run that made it
    const dir = mkdtempSync(join(tmpdir(), 'protmat-'));
    try {
      writeFileSync(join(dir, 'a.fa'), '>a\nACDEFGHIKLMNPQRSTVWY\n>b\nACDEFGHIKLMNPQRSTVWA\n>c\nACDEFGHIKLMNPQRSTVAA\n>d\nACDEFGHIKLMNPQRSTAAA\n');
      const iq = 'ARNDCQEGHILKMFPSTWYV';
      for (const id of MODELS) {
        const r = spawnSync('iqtree2', ['-s', 'a.fa', '-st', 'AA', '-m', id.toUpperCase(), '--prefix', id, '-n', '0', '-T', '1', '--seed', '1', '-quiet', '-vv'], { cwd: dir });
        expect(r.status, String(r.stderr)).toBe(0);
        const lines = readFileSync(join(dir, `${id}.iqtree`), 'utf8').split(/\r?\n/);
        const at = lines.indexOf('Rate matrix Q:') + 2;
        const printed = new Map<string, number[]>();
        for (const l of lines.slice(at, at + 20)) { const f = l.trim().split(/\s+/); printed.set(f[0] as string, f.slice(1).map(Number)); }
        const { q } = rateMatrix(id);
        let worst = 0;
        for (let a = 0; a < 20; a++) for (let b = 0; b < 20; b++) {
          const theirs = (printed.get(AMINO_ORDER[a] as string) as number[])[iq.indexOf(AMINO_ORDER[b] as string)] as number;
          worst = Math.max(worst, Math.abs(theirs - (q[a] as number[])[b]!));
        }
        expect(worst, `${id}: the largest difference of an entry`).toBeLessThan(6e-7); // IQ-TREE prints 6 decimals: half a unit is 5e-7
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('were compared with IQ-TREE when the oracle was made (recorded in the oracle file)', () => {
    expect(oracle.versions['iqtree']).toMatch(/IQ-TREE.* 2\.0\.7/);
    for (const id of MODELS) expect((oracle.qDifference as Record<string, number>)[id]).toBeLessThan(6e-7);
  });

  it('are decomposed correctly by the Jacobi rotations (a known symmetric matrix)', () => {
    const m = [[2, 1, 0], [1, 2, 1], [0, 1, 2]];
    const { values, vectors } = jacobiEigen(m);
    const sorted = [...values].sort((a, b) => a - b);
    const r2 = Math.SQRT2;
    expect(sorted[0]).toBeCloseTo(2 - r2, 12); expect(sorted[1]).toBeCloseTo(2, 12); expect(sorted[2]).toBeCloseTo(2 + r2, 12);
    for (let k = 0; k < 3; k++) for (let i = 0; i < 3; i++) {
      let mv = 0;
      for (let j = 0; j < 3; j++) mv += (m[i] as number[])[j]! * (vectors[j] as number[])[k]!;
      expect(mv).toBeCloseTo((values[k] as number) * (vectors[i] as number[])[k]!, 12);
    }
  });
});

describe('maximum-likelihood protein distances', () => {
  const run = (c: Case) => {
    const t = siteTable(c.rows, 'protein', 'pairwise');
    return distances(t, t.columns, c.model);
  };

  it('equal a SciPy maximisation of the same likelihood on every pair of eight alignments', () => {
    let pairs = 0, worst = 0;
    for (const c of oracle.cases) {
      const m = run(c);
      expect(m.undefinedPair).toBeNull();
      for (let i = 0; i < c.rows.length; i++) for (let j = 0; j < i; j++) {
        const want = c.scipy[i]![j] as number, got = m.d[i]![j] as number;
        worst = Math.max(worst, Math.abs(got - want) / Math.max(1, want));
        expect(got, `${c.model} ${c.seed} pair ${i},${j}`).toBeCloseTo(want, 10);
        pairs++;
      }
    }
    expect(pairs).toBe(oracle.cases.reduce((s, c) => s + (c.rows.length * (c.rows.length - 1)) / 2, 0));
    expect(worst).toBeLessThan(1e-10);
  });

  it('equal the ML distances IQ-TREE 2.0.7 writes (.mldist, seven decimals) on the same pairs', () => {
    let compared = 0;
    for (const c of oracle.cases) {
      const m = run(c);
      const theirs = c.iqtree as number[][];
      for (let i = 0; i < c.rows.length; i++) for (let j = 0; j < i; j++) {
        const got = m.d[i]![j] as number, want = theirs[i]![j] as number;
        // IQ-TREE never writes less than 1e-6: two identical rows are 0 here and 1e-6 there
        expect(Math.abs(got - want), `${c.model} ${c.seed} pair ${i},${j}: ${got} against ${want}`).toBeLessThan(want <= 1.0000001e-6 ? 1.1e-6 : 2e-6);
        compared++;
      }
    }
    expect(compared).toBe(oracle.cases.reduce((s, c) => s + (c.rows.length * (c.rows.length - 1)) / 2, 0));
  });

  it('covers the range that matters: identical rows, close rows, far rows, rows with gaps and X', () => {
    const all = oracle.cases.flatMap((c) => { const m = run(c); return m.d.flatMap((r, i) => r.slice(0, i)); });
    expect(all.some((d) => d === 0)).toBe(true);
    expect(all.some((d) => d > 0 && d < 0.05)).toBe(true);
    expect(all.some((d) => d > 3)).toBe(true);
    expect(oracle.cases.some((c) => c.rows.some((r) => r.includes('-') && r.includes('X')))).toBe(true);
  });

  it('are worked out by hand where that is possible', () => {
    const cells = new Uint32Array(400);
    expect(mlDistance('wag', cells)).toEqual({ reason: 'they have no site where both rows hold an unambiguous residue' });
    cells[0] = 50; // fifty sites with A in both rows
    expect(mlDistance('wag', cells)).toEqual({ d: 0 });
    // one difference in 100 sites: close to 0.01 / (mean rate 1) up to the first-order effect of the model's own frequencies
    const one = new Uint32Array(400);
    one[0] = 99; one[0 * 20 + 1] = 1; // A-A at 99 sites, A-C at one
    const r = mlDistance('jtt', one) as { d: number };
    expect(r.d).toBeGreaterThan(0.001);
    expect(r.d).toBeLessThan(0.2);
    // the distance is where the likelihood is highest: the log-likelihood falls on both sides
    const at = (t: number) => pairLogLikelihood('jtt', one, t);
    expect(at(r.d)).toBeGreaterThan(at(r.d * 0.99));
    expect(at(r.d)).toBeGreaterThan(at(r.d * 1.01));
    // reading the pair the other way round (second row first) gives the same distance: the models are reversible
    const swapped = new Uint32Array(400);
    swapped[0] = 99; swapped[1 * 20 + 0] = 1;
    expect((mlDistance('jtt', swapped) as { d: number }).d).toBeCloseTo(r.d, 10);
    // more differences, longer distance
    const more = new Uint32Array(400);
    more[0] = 90; more[0 * 20 + 1] = 10;
    expect((mlDistance('jtt', more) as { d: number }).d).toBeGreaterThan(r.d);
  });

  it('says that there is no distance when two rows look unrelated, and never replaces it with a number', () => {
    for (const id of MODELS) {
      const { pi } = rateMatrix(id);
      const cells = new Uint32Array(400);
      for (let a = 0; a < 20; a++) for (let b = 0; b < 20; b++) cells[a * 20 + b] = Math.round(1e6 * (pi[a] as number) * (pi[b] as number));
      const r = mlDistance(id, cells);
      expect(r).toMatchObject({ reason: expect.stringMatching(/still rising at 10 expected substitutions per site.*too far apart/) });
      expect('d' in r).toBe(false);
    }
  });

  it('count gaps and ambiguity codes as missing, the same as IQ-TREE does (the site is left out for that pair)', () => {
    const a = 'ACDEFGHIKLMNPQRSTVWYACDEFGHIKLMNPQRSTVWY';
    const b = 'ACDEFGHIKLMNPQRSTVWAACDEFGHIKLMNPQRSTVWY';
    const base = siteTable([a, b], 'protein', 'pairwise');
    const d0 = (distances(base, base.columns, 'wag').d[1] as number[])[0] as number;
    // the same pair with a gap, an X, a B and a * opposite residues of the other row at sites that were identical: nothing changes
    const gapped = siteTable([a.slice(0, 30) + a.slice(30), b.slice(0, 22) + '-X' + b.slice(24, 30) + 'B*' + b.slice(32)], 'protein', 'pairwise');
    const cut = siteTable([a.replace(/^(.{22}).{2}(.{6}).{2}/, '$1$2'), b.replace(/^(.{22}).{2}(.{6}).{2}/, '$1$2')], 'protein', 'pairwise');
    const c = pairCounts(gapped.codes[0] as Uint8Array, gapped.codes[1] as Uint8Array, gapped.columns, 'protein', true);
    expect(c.compared).toBe(36);
    expect(c.cells?.reduce((s, x) => s + x, 0)).toBe(36);
    const dGapped = (distances(gapped, gapped.columns, 'wag').d[1] as number[])[0] as number;
    const dCut = (distances(cut, cut.columns, 'wag').d[1] as number[])[0] as number;
    expect(dGapped).toBeCloseTo(dCut, 12);
    expect(dGapped).not.toBeCloseTo(d0, 3);
  });

  it('are offered for protein only, with the other models, and refused for nucleotides', () => {
    expect(modelsFor('protein')).toEqual(['p', 'poisson', 'jtt', 'wag']);
    expect(modelsFor('nucleotide')).toEqual(['p', 'jc', 'k2p']);
    const t = siteTable(['ACGT', 'ACGA'], 'nucleotide', 'pairwise');
    expect(() => distances(t, t.columns, 'jtt')).toThrow(/does not apply to nucleotide sequences/);
    const c = { compared: 4, different: 1, transitions: 0, transversions: 1 };
    expect(() => distanceOf(c, 'jtt')).toThrow(/counts of residue pairs are needed/);
  });

  it('keep the order of the amino acids the tables use', () => {
    expect(AMINO_ORDER).toBe('ACDEFGHIKLMNPQRSTVWY');
    const t = siteTable(['ACDEFGHIKLMNPQRSTVWY'], 'protein', 'pairwise');
    expect(Array.from(t.codes[0] as Uint8Array)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
});
