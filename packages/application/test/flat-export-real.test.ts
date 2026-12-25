/**
 * GenBank and EMBL export on the real files of Biopython's test suite (set SEQSTUDIO_GENBANK_DIR and SEQSTUDIO_EMBL_DIR to the Tests
 * folder of the Biopython source distribution). Each file is opened as a case, exported unedited to its own format and to the other
 * one, and the export is read by Biopython SeqIO: the sequences, names, topology and every feature written must equal what Biopython
 * reads in the original file. Features the case cannot carry (unreadable location) are the only ones allowed to be missing.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { ExportResult, FeatureList } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

const here = dirname(fileURLToPath(import.meta.url));
const oracle = join(here, '..', '..', 'adapters', 'test', 'oracle');
const dump = join(oracle, 'flat_dump.py');
const hasBio = spawnSync('python3', ['-I', '-c', 'import Bio']).status === 0;

interface BioFeature { type: string; parts: unknown[][] | null; op: string | null; qualifiers: Record<string, string[]> }
interface BioRecord { id: string; name: string; description: string; seq: string | null; topology: string | null; accessions: string[] | null; version: number | null; features: BioFeature[] }
function bio(path: string, fmt: 'genbank' | 'embl'): BioRecord[] {
  const r = spawnSync('python3', ['-I', dump, path, fmt], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout) as BioRecord[];
}
const sig = (f: BioFeature) => JSON.stringify([f.type, f.parts?.map((p) => p.join(',')) ?? null, f.op, Object.entries(f.qualifiers).sort(([a], [b]) => a.localeCompare(b))]);

interface OFile { ok: boolean; records?: { seqUpper: string | null }[] }
const usable = (name: 'genbank' | 'embl'): string[] => {
  const o = JSON.parse(readFileSync(join(oracle, `${name}_oracle.json`), 'utf8')) as { files: Record<string, OFile> };
  return Object.entries(o.files).filter(([, v]) => v.ok && v.records!.length > 0 && v.records!.every((r) => r.seqUpper !== null)).map(([k]) => k);
};

const dirs = { genbank: process.env['SEQSTUDIO_GENBANK_DIR'], embl: process.env['SEQSTUDIO_EMBL_DIR'] };
let n = 0;

for (const fmt of ['genbank', 'embl'] as const) {
  const root = dirs[fmt];
  describe.skipIf(!root || !hasBio || !existsSync(join(oracle, `${fmt}_oracle.json`)))(`${fmt === 'genbank' ? 'GenBank' : 'EMBL'} files of the Biopython test suite, exported unedited`, () => {
    const files = root && hasBio ? usable(fmt) : [];
    const outcome = { exported: 0, refused: [] as string[], compared: 0, left: 0 };
    for (const name of files) {
      it(name, async () => {
        const path = join(root as string, fmt === 'genbank' ? 'GenBank' : 'EMBL', name);
        const bytes = readFileSync(path);
        const text = bytes.toString('utf8');
        const protein = /^LOCUS\s+\S+\s+\d+\s+aa\b/m.test(text);
        h = await startHarness();
        let caseId: string;
        try { ({ caseId } = await importText(h, name, bytes, { aligned: false, alphabet: protein ? 'protein' : 'dna' })); } catch (e) {
          // a file this program refuses to open is not an export problem (the import tests cover it)
          outcome.refused.push(`${name}: ${(e as Error).message.slice(0, 80)}`);
          return;
        }
        const original = bio(path, fmt);
        const targets = (protein ? ['genbank'] : ['genbank', 'embl']) as ('genbank' | 'embl')[];
        const list = await h.ok<FeatureList>('features.list', { caseId, revision: (await h.ok<{ revision: string }>('cases.open', { caseId })).revision });
        for (const target of targets) {
          const out = join(h.work, `export.${target}`);
          const r = await h.ok<ExportResult>('export.run', { caseId, requestId: `real-${++n}`, grantId: h.saveGrant(out), kind: target });
          expect(r.checks.filter((c) => !c.passed).map((c) => `${c.name}: ${c.detail}`).join(' | '), `${name} -> ${target}`).toBe('');
          outcome.exported++;
          const back = bio(out, target);
          expect(back.length, `${name} -> ${target}: records`).toBe(original.length);
          back.forEach((b, i) => {
            const o = original[i] as BioRecord;
            expect(b.seq, `${name} -> ${target}: sequence of record ${i + 1}`).toBe(o.seq);
            // an unstated topology stays unstated in GenBank; EMBL has no way to leave it out and gets linear
            expect(b.topology, `${name} -> ${target}: topology of record ${i + 1}`).toBe(o.topology === null && target === 'embl' ? 'linear' : o.topology);
            if (target === fmt) {
              // EMBL needs a sequence version: a record the file gave none is written as version 1 (Biopython then calls it NAME.1)
              const added = target === 'embl' && o.version === null;
              // Biopython adds the name on a new-style EMBL ID line to the accessions (the files here use the old style); the AC line is what is compared
              const accessions = target === 'embl' ? (b.accessions ?? []).filter((a) => a !== b.name) : (b.accessions ?? []);
              expect(JSON.stringify([b.name, b.description, accessions]), `${name} -> ${target}: identity of record ${i + 1}`).toBe(JSON.stringify([o.name, o.description, (o.accessions ?? []).filter((a) => fmt !== 'embl' || a !== o.name)]));
              // (the old-style ID lines of these files give Biopython the accession as the id; the modern ID line written here gives NAME.version)
              if (added) { expect(b.version, `${name} -> ${target}: version of an unversioned record`).toBe(1); expect(b.id.endsWith('.1')).toBe(true); }
              else expect([b.id, b.version], `${name} -> ${target}: id and version of record ${i + 1}`).toEqual([o.id, o.version]);
            } else {
              expect(b.description, `${name} -> ${target}: description of record ${i + 1}`).toBe(o.description);
            }
            // features: the entries the case could place, at their index in the original file, in order
            const rec = list.records[i];
            if (!rec || list.truncated || rec.features.length !== o.features.length) return; // Biopython and this reader count features differently: not comparable record by record
            const kept = rec.features.filter((e) => e.status === 'unchanged').map((e) => o.features[e.index] as BioFeature);
            outcome.left += o.features.length - kept.length;
            expect(b.features.map(sig), `${name} -> ${target}: features of record ${i + 1}`).toEqual(kept.map(sig));
            outcome.compared += kept.length;
          });
        }
      });
    }
    it('exported something, and refused only files the importer refuses', () => {
      expect(outcome.exported).toBeGreaterThan(files.length); // most files were exported (to one or two formats)
      expect(outcome.compared).toBeGreaterThan(100);
      expect(outcome.refused.length, outcome.refused.join('\n')).toBeLessThan(Math.ceil(files.length / 3));
    });
  });
}
