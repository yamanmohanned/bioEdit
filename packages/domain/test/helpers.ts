import { makeState, type CaseState } from '@seqstudio/domain';

/** The acceptance fixture A01: two aligned rows, seven columns. Synthetic. */
export function a01(): CaseState {
  return makeState('dna', true, [
    { id: 'r1', header: 'row-a', row: 'AC-GTNA' },
    { id: 'r2', header: 'row-b', row: 'ACTGTCA' },
  ]);
}

/** Small deterministic PRNG so randomized tests are reproducible. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
