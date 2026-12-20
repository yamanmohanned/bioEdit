import { GAP, type AlphabetKind } from './alphabet.js';
import { DomainError } from './errors.js';
import { runsOf, type ScanStop } from './scan.js';
import { findRecordIndex, type CaseState } from './state.js';

/**
 * Residue groups: sets of residues that share a property, used to highlight a row by that property, count it and walk from
 * one stretch of it to the next. Nothing here changes a sequence; a group is a way of looking at one.
 *
 * A scheme splits the residues of an alphabet into groups that do not overlap. The memberships are conventions, stated in
 * the `note` of each scheme and checked in the tests against Biopython's tables (the nucleotide groups are the sets behind
 * the IUPAC codes R, Y, S, W, M and K; the hydropathy and charge groups are checked against Kyte-Doolittle values and
 * pKa values). A convention is not a measurement: a residue's behaviour depends on its neighbours and on the solvent.
 *
 * An ambiguity code belongs to a group only when every residue it can stand for belongs to it. R (A or G) is a purine;
 * N (any base) is nothing certain; B (D or N) is neither acidic nor an amide. Gaps, stop signs and symbols the scheme does
 * not cover belong to no group and are counted apart.
 */
export interface ResidueGroup {
  readonly id: string;
  readonly label: string;
  /** The residues of the group, upper case. For nucleotides T stands for thymine in DNA and for uracil in RNA. */
  readonly members: string;
}

export interface GroupScheme {
  readonly id: string;
  readonly label: string;
  readonly alphabets: readonly AlphabetKind[];
  readonly groups: readonly ResidueGroup[];
  readonly note: string;
}

const NUCLEOTIDE: readonly AlphabetKind[] = ['dna', 'rna'];

export const GROUP_SCHEMES: readonly GroupScheme[] = [
  {
    id: 'purine-pyrimidine', label: 'Purine or pyrimidine', alphabets: NUCLEOTIDE,
    groups: [{ id: 'purine', label: 'Purine', members: 'AG' }, { id: 'pyrimidine', label: 'Pyrimidine', members: 'CT' }],
    note: 'Purines are A and G (code R); pyrimidines are C and T, or C and U in RNA (code Y).',
  },
  {
    id: 'strong-weak', label: 'Strong or weak pairing', alphabets: NUCLEOTIDE,
    groups: [{ id: 'strong', label: 'Strong (G, C)', members: 'CG' }, { id: 'weak', label: 'Weak (A, T or U)', members: 'AT' }],
    note: 'G and C form three hydrogen bonds with their partner (code S); A with T or U forms two (code W).',
  },
  {
    id: 'amino-keto', label: 'Amino or keto', alphabets: NUCLEOTIDE,
    groups: [{ id: 'amino', label: 'Amino (A, C)', members: 'AC' }, { id: 'keto', label: 'Keto (G, T or U)', members: 'GT' }],
    note: 'A and C carry an amino group (code M); G and T or U carry a keto group (code K).',
  },
  {
    id: 'chemical', label: 'Side-chain chemistry', alphabets: ['protein'],
    groups: [
      { id: 'aliphatic', label: 'Aliphatic', members: 'AGILPV' },
      { id: 'aromatic', label: 'Aromatic', members: 'FWY' },
      { id: 'sulfur', label: 'Sulfur-containing', members: 'CM' },
      { id: 'hydroxyl', label: 'Hydroxyl', members: 'ST' },
      { id: 'basic', label: 'Basic', members: 'HKR' },
      { id: 'acidic', label: 'Acidic', members: 'DE' },
      { id: 'amide', label: 'Amide', members: 'NQ' },
    ],
    note: 'Seven classes of the twenty standard residues by the chemistry of the side chain. Glycine and proline are counted as aliphatic.',
  },
  {
    id: 'hydropathy', label: 'Hydropathy (three classes)', alphabets: ['protein'],
    groups: [
      { id: 'hydrophobic', label: 'Hydrophobic', members: 'ACFILMVW' },
      { id: 'neutral', label: 'Neutral', members: 'GHPSTY' },
      { id: 'hydrophilic', label: 'Hydrophilic', members: 'DEKNQR' },
    ],
    note: 'Follows the Kyte-Doolittle scale: hydrophilic is -3.5 or lower, hydrophobic above zero. Tryptophan (-0.9) is placed with the hydrophobic residues by convention, and histidine (-3.2) is neutral.',
  },
  {
    id: 'charge', label: 'Charge near pH 7', alphabets: ['protein'],
    groups: [
      { id: 'positive', label: 'Positive (K, R)', members: 'KR' },
      { id: 'negative', label: 'Negative (D, E)', members: 'DE' },
      { id: 'histidine', label: 'Histidine (partly charged)', members: 'H' },
      { id: 'uncharged', label: 'Uncharged', members: 'ACFGILMNPQSTVWY' },
    ],
    note: 'Side-chain pKa about 10 or higher (K, R) is positive and about 4.5 or lower (D, E) is negative at pH 7. Histidine (pKa about 6) is only partly charged, so it has its own group. Cysteine and tyrosine (pKa 9 and 10) are uncharged at pH 7. Terminal groups are not considered.',
  },
];

