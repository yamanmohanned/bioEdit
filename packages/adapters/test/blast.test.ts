/**
 * Local BLAST+ through the adapter, compared with BLAST+ run directly (tabular output) and with Biopython's NCBIXML reader
 * (`oracle/blast_oracle.py`, 88 queries, blastn with two tasks, blastp, blastx and tblastn, both strands and all frames in use).
 * The tests that run BLAST+ need it on PATH (or in SEQSTUDIO_BLAST_DIR) and are skipped, with that reason, when it is absent; the
 * XML reader tests need nothing.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  blastWorkRoot, buildDatabase, checkHsp, checkParams, databasePrefix, dbArgument, describeDatabase, findBlast, hspCounts, orientedCoords, parseBlastXml, pathProblem,
  runBlast, versionAtLeast,
  type BlastParams, type BlastSubject,
} from '../src/blast';

const here = dirname(fileURLToPath(import.meta.url));
interface OHsp { score: number; bits: number; evalue: number; qstart: number; qend: number; sstart: number; send: number; identities: number; positives: number; gaps: number; length: number; qseq: string; sseq: string; match: string; frame: number[] }
interface OCase {
  program: 'blastn' | 'blastp' | 'blastx' | 'tblastn'; molecule: 'nucleotide' | 'protein'; params: BlastParams;
  queries: { name: string; seq: string }[]; subjects: { name: string; seq: string }[];
  expected: { query: number; hits: { subject: number; hit_def: string; length: number; hsps: OHsp[] }[] }[];
  tabular: { q: number; s: number; pident: number; length: number; mismatch: number; gapopen: number; qstart: number; qend: number; sstart: number; send: number; evalue: number; bits: number }[];
}
const oracle = JSON.parse(readFileSync(join(here, 'oracle', 'blast_oracle.json'), 'utf8')) as { blast: string; biopython: string; cases: OCase[] };
const install = findBlast();
const have = install.dir !== null && install.problems.length === 0;
const d = have ? describe : describe.skip;
const close = (a: number, b: number, rel: number) => Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b), 1e-300);
// A private temporary folder for this file: other test files that run in parallel also create "sstudio-blast-" folders in the shared
// one, which made the leftover count below change under a correct run.
const sharedTmp = tmpdir();
const privateTmp = mkdtempSync(join(sharedTmp, 'sstudio-blasttest-'));
for (const k of ['TMPDIR', 'TEMP', 'TMP']) process.env[k] = privateTmp;
afterAll(() => { for (const k of ['TMPDIR', 'TEMP', 'TMP']) process.env[k] = sharedTmp; rmSync(privateTmp, { recursive: true, force: true }); });
const leftovers = () => readdirSync(tmpdir()).filter((f) => f.startsWith('sstudio-blast-'));

describe('the BLAST+ XML reader', () => {
  const xml = (hsp: string, extra = '') => `<?xml version="1.0"?>\n<!DOCTYPE BlastOutput PUBLIC "-//NCBI//NCBI BlastOutput/EN" "NCBI_BlastOutput.dtd">\n<BlastOutput><BlastOutput_program>blastn</BlastOutput_program><BlastOutput_version>BLASTN 2.12.0+</BlastOutput_version><BlastOutput_db>db</BlastOutput_db><BlastOutput_param><Parameters><Parameters_expect>10</Parameters_expect></Parameters></BlastOutput_param><BlastOutput_iterations><Iteration><Iteration_query-def>q1</Iteration_query-def><Iteration_query-len>10</Iteration_query-len><Iteration_hits><Hit><Hit_num>1</Hit_num><Hit_id>s1</Hit_id><Hit_def>a &amp; b</Hit_def><Hit_accession>s1</Hit_accession><Hit_len>50</Hit_len><Hit_hsps>${hsp}</Hit_hsps></Hit></Iteration_hits></Iteration></BlastOutput_iterations>${extra}</BlastOutput>`;
  const hsp = (o: Record<string, string> = {}) => {
    const f: Record<string, string> = { num: '1', 'bit-score': '18.3', score: '20', evalue: '1e-4', 'query-from': '1', 'query-to': '10', 'hit-from': '5', 'hit-to': '14', 'query-frame': '1', 'hit-frame': '1', identity: '9', positive: '9', gaps: '1', 'align-len': '10', qseq: 'ACGTACGTAC', hseq: 'ACGTA-GTAC', midline: '|||||.|||| ', ...o };
    return `<Hsp>${Object.entries(f).map(([k, v]) => `<Hsp_${k}>${v}</Hsp_${k}>`).join('')}</Hsp>`;
  };
  it('reads hits, alignments and statistics, and decodes the characters XML escapes', () => {
    const o = parseBlastXml(xml(hsp()));
    expect(o.version).toBe('BLASTN 2.12.0+');
    expect(o.iterations[0]?.hits[0]).toMatchObject({ id: 's1', def: 'a & b', length: 50 });
    expect(o.iterations[0]?.hits[0]?.hsps[0]).toMatchObject({ evalue: 1e-4, identity: 9, gaps: 1, alignLen: 10, qseq: 'ACGTACGTAC' });
  });
  it('refuses output it does not recognise, an alignment of a different length than it reports, and attributes', () => {
    expect(() => parseBlastXml('>q1\nACGT')).toThrow(/not BLAST\+ XML/);
    expect(() => parseBlastXml(xml(hsp({ 'align-len': '11' })))).toThrow(/length it reports/);
    expect(() => parseBlastXml(xml(hsp({ evalue: 'abc' })))).toThrow(/no number for Hsp_evalue/);
    expect(() => parseBlastXml(xml(hsp()).replace('<Hit_num>', '<Hit_num x="1">'))).toThrow(/attributes/);
    expect(() => parseBlastXml(xml(hsp()).replace('</Hit_hsps>', ''))).toThrow(/not well formed|ended early/);
  });
  it('checks that an alignment is consistent with itself, and names what is not', () => {
    const base = { num: 1, bitScore: 18.3, score: 20, evalue: 1e-4, queryFrom: 1, queryTo: 10, hitFrom: 5, hitTo: 14, queryFrame: 1, hitFrame: 1, identity: 9, positive: 9, gaps: 1, alignLen: 10, qseq: 'ACGTACGTAC', hseq: 'ACGTA-GTAC', midline: '||||| ||||' };
    // a gap in the subject row: the subject range is one shorter than the alignment, the query range fills the query row
    const ok = { ...base, hitTo: 13 };
    expect(checkHsp('blastn', ok, 50)).toBeNull();
    const bad = (o: Partial<typeof base>, program: Parameters<typeof checkHsp>[0] = 'blastn') => checkHsp(program, { ...ok, ...o }, 50);
    expect(bad({ midline: '|||||' })).toMatch(/alignment length/);
    expect(bad({ queryTo: 11 })).toMatch(/fill the query range/);
    expect(bad({ hitTo: 14 })).toMatch(/fill the subject range/);
    expect(bad({ hitFrom: 45, hitTo: 53 })).toMatch(/beyond the end of the subject/);
    expect(bad({ identity: 11 })).toMatch(/not possible/);
    expect(bad({ evalue: -1 })).toMatch(/not possible/);
    expect(bad({ queryFrom: 0, queryTo: 9 })).toMatch(/before the first residue/);
    expect(bad({ queryFrame: 2 })).toMatch(/query frame/);
    expect(bad({ hitFrame: 0 })).toMatch(/subject frame/);
    expect(bad({ queryFrame: 1, hitFrame: 1 }, 'blastp')).toMatch(/query frame/);
    expect(checkHsp('blastp', { ...ok, queryFrame: 0, hitFrame: 0 }, 50)).toBeNull();
    // translated: three nucleotides of the query to a residue (blastx), or of the subject (tblastn)
    const x = { ...ok, queryFrom: 1, queryTo: 30, queryFrame: 2, hitFrame: 0 };
    expect(checkHsp('blastx', x, 50)).toBeNull();
    expect(checkHsp('blastx', { ...x, queryTo: 10 }, 50)).toMatch(/fill the query range/);
    const t = { ...ok, hitFrom: 1, hitTo: 27, queryFrame: 0, hitFrame: -3 };
    expect(checkHsp('tblastn', t, 50)).toBeNull();
    expect(checkHsp('tblastn', { ...t, hitTo: 13 }, 50)).toMatch(/fill the subject range/);
  });
  it('counts mismatches and gap openings from the aligned text', () => {
    expect(hspCounts({ qseq: 'ACGTACGTAC', hseq: 'ACGTA-GTAC', identity: 9, alignLen: 10 })).toEqual({ mismatches: 0, gapOpens: 1, gapPositions: 1 });
    expect(hspCounts({ qseq: 'AC--GT', hseq: 'ACGGGA', identity: 3, alignLen: 6 })).toEqual({ mismatches: 1, gapOpens: 1, gapPositions: 2 });
  });
  it('orients coordinates as the tabular output does: start after end for the minus strand or frame', () => {
    expect(orientedCoords({ queryFrom: 1, queryTo: 50, hitFrom: 84, hitTo: 50, queryFrame: 1, hitFrame: -1 })).toEqual({ qStart: 1, qEnd: 50, sStart: 84, sEnd: 50 });
    expect(orientedCoords({ queryFrom: 6, queryTo: 140, hitFrom: 106, hitTo: 150, queryFrame: -2, hitFrame: 0 })).toEqual({ qStart: 140, qEnd: 6, sStart: 106, sEnd: 150 });
    expect(orientedCoords({ queryFrom: 3, queryTo: 30, hitFrom: 100, hitTo: 190, queryFrame: 0, hitFrame: -3 })).toEqual({ qStart: 3, qEnd: 30, sStart: 190, sEnd: 100 });
  });
  it('checks the parameters', () => {
    const ok: BlastParams = { program: 'blastn', evalue: 10, maxTargets: 50, filter: true };
    expect(checkParams(ok)).toBeNull();
    expect(checkParams({ ...ok, evalue: 0 })).toMatch(/E-value/);
    expect(checkParams({ ...ok, maxTargets: 0 })).toMatch(/most hits/);
    expect(checkParams({ ...ok, wordSize: 3 })).toMatch(/word size for blastn/);
    expect(checkParams({ ...ok, program: 'blastp', wordSize: 8 })).toMatch(/word size for blastp/);
    expect(checkParams({ ...ok, program: 'blastp', strand: 'plus' })).toMatch(/blastn only/);
    expect(checkParams({ ...ok, geneticCode: 7 })).toMatch(/genetic code/);
  });
  it('compares versions and names a database file\'s prefix', () => {
    expect(versionAtLeast([2, 12, 0], [2, 9, 0])).toBe(true);
    expect(versionAtLeast([2, 8, 1], [2, 9, 0])).toBe(false);
    expect(versionAtLeast([3, 0, 0], [2, 9, 0])).toBe(true);
    expect(databasePrefix('/data/my db/nt.nin')).toBe('/data/my db/nt');
    expect(databasePrefix('/data/prot.pin')).toBe('/data/prot');
    expect(databasePrefix('/data/notes.txt')).toBeNull();
  });
});

describe('which paths BLAST+ is given and where it is run (what was measured on Windows is written into these rules)', () => {
  const arabic = String.fromCodePoint(0x639, 0x64a, 0x646, 0x629);
  it('dbArgument puts a database prefix with a space in double quotes, leaves a plain one alone and refuses a double quote', () => {
    expect(dbArgument('/tmp/x/db')).toBe('/tmp/x/db');
    expect(dbArgument('C:\\Users\\Jane Smith\\AppData\\Roaming\\Sequence Studio\\studio\\blast-databases\\db-1\\db')).toBe('"C:\\Users\\Jane Smith\\AppData\\Roaming\\Sequence Studio\\studio\\blast-databases\\db-1\\db"');
    expect(dbArgument('/tmp/a\tb/db')).toBe('"/tmp/a\tb/db"');
    expect(() => dbArgument('/tmp/a"b/db')).toThrow(/double quote/);
  });

  it('pathProblem refuses letters outside plain ASCII on Windows only, and says what was measured', () => {
    expect(pathProblem(`C:\\Users\\${arabic}\\db`, 'win32')).toMatch(/accented and Arabic letters were both refused/);
    expect(pathProblem('C:\\Users\\Jos\u00e9\\db', 'win32')).not.toBeNull();
    expect(pathProblem('C:\\Users\\Jane Smith\\db', 'win32')).toBeNull();
    expect(pathProblem(`/home/${arabic}/db`, 'linux')).toBeNull();
    expect(pathProblem(`/Users/${arabic}/db`, 'darwin')).toBeNull();
  });

  it('blastWorkRoot uses the temporary folder when its path is plain, and on Windows otherwise says what to change', () => {
    expect(blastWorkRoot('D:\\a\\_temp', 'win32')).toBe('D:\\a\\_temp');
    expect(blastWorkRoot('C:\\Users\\JANESM~1\\AppData\\Local\\Temp', 'win32')).toBe('C:\\Users\\JANESM~1\\AppData\\Local\\Temp');
    expect(() => blastWorkRoot('C:\\Users\\Jane Smith\\AppData\\Local\\Temp', 'win32')).toThrow(/Set the TEMP environment variable to a folder with a plain name/);
    expect(() => blastWorkRoot(`C:\\Users\\${arabic}\\AppData\\Local\\Temp`, 'win32')).toThrow(/has a space or letters outside plain ASCII/);
    expect(blastWorkRoot('/tmp/with space', 'linux')).toBe('/tmp/with space');
    expect(blastWorkRoot(`/tmp/${arabic}`, 'darwin')).toBe(`/tmp/${arabic}`);
  });
});

d('BLAST+ through the adapter, against BLAST+ run directly and Biopython', () => {
  const before = leftovers().length;
  for (const [ci, c] of oracle.cases.entries()) {
    it(`${c.program}${c.params.task ? ` (${c.params.task})` : ''}: ${c.queries.length} queries, ${c.tabular.length} hits, every coordinate, count, score and aligned text`, async () => {
      const subject: BlastSubject = { kind: 'sequences', molecule: c.molecule, seqs: c.subjects };
      const run = await runBlast(install, c.queries, subject, c.params, { batch: 7 });
      const got = run.output.flatMap((o) => o.iterations);
      expect(got).toHaveLength(c.queries.length);
      let hsps = 0;
      got.forEach((it, qi) => {
        const want = c.expected[qi]!;
        expect(it.hits.map((h) => h.id), `query ${qi + 1}: subjects`).toEqual(want.hits.map((h) => `s${h.subject + 1}`));
        it.hits.forEach((h, hi) => {
          const wh = want.hits[hi]!;
          expect(h.def).toBe(c.subjects[wh.subject]!.name);
          expect(h.length).toBe(wh.length);
          expect(h.hsps.length).toBe(wh.hsps.length);
          h.hsps.forEach((s, k) => {
            const w = wh.hsps[k]!;
            hsps++;
            // against Biopython's reading of the same output
            expect(s.qseq).toBe(w.qseq); expect(s.hseq).toBe(w.sseq); expect(s.midline).toBe(w.match);
            expect(s.identity).toBe(w.identities); expect(s.positive).toBe(w.positives); expect(s.gaps).toBe(w.gaps); expect(s.alignLen).toBe(w.length);
            expect(close(s.bitScore, w.bits, 1e-9)).toBe(true); expect(s.score).toBe(w.score); expect(close(s.evalue, w.evalue, 1e-9)).toBe(true);
            // the consistency check used on results that were not produced here must accept every real alignment of every program
            expect(checkHsp(c.program, s, h.length), `query ${qi + 1} hit ${hi + 1} hsp ${k + 1}: consistency`).toBeNull();
            // against BLAST+ run directly with tabular output
            const t = c.tabular.find((x) => x.q === qi && x.s === wh.subject && x.length === s.alignLen && x.evalue > 0 && close(x.evalue, s.evalue, 0.01) && x.qstart === orientedCoords(s).qStart && x.sstart === orientedCoords(s).sStart);
            expect(t, `query ${qi + 1} hit ${hi + 1} hsp ${k + 1}: tabular row`).toBeDefined();
            const o = orientedCoords(s);
            expect([o.qStart, o.qEnd, o.sStart, o.sEnd]).toEqual([t!.qstart, t!.qend, t!.sstart, t!.send]);
            const cnt = hspCounts(s);
            expect(cnt.mismatches).toBe(t!.mismatch); expect(cnt.gapOpens).toBe(t!.gapopen);
            expect(Math.abs((100 * s.identity) / s.alignLen - t!.pident)).toBeLessThan(0.001);
            expect(Math.abs(s.bitScore - t!.bits)).toBeLessThanOrEqual(10 ** (Math.floor(Math.log10(t!.bits)) - 2) * 1.001); // the tabular output keeps 3 significant digits (rounded or cut)
          });
        });
      });
      expect(hsps).toBe(c.tabular.length);
      expect(run.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(run.argv).toContain('-outfmt');
      expect(run.argv.join(' ')).not.toMatch(/sstudio|tmp/i); // the stored command line holds no folder of the machine
    }, 60_000);
    void ci;
  }

  it('gives the same hits for one batch and for one query at a time', async () => {
    const c = oracle.cases[0]!;
    const subject: BlastSubject = { kind: 'sequences', molecule: 'nucleotide', seqs: c.subjects };
    const a = await runBlast(install, c.queries.slice(0, 9), subject, c.params, { batch: 100 });
    const b = await runBlast(install, c.queries.slice(0, 9), subject, c.params, { batch: 1 });
    const flat = (r: typeof a) => r.output.flatMap((o) => o.iterations.map((i) => i.hits.map((h) => [h.id, h.hsps.map((s) => [s.score, s.evalue, s.qseq, s.hseq])])));
    expect(flat(b)).toEqual(flat(a));
  }, 60_000);

  it('reports progress by batch and ends at the total', async () => {
    const c = oracle.cases[0]!;
    const steps: [number, number][] = [];
    await runBlast(install, c.queries.slice(0, 6), { kind: 'sequences', molecule: 'nucleotide', seqs: c.subjects }, c.params, { batch: 2, onProgress: (x, y) => steps.push([x, y]) });
    expect(steps).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]]);
  }, 60_000);

  it('finds no hit, and no error, for a query shorter than the word size, and keeps lower case and ambiguity codes', async () => {
    const c = oracle.cases[0]!;
    const subject: BlastSubject = { kind: 'sequences', molecule: 'nucleotide', seqs: c.subjects };
    const piece = c.subjects[0]!.seq.slice(40, 120);
    const run = await runBlast(install, [{ name: 'short', seq: 'ACGTAC' }, { name: 'lower', seq: piece.toLowerCase() }, { name: 'ambiguous', seq: `${piece.slice(0, 30)}N${piece.slice(31, 50)}R${piece.slice(51)}` }], subject, { ...c.params, task: 'blastn', evalue: 1e-3 });
    const its = run.output.flatMap((o) => o.iterations);
    expect(its[0]?.hits).toHaveLength(0);
    expect(its[1]?.hits[0]?.id).toBe('s1');
    expect(its[1]?.hits[0]?.hsps[0]?.identity).toBe(80);
    expect(its[2]?.hits[0]?.id).toBe('s1');
    expect(its[2]?.hits[0]?.hsps[0]?.identity).toBeGreaterThanOrEqual(76);
  }, 60_000);

  it('searches a database that was built before, reads what it holds, and refuses one that is missing or damaged', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sstudio-blasttest-'));
    try {
      const c = oracle.cases[0]!;
      writeFileSync(join(dir, 'sub.fa'), c.subjects.map((s, i) => `>s${i + 1} ${s.name}\n${s.seq}\n`).join(''));
      const { spawnSync } = await import('node:child_process');
      expect(spawnSync(install.tools.makeblastdb!.path, ['-in', 'sub.fa', '-dbtype', 'nucl', '-out', 'mydb', '-parse_seqids'], { cwd: dir }).status).toBe(0);
      const prefix = join(dir, 'mydb');
      const info = await describeDatabase(install, prefix);
      expect(info).toMatchObject({ molecule: 'nucleotide', sequences: c.subjects.length, letters: c.subjects.reduce((n, s) => n + s.seq.length, 0), integrity: 'size-checked' });
      const run = await runBlast(install, c.queries.slice(0, 5), { kind: 'database', prefix }, c.params);
      const direct = await runBlast(install, c.queries.slice(0, 5), { kind: 'sequences', molecule: 'nucleotide', seqs: c.subjects }, c.params);
      const key = (r: typeof run) => r.output.flatMap((o) => o.iterations.flatMap((i) => i.hits.flatMap((h) => h.hsps.map((s) => [h.id, s.score, s.qseq, s.hseq]))));
      expect(key(run)).toEqual(key(direct));
      await expect(describeDatabase(install, join(dir, 'nothing'))).rejects.toThrow(/could not be opened/);
      // damaged: the sequence file is cut short
      const nsq = readdirSync(dir).find((f) => f.endsWith('.nsq'))!;
      writeFileSync(join(dir, nsq), readFileSync(join(dir, nsq)).subarray(0, 20));
      await expect(describeDatabase(install, prefix)).rejects.toThrow(/damaged/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);

  it('builds and searches a database in a folder whose name has spaces (BLAST+ reads a bare space as the end of one database name), and refuses a double quote', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'sstudio-blasttest-'));
    try {
      const c = oracle.cases[0]!;
      const dir = join(parent, 'Jane  Smith', 'blast dbs');
      mkdirSync(dir, { recursive: true });
      const built = await buildDatabase(install, dir, 'nucleotide', c.subjects, 'spaced');
      expect(built.info).toMatchObject({ molecule: 'nucleotide', sequences: c.subjects.length, integrity: 'size-checked' });
      expect(readdirSync(dir).some((f) => f.endsWith('.nsq'))).toBe(true);
      expect(readdirSync(dir)).not.toContain('subject.fa');
      const prefix = join(dir, 'db');
      expect(await describeDatabase(install, prefix)).toMatchObject({ molecule: 'nucleotide', sequences: c.subjects.length, integrity: 'size-checked' });
      const run = await runBlast(install, c.queries.slice(0, 5), { kind: 'database', prefix }, c.params);
      const direct = await runBlast(install, c.queries.slice(0, 5), { kind: 'sequences', molecule: 'nucleotide', seqs: c.subjects }, c.params);
      const key = (r: typeof run) => r.output.flatMap((o) => o.iterations.flatMap((i) => i.hits.flatMap((h) => h.hsps.map((s) => [h.id, s.score, s.qseq, s.hseq]))));
      expect(key(run).length).toBeGreaterThan(0);
      expect(key(run)).toEqual(key(direct));
      // a double quote cannot be told apart from the quotes that carry the name, so it is refused with the reason
      await expect(describeDatabase(install, join(dir, 'a"b'))).rejects.toThrow(/double quote/);
      await expect(runBlast(install, c.queries.slice(0, 1), { kind: 'database', prefix: join(dir, 'a"b') }, c.params)).rejects.toThrow(/double quote/);
    } finally { rmSync(parent, { recursive: true, force: true }); }
  }, 60_000);

  // Windows only: the temporary folder is where BLAST+ is run. Measured on a Windows runner (scripts/win-blast-path-probe.mjs): a
  // search with a plain database path runs in a folder with a space or Arabic letters, but makeblastdb does not.
  it.skipIf(process.platform !== 'win32')('on Windows: a temporary folder with a space or Arabic letters still allows a search of a database, and building a database says why it cannot', async () => {
    const c = oracle.cases[0]!;
    const plainDb = mkdtempSync(join(sharedTmp, 'sstudio-blastplain-'));
    try {
      await buildDatabase(install, plainDb, 'nucleotide', c.subjects, 'plain');
      for (const name of ['with space', `with ${String.fromCodePoint(0x639, 0x64a, 0x646, 0x629)} letters`]) {
        const odd = join(privateTmp, name);
        mkdirSync(odd, { recursive: true });
        const saved = { TEMP: process.env['TEMP'], TMP: process.env['TMP'] };
        process.env['TEMP'] = odd; process.env['TMP'] = odd;
        try {
          const run = await runBlast(install, c.queries.slice(0, 3), { kind: 'database', prefix: join(plainDb, 'db') }, c.params);
          expect(run.output.flatMap((o) => o.iterations.flatMap((i) => i.hits)).length, name).toBeGreaterThan(0);
          await expect(runBlast(install, c.queries.slice(0, 1), { kind: 'sequences', molecule: 'nucleotide', seqs: c.subjects }, c.params), name).rejects.toThrow(/cannot build a database in a working folder/);
          await expect(buildDatabase(install, plainDb, 'nucleotide', c.subjects, 'again'), name).rejects.toThrow(/Set the TEMP environment variable/);
          expect(readdirSync(odd), `${name}: nothing is left in it`).toEqual([]);
        } finally {
          process.env['TEMP'] = saved.TEMP; process.env['TMP'] = saved.TMP;
        }
      }
    } finally { rmSync(plainDb, { recursive: true, force: true }); }
  }, 120_000);

  it('stops a search on request and leaves no working folder', async () => {
    const big = Array.from({ length: 400 }, (_, i) => ({ name: `big ${i}`, seq: oracle.cases[0]!.subjects[i % 7]!.seq }));
    const queries = Array.from({ length: 300 }, (_, i) => ({ name: `q${i}`, seq: oracle.cases[0]!.subjects[i % 7]!.seq }));
    const ctl = new AbortController();
    const p = runBlast(install, queries, { kind: 'sequences', molecule: 'nucleotide', seqs: big }, { program: 'blastn', evalue: 10, maxTargets: 500, filter: false, task: 'blastn' }, { signal: ctl.signal, batch: 1, onProgress: (done) => { if (done >= 1) ctl.abort(); } });
    await expect(p).rejects.toThrow(/Stopped/);
    expect(leftovers().length).toBe(before);
  }, 60_000);

  it.skipIf(process.platform === 'win32')('answers a stop only after the program has ended, so its working folder can be removed (a running program holds it on Windows)', async () => {
    // a stand-in blastn that ignores the first termination request and ends a second later
    const fake = mkdtempSync(join(tmpdir(), 'sstudio-fake-'));
    try {
      const script = join(fake, 'blastn');
      writeFileSync(script, '#!/bin/sh\ntrap "" TERM\nsleep 1\nexit 0\n', { mode: 0o755 });
      const inst = { ...install, tools: { ...install.tools, blastn: { path: script, version: install.tools.blastn!.version } } };
      const ctl = new AbortController();
      const t0 = Date.now();
      const p = runBlast(inst, [{ name: 'q', seq: 'ACGT'.repeat(20) }], { kind: 'database', prefix: join(fake, 'db') }, { program: 'blastn', evalue: 1, maxTargets: 5, filter: false }, { signal: ctl.signal });
      setTimeout(() => ctl.abort(), 200);
      await expect(p).rejects.toThrow(/Stopped/);
      expect(Date.now() - t0).toBeGreaterThanOrEqual(900);
      expect(leftovers().length).toBe(before);
    } finally { rmSync(fake, { recursive: true, force: true }); }
  }, 30_000);

  it('refuses a damaged subject, a missing program and a wrong parameter with a reason, never a guess', async () => {
    await expect(runBlast(install, [{ name: 'q', seq: 'ACGT'.repeat(20) }], { kind: 'sequences', molecule: 'protein', seqs: [{ name: 's', seq: '' }] }, { program: 'blastp', evalue: 1, maxTargets: 5, filter: false })).rejects.toThrow();
    await expect(runBlast({ ...install, tools: {} }, [{ name: 'q', seq: 'ACGT' }], { kind: 'database', prefix: 'x' }, { program: 'blastn', evalue: 1, maxTargets: 5, filter: false })).rejects.toThrow(/blastn was not found/);
    await expect(runBlast(install, [{ name: 'q', seq: 'ACGT' }], { kind: 'database', prefix: 'x' }, { program: 'blastn', evalue: -1, maxTargets: 5, filter: false })).rejects.toThrow(/E-value/);
    expect(existsSync(install.dir!)).toBe(true);
  });
});
