/**
 * Milestone 3, F3: the table-lookup `detectAlphabet` and `firstInvalidSymbol` give the same answers as the code they replace on real
 * alignments: the Biopython 1.89 test alignments (SEQSTUDIO_ALIGNMENT_DIR; the protein, DNA and RNA files of the alignment oracle)
 * and the real KAT alignment (SEQSTUDIO_KAT_FASTA). Neither folder is stored in the repository. The reference below is the code as it was.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseFasta } from '@seqstudio/adapters';
import { GAP, detectAlphabet, firstInvalidSymbol, isValidSymbol, type AlphabetKind } from '@seqstudio/domain';

const DIR = process.env['SEQSTUDIO_ALIGNMENT_DIR'];
const KAT = process.env['SEQSTUDIO_KAT_FASTA'];
const ORACLE = join(__dirname, '..', '..', 'adapters', 'test', 'oracle', 'alignment_oracle.json');
const SETS: Record<string, Set<string>> = {
  dna: new Set('ACGTRYSWKMBDHVN'.split('')), rna: new Set('ACGURYSWKMBDHVN'.split('')), protein: new Set('ACDEFGHIKLMNPQRSTVWYBZXJUO*'.split('')),
};

function referenceInvalid(kind: AlphabetKind, text: string, allowGap: boolean) {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (ch === GAP) { if (allowGap) continue; return { index: i, symbol: ch }; }
    if (!isValidSymbol(kind, ch)) return { index: i, symbol: ch };
  }
  return null;
}
function referenceDetect(rows: string[]) {
  const seen = new Set<string>();
  let total = 0, nuc = 0;
  for (const s of rows) for (let i = 0; i < s.length; i++) {
    const ch = (s[i] as string).toUpperCase();
    if (ch === GAP) continue;
    seen.add(ch); total++;
    if (ch === 'A' || ch === 'C' || ch === 'G' || ch === 'T' || ch === 'U' || ch === 'N') nuc++;
  }
  const candidates: AlphabetKind[] = [];
  for (const k of ['dna', 'rna', 'protein'] as const) if ([...seen].every((c) => (SETS[k] as Set<string>).has(c))) candidates.push(k);
  if (candidates.length === 0) candidates.push('unknown');
  return { candidates, unambiguous: candidates.length === 1, nucleotideShare: total ? nuc / total : 0, symbolCount: total };
}
function sameOn(rows: string[]): void {
  expect(detectAlphabet(rows)).toEqual(referenceDetect(rows));
  for (const kind of ['dna', 'rna', 'protein', 'unknown'] as const) for (const allowGap of [false, true]) for (const row of rows) {
    expect(firstInvalidSymbol(kind, row, allowGap)).toEqual(referenceInvalid(kind, row, allowGap));
  }
}

describe.skipIf(!DIR || !existsSync(ORACLE))('alphabet checks on the Biopython test alignments', () => {
  it('detectAlphabet and firstInvalidSymbol equal the code they replace on every alignment this program reads', () => {
    const names = Object.keys((JSON.parse(readFileSync(ORACLE, 'utf8')) as { files: Record<string, unknown> }).files);
    let compared = 0, symbols = 0;
    const kinds = new Set<string>();
    for (const name of names) {
      const p = parseFasta(readFileSync(join(DIR as string, name)));
      if (p.issues.some((i) => i.severity === 'error') || p.records.length === 0) continue;
      const rows = p.records.map((r) => r.seq);
      sameOn(rows);
      kinds.add(detectAlphabet(rows).candidates.join('/'));
      compared++;
      symbols += rows.reduce((a, r) => a + r.length, 0);
    }
    expect(compared).toBeGreaterThanOrEqual(40);
    expect(symbols).toBeGreaterThan(50_000);
    expect(kinds.size).toBeGreaterThanOrEqual(2); // not one alphabet only
  }, 120_000);
});

describe.skipIf(!KAT)('alphabet checks on the real KAT alignment', () => {
  it('equal the code they replace on 53 rows of 4,343 columns (mixed case, gaps)', () => {
    const rows = readFileSync(KAT as string, 'utf8').split('>').slice(1).map((b) => b.split('\n').slice(1).join(''));
    expect(rows).toHaveLength(53);
    sameOn(rows);
    expect(detectAlphabet(rows).candidates).toContain('dna');
  }, 120_000);
});
