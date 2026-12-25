/**
 * Real alignment files from BioPerl's test data (`t/data`; not stored here; set SEQSTUDIO_BIOPERL_DIR to that folder): GCG MSF (PileUp)
 * files that GCG software wrote (`cysprot*.msf`), an MSF file that another program wrote (`testaln.msf`), and a Stockholm file that
 * holds three alignments with Pfam markup (`testaln.stockholm`).
 * What is checked: the reader against Biopython's `AlignIO` (names and rows), the checksums of the files against this program's
 * `gcgChecksum` (this is where the writer's checksum was found to be wrong, because it left the gaps out), and the writer against
 * the checksums that GCG wrote for the same sequences.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gcgChecksum, parseFasta, serializeMsf, sniffAlignmentFormat } from '../src/index';
import { serializeStockholm } from '../src/index';

const dir = process.env['SEQSTUDIO_BIOPERL_DIR'];
const have = !!dir && existsSync(join(dir, 'cysprot.msf'));
const hasBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;
const FILES = ['cysprot.msf', 'cysprot1a.msf', 'cysprot1b.msf'];

/** What the file itself says: the checksum of each sequence and of the file, and the sequences as spelled (gaps as ".") */
function declared(text: string): { checks: Map<string, number>; whole: number } {
  const checks = new Map([...text.matchAll(/Name:\s*(\S+)(?:\s+oo)?\s+Len:\s*\d+\s+Check:\s*(\d+)/g)].map((m) => [m[1] as string, Number(m[2])]));
  return { checks, whole: Number(/Check:\s*(\d+)\s*\.\./.exec(text)?.[1]) };
}

describe.skipIf(!have)('GCG PileUp files written by GCG software', () => {
  for (const f of FILES) {
    it(`${f}: the reader sees GCG's names and rows; every Check: value is reproduced, and so is the total of the file`, () => {
      const buf = readFileSync(join(dir as string, f));
      const p = parseFasta(buf);
      expect(p.format).toBe('msf');
      expect(p.issues.filter((i) => i.severity === 'error')).toEqual([]);
      expect(p.issues.some((i) => i.code === 'MSF_CHECKSUM')).toBe(false);
      const d = declared(buf.toString('latin1'));
      expect(p.records.map((r) => r.header)).toEqual([...d.checks.keys()]);
      let total = 0;
      for (const r of p.records) {
        const spelled = r.seq.replace(/-/g, '.');
        expect(gcgChecksum(spelled), r.header).toBe(d.checks.get(r.header));
        total += gcgChecksum(spelled);
      }
      expect(total % 10000).toBe(d.whole);
    });
    it(`${f}: the writer gives the same Check: values for the same sequences as GCG wrote, and the file reads back to the same rows`, () => {
      const buf = readFileSync(join(dir as string, f));
      const p = parseFasta(buf);
      const out = serializeMsf(p.records.map((r) => r.header), p.records.map((r) => r.seq), 'P').toString();
      const a = declared(buf.toString('latin1')), b = declared(out);
      expect([...b.checks.entries()]).toEqual([...a.checks.entries()]);
      expect(b.whole).toBe(a.whole);
      const back = parseFasta(Buffer.from(out));
      expect(back.records.map((r) => [r.header, r.seq])).toEqual(p.records.map((r) => [r.header, r.seq]));
      expect(back.issues.some((i) => i.code === 'MSF_CHECKSUM')).toBe(false);
    });
  }
  it.skipIf(!hasBio)('the three files read to the same names and rows as Biopython AlignIO reads', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'ss-msf-'));
    try {
      const script = join(tmp, 'read.py');
      writeFileSync(script, 'import sys, json\nfrom Bio import AlignIO\na = AlignIO.read(sys.argv[1], "msf")\nprint(json.dumps([[r.id for r in a], [str(r.seq) for r in a]]))\n');
      for (const f of FILES) {
        const r = spawnSync('python3', ['-I', script, join(dir as string, f)], { encoding: 'utf8' });
        expect(r.status, r.stderr).toBe(0);
        const [ids, seqs] = JSON.parse(r.stdout) as [string[], string[]];
        const p = parseFasta(readFileSync(join(dir as string, f)));
        expect(p.records.map((x) => x.header), f).toEqual(ids);
        expect(p.records.map((x) => x.seq), f).toEqual(seqs);
      }
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  });
  it('a header with no "!!" line and no "PileUp" line (testaln.msf) is recognised as MSF, and refused because its header number is not the length', () => {
    const buf = readFileSync(join(dir as string, 'testaln.msf'));
    const lines = buf.toString('latin1').split(/\r\n|\n|\r/);
    expect(sniffAlignmentFormat(lines.slice(0, 30))).toBe('msf');
    const p = parseFasta(buf);
    expect(p.format).toBe('msf');
    const e = p.issues.find((i) => i.severity === 'error');
    expect(e?.message).toBe('“1433_LYCES/9-246” has 242 columns but the header says 16.');
    expect(e?.action).toMatch(/Every sequence and every “Len:” says 242 columns; only the number after “MSF:” differs/);
    expect(p.records).toEqual([]);
  });
  it.skipIf(!hasBio)('Biopython cannot read testaln.msf either (the reference refuses it too)', () => {
    const r = spawnSync('python3', ['-I', '-c', 'import sys\nfrom Bio import AlignIO\nAlignIO.read(sys.argv[1], "msf")', join(dir as string, 'testaln.msf')], { encoding: 'utf8' });
    expect(r.status).not.toBe(0);
  });
});

