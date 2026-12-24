/**
 * Observational sequence tools for existing records: complement, reverse complement, DNA/RNA conversion, translation and ORF
 * search. Pure functions; they never write to a case. Definitions are stated at each function.
 */

/** IUPAC complement of one nucleotide symbol, case preserved. Gaps map to themselves. Unknown symbols return null. */
const COMPLEMENT: Record<string, string> = {
  A: 'T', T: 'A', U: 'A', G: 'C', C: 'G', R: 'Y', Y: 'R', S: 'S', W: 'W', K: 'M', M: 'K', B: 'V', V: 'B', D: 'H', H: 'D', N: 'N', '-': '-',
};

export function complementSymbol(ch: string, rna = false): string | null {
  const c = COMPLEMENT[ch.toUpperCase()];
  if (c === undefined) return null;
  const out = rna && c === 'T' ? 'U' : c;
  return ch === ch.toLowerCase() && ch !== ch.toUpperCase() ? out.toLowerCase() : out;
}

export interface SeqResult { text: string; unknown: number }

/** Complement of a nucleotide string. Symbols that are not IUPAC nucleotides are kept as written and counted in `unknown`. */
export function complement(text: string, rna = false): SeqResult {
  let unknown = 0;
  let out = '';
  for (const ch of text) {
    const c = complementSymbol(ch, rna);
    if (c === null) { unknown++; out += ch; } else out += c;
  }
  return { text: out, unknown };
}

/**
 * Complement of each of the 128 ASCII symbols, taken from `complementSymbol` itself (-1: not an IUPAC nucleotide, kept as written),
 * so that the fast path below cannot give a different answer from the general one.
 */
const asciiComplement = (rna: boolean): Int16Array => Int16Array.from({ length: 128 }, (_, c) => {
  const x = complementSymbol(String.fromCharCode(c), rna);
  return x === null ? -1 : x.charCodeAt(0);
});
const ASCII_COMPLEMENT = { dna: asciiComplement(false), rna: asciiComplement(true) };

/** Reverse complement of a string of ASCII symbols in one pass over bytes; null when a symbol is not ASCII. */
function reverseComplementAscii(text: string, rna: boolean): SeqResult | null {
  const table = rna ? ASCII_COMPLEMENT.rna : ASCII_COMPLEMENT.dna;
  const n = text.length;
  const out = new Uint8Array(n);
  let unknown = 0;
  for (let k = 0; k < n; k++) {
    const c = text.charCodeAt(k);
    if (c > 127) return null;
    const m = table[c] as number;
    if (m < 0) { unknown++; out[n - 1 - k] = c; } else out[n - 1 - k] = m;
  }
  const parts: string[] = [];
  for (let a = 0; a < n; a += 8192) parts.push(String.fromCharCode(...out.subarray(a, Math.min(n, a + 8192))));
  return { text: parts.join(''), unknown };
}

/**
 * Reverse complement (the opposite strand read 5' to 3'). Text of ASCII symbols, which is every sequence the program reads,
 * takes one pass over bytes (a 100 Mb sequence used to need several GB of memory for this); anything else takes the general path.
 */
export function reverseComplement(text: string, rna = false): SeqResult {
  const fast = reverseComplementAscii(text, rna);
  if (fast !== null) return fast;
  const r = complement(text, rna);
  return { text: [...r.text].reverse().join(''), unknown: r.unknown };
}

/** DNA to RNA: T becomes U, case preserved. Other symbols are untouched. */
export function toRna(text: string): string { return text.replace(/T/g, 'U').replace(/t/g, 'u'); }
/** RNA to DNA: U becomes T, case preserved. */
export function toDna(text: string): string { return text.replace(/U/g, 'T').replace(/u/g, 't'); }

/** NCBI translation tables 1 (standard), 2 (vertebrate mitochondrial), 4 (mold/protozoan mito) and 11 (bacterial; same codon assignments as 1). */
export type GeneticCodeId = 1 | 2 | 4 | 11;
const BASES = 'TCAG';
const STANDARD = 'FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG';

