import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PairError, applyTrim, checkPair, trimPair, trimReads, type FastqRead } from '../src/index.js';

interface Case { tool: string; style: 'slash' | 'casava'; cut5: number; cut3: number; minLength: number; maxN: number | null; first: string[][]; second: string[][] }
const oracle = JSON.parse(readFileSync(new URL('./oracle/fastq_pair_oracle.json', import.meta.url), 'utf8')) as {
  data: Record<'slash' | 'casava', { first: string[][]; second: string[][] }>; cases: Case[];
};

const toRead = ([head, seq, q]: string[]): FastqRead => {
  const sp = (head as string).indexOf(' ');
  return { id: sp < 0 ? (head as string) : (head as string).slice(0, sp), description: sp < 0 ? '' : (head as string).slice(sp + 1), sequence: seq as string, quality: [...(q as string)].map((c) => c.charCodeAt(0) - 33) };
};
const fromRead = (r: FastqRead): string[] => [`${r.id}${r.description ? ` ${r.description}` : ''}`, r.sequence, r.quality.map((v) => String.fromCharCode(v + 33)).join('')];
const rd = (id: string, description = ''): FastqRead => ({ id, description, sequence: 'ACGT', quality: [30, 30, 30, 30] });
const fails = (f: () => unknown): PairError => {
  try { f(); } catch (e) { expect(e).toBeInstanceOf(PairError); return e as PairError; }
  throw new Error('did not fail');
};

describe('pair trimming against cutadapt 5.2 in paired-end mode', () => {
  for (const c of oracle.cases) {
    it(`${c.style} names, 5' Q${c.cut5}, 3' Q${c.cut3}, shortest ${c.minLength}${c.maxN === null ? '' : `, at most ${c.maxN} N`}: ${c.first.length} pairs kept`, () => {
      const data = oracle.data[c.style];
      const a = data.first.map(toRead);
      const b = data.second.map(toRead);
      const params = { cut5: c.cut5, cut3: c.cut3, window: null, minLength: c.minLength, maxN: c.maxN };
      const res = trimPair(a, b, params);
      expect(applyTrim(a, res.first).map(fromRead)).toEqual(c.first);
      expect(applyTrim(b, res.second).map(fromRead)).toEqual(c.second);
      expect(res.pairs).toBe(300);
      expect(res.pairsKept).toBe(c.first.length);
      // every pair is accounted for once: kept, or lost because of read 1 only, read 2 only, or both
      expect(res.pairsKept + res.lost.first + res.lost.second + res.lost.both).toBe(300);
      // the two sides keep the same pairs, in the same order
      const keptIdx = (s: typeof res.first) => s.reads.filter((t) => t.kept).map((t) => t.index);
      expect(keptIdx(res.first)).toEqual(keptIdx(res.second));
      // a read that only its mate's fate dropped says so, and the counts agree with the single-file trimming of each file
      const solo = trimReads(a, params);
      expect(res.first.summary.droppedByMate).toBe(solo.summary.readsKept - res.pairsKept);
      expect(res.first.summary.dropped).toEqual(solo.summary.dropped);
      expect(res.first.reads.filter((t) => t.reason === 'mate').length).toBe(res.first.summary.droppedByMate);
    });
  }
});

describe('what a pair is', () => {
  it('accepts /1 and /2, 1: and 2:, and equal names, in order', () => {
    expect(checkPair([rd('p1/1'), rd('p2/1')], [rd('p1/2'), rd('p2/2')])).toEqual({ pairs: 2, naming: 'slash' });
    expect(checkPair([rd('p1', '1:N:0:AC'), rd('p2', '1:N:0:AC')], [rd('p1', '2:N:0:AC'), rd('p2', '2:N:0:AC')])).toEqual({ pairs: 2, naming: 'casava' });
    expect(checkPair([rd('p1'), rd('p2')], [rd('p1'), rd('p2')])).toEqual({ pairs: 2, naming: 'same' });
  });

  it('refuses a different number of reads and says how far the files agree', () => {
    const e = fails(() => checkPair([rd('p1/1'), rd('p2/1'), rd('p3/1')], [rd('p1/2'), rd('p2/2')]));
    expect(e.message).toMatch(/first file has 3 reads and the second 2.*first 2 reads match; the first file has 1 more/);
    expect(e.position).toBe(2);
  });

  it('refuses names that stop matching, with the first read where it happens', () => {
    const e = fails(() => checkPair([rd('p1/1'), rd('p2/1'), rd('p3/1')], [rd('p1/2'), rd('p3/2'), rd('p2/2')]));
    expect(e.message).toMatch(/^Read 2 is "p2\/1" in the first file and "p3\/2" in the second/);
    expect(e.position).toBe(1);
    // a name that only differs by the mate suffix is the same read; anything else is not
    fails(() => checkPair([rd('p1/1')], [rd('q1/2')]));
    fails(() => checkPair([rd('p1')], [rd('p1x')]));
  });

  it('refuses files given the wrong way round, the same file twice, and a mix of named and unnamed mates', () => {
    expect(fails(() => checkPair([rd('p1/2')], [rd('p1/1')])).message).toMatch(/the other way round/);
    expect(fails(() => checkPair([rd('p1', '2:N:0:AC')], [rd('p1', '1:N:0:AC')])).message).toMatch(/the other way round/);
    expect(fails(() => checkPair([rd('p1/1')], [rd('p1/1')])).message).toMatch(/mate 1 and the second file mate 2, but their names say 1 and 1/);
    expect(fails(() => checkPair([rd('p1/1'), rd('p2/1')], [rd('p1/2'), rd('p2')])).message).toMatch(/Read 2 .*say 1 and no mate/);
    expect(fails(() => checkPair([rd('p1'), rd('p2/1')], [rd('p1'), rd('p2/2')])).message).toMatch(/earlier reads carry no mate number/);
    expect(() => checkPair([], [rd('p')])).toThrow(PairError);
  });

  it('does nothing to a pair that does not fit', () => {
    expect(() => trimPair([rd('p1/1')], [rd('p9/2')], { cut5: 0, cut3: 0, window: null, minLength: 1, maxN: null })).toThrow(PairError);
  });
});
