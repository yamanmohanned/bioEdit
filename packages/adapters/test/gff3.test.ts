/**
 * GFF3 reader. Hand-checked rules from the specification, a comparison with BCBio-GFF (on Biopython 1.89) for the six small cases in
 * oracle/gff3_cases (always run), and the same comparison on real annotation lines from the gffutils test data
 * (set SEQSTUDIO_GFF3_DIR to the folder made by oracle/gff3_prepare.py; oracle/gff3_real_oracle.json holds what BCBio produced).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { looksLikeGff3, parseGff3, percentDecode, type GenbankRecord } from '../src/index';

const here = dirname(fileURLToPath(import.meta.url));
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const T = '\t';
const row = (...c: (string | number)[]) => c.join(T);
const doc = (lines: string[], seqs: [string, string][] = []) => [...lines, ...(seqs.length ? ['##FASTA', ...seqs.flatMap(([n, s]) => [`>${n}`, s])] : [])].join('\n') + '\n';
const ACGT = 'ACGTACGTAC';

describe('GFF3 recognition and refusals', () => {
  it('is recognised by its version line only', () => {
    expect(looksLikeGff3('##gff-version 3\n')).toBe(true);
    expect(looksLikeGff3('>seq\nACGT\n')).toBe(false);
  });
  it('refuses version 2 and a missing version line, naming the reason', () => {
    expect(parseGff3('##gff-version 2\n').issues[0]).toMatchObject({ severity: 'error', code: 'GFF3_VERSION' });
    expect(parseGff3(row('s', '.', 'gene', 1, 2, '.', '+', '.', 'ID=a') + '\n').issues[0]).toMatchObject({ severity: 'error', code: 'GFF3_FORMAT' });
  });
  it('refuses annotation without a sequence, says so, and attaches nothing', () => {
    const g = parseGff3(doc(['##gff-version 3', row('s', '.', 'gene', 1, 5, '.', '+', '.', 'ID=a')]));
    expect(g.records).toEqual([]);
    expect(g.issues[0]).toMatchObject({ severity: 'error', code: 'GFF3_NO_SEQUENCE' });
    expect(g.issues[0]?.message).toMatch(/1 annotation line and no sequence/);
  });
  it('refuses a sequence line with a digit, an empty name and a repeated name', () => {
    expect(parseGff3(doc(['##gff-version 3'], [['s', 'AC1T']])).issues.some((i) => i.code === 'GFF3_SEQUENCE' && /not a letter/.test(i.message))).toBe(true);
    expect(parseGff3(doc(['##gff-version 3'], [['s', 'ACGT'], ['s', 'ACGT']])).issues.some((i) => /more than one sequence/.test(i.message))).toBe(true);
    expect(parseGff3('##gff-version 3\n##FASTA\n>\nACGT\n').issues.some((i) => i.code === 'GFF3_SEQUENCE' && /empty name/.test(i.message))).toBe(true);
  });
});

describe('GFF3 rules', () => {
  const rec = (text: string): { r: GenbankRecord; issues: ReturnType<typeof parseGff3>['issues'] } => { const g = parseGff3(text); return { r: g.records[0] as GenbankRecord, issues: g.issues }; };

  it('reads one-based inclusive coordinates, strands and the sequence exactly as written', () => {
    const { r } = rec(doc(['##gff-version 3', row('s', 'src', 'gene', 2, 4, '.', '+', '.', 'ID=a'), row('s', 'src', 'gene', 5, 5, '.', '-', '.', 'ID=b'), row('s', 'src', 'gene', 6, 8, '.', '.', '.', 'ID=c')], [['s desc here', 'acgtACGTac']]));
    expect(r.id).toBe('s'); expect(r.description).toBe('desc here'); expect(r.seq).toBe('acgtACGTac');
    expect(r.features.map((f) => f.location)).toEqual(['2..4', 'complement(5)', '6..8']);
    expect(r.features.map((f) => f.parsed.ok)).toEqual([true, true, true]);
  });

  it('makes lines that share an ID one discontinuous feature, parts in ascending order, with the phase of each part', () => {
    const { r, issues } = rec(doc(['##gff-version 3',
      row('s', '.', 'CDS', 8, 10, '.', '-', '1', 'ID=c;Name=x'), row('s', '.', 'CDS', 1, 3, '.', '-', '0', 'ID=c;Name=x'), row('s', '.', 'CDS', 5, 6, '.', '-', '2', 'ID=c;Name=x')], [['s', ACGT]]));
    expect(r.features).toHaveLength(1);
    expect(r.features[0]?.location).toBe('complement(join(1..3,5..6,8..10))');
    expect(r.features[0]?.qualifiers.find((q) => q.name === 'phase')?.value).toBe('1,0,2'); // file order of the lines
    expect(issues.filter((i) => i.severity !== 'info')).toEqual([]);
  });

  it('reads the order of the parts from seqstudio_part_order: the location lists them from the 5′ end, and the attribute itself is not kept as a qualifier', () => {
    // + strand across the origin: the line at 1..2 is the second part, the one at 8..10 the first
    const plus = rec(doc(['##gff-version 3', row('s', '.', 'CDS', 1, 2, '.', '+', '2', 'ID=c;Name=x;seqstudio_part_order=2,1'), row('s', '.', 'CDS', 8, 10, '.', '+', '0', 'ID=c;Name=x;seqstudio_part_order=2,1')], [['s', ACGT]]));
    expect(plus.r.features[0]?.location).toBe('join(8..10,1..2)');
    expect(plus.r.features[0]?.parsed).toMatchObject({ ok: true, strand: 1, parts: [{ start: 8, end: 10 }, { start: 1, end: 2 }] });
    expect(plus.r.features[0]?.qualifiers.map((q) => q.name)).toEqual(['phase', 'ID', 'Name']);
    expect(plus.r.features[0]?.gff?.attrs.map((q) => q.name)).toEqual(['ID', 'Name']);
    expect(plus.r.features[0]?.gff?.phases).toEqual(['2', '0']); // still one per line in ascending order of position
    expect(plus.issues.filter((i) => i.severity !== 'info')).toEqual([]);
    // − strand: the text of complement(join(...)) lists the parts the other way round from the 5′ end; reading order 1,2 is ascending, which is not what − gives without the attribute
    const minus = rec(doc(['##gff-version 3', row('s', '.', 'CDS', 1, 3, '.', '-', '0', 'ID=c;seqstudio_part_order=1,2'), row('s', '.', 'CDS', 7, 9, '.', '-', '0', 'ID=c;seqstudio_part_order=1,2')], [['s', ACGT]]));
    expect(minus.r.features[0]?.location).toBe('complement(join(7..9,1..3))');
    expect(minus.r.features[0]?.parsed).toMatchObject({ ok: true, strand: -1, parts: [{ start: 1, end: 3 }, { start: 7, end: 9 }] });
    // and without the attribute the same lines read as before
    const plain = rec(doc(['##gff-version 3', row('s', '.', 'CDS', 1, 3, '.', '-', '0', 'ID=c'), row('s', '.', 'CDS', 7, 9, '.', '-', '0', 'ID=c')], [['s', ACGT]]));
    expect(plain.r.features[0]?.location).toBe('complement(join(1..3,7..9))');
    expect(plain.r.features[0]?.parsed).toMatchObject({ ok: true, parts: [{ start: 7, end: 9 }, { start: 1, end: 3 }] });
  });

  it('does not use an order that is not each of 1 to n once, says so, and keeps the attribute as the file wrote it', () => {
    for (const bad of ['1,1', '1,3', '0,1', '1', '1,2,3', 'a,b', '']) {
      const lines = ['##gff-version 3', row('s', '.', 'CDS', 1, 2, '.', '+', '.', `ID=c;seqstudio_part_order=${bad}`), row('s', '.', 'CDS', 8, 10, '.', '+', '.', 'ID=c')];
      const { r, issues } = rec(doc(lines, [['s', ACGT]]));
      expect(r.features[0]?.location, bad).toBe('join(1..2,8..10)');
      expect(r.features[0]?.qualifiers.some((q) => q.name === 'seqstudio_part_order'), bad).toBe(true);
      expect(issues.filter((i) => i.code === 'GFF3_PART_ORDER').map((i) => [i.severity, i.line]), bad).toEqual([['warning', 2]]);
    }
  });

  it('keeps a repeated ID of another type or strand as a separate feature and says so', () => {
    const { r, issues } = rec(doc(['##gff-version 3', row('s', '.', 'gene', 1, 3, '.', '+', '.', 'ID=x'), row('s', '.', 'mRNA', 4, 6, '.', '+', '.', 'ID=x'), row('s', '.', 'gene', 7, 9, '.', '-', '.', 'ID=x')], [['s', ACGT]]));
    expect(r.features.map((f) => f.location)).toEqual(['1..3', '4..6', 'complement(7..9)']);
    expect(issues.filter((i) => i.code === 'GFF3_DUPLICATE_ID')).toHaveLength(2);
  });

  it('decodes escapes, splits comma lists into repeated qualifiers, and decodes the sequence name', () => {
    const { r } = rec(doc(['##gff-version 3', row('se%2Fq', 'a', 'gene', 1, 5, '12.5', '+', '.', 'ID=g%3B1;Name=a%3Db;Alias=x,y;Note=has%2Ccomma%0Ainner%25%E2%82%AC')], [['se/q', ACGT]]));
    const q = r.features[0]?.qualifiers ?? [];
    expect(q.filter((x) => x.name === 'Alias').map((x) => x.value)).toEqual(['x', 'y']);
    expect(q.find((x) => x.name === 'ID')?.value).toBe('g;1');
    expect(q.find((x) => x.name === 'Name')?.value).toBe('a=b');
    expect(q.find((x) => x.name === 'Note')?.value).toBe('has,comma\ninner%€');
    expect(q.find((x) => x.name === 'score')?.value).toBe('12.5');
    expect(r.features[0]?.location).toBe('1..5');
  });
  it('percentDecode leaves a malformed escape as written', () => {
    expect(percentDecode('a%3Bb')).toBe('a;b');
    expect(percentDecode('a%ZZb')).toBe('a%ZZb');
    expect(percentDecode('%E2%82')).toBe('%E2%82');
  });

  it('marks a feature past the end of its sequence unreadable with a warning, and keeps the rest', () => {
    const { r, issues } = rec(doc(['##gff-version 3', row('s', '.', 'gene', 1, 5, '.', '+', '.', 'ID=a'), row('s', '.', 'gene', 8, 14, '.', '+', '.', 'ID=b')], [['s', ACGT]]));
    expect(r.features.map((f) => f.parsed.ok)).toEqual([true, false]);
    expect(issues.find((i) => i.code === 'GFF3_LOCATION')).toMatchObject({ severity: 'warning', line: 3 });
  });

  it('skips malformed lines with a warning each, and lists no more than five of a kind', () => {
    const bad = Array.from({ length: 8 }, () => 'only\ttwo');
    const g = parseGff3(doc(['##gff-version 3', row('s', '.', 'gene', 1, 5, '.', '+', '.', 'ID=a'), ...bad, row('s', '.', 'gene', 5, 2, '.', '+', '.', 'ID=b'), row('s', '.', 'gene', 'x', 9, '.', '+', '.', 'ID=c'), row('s', '.', 'gene', 2, 9, '.', '*', '.', 'ID=d')], [['s', ACGT]]));
    expect(g.records[0]?.features).toHaveLength(1);
    expect(g.issues.filter((i) => i.code === 'GFF3_COLUMNS')).toHaveLength(6); // five listed, one closing count
    expect(g.issues.at(-1)?.message ?? g.issues.find((i) => /more notices/.test(i.message))?.message).toMatch(/3 more notices of this kind \(8 in all\)/);
    expect(g.issues.some((i) => i.code === 'GFF3_COORDINATE' && /5\.\.2/.test(i.message))).toBe(true);
    expect(g.issues.some((i) => i.code === 'GFF3_STRAND')).toBe(true);
  });

  it('names annotation for a sequence that is not in the file, and a region that disagrees with the sequence', () => {
    const g = parseGff3(doc(['##gff-version 3', '##sequence-region s 1 99', row('zz', '.', 'gene', 1, 5, '.', '+', '.', 'ID=a'), row('zz', '.', 'gene', 2, 5, '.', '+', '.', 'ID=b')], [['s', ACGT]]));
    expect(g.issues.find((i) => i.code === 'GFF3_NO_SEQUENCE_FOR')?.message).toMatch(/2 annotation lines name the sequence “zz”/);
    expect(g.issues.find((i) => i.code === 'GFF3_REGION')?.message).toMatch(/1\.\.99.*10 symbols/);
    expect(g.records[0]?.features).toEqual([]);
  });

  it('Is_circular marks the sequence circular; ? and . carry no strand; ? is kept as a qualifier', () => {
    const { r } = rec(doc(['##gff-version 3', row('s', '.', 'region', 1, 10, '.', '.', '.', 'ID=r;Is_circular=true'), row('s', '.', 'gene', 1, 3, '.', '?', '.', 'ID=q')], [['s', ACGT]]));
    expect(r.topology).toBe('circular');
    expect(r.features[1]?.location).toBe('1..3');
    expect(r.features[1]?.qualifiers.find((q) => q.name === 'strand')?.value).toBe('unknown (?)');
  });

  it('reads CRLF files, and a ##FASTA section with wrapped lines and spaces', () => {
    const text = ['##gff-version 3', row('s', '.', 'gene', 1, 6, '.', '+', '.', 'ID=a'), '##FASTA', '>s', 'ACGT AC', 'GTAC', ''].join('\r\n');
    const { r } = rec(text);
    expect(r.seq).toBe('ACGTACGTAC');
    expect(r.features[0]?.parsed.ok).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------------------ against BCBio-GFF

interface ORecord { id: string; length: number | null; seq: string | null; featureCount: number; featureDigest: string; features: string[] | null }
interface OEntry { sha256: string; ok: boolean; why?: string; records?: ORecord[] }

/** One line per part, 'type|strand|start-end', from the location text the reader built (so unreadable ones are included). */
function lines(r: GenbankRecord): { all: string[]; unreadable: string[] } {
  const all: string[] = [];
  const unreadable: string[] = [];
  for (const f of r.features) {
    const strand = f.location.startsWith('complement') ? -1 : 1;
    for (const m of f.location.matchAll(/(\d+)(?:\.\.(\d+))?/g)) {
      const l = `${f.key}|${strand}|${m[1]}-${m[2] ?? m[1]}`;
      all.push(l);
      if (!f.parsed.ok) unreadable.push(l);
    }
  }
  return { all: all.sort(), unreadable };
}