function codeString(id: GeneticCodeId): string {
  const s = STANDARD.split('');
  const set = (codon: string, aa: string) => { s[BASES.indexOf(codon[0] as string) * 16 + BASES.indexOf(codon[1] as string) * 4 + BASES.indexOf(codon[2] as string)] = aa; };
  if (id === 2) { set('AGA', '*'); set('AGG', '*'); set('ATA', 'M'); set('TGA', 'W'); }
  if (id === 4) { set('TGA', 'W'); }
  return s.join('');
}
export const GENETIC_CODES: Record<GeneticCodeId, { name: string; table: string; starts: readonly string[] }> = {
  1: { name: 'Standard', table: codeString(1), starts: ['ATG'] },
  2: { name: 'Vertebrate mitochondrial', table: codeString(2), starts: ['ATG', 'ATT', 'ATC', 'ATA', 'GTG'] },
  4: { name: 'Mold, protozoan and coelenterate mitochondrial', table: codeString(4), starts: ['ATG'] },
  11: { name: 'Bacterial, archaeal and plant plastid', table: codeString(11), starts: ['ATG'] },
};

const IUPAC_SETS: Record<string, string> = { A: 'A', C: 'C', G: 'G', T: 'T', U: 'T', R: 'AG', Y: 'CT', S: 'CG', W: 'AT', K: 'GT', M: 'AC', B: 'CGT', D: 'AGT', H: 'ACT', V: 'ACG', N: 'ACGT' };

/** Bases an IUPAC nucleotide symbol stands for (U counts as T). Null when the symbol is not IUPAC. */
export function iupacBases(ch: string): string | null { return IUPAC_SETS[ch.toUpperCase()] ?? null; }

/**
 * Translate one codon. A codon with ambiguity codes gives an amino acid only if every possible expansion gives the same one;
 * otherwise `X`. A codon with a gap or a non-IUPAC symbol gives `X` too, and is counted by `translate` as unresolved.
 */
export function translateCodon(codon: string, code: GeneticCodeId = 1): string {
  const sets = [...codon.slice(0, 3)].map((c) => iupacBases(c));
  if (sets.length < 3 || sets.some((x) => x === null)) return 'X';
  const table = GENETIC_CODES[code].table;
  let aa: string | null = null;
  for (const a of sets[0] as string) for (const b of sets[1] as string) for (const c of sets[2] as string) {
    const x = table[BASES.indexOf(a) * 16 + BASES.indexOf(b) * 4 + BASES.indexOf(c)] as string;
    if (aa === null) aa = x; else if (aa !== x) return 'X';
  }
  return aa ?? 'X';
}

export interface Translation {
  protein: string;
  /** Codons that could not be resolved to one amino acid (`X`). */
  ambiguousCodons: number;
  /** Bases left over at the end (0, 1 or 2): not translated. */
  incompleteBases: number;
  /** Stop codons (`*`) inside the translation. Stops are kept in the text, never silently trimmed. */
  stops: number;
}

/** Translate from `offset` (0, 1 or 2) on the given strand of `text` (gaps are not allowed: pass the ungapped sequence). */
export function translate(text: string, opts: { code?: GeneticCodeId; frame?: 1 | 2 | 3; strand?: '+' | '-' } = {}): Translation {
  const strand = opts.strand ?? '+';
  const dna = strand === '-' ? reverseComplement(text).text : text;
  const start = (opts.frame ?? 1) - 1;
  let protein = '';
  let ambiguousCodons = 0;
  let stops = 0;
  let i = start;
  for (; i + 3 <= dna.length; i += 3) {
    const aa = translateCodon(dna.slice(i, i + 3), opts.code ?? 1);
    if (aa === 'X') ambiguousCodons++;
    if (aa === '*') stops++;
    protein += aa;
  }
  return { protein, ambiguousCodons, incompleteBases: dna.length - i, stops };
}

