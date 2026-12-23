/**
 * Maximum-likelihood distances between two protein sequences under the JTT and WAG substitution models.
 *
 * The model is a continuous-time Markov chain on the twenty amino acids with rate matrix Q[a][b] = s[a][b] * pi[b] (a != b), the
 * exchangeabilities s and frequencies pi being the published ones (protein-model-data.ts), the diagonal making each row sum to zero,
 * and the whole matrix scaled so that the mean rate is one: t is then in expected substitutions per site. For two aligned
 * sequences the data are the counts n[a][b] of sites where the first has a and the second has b. The distance is the t that
 * maximises  sum n[a][b] * ln( pi[a] * P[a][b](t) ),  P(t) = exp(Q t). It is the value that makes these two sequences most probable
 * if one evolved from the other (or both from a common ancestor, which for a reversible model is the same) over a stretch of
 * length t. Frequencies are the model's own, not those of the alignment ("+F" is not used), and every site has the same rate (no
 * rate variation among sites).
 *
 * P(t) comes from the eigen-decomposition of the symmetric matrix Pi^(1/2) Q Pi^(-1/2) (Jacobi rotations), so each evaluation is a
 * short sum of exponentials, with exact first and second derivatives in t. The maximum is found by Newton's method kept inside a
 * bracket that is halved whenever a step leaves it. A site where either sequence has a gap or an ambiguity code is not counted
 * (the caller decides which sites enter the table).
 */
import { JTT_EXCHANGE, JTT_FREQUENCIES, WAG_EXCHANGE, WAG_FREQUENCIES } from './protein-model-data.js';

export const AMINO_ORDER = 'ACDEFGHIKLMNPQRSTVWY';
const K = 20;

/** The largest distance looked for, in expected substitutions per site (the limit IQ-TREE uses too). */
export const MAX_ML_DISTANCE = 10;

export type ProteinModelId = 'jtt' | 'wag';

export interface ProteinModelInfo {
  id: ProteinModelId;
  name: string;
  citation: string;
}

export const PROTEIN_MODELS: Record<ProteinModelId, ProteinModelInfo> = {
  jtt: { id: 'jtt', name: 'JTT', citation: 'Jones, Taylor and Thornton 1992, Computer Applications in the Biosciences 8:275-282' },
  wag: { id: 'wag', name: 'WAG', citation: 'Whelan and Goldman 2001, Molecular Biology and Evolution 18:691-699' },
};

const SOURCES: Record<ProteinModelId, { exchange: readonly number[]; freqs: readonly number[] }> = {
  jtt: { exchange: JTT_EXCHANGE, freqs: JTT_FREQUENCIES },
  wag: { exchange: WAG_EXCHANGE, freqs: WAG_FREQUENCIES },
};

/** The normalised rate matrix of a model and its frequencies, in the order A C D E F G H I K L M N P Q R S T V W Y. */
export function rateMatrix(id: ProteinModelId): { q: number[][]; pi: number[] } {
  const { exchange, freqs } = SOURCES[id];
  const pi = [...freqs];
  const q = Array.from({ length: K }, () => new Array<number>(K).fill(0));
  let at = 0;
  for (let a = 1; a < K; a++) for (let b = 0; b < a; b++) {
    const s = exchange[at++] as number;
    (q[a] as number[])[b] = s * (pi[b] as number);
    (q[b] as number[])[a] = s * (pi[a] as number);
  }
  let mean = 0;
  for (let a = 0; a < K; a++) {
    let sum = 0;
    for (let b = 0; b < K; b++) if (b !== a) sum += (q[a] as number[])[b] as number;
    (q[a] as number[])[a] = -sum;
    mean += (pi[a] as number) * sum;
  }
  for (const row of q) for (let b = 0; b < K; b++) row[b] = (row[b] as number) / mean;
  return { q, pi };
}

/** Eigenvalues and eigenvectors of a symmetric matrix by cyclic Jacobi rotations. Columns of `vectors` are the eigenvectors. */
export function jacobiEigen(sym: readonly (readonly number[])[]): { values: number[]; vectors: number[][] } {
  const n = sym.length;
  const a = sym.map((r) => [...r]);
  const v = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += (a[i] as number[])[j]! ** 2;
    if (off < 1e-30) break;
    for (let p = 0; p < n - 1; p++) for (let q = p + 1; q < n; q++) {
      const apq = (a[p] as number[])[q] as number;
      if (Math.abs(apq) < 1e-300) continue;
      const theta = ((a[q] as number[])[q]! - (a[p] as number[])[p]!) / (2 * apq);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) {
        const akp = (a[k] as number[])[p] as number, akq = (a[k] as number[])[q] as number;
        (a[k] as number[])[p] = c * akp - s * akq; (a[k] as number[])[q] = s * akp + c * akq;
      }
      for (let k = 0; k < n; k++) {
        const apk = (a[p] as number[])[k] as number, aqk = (a[q] as number[])[k] as number;
        (a[p] as number[])[k] = c * apk - s * aqk; (a[q] as number[])[k] = s * apk + c * aqk;
      }
      for (let k = 0; k < n; k++) {
        const vkp = (v[k] as number[])[p] as number, vkq = (v[k] as number[])[q] as number;
        (v[k] as number[])[p] = c * vkp - s * vkq; (v[k] as number[])[q] = s * vkp + c * vkq;
      }
    }
  }
  return { values: a.map((r, i) => r[i] as number), vectors: v };
}

