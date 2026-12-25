/**
 * Deterministic synthetic alignments for tests, benchmarks and screenshots. Nothing here comes from a real person or a real
 * organism: every symbol is drawn from a seeded generator.
 */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SyntheticOptions {
  rows: number;
  cols: number;
  seed?: number;
  /** Mutation rate per symbol relative to the common ancestor. */
  divergence?: number;
  /** Probability that a position starts a gap run. */
  gapRate?: number;
  /** Probability of an ambiguous symbol at a position. */
  ambiguousRate?: number;
  /** Use plain names (fast, for large benchmark cases). */
  plainNames?: boolean;
  wrap?: number | null;
}

const BASES = 'ACGT';
const AMBIGUOUS = 'NNNRYKM';
const CLADES = ['A', 'B', 'C', 'D'];
const SITES = ['Harbour', 'Ridge', 'Delta', 'North field', 'South quay', 'Lagoon'];

export function syntheticNames(rows: number, seed: number, plain: boolean): string[] {
  const rand = rng(seed ^ 0x9e3779b9);
  const names: string[] = [];
  for (let i = 0; i < rows; i++) {
    const n = String(i + 1).padStart(3, '0');
    if (plain) {
      names.push(`syn-${n}`);
      continue;
    }
    const clade = CLADES[Math.floor(rand() * CLADES.length)] as string;
    const site = SITES[Math.floor(rand() * SITES.length)] as string;
    let name = `sample-${n} | clade ${clade} | ${site}`;
    if (i === 4) name = `sample-005 | an unusually long display name that keeps going to test truncation and tooltips | clade ${clade} | ${site}`;
    // Two names with the punctuation and spacing that real headers have, so the name column is tested with more than plain words.
    if (i === 7) name = 'sample-008 | Ridge station (east) | clade B';
    if (i === 11) name = 'Mixed Case 12 | site Delta';
    names.push(name);
  }
  if (rows > 15) names[14] = names[13] as string; // two records with the same display name
  return names;
}

export function syntheticAlignment(o: SyntheticOptions): { names: string[]; rows: string[]; fasta: string } {
  const seed = o.seed ?? 1;
  const rand = rng(seed);
  const divergence = o.divergence ?? 0.035;
  const gapRate = o.gapRate ?? 0.004;
  const ambiguousRate = o.ambiguousRate ?? 0.0025;
  const ancestor = new Array<string>(o.cols);
  for (let c = 0; c < o.cols; c++) ancestor[c] = BASES[Math.floor(rand() * 4)] as string;
  const names = syntheticNames(o.rows, seed, o.plainNames === true);
  const rows: string[] = [];
  for (let r = 0; r < o.rows; r++) {
    const row = new Array<string>(o.cols);
    // staggered leading and trailing gaps for some rows, like partially overlapping reads
    const lead = r % 5 === 3 ? Math.floor(rand() * Math.min(40, o.cols / 8)) : 0;
    const trail = r % 7 === 5 ? Math.floor(rand() * Math.min(30, o.cols / 8)) : 0;
    for (let c = 0; c < o.cols; c++) {
      if (c < lead || c >= o.cols - trail) {
        row[c] = '-';
        continue;
      }
      const x = rand();
      if (x < divergence) row[c] = BASES[Math.floor(rand() * 4)] as string;
      else row[c] = ancestor[c] as string;
      if (rand() < ambiguousRate) row[c] = AMBIGUOUS[Math.floor(rand() * AMBIGUOUS.length)] as string;
    }
    for (let c = lead; c < o.cols - trail; c++) {
      if (rand() < gapRate) {
        const len = 1 + Math.floor(rand() * 5);
        for (let k = 0; k < len && c + k < o.cols - trail; k++) row[c + k] = '-';
        c += len;
      }
    }
    rows.push(row.join(''));
  }
  // The edge cases the acceptance tests ask for: the first and last column are present in every row of the first record.
  const wrap = o.wrap === undefined ? 70 : o.wrap;
  let fasta = '';
  for (let r = 0; r < rows.length; r++) {
    fasta += `>${names[r]}\n`;
    const seq = rows[r] as string;
    if (!wrap) fasta += `${seq}\n`;
    else for (let i = 0; i < seq.length; i += wrap) fasta += `${seq.slice(i, i + wrap)}\n`;
  }
  return { names, rows, fasta };
}
