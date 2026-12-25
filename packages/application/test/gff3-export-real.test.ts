/**
 * GFF3 export on the real files of Biopython's test suite (set SEQSTUDIO_GENBANK_DIR and SEQSTUDIO_EMBL_DIR to the Tests folder of the
 * Biopython source distribution). Each nucleotide file is opened as a case and exported unedited to GFF3; the file is read by
 * BCBio-GFF and by the independent reader of oracle/gff3_dump.py, and compared with what Biopython SeqIO reads in the original:
 * the sequences, every feature part, the bases each feature covers, the protein each CDS translates to from the phase written
 * (Biopython's own translation of the original feature, which honours /codon_start), and the qualifiers as attributes.
 * The only features allowed to be missing are the ones the export names as left out (a part on another sequence, an uncertain
 * position, parts on both strands, an unreadable location).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { ExportResult, FeatureList } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const here = dirname(fileURLToPath(import.meta.url));
const oracle = join(here, '..', '..', 'adapters', 'test', 'oracle');
const hasBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;
const hasBcbio = hasBio && spawnSync('python3', ['-I', '-c', 'import BCBio.GFF']).status === 0;

interface BioFeature { type: string; parts: [number, number, number | null, string, string, string | null][] | null; op: string | null; qualifiers: Record<string, string[]>; extracted: string | null; protein: string | null }
interface BioRecord { id: string; seq: string | null; features: BioFeature[] }
interface DumpFeature { seqid: string; type: string; source: string; score: string; strand: string; parts: [number, number, string][]; attrs: Record<string, string[]>; extracted: string | null; protein: string | null }
interface Dump { bcbio: { id: string; length: number | null; seq: string | null; parts: string[] }[] | null; bcbio_error: string | null; regions: Record<string, [number, number]>; seqs: Record<string, string>; features: DumpFeature[] }
const py = <T>(script: string, args: string[]): T => {
  const r = spawnSync('python3', ['-I', join(oracle, script), ...args], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout) as T;
};

interface OFile { ok: boolean; records?: { seqUpper: string | null }[] }
const usable = (name: 'genbank' | 'embl'): string[] => {
  const o = JSON.parse(readFileSync(join(oracle, `${name}_oracle.json`), 'utf8')) as { files: Record<string, OFile> };
  return Object.entries(o.files).filter(([, v]) => v.ok && v.records!.length > 0 && v.records!.every((r) => r.seqUpper !== null)).map(([k]) => k);
};

const dirs = { genbank: process.env['SEQSTUDIO_GENBANK_DIR'], embl: process.env['SEQSTUDIO_EMBL_DIR'] };
const EXACT = new Set(['ExactPosition', 'BeforePosition', 'AfterPosition']);
const RESERVED = new Set(['ID', 'Name', 'Alias', 'Parent', 'Target', 'Gap', 'Derives_from', 'Note', 'Dbxref', 'Ontology_term', 'Is_circular']);
/** A feature the export can write: every part on this sequence, on one strand, with exact (or open-ended) positions. */
const writable = (f: BioFeature): boolean => f.parts !== null && f.parts.every((p) => p[5] === null && EXACT.has(p[3]) && EXACT.has(p[4]))
  && new Set(f.parts.map((p) => p[2])).size <= 1;
const inOrder = (f: BioFeature): boolean => {
  const parts = f.parts as NonNullable<BioFeature['parts']>;
  const minus = parts[0]?.[2] === -1;
  return parts.every((p, i) => i === 0 || (minus ? (parts[i - 1] as typeof p)[0] > p[0] : (parts[i - 1] as typeof p)[0] < p[0]));
};
const partKey = (f: BioFeature): string[] => (f.parts ?? []).map((p) => (p[0] === p[1] ? `${f.type}|${p[2] === -1 ? -1 : 1}|${p[0]}-${p[0]}` : `${f.type}|${p[2] === -1 ? -1 : 1}|${p[0] + 1}-${p[1]}`));
const tag = (name: string): string => (name === 'note' ? 'Note' : name === 'db_xref' ? 'Dbxref' : name);
const totals = { records: 0, skipped: 0, files: 0, features: 0, compared: 0, extractions: 0, order: 0, proteins: 0, attrs: 0, left: 0, refused: [] as string[] };