export interface Orf {
  strand: '+' | '-';
  frame: 1 | 2 | 3;
  /** Zero-based half-open interval on the ORIGINAL (forward) sequence, including the stop codon when present. */
  start: number;
  end: number;
  /** Amino acids from the start codon (included) to the stop (excluded). */
  length: number;
  hasStop: boolean;
  protein: string;
}

/** Hooks of a long scan: `check` throws to stop it, `progress` reports positions done of the total, `yieldNow` lets other work run. */
export interface OrfHooks { check?: () => void; progress?: (done: number, total: number) => void; yieldNow?: () => Promise<void> }

/** Codon steps between two stops of the scan (for `check`, `progress` and `yieldNow`): a stretch of well under a tenth of a second. */
const ORF_STRIDE = 1 << 17;

type OrfOptions = { code?: GeneticCodeId; minAminoAcids?: number; allowOpenEnd?: boolean; strands?: ('+' | '-')[] };

/**
 * The one scan behind `findOrfs` and `findOrfsJob`. It yields `[done, total]` (bases of frames scanned, of all frames) every
 * `ORF_STRIDE` codon steps and returns the ORFs, so the two callers cannot differ in what they find.
 */
function* scanOrfs(text: string, opts: OrfOptions): Generator<[number, number], Orf[], undefined> {
  const code = opts.code ?? 1;
  const min = opts.minAminoAcids ?? 30;
  const { starts, table } = GENETIC_CODES[code];
  const out: Orf[] = [];
  const n = text.length;
  const strands = opts.strands ?? ['+', '-'];
  const total = strands.length * 3 * n;
  let frames = 0;
  let steps = 0;
  for (const strand of strands) {
    const dna = (strand === '-' ? reverseComplement(text).text : text).toUpperCase().replace(/U/g, 'T');
    for (const frame of [1, 2, 3] as const) {
      let i = frame - 1;
      while (i + 3 <= dna.length) {
        if (starts.includes(dna.slice(i, i + 3))) {
          let j = i;
          let stop = false;
          let protein = '';
          while (j + 3 <= dna.length) {
            const aa = translateCodon(dna.slice(j, j + 3), code);
            if (aa === '*') { stop = true; break; }
            protein += aa;
            j += 3;
            if (++steps >= ORF_STRIDE) { steps = 0; yield [frames * n + j, total]; }
          }
          const endFwd = stop ? j + 3 : j;
          if ((stop || opts.allowOpenEnd) && protein.length >= min) {
            const [s, e] = strand === '+' ? [i, endFwd] : [n - endFwd, n - i];
            out.push({ strand, frame, start: s, end: e, length: protein.length, hasStop: stop, protein });
          }
          i = stop ? j + 3 : dna.length;
        } else i += 3;
        if (++steps >= ORF_STRIDE) { steps = 0; yield [frames * n + Math.min(i, n), total]; }
      }
      frames++;
    }
  }
  void table;
  return out.sort((a, b) => a.start - b.start || b.length - a.length);
}

/**
 * Open reading frames of an existing sequence: from a start codon of the chosen code to the next stop in the same frame, on
 * either strand. A frame is scanned left to right; a start inside an ORF does not begin a nested one. An ORF that reaches the end
 * of the sequence without a stop is reported with `hasStop: false` only when `allowOpenEnd` is set. This describes the sequence;
 * it does not claim the ORF is a gene.
 */
export function findOrfs(text: string, opts: OrfOptions = {}): Orf[] {
  const scan = scanOrfs(text, opts);
  for (let r = scan.next(); ; r = scan.next()) if (r.done) return r.value;
}

/**
 * The same ORFs as `findOrfs` (the same scan), made so that it can be stopped and can report progress: `check` is called before
 * the scan and after every stretch of about 130,000 codon steps, and `progress` and `yieldNow` after every stretch. Nothing is
 * returned when `check` throws.
 */