describe.skipIf(!have)('a Stockholm file with three alignments and Pfam markup', () => {
  const file = () => join(dir as string, 'testaln.stockholm');
  it('lists the three alignments by their #=GF ID and AC, and opens each as its own set of records', () => {
    const buf = readFileSync(file());
    const first = parseFasta(buf);
    expect(first.format).toBe('stockholm');
    expect(first.alignments?.map((a) => [a.index, a.id, a.accession, a.sequences, a.columns, a.problem])).toEqual([
      [1, '14-3-3', 'PF00244', 16, 242, null], [2, '14-3-3', 'PF00245', 16, 242, null], [3, '14-3-3', 'PF00246', 16, 242, null],
    ]);
    for (const k of [1, 2, 3]) {
      const p = parseFasta(buf, undefined, { alignment: k });
      expect(p.issues.filter((i) => i.severity === 'error')).toEqual([]);
      expect(p.alignment).toBe(k);
      expect(p.records.length).toBe(16);
      const mk = p.issues.find((i) => i.code === 'STOCKHOLM_MARKUP')?.message ?? '';
      expect(mk).toMatch(/#=GF \(about the alignment\)/);
    }
  });
  it.skipIf(!hasBio)('every alignment reads to the same names and rows as Biopython AlignIO.parse reads', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'ss-sto-'));
    try {
      const script = join(tmp, 'read.py');
      writeFileSync(script, 'import sys, json\nfrom Bio import AlignIO\nout = [[[r.id for r in a], [str(r.seq) for r in a]] for a in AlignIO.parse(sys.argv[1], "stockholm")]\nprint(json.dumps(out))\n');
      const r = spawnSync('python3', ['-I', script, file()], { encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(0);
      const all = JSON.parse(r.stdout) as [string[], string[]][];
      expect(all.length).toBe(3);
      const buf = readFileSync(file());
      all.forEach(([ids, seqs], i) => {
        const p = parseFasta(buf, undefined, { alignment: i + 1 });
        expect(p.records.map((x) => x.header), `alignment ${i + 1} names`).toEqual(ids);
        expect(p.records.map((x) => x.seq), `alignment ${i + 1} rows`).toEqual(seqs);
      });
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  });
  it('an alignment written by this program from one of them reads back to the same rows (the markup is not carried into a written file)', () => {
    const buf = readFileSync(file());
    const p = parseFasta(buf, undefined, { alignment: 2 });
    const out = parseFasta(serializeStockholm(p.records.map((r) => r.header), p.records.map((r) => r.seq)));
    expect(out.records.map((r) => [r.header, r.seq])).toEqual(p.records.map((r) => [r.header, r.seq]));
    expect(out.issues.some((i) => i.code === 'STOCKHOLM_MARKUP')).toBe(false);
  });
});