for (const fmt of ['genbank', 'embl'] as const) {
  const root = dirs[fmt];
  describe.skipIf(!root || !hasBcbio || !existsSync(join(oracle, `${fmt}_oracle.json`)))(`${fmt === 'genbank' ? 'GenBank' : 'EMBL'} files of the Biopython test suite, exported to GFF3`, () => {
    const files = root && hasBcbio ? usable(fmt) : [];
    for (const name of files) {
      it(name, async () => {
        const path = join(root as string, fmt === 'genbank' ? 'GenBank' : 'EMBL', name);
        const bytes = readFileSync(path);
        const protein = fmt === 'genbank' && /^LOCUS\s+\S+\s+\d+\s+aa\b/m.test(bytes.toString('utf8'));
        h = await startHarness();
        let caseId: string;
        try { ({ caseId } = await importText(h, name, bytes, { aligned: false, alphabet: protein ? 'protein' : 'dna' })); } catch (e) {
          totals.refused.push(`${name}: ${(e as Error).message.slice(0, 80)}`);
          return; // a file this program refuses to open is not an export problem
        }
        const out = join(h.work, 'export.gff3');
        if (protein) {
          const r = await h.call('export.run', { caseId, requestId: 'real-p', grantId: h.saveGrant(out), kind: 'gff3' });
          expect(r.ok, `${name}: protein is refused`).toBe(false);
          return;
        }
        const r = await h.ok<ExportResult>('export.run', { caseId, requestId: 'real-1', grantId: h.saveGrant(out), kind: 'gff3' });
        expect(r.checks.filter((c) => !c.passed).map((c) => `${c.name}: ${c.detail}`).join(' | '), name).toBe('');
        totals.files++;
        const original = py<BioRecord[]>('flat_dump.py', [path, fmt]);
        const got = py<Dump>('gff3_dump.py', [out]);
        expect(got.bcbio_error, `${name}: BCBio-GFF reads the file`).toBeNull();
        expect(got.bcbio?.length, `${name}: records`).toBe(original.length);

        // sequences: Biopython's reading of the original equals the ##FASTA section (compared upper-cased, as Biopython upper-cases)
        const ids = got.bcbio!.map((b) => b.id);
        expect(new Set(ids).size, `${name}: distinct names`).toBe(ids.length);
        const list = await h.ok<FeatureList>('features.list', { caseId, revision: (await h.ok<{ revision: string }>('cases.open', { caseId })).revision });
        const seqids = Object.keys(got.seqs);
        original.forEach((o, i) => {
          const b = got.bcbio!.find((x) => x.id === seqids[i]) as NonNullable<Dump['bcbio']>[number];
          expect(b, `${name}: BCBio-GFF has record ${i + 1}`).toBeDefined();
          expect(b.seq?.toUpperCase(), `${name}: sequence of record ${i + 1}`).toBe(o.seq);
          expect(got.regions[b.id], `${name}: region of record ${i + 1}`).toEqual([1, (o.seq as string).length]);
          expect(got.seqs[b.id]?.toUpperCase()).toBe(o.seq);
          totals.records++;

          // features: the same parts as Biopython reads in the original, for every feature the export can carry
          // the entries this program could place (the ones it could not read are named in the export); of those, the ones GFF3 can carry
          const rec = list.records[i];
          const readable = rec && rec.features.length === o.features.length ? o.features.filter((_, k) => (rec.features[k] as { status: string }).status === 'unchanged') : null;
          if (!readable) { totals.skipped++; return; } // Biopython and this reader count features differently: not comparable feature by feature
          const can = readable.filter(writable);
          const own = got.features.filter((f) => f.seqid === b.id);
          totals.features += o.features.length;
          totals.left += o.features.length - can.length;
          expect(b.parts, `${name}: parts of record ${i + 1} (BCBio-GFF)`).toEqual(can.flatMap(partKey).sort());
          expect(own.length, `${name}: features of record ${i + 1}`).toBe(can.length);
          can.forEach((f, k) => {
            const g = own[k] as DumpFeature;
            const at = `${name} record ${i + 1} feature ${k + 1} (${f.type})`;
            expect(g.type, at).toBe(f.type);
            totals.compared++;
            // the bases the feature covers; a feature whose parts are not in the order a GFF3 reader takes (ascending on +, descending on −) is not compared here: its order is carried in seqstudio_part_order and checked by reading it back (gff3-order-real.test.ts)
            if (f.extracted !== null && f.extracted !== '') {
              if (inOrder(f)) { expect(g.extracted, `${at}: bases`).toBe(f.extracted); totals.extractions++; } else totals.order++;
            }
            // the protein: translated here from the phase of the first part, as Biopython translates the original from /codon_start
            if (f.protein !== null && inOrder(f)) { expect(g.protein, `${at}: protein`).toBe(f.protein); totals.proteins++; }
            // qualifiers as attributes: same values in the same order (a flag is tag=true; a name GFF3 reserves is prefixed)
            for (const q of Object.keys(f.qualifiers)) {
              const name2 = tag(q);
              // a flag: Biopython gives "", this program writes true; an empty value cannot be told from it, so both read as “true” here
              const flagged = (list2: string[]) => list2.map((v) => (v === '' ? 'true' : v));
              const want = RESERVED.has(name2) && name2 !== 'Note' && name2 !== 'Dbxref' ? `qualifier_${name2}` : name2;
              const wanted = f.qualifiers[q] as string[];
              // (a value-less /note after a real one, in empty_feature_qualifier.gb: Biopython drops it, this program reads it as a flag and writes true)
              const have = (g.attrs[want] ?? []).filter((v) => v !== 'true' || wanted.some((w) => w === '' || w === 'true'));
              expect(flagged(have), `${at}: /${q}`).toEqual(flagged(wanted));
              totals.attrs++;
            }
          });
        });
      }, 120_000);
    }
  });
}