interface Decomposed {
  lambda: Float64Array;
  /** coef[(a * 20 + b) * 20 + k]: P[a][b](t) = sum over k of coef * exp(lambda[k] * t). */
  coef: Float64Array;
  logPi: Float64Array;
}

const cache = new Map<ProteinModelId, Decomposed>();

function decomposed(id: ProteinModelId): Decomposed {
  const hit = cache.get(id);
  if (hit) return hit;
  const { q, pi } = rateMatrix(id);
  const sym = q.map((row, a) => row.map((x, b) => Math.sqrt(pi[a] as number) * x / Math.sqrt(pi[b] as number)));
  // make it exactly symmetric before the rotations
  for (let a = 0; a < K; a++) for (let b = 0; b < a; b++) {
    const m = (((sym[a] as number[])[b] as number) + ((sym[b] as number[])[a] as number)) / 2;
    (sym[a] as number[])[b] = m; (sym[b] as number[])[a] = m;
  }
  const { values, vectors } = jacobiEigen(sym);
  const coef = new Float64Array(K * K * K);
  for (let a = 0; a < K; a++) for (let b = 0; b < K; b++) {
    const scale = Math.sqrt((pi[b] as number) / (pi[a] as number));
    for (let k = 0; k < K; k++) coef[(a * K + b) * K + k] = ((vectors[a] as number[])[k] as number) * ((vectors[b] as number[])[k] as number) * scale;
  }
  const d: Decomposed = { lambda: Float64Array.from(values), coef, logPi: Float64Array.from(pi.map(Math.log)) };
  cache.set(id, d);
  return d;
}

/** P(t) of a model, for tests: the transition probabilities after t expected substitutions per site. */
export function transitionMatrix(id: ProteinModelId, t: number): number[][] {
  const d = decomposed(id);
  return Array.from({ length: K }, (_, a) => Array.from({ length: K }, (_, b) => {
    let s = 0;
    for (let k = 0; k < K; k++) s += (d.coef[(a * K + b) * K + k] as number) * Math.exp((d.lambda[k] as number) * t);
    return s;
  }));
}

/** The log-likelihood of the pair counts at t. `cells` is indexed (first residue - 1) * 20 + (second residue - 1). */
export function pairLogLikelihood(id: ProteinModelId, cells: ArrayLike<number>, t: number): number {
  const d = decomposed(id);
  const e = new Float64Array(K);
  for (let k = 0; k < K; k++) e[k] = Math.exp((d.lambda[k] as number) * t);
  let ll = 0;
  for (let c = 0; c < K * K; c++) {
    const n = cells[c] as number;
    if (n === 0) continue;
    let f = 0;
    for (let k = 0; k < K; k++) f += (d.coef[c * K + k] as number) * (e[k] as number);
    ll += n * ((d.logPi[Math.floor(c / K)] as number) + Math.log(f));
  }
  return ll;
}

export type MlDistance = { d: number } | { reason: string };

/** The maximum-likelihood distance for the counts of aligned residue pairs, or the reason there is none. */
export function mlDistance(id: ProteinModelId, cells: ArrayLike<number>): MlDistance {
  const d = decomposed(id);
  const used: number[] = [];
  let differing = 0;
  for (let c = 0; c < K * K; c++) {
    if ((cells[c] as number) === 0) continue;
    used.push(c);
    if (Math.floor(c / K) !== c % K) differing += cells[c] as number;
  }
  if (used.length === 0) return { reason: 'they have no site where both rows hold an unambiguous residue' };
  if (differing === 0) return { d: 0 };
  const e = new Float64Array(K);
  /** Derivative and second derivative of the log-likelihood at t. */
  const slope = (t: number): [number, number] => {
    for (let k = 0; k < K; k++) e[k] = Math.exp((d.lambda[k] as number) * t);
    let g = 0, h = 0;
    for (const c of used) {
      let f = 0, f1 = 0, f2 = 0;
      for (let k = 0; k < K; k++) {
        const w = (d.coef[c * K + k] as number) * (e[k] as number), l = d.lambda[k] as number;
        f += w; f1 += w * l; f2 += w * l * l;
      }
      const n = cells[c] as number;
      g += n * f1 / f;
      h += n * (f2 / f - (f1 / f) ** 2);
    }
    return [g, h];
  };
  let lo = 0, hi = MAX_ML_DISTANCE;
  if (slope(hi)[0] >= 0) return { reason: `the likelihood is still rising at ${MAX_ML_DISTANCE} expected substitutions per site, so they are too far apart for the ${PROTEIN_MODELS[id].name} model to give a distance` };
  // Start from the Poisson-like guess, clamped into the bracket.
  let total = 0;
  for (const c of used) total += cells[c] as number;
  const p = Math.min(0.95, differing / total);
  let t = Math.min(hi / 2, Math.max(1e-6, -Math.log(1 - p)));
  for (let it = 0; it < 200; it++) {
    const [g, h] = slope(t);
    if (g > 0) lo = t; else hi = t;
    let next = h < 0 ? t - g / h : NaN;
    if (!(next > lo && next < hi)) next = (lo + hi) / 2;
    if (Math.abs(next - t) <= 1e-13 * (1 + t) || hi - lo <= 1e-13 * (1 + t)) { t = next; break; }
    t = next;
  }
  return { d: t };
}