export async function findOrfsJob(text: string, opts: OrfOptions = {}, hooks: OrfHooks = {}): Promise<Orf[]> {
  hooks.check?.();
  const scan = scanOrfs(text, opts);
  let total = 1;
  for (let r = scan.next(); ; r = scan.next()) {
    if (r.done) { hooks.progress?.(total, total); return r.value; }
    total = r.value[1];
    hooks.check?.();
    hooks.progress?.(r.value[0], total);
    await hooks.yieldNow?.();
  }
}

/** Codon counts of an in-frame coding sequence. Codons with a symbol other than A, C, G, T or U are counted in `skipped`, not in `total`. */
export function codonUsage(text: string, code: GeneticCodeId = 1): { codons: Record<string, number>; total: number; skipped: number } {
  const codons: Record<string, number> = {};
  let total = 0;
  let skipped = 0;
  const u = text.toUpperCase().replace(/U/g, 'T');
  for (let i = 0; i + 3 <= u.length; i += 3) {
    const c = u.slice(i, i + 3);
    if (!/^[ACGT]{3}$/.test(c)) { skipped++; continue; }
    codons[c] = (codons[c] ?? 0) + 1;
    total++;
  }
  void code;
  return { codons, total, skipped };
}

export interface CodonRow {
  codon: string;
  /** One-letter amino acid of the genetic code used, `*` for a stop. */
  aa: string;
  count: number;
  /** Counted codons of this kind per 1,000 counted codons. */
  perThousand: number;
  /** Relative synonymous codon usage: the count divided by the mean count of the codons that code for the same amino acid. Null when none of them occurs. */
  rscu: number | null;
}

export interface CodonTable {
  rows: CodonRow[];
  /** Codons counted (all four bases known). */
  total: number;
  /** Codons left out because they contain an ambiguity code or another symbol. */
  skipped: number;
  /** Bases at the end that do not make a codon. */
  incompleteBases: number;
  /** Share of counted codons whose third base is G or C, in percent. Null when nothing was counted. */
  gc3: number | null;
}

/**
 * Codon usage with the amino acid, frequency and relative synonymous codon usage (RSCU) of every one of the 64 codons, in the
 * order amino acid then codon. The sequence is read in the chosen frame of the forward strand, U is read as T, and nothing is
 * assumed about whether it is a coding sequence: the stop family is a family like any other (a trailing stop is counted).
 */
export function codonTable(text: string, code: GeneticCodeId = 1, frame: 1 | 2 | 3 = 1): CodonTable {
  const body = text.slice(frame - 1);
  const { codons, total, skipped } = codonUsage(body, code);
  const all: string[] = [];
  for (const a of BASES) for (const b of BASES) for (const c of BASES) all.push(a + b + c);
  const aaOf = (codon: string) => GENETIC_CODES[code].table[BASES.indexOf(codon[0] as string) * 16 + BASES.indexOf(codon[1] as string) * 4 + BASES.indexOf(codon[2] as string)] as string;
  const family = new Map<string, string[]>();
  for (const c of all) { const a = aaOf(c); family.set(a, [...(family.get(a) ?? []), c]); }
  const rows: CodonRow[] = all.map((codon) => {
    const aa = aaOf(codon);
    const members = family.get(aa) as string[];
    const familyCount = members.reduce((n, m) => n + (codons[m] ?? 0), 0);
    const count = codons[codon] ?? 0;
    return { codon, aa, count, perThousand: total === 0 ? 0 : (1000 * count) / total, rscu: familyCount === 0 ? null : count / (familyCount / members.length) };
  });
  rows.sort((x, y) => (x.aa === y.aa ? (x.codon < y.codon ? -1 : 1) : x.aa === '*' ? 1 : y.aa === '*' ? -1 : x.aa < y.aa ? -1 : 1));
  const third = Object.entries(codons).reduce((n, [c, k]) => n + (c[2] === 'G' || c[2] === 'C' ? k : 0), 0);
  return { rows, total, skipped, incompleteBases: body.length % 3, gc3: total === 0 ? null : (100 * third) / total };
}