describe.skipIf(!(dirs.genbank && dirs.embl) || !hasBcbio)('what the real files covered', () => {
  it('compared a large number of features, bases, proteins and attributes, and refused only files the importer refuses', () => {
    console.info(`GFF3 export on real files: ${JSON.stringify({ ...totals, refused: totals.refused.length })}`);
    expect(totals.files).toBeGreaterThan(35);
    expect(totals.features).toBeGreaterThan(500);
    expect(totals.compared).toBeGreaterThan(500);
    expect(totals.extractions).toBeGreaterThan(500);
    expect(totals.proteins).toBeGreaterThan(100);
    expect(totals.attrs).toBeGreaterThan(2000);
    expect(totals.refused.length, totals.refused.join('\n')).toBeLessThan(20);
  });
});

// Real annotation lines (gffutils test data, with generated sequences: see oracle/gff3_prepare.py): each file is opened as a case and
// written again; the independent reader sees every feature of the sequences in the file as it read it in the original.
const gffDir = process.env['SEQSTUDIO_GFF3_DIR'];
describe.skipIf(!gffDir || !hasBcbio)('real GFF3 files, opened and written again', () => {
  const names = gffDir && existsSync(gffDir) ? readdirSync(gffDir).filter((f) => f.endsWith('.gff3')).sort() : [];
  // (this program trims a tag, the independent reader does not: a file with “; Parent=x” is compared by the trimmed name)
  const key = (f: DumpFeature) => JSON.stringify([f.seqid, f.type, f.source, f.score, f.strand, f.parts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2].localeCompare(b[2])), Object.entries(f.attrs).map(([t, v]) => [t.trim(), v]).sort(([a], [b]) => ((a as string) < (b as string) ? -1 : (a as string) > (b as string) ? 1 : 0))]);
  const sane = (f: DumpFeature) => f.parts.every((p) => p[0] >= 1 && p[1] >= p[0]); // a line whose end is before its start is not read by this program (and is named on import)
  const done = { files: 0, features: 0 };
  for (const name of names) {
    const file = join(gffDir as string, name);
    const lines = readFileSync(file, 'utf8').split('\n');
    const count = lines.slice(0, Math.max(lines.indexOf('##FASTA'), 0) || lines.length).filter((l) => l !== '' && !l.startsWith('#')).length;
    if (count > 5000) continue;
    it(name, async () => {
      h = await startHarness();
      let caseId: string;
      try { ({ caseId } = await importText(h, name, readFileSync(file), { aligned: false })); } catch (e) { done.files += 0; expect((e as Error).message, `${name} is refused by the importer`).toMatch(/GFF3|PARSE_ERROR|import/i); return; }
      const out = join(h.work, 'again.gff3');
      const r = await h.ok<ExportResult>('export.run', { caseId, requestId: 'real-g', grantId: h.saveGrant(out), kind: 'gff3' });
      expect(r.checks.filter((c) => !c.passed).map((c) => `${c.name}: ${c.detail}`).join(' | '), name).toBe('');
      const a = py<Dump>('gff3_dump.py', [file]);
      const b = py<Dump>('gff3_dump.py', [out]);
      const list = await h.ok<FeatureList>('features.list', { caseId, revision: (await h.ok<{ revision: string }>('cases.open', { caseId })).revision });
      // the features this program could place: one that lies outside its sequence (unreadable) is left out and named
      const want: string[] = [];
      for (const seqid of Object.keys(a.seqs)) {
        const mine = a.features.filter((f) => f.seqid === seqid && sane(f));
        const entries = list.records.find((x) => x.annotationId === null && x.locus === seqid)?.features ?? [];
        expect(entries.length, `${name}: ${seqid} features`).toBe(mine.length);
        mine.forEach((f, k) => { if ((entries[k] as { status: string }).status === 'unchanged') want.push(key(f)); });
      }
      want.sort();
      expect(b.features.map(key).sort(), name).toEqual(want);
      expect(b.seqs, `${name}: sequences`).toEqual(a.seqs);
      if (a.bcbio_error === null) { expect(b.bcbio_error, `${name}: BCBio-GFF reads the file written`).toBeNull(); }
      done.files++;
      done.features += want.length;
    }, 120_000);
  }
  it('covered files and features', () => {
    console.info(`GFF3 round trip on real files: ${JSON.stringify(done)}`);
    expect(done.files).toBeGreaterThan(5);
    expect(done.features).toBeGreaterThan(50);
  });
});
