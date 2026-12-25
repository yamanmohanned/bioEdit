/**
 * Codon usage table: counts, per-1000 values, relative synonymous codon usage (RSCU) and GC3, for the four genetic codes the
 * program offers. Hand-worked values first, then an independent implementation of the same definitions in Python that takes its
 * genetic codes from Biopython's NCBI tables (it shares no code with the product).
 */
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { codonTable } from '../src/index';

describe('codon usage table', () => {
  it('a hand-worked example: GCT GCT GCC GCA AAA AAG TAA in the standard code', () => {
    const t = codonTable('GCTGCTGCCGCAAAAAAGTAA', 1);
    expect(t.total).toBe(7);
    expect(t.skipped).toBe(0);
    expect(t.incompleteBases).toBe(0);
    const row = (c: string) => t.rows.find((r) => r.codon === c)!;
    // Ala family has four codons and four counted: mean 1, so RSCU = count / 1
    expect(row('GCT')).toMatchObject({ aa: 'A', count: 2, rscu: 2 });
    expect(row('GCC')).toMatchObject({ aa: 'A', count: 1, rscu: 1 });
    expect(row('GCG')).toMatchObject({ aa: 'A', count: 0, rscu: 0 });
    // Lys has two codons, two counted: mean 1
    expect(row('AAA')).toMatchObject({ aa: 'K', count: 1, rscu: 1 });
    // stop family has three codons and one counted: mean 1/3
    expect(row('TAA')).toMatchObject({ aa: '*', count: 1 });
    expect(row('TAA').rscu).toBeCloseTo(3, 12);
    // a family that never occurs has no RSCU
    expect(row('TGG').rscu).toBeNull(); // W, not present
    expect(row('GCT').perThousand).toBeCloseTo((1000 * 2) / 7, 10);
    // third bases: T T C A A G A -> G or C: C, G = 2 of 7
    expect(t.gc3).toBeCloseTo((100 * 2) / 7, 10);
    expect(t.rows).toHaveLength(64);
    expect(t.rows[63]!.aa).toBe('*'); // the stop family is listed last
  });
  it('reads the chosen frame, folds case, reads U as T, leaves ambiguous codons out and counts the leftover bases', () => {
    const t = codonTable('xATGauaNNNAAAG'.slice(1), 1, 1);
    expect(t.total).toBe(3); // ATG AUA(ATA) ... ATG, ATA, NNN skipped, AAA, G left over
    expect(t.skipped).toBe(1);
    expect(t.incompleteBases).toBe(1);
    const shifted = codonTable('CATGAAATGA', 1, 2);
    // from the second base: ATG AAA TGA
    expect(['ATG', 'AAA', 'TGA'].map((c) => shifted.rows.find((r) => r.codon === c)!.count)).toEqual([1, 1, 1]);
    expect(shifted.total).toBe(3);
  });
  it('uses the genetic code chosen: TGA is a stop in code 1 and tryptophan in codes 2 and 4; AGA is a stop in code 2; ATA is Met in code 2', () => {
    const aa = (code: 1 | 2 | 4 | 11, codon: string) => codonTable(codon, code).rows.find((r) => r.codon === codon)!.aa;
    expect([aa(1, 'TGA'), aa(2, 'TGA'), aa(4, 'TGA'), aa(11, 'TGA')]).toEqual(['*', 'W', 'W', '*']);
    expect([aa(1, 'AGA'), aa(2, 'AGA')]).toEqual(['R', '*']);
    expect([aa(1, 'ATA'), aa(2, 'ATA')]).toEqual(['I', 'M']);
  });
  it('an empty or all-ambiguous input counts nothing and reports no frequencies', () => {
    const t = codonTable('NNN', 1);
    expect(t.total).toBe(0);
    expect(t.gc3).toBeNull();
    expect(t.rows.every((r) => r.count === 0 && r.rscu === null && r.perThousand === 0)).toBe(true);
  });

  const hasBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;
  it.skipIf(!hasBio)('equals an independent implementation (Biopython genetic codes) on 60 random sequences, 4 codes, 3 frames', () => {
    let seed = 5;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 9; };
    const cases = Array.from({ length: 60 }, (_, k) => {
      const n = 1 + (rnd() % 400);
      const text = Array.from({ length: n }, () => ('ACGTACGTACGTacguN'[rnd() % 17]) as string).join('');
      return { text, code: [1, 2, 4, 11][k % 4] as 1 | 2 | 4 | 11, frame: ((k % 3) + 1) as 1 | 2 | 3 };
    });
    const py = [
      'import sys, json',
      'from Bio.Data import CodonTable',
      'out = []',
      'for c in json.load(sys.stdin):',
      '    t = CodonTable.unambiguous_dna_by_id[c["code"]]',
      '    aa = {k: v for k, v in t.forward_table.items()}',
      '    for s in t.stop_codons: aa[s] = "*"',
      '    u = c["text"][c["frame"] - 1:].upper().replace("U", "T")',
      '    counts, skipped = {}, 0',
      '    for i in range(0, len(u) - 2, 3):',
      '        w = u[i:i+3]',
      '        if any(x not in "ACGT" for x in w): skipped += 1; continue',
      '        counts[w] = counts.get(w, 0) + 1',
      '    total = sum(counts.values())',
      '    fam = {}',
      '    for cod, a in aa.items(): fam.setdefault(a, []).append(cod)',
      '    rows = {}',
      '    for cod, a in aa.items():',
      '        fc = sum(counts.get(m, 0) for m in fam[a])',
      '        rows[cod] = [a, counts.get(cod, 0), None if fc == 0 else counts.get(cod, 0) / (fc / len(fam[a]))]',
      '    g3 = None if total == 0 else 100 * sum(v for k, v in counts.items() if k[2] in "GC") / total',
      '    out.append({"rows": rows, "total": total, "skipped": skipped, "gc3": g3})',
      'print(json.dumps(out))',
    ].join('\n');
    const r = spawnSync('python3', ['-I', '-c', py], { input: JSON.stringify(cases), encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    const expected = JSON.parse(r.stdout) as { rows: Record<string, [string, number, number | null]>; total: number; skipped: number; gc3: number | null }[];
    cases.forEach((c, i) => {
      const got = codonTable(c.text, c.code, c.frame);
      const want = expected[i]!;
      expect(got.total, JSON.stringify(c)).toBe(want.total);
      expect(got.skipped).toBe(want.skipped);
      if (want.gc3 === null) expect(got.gc3).toBeNull(); else expect(got.gc3).toBeCloseTo(want.gc3, 9);
      expect(got.rows).toHaveLength(64);
      for (const row of got.rows) {
        const [a, count, rscu] = want.rows[row.codon]!;
        expect(row.aa, `${row.codon} code ${c.code}`).toBe(a);
        expect(row.count).toBe(count);
        if (rscu === null) expect(row.rscu).toBeNull(); else expect(row.rscu).toBeCloseTo(rscu, 9);
      }
    });
  });
});