export function schemesFor(alphabet: AlphabetKind): readonly GroupScheme[] {
  return GROUP_SCHEMES.filter((s) => s.alphabets.includes(alphabet));
}

export function findScheme(alphabet: AlphabetKind, schemeId: string): GroupScheme | null {
  return schemesFor(alphabet).find((s) => s.id === schemeId) ?? null;
}

const NUCLEOTIDE_CODES: Readonly<Record<string, string>> = {
  A: 'A', C: 'C', G: 'G', T: 'T', R: 'AG', Y: 'CT', S: 'CG', W: 'AT', K: 'GT', M: 'AC', B: 'CGT', D: 'AGT', H: 'ACT', V: 'ACG', N: 'ACGT',
};
const STANDARD = 'ACDEFGHIKLMNPQRSTVWY';
const PROTEIN_CODES: Readonly<Record<string, string>> = {
  ...Object.fromEntries(STANDARD.split('').map((c) => [c, c])), B: 'DN', Z: 'EQ', J: 'IL', X: STANDARD,
};

/**
 * The residues a symbol can stand for, in the scheme's letters (T for both thymine and uracil), or null when the symbol is not
 * one of the alphabet's residue or ambiguity symbols (a gap, a stop sign, selenocysteine and pyrrolysine among them).
 */
export function possibleResidues(alphabet: AlphabetKind, symbol: string): string | null {
  if (symbol.length !== 1) return null;
  const u = symbol.toUpperCase();
  if (alphabet === 'dna') return NUCLEOTIDE_CODES[u] ?? null;
  if (alphabet === 'rna') return u === 'U' ? 'T' : u === 'T' ? null : NUCLEOTIDE_CODES[u] ?? null;
  if (alphabet === 'protein') return PROTEIN_CODES[u] ?? null;
  return null;
}

/** The group of a symbol (either case), or null when it is in none: gaps, symbols the scheme does not cover, and ambiguity codes that straddle groups. */
export function groupOfSymbol(alphabet: AlphabetKind, scheme: GroupScheme, symbol: string): string | null {
  const possible = possibleResidues(alphabet, symbol);
  if (possible === null) return null;
  for (const g of scheme.groups) if ([...possible].every((r) => g.members.includes(r))) return g.id;
  return null;
}

/** Every symbol of the alphabet (upper case) that falls in each group of the scheme, for a caller that draws without the rules. */
export function symbolsByGroup(alphabet: AlphabetKind, scheme: GroupScheme): Record<string, string> {
  const universe = alphabet === 'protein' ? 'ACDEFGHIKLMNPQRSTVWYBZJX' : alphabet === 'rna' ? 'ACGURYSWKMBDHVN' : 'ACGTRYSWKMBDHVN';
  const out: Record<string, string> = {};
  for (const g of scheme.groups) out[g.id] = [...universe].filter((c) => groupOfSymbol(alphabet, scheme, c) === g.id).join('');
  return out;
}

