/** A small SCF writer for tests. It follows the format description independently of the reader (second-difference encoding for v3). */
export interface ScfSpec {
  version: '2.00' | '2.02' | '3.00' | '3.10';
  sampleSize: 1 | 2;
  /** Four traces in the order A, C, G, T. */
  traces: number[][];
  bases: string;
  peaks: number[];
  /** Probability of each base being A, C, G, T, per base (same length as bases). */
  probs: [number, number, number, number][];
  comments?: string;
  clip?: [number, number];
}

const delta = (a: number[], mod: number): number[] => { let prev = 0; return a.map((v) => { const d = (((v - prev) % mod) + mod) % mod; prev = v; return d; }); };

export function writeScf(s: ScfSpec): Buffer {
  const n = s.traces[0]?.length ?? 0;
  const nb = s.bases.length;
  const v3 = s.version.startsWith('3');
  const put = (b: Buffer, o: number, v: number) => { if (s.sampleSize === 2) b.writeUInt16BE(v, o); else b.writeUInt8(v, o); };
  const samples = Buffer.alloc(n * 4 * s.sampleSize);
  const mod = s.sampleSize === 2 ? 65536 : 256;
  if (v3) s.traces.forEach((t, c) => delta(delta(t, mod), mod).forEach((v, i) => put(samples, (c * n + i) * s.sampleSize, v)));
  else for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) put(samples, (i * 4 + c) * s.sampleSize, (s.traces[c] as number[])[i] as number);
  const bases = Buffer.alloc(nb * 12);
  for (let i = 0; i < nb; i++) {
    const pr = s.probs[i] as number[];
    if (v3) {
      bases.writeUInt32BE(s.peaks[i] as number, i * 4);
      for (let c = 0; c < 4; c++) bases.writeUInt8(pr[c] as number, nb * (4 + c) + i);
      bases.writeUInt8(s.bases.charCodeAt(i), nb * 8 + i);
    } else {
      bases.writeUInt32BE(s.peaks[i] as number, i * 12);
      for (let c = 0; c < 4; c++) bases.writeUInt8(pr[c] as number, i * 12 + 4 + c);
      bases.writeUInt8(s.bases.charCodeAt(i), i * 12 + 8);
    }
  }
  const comments = Buffer.from(`${s.comments ?? ''}\0`, 'latin1');
  const head = Buffer.alloc(128);
  head.write('.scf', 0, 'latin1');
  head.writeUInt32BE(n, 4); head.writeUInt32BE(128, 8);
  head.writeUInt32BE(nb, 12); head.writeUInt32BE(s.clip?.[0] ?? 0, 16); head.writeUInt32BE(s.clip?.[1] ?? 0, 20); head.writeUInt32BE(128 + samples.length, 24);
  head.writeUInt32BE(comments.length, 28); head.writeUInt32BE(128 + samples.length + bases.length, 32);
  head.write(s.version, 36, 'latin1'); head.writeUInt32BE(s.sampleSize, 40);
  return Buffer.concat([head, samples, bases, comments]);
}

export function scfSpec(over: Partial<ScfSpec> = {}): ScfSpec {
  const n = 60;
  const bases = 'ACGTNA';
  const hot = (b: string, i: number): [number, number, number, number] => ['A', 'C', 'G', 'T'].map((x) => (x === b ? 40 + i : 3)) as [number, number, number, number];
  return {
    version: '3.00', sampleSize: 2,
    traces: [0, 1, 2, 3].map((c) => Array.from({ length: n }, (_, i) => (c * 700 + i * i * 3) % 4000)),
    bases, peaks: [4, 14, 24, 34, 44, 54],
    probs: [...bases].map((b, i) => (b === 'N' ? [9, 9, 9, 9] : hot(b, i))) as [number, number, number, number][],
    comments: 'NAME=sample-S\nMACH=test\n', ...over,
  };
}