function compare(name: string, dirPath: string, exp: OEntry): void {
  const raw = readFileSync(join(dirPath, name));
  expect(createHash('sha256').update(raw).digest('hex'), 'the file is the one the oracle read').toBe(exp.sha256);
  const got = parseGff3(raw.toString('utf8'));
  if (!exp.ok) return; // refused by BCBio; not compared
  expect(got.issues.filter((i) => i.severity === 'error'), JSON.stringify(got.issues.slice(0, 3))).toEqual([]);
  // BCBio lists a record for a sequence name that has features but no sequence; the reader does not.
  const expRecs = (exp.records as ORecord[]).filter((o) => o.seq !== null);
  // BCBio does not keep the file's sequence order, so records are matched by name.
  expect(got.records.map((r) => r.id).sort()).toEqual(expRecs.map((o) => o.id).sort());
  got.records.forEach((r) => {
    const o = expRecs.find((x) => x.id === r.id) as ORecord;
    expect(r.seq.length, 'length').toBe(o.length);
    expect(sha(r.seq), 'sequence').toBe(o.seq);
    const { all, unreadable } = lines(r);
    // Parts BCBio lists that the reader marks unreadable lie beyond the end of the sequence.
    for (const u of unreadable) expect(Number(/-(\d+)$/.exec(u)?.[1]), `${u} is unreadable only if it ends past the sequence`).toBeGreaterThan(r.seq.length);
    expect(all.length, 'feature parts').toBe(o.featureCount);
    if (o.features) expect(all).toEqual(o.features);
    else expect(sha(all.join('\n')), 'feature digest').toBe(o.featureDigest);
  });
}

describe('GFF3 reader against the BCBio-GFF oracle on the committed cases', () => {
  const oracle = JSON.parse(readFileSync(join(here, 'oracle', 'gff3_cases_oracle.json'), 'utf8')) as { files: Record<string, OEntry> };
  for (const [name, exp] of Object.entries(oracle.files)) it(name, () => compare(name, join(here, 'oracle', 'gff3_cases'), exp));
});

const realDir = process.env['SEQSTUDIO_GFF3_DIR'];
const realOracle = join(here, 'oracle', 'gff3_real_oracle.json');
describe.skipIf(!realDir || !existsSync(realOracle))('GFF3 reader on real annotation lines against the BCBio-GFF oracle', () => {
  const oracle = JSON.parse(readFileSync(realOracle, 'utf8')) as { files: Record<string, OEntry> };
  for (const [name, exp] of Object.entries(oracle.files)) it(name, () => compare(name, realDir as string, exp), 120_000);
});