export interface GroupCounts {
  readonly schemeId: string;
  /** Symbols per group, in the order of the scheme. */
  readonly groups: readonly { readonly id: string; readonly count: number }[];
  /** Residue symbols that are in no group. */
  readonly unclassified: number;
  readonly gaps: number;
  /** Symbols that are not gaps: the groups and the unclassified ones together. */
  readonly residues: number;
}

function lookupOf(alphabet: AlphabetKind, scheme: GroupScheme): { index: Int16Array; groups: number } {
  const index = new Int16Array(128).fill(-1);
  for (let c = 0; c < 128; c++) {
    const g = groupOfSymbol(alphabet, scheme, String.fromCharCode(c));
    if (g !== null) index[c] = scheme.groups.findIndex((x) => x.id === g);
  }
  return { index, groups: scheme.groups.length };
}

/** Counts of the groups over some rows (or the part of a row that is wanted). */
export function countGroups(alphabet: AlphabetKind, scheme: GroupScheme, rows: Iterable<string>): GroupCounts {
  const { index, groups } = lookupOf(alphabet, scheme);
  const counts = new Array<number>(groups).fill(0);
  let unclassified = 0, gaps = 0;
  for (const row of rows) {
    for (let i = 0; i < row.length; i++) {
      const code = row.charCodeAt(i);
      if (code === 45) { gaps++; continue; }
      const g = code < 128 ? (index[code] as number) : -1;
      if (g >= 0) counts[g] = (counts[g] as number) + 1;
      else unclassified++;
    }
  }
  const total = counts.reduce((a, b) => a + b, 0);
  return { schemeId: scheme.id, groups: scheme.groups.map((g, i) => ({ id: g.id, count: counts[i] as number })), unclassified, gaps, residues: total + unclassified };
}

/**
 * The next (or previous) stretch of neighbouring columns, along one row, whose symbols are all in the chosen groups. It is the
 * same walk as for gaps and ambiguity codes: wrapping once round the row, null when the row has no such stretch. Neighbouring
 * symbols of two chosen groups form one stretch.
 */
export function stepGroupRun(state: CaseState, recordId: string, from: number, direction: 1 | -1, schemeId: string, groupIds: readonly string[]): ScanStop | null {
  const scheme = findScheme(state.alphabet, schemeId);
  if (!scheme) throw new DomainError('UNSUPPORTED', 'This group scheme does not exist for this kind of sequence.', { alphabet: state.alphabet, scheme: schemeId });
  for (const id of groupIds) if (!scheme.groups.some((g) => g.id === id)) throw new DomainError('UNSUPPORTED', `The group "${id}" is not part of this scheme.`, { scheme: schemeId });
  if (groupIds.length === 0) throw new DomainError('UNSUPPORTED', 'Choose at least one group.', {});
  const rec = state.records[findRecordIndex(state, recordId)] as { row: string };
  const { index } = lookupOf(state.alphabet, scheme);
  const wanted = new Set(groupIds.map((id) => scheme.groups.findIndex((g) => g.id === id)));
  const runs = runsOf(rec.row, (ch) => {
    const c = ch.charCodeAt(0);
    return ch !== GAP && c < 128 && wanted.has(index[c] as number);
  });
  if (runs.length === 0) return null;
  if (direction === 1) {
    const hit = runs.find((r) => r.start > from);
    return hit ? { ...hit, wrapped: false } : { ...(runs[0] as { start: number; end: number }), wrapped: true };
  }
  for (let i = runs.length - 1; i >= 0; i--) {
    const r = runs[i] as { start: number; end: number };
    if (r.start < from) return { ...r, wrapped: false };
  }
  return { ...(runs[runs.length - 1] as { start: number; end: number }), wrapped: true };
}
