import { Inject, Injectable } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { sha256, writeAtomic, type WriteOps } from '@seqstudio/adapters';
import { composition, identityMatrix, type CaseState } from '@seqstudio/domain';
import type { AnalysisRunView, ExportCheck, ExportResult, Request } from '@seqstudio/contracts';
import { CaseManager, contentDigest, type OpenCase } from './case-manager.service.js';
import { AppFailure } from './errors.js';
import { WRITE_OPS } from './export.service.js';
import { GrantService } from './grants.service.js';
import { RunLog } from './run-log.service.js';
import { aliasOf, csvCellText, parseCsv, renderCsv, renderHtml, type Cell, type ReportData, type ReportTable } from './report.js';
import { BUILD, CLOCK, IDS, type BuildInfo, type Clock, type IdSource } from './tokens.js';

type ReportReq = Request<'report.write'>;
const IDENTITY_LIMIT = 100;
const round = (v: number, digits: number): number => Math.round(v * 10 ** digits) / 10 ** digits;
const alphabetText = (a: CaseState['alphabet']): string => (a === 'dna' ? 'DNA' : a === 'rna' ? 'RNA' : a === 'protein' ? 'protein' : 'any letters');

/**
 * Reports of a case as HTML or CSV (Milestone 3, G3). A report is built from the head of the case and the runs kept with it, in memory,
 * and checked before the destination is touched: it is built twice and the bytes must be the same, and unless names or sequence text were
 * asked for no cell may hold a record name, a row or a file path. It is written like every export (never over an existing file, in one
 * step, then read back) and is logged with the revision it was made from. Nothing in it is read from the clock unless the time of writing
 * was asked for.
 */
@Injectable()
export class ReportService {
  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(GrantService) private readonly grants: GrantService,
    @Inject(RunLog) private readonly log: RunLog,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(IDS) private readonly ids: IdSource,
    @Inject(BUILD) private readonly build: BuildInfo,
    @Inject(WRITE_OPS) private readonly ops: WriteOps | null,
  ) {}

  /** What the report says, without the file. Exposed so that the tests and the checks read the same data the file was made from. */
  data(oc: OpenCase, req: Pick<ReportReq, 'includeNames' | 'includeSequences' | 'includeTime'>, time: string | null): ReportData {
    const names = req.includeNames ?? false;
    const sequences = req.includeSequences ?? false;
    const head = oc.history.head;
    const state = this.cases.stateOf(oc, head);
    const n = state.records.length;
    const alias = (i: number) => aliasOf(i, n);
    const src = oc.store.source();
    const nucleotide = state.alphabet === 'dna' || state.alphabet === 'rna';

    // ---- the records, one row each
    const comps = state.records.map((r) => composition(r.row));
    const recCols = ['Record', ...(names ? ['Name'] : []), 'Residues', 'Gaps', ...(nucleotide ? ['A', 'C', 'G', 'T/U', 'GC %', 'Ambiguous %'] : [])];
    const recRows: Cell[][] = state.records.map((r, i) => {
      const c = comps[i] as ReturnType<typeof composition>;
      const ac = (k: string) => c.counts[k] ?? 0;
      return [
        alias(i), ...(names ? [r.header] : []), c.length, c.gaps,
        ...(nucleotide ? [ac('A'), ac('C'), ac('G'), ac('T') + ac('U'), c.gcPercent === null ? null : round(c.gcPercent, 2), c.ambiguousPercent === null ? null : round(c.ambiguousPercent, 2)] : []),
        ...(sequences ? [r.row] : []),
      ];
    });
    if (sequences) recCols.push('Sequence');
    const tables: ReportTable[] = [{
      id: 'records', title: 'Records', columns: recCols, rows: recRows,
      note: 'Residues are the symbols that are not gaps; gaps are the gap symbols in the row. Counts are of symbols as written, case folded. GC % and Ambiguous % are shares of the residues as defined in the methods.',
    }];

    // ---- identity of an aligned case
    const identityNote: string[] = [];
    if (state.aligned && n >= 2 && n <= IDENTITY_LIMIT) {
      const m = identityMatrix(state.records.map((r) => r.row), { denominator: 'compared' });
      tables.push({
        id: 'identity', title: 'Percent identity', columns: ['Record', ...state.records.map((_, i) => alias(i))],
        rows: m.map((row, i) => [alias(i), ...row.map((v) => (v === null ? null : round(v, 2)))]),
        note: 'Percent identity of two rows = identical columns / columns where both rows have a residue. An empty cell means that no column has a residue in both rows.',
      });
    } else if (state.aligned && n > IDENTITY_LIMIT) {
      identityNote.push(`The identity table is left out because the case has more than ${IDENTITY_LIMIT} records (${n.toLocaleString('en-US')}).`);
    }

    // ---- the runs kept with the case
    const runs = this.log.list(oc.caseId).reverse();
    const aliasById = new Map(state.records.map((r, i) => [r.id, alias(i)] as const));
    if (runs.length > 0) tables.push(this.runsTable(runs, aliasById, names));

    const facts: [string, string][] = [
      ...(names ? ([['Case', oc.store.meta().alias]] as [string, string][]) : []),
      ['Records', n.toLocaleString('en-US')],
      ['Alphabet', alphabetText(state.alphabet)],
      ['Layout', state.aligned ? `aligned, ${state.width.toLocaleString('en-US')} columns` : 'not aligned'],
      ['Revision', String(oc.store.numberOf(head))],
      ['Content (SHA-256)', contentDigest(state)],
      ['Source format', src.format],
      ['Source file (SHA-256)', src.digest],
      ...(names ? ([['Source file name', src.fileName]] as [string, string][]) : []),
      ['Written by', `Sequence Studio ${this.build.version}`],
    ];
    const methods = [
      'Residues, Gaps, A, C, G, T/U, GC % and Ambiguous % are computed from the rows of the case by the function composition (packages/domain, analysis/stats): symbols as written with case folded, gaps excluded. GC % = (G + C) / (A + C + G + T or U); Ambiguous % is the share of IUPAC codes other than A, C, G, T and U among the residues. The nucleotide columns are shown for DNA and RNA cases only.',
      ...(tables.some((t) => t.id === 'identity') ? ['The identity table is computed from the aligned rows by the function identityMatrix (packages/domain, analysis/stats) with the denominator "columns where both rows have a residue", case folded, rounded to two decimals.'] : []),
      ...(runs.length > 0 ? ['The runs table lists the analyses that were run on this case and kept with it. The run time, the program and its version, the digests and the settings are the values stored when the run was made; State says whether the records a run read are, at the revision above, as they were then (Stale: they are not, and the column says which). The results of the runs are not copied into this report.'] : []),
      'SHA-256 digests are of the exact text: the content digest is of the aliases-free case content (identifiers, names and rows in order) and the source digest is of the file the case was made from.',
    ];
    const notes = [
      'This report does not say whether the sequences are correct, only what they contain and what was done with them here.',
      ...identityNote,
      ...(names ? [] : ['Record names, sequence text and file locations are not in this report. The digests above identify the content without giving it.']),
      ...(runs.some((r) => r.state === 'stale') ? ['At least one saved run is stale: the case was edited after it ran. Its numbers describe the rows as they were then.'] : []),
      ...(runs.some((r) => !r.resultKept) ? ['At least one saved run has no kept result (it was larger than the limit); its digest is of the result that was shown.'] : []),
    ];
    return {
      title: 'Sequence Studio report', facts,
      options: { names, sequences, generatedAt: time },
      tables, sequences: sequences ? state.records.map((r, i) => ({ record: alias(i), text: r.row })) : null, methods, notes,
    };
  }

  private runsTable(runs: AnalysisRunView[], aliasById: Map<string, string>, names: boolean): ReportTable {
    const list = (ids: string[]) => ids.map((i) => aliasById.get(i)).filter((x): x is string => x !== undefined).join(' ');
    const why = (r: AnalysisRunView): string => {
      if (r.state === 'current') return '';
      const parts: string[] = [];
      if (r.changedRecords.length > 0) parts.push(`changed: ${list(r.changedRecords)}`);
      if (r.removedRecords.length > 0) parts.push(`removed: ${r.removedRecords.length}`);
      if (r.addedRecords.length > 0) parts.push(`added: ${r.addedRecords.length}`);
      if (r.reordered) parts.push('another order');
      return parts.join('; ');
    };
    return {
      id: 'runs', title: 'Saved runs', note: 'Oldest first. Run time is UTC, as stored.',
      columns: ['Run', 'Task', 'Run at (UTC)', 'Program', 'Settings', 'State', 'Changed since', 'Rows read (SHA-256)', 'Result (SHA-256)', 'Warnings'],
      rows: runs.map((r, i): Cell[] => [
        `run-${i + 1}`, r.task, r.createdAt.slice(0, 19).replace('T', ' '), `${r.engine} ${r.engineVersion}`,
        Object.entries(r.parameters).map(([k, v]) => `${k}=${String(v)}`).join('; '), r.state === 'stale' ? 'Stale' : 'Current', why(r), r.inputDigest, r.resultDigest,
        names ? r.warnings.join(' | ') : r.warnings.length,
      ]),
    };
  }

  private render(data: ReportData, format: ReportReq['format']): { bytes: Buffer; table: ReportTable | null } {
    if (format === 'html') return { bytes: renderHtml(data), table: null };
    const id = format === 'records-csv' ? 'records' : format === 'identity-csv' ? 'identity' : 'runs';
    const table = data.tables.find((t) => t.id === id) ?? null;
    if (!table) {
      throw new AppFailure('UNSUPPORTED',
        id === 'identity' ? 'The identity table is for an aligned case of 2 to 100 records.' : 'No analysis has been run on this case, so there are no saved runs to list.',
        id === 'identity' ? 'Use the records table or the HTML report.' : 'Run an analysis first, or use another report.');
    }
    return { bytes: renderCsv(table), table };
  }

  write(req: ReportReq): ExportResult {
    const oc = this.cases.load(req.caseId);
    const hash = sha256(JSON.stringify(['report', req.caseId, req.grantId, req.format, req.includeNames ?? false, req.includeSequences ?? false, req.includeTime ?? false]));
    const prior = oc.store.request(req.requestId);
    if (prior) {
      if (prior.payloadHash !== hash) throw new AppFailure('REQUEST_REUSED', 'That request ID was already used for a different report.');
      return prior.result as ExportResult;
    }
    const dest = this.grants.resolve(req.grantId, 'save');
    const revision = oc.history.head;
    const time = req.includeTime ? this.clock.now() : null;

    // ---- built twice, in memory; nothing has been written yet
    const first = this.data(oc, req, time);
    const a = this.render(first, req.format);
    const b = this.render(this.data(oc, req, time), req.format);
    const checks: ExportCheck[] = [{ name: 'Built twice with the same bytes', passed: a.bytes.equals(b.bytes), detail: `${a.bytes.length.toLocaleString('en-US')} bytes both times.` }];
    checks.push(this.privacy(oc, first, req));
    if (!checks.every((c) => c.passed)) throw new AppFailure('INTERNAL', `The report did not pass its own checks (${checks.filter((c) => !c.passed).map((c) => c.name).join('; ')}). Nothing was written.`);

    const src = oc.store.source();
    const protectedPaths: string[] = [oc.sources.pathFor(src.digest)];
    if (src.originPath) protectedPaths.push(src.originPath);
    const w = writeAtomic(dest, a.bytes, { overwrite: false, protectedPaths, protectedDirs: [this.cases.paths.root], ...(this.ops ? { ops: this.ops } : {}) });
    const written = readFileSync(dest);
    checks.push({ name: 'Destination digest', passed: sha256(written) === w.digest && written.equals(a.bytes), detail: 'The saved file is the bytes that were built.' });
    checks.push(this.readBack(written, req.format, first, a.table));
    let sourceUnchanged = false;
    try { sourceUnchanged = sha256(oc.sources.read(src.digest)) === src.digest; } catch { sourceUnchanged = false; }
    checks.push({ name: 'Original snapshot still verifies', passed: sourceUnchanged, detail: 'The stored copy of the imported file still matches its digest.' });
    const result: ExportResult = {
      fileName: basename(dest), bytes: w.bytes, digest: w.digest, revision, verified: checks.every((c) => c.passed), sourceUnchanged, checks,
      notes: [
        `${first.tables.length} table${first.tables.length === 1 ? '' : 's'} from revision ${oc.store.numberOf(revision)} of the case.`,
        first.options.names ? 'Record names are in the file.' : 'Records are called R001, R002 and so on; no record name is in the file.',
        first.options.sequences ? 'Sequence text is in the file.' : 'No sequence text is in the file.',
        first.options.generatedAt === null ? 'The file holds no time of writing, so writing it again gives the same bytes.' : 'The file holds the time of writing, so writing it again gives other bytes.',
      ],
    };
    const exportId = `x-${this.ids.next()}`;
    oc.store.db.tx(() => {
      oc.store.logExport(exportId, revision, `report-${req.format}`, w.digest, w.bytes, this.clock.now());
      oc.store.logRequest(req.requestId, hash, result, this.clock.now());
    });
    return result;
  }

  /** No cell may hold what the report was asked to leave out: a record name, a row, or the place of a file. */
  private privacy(oc: OpenCase, d: ReportData, req: ReportReq): ExportCheck {
    const state = this.cases.stateOf(oc, oc.history.head);
    const src = oc.store.source();
    const cells = d.tables.flatMap((t) => t.rows.flat()).filter((c): c is string => typeof c === 'string');
    const facts = d.facts.map(([, v]) => v);
    const all = [...cells, ...facts];
    const problems: string[] = [];
    if (!(req.includeNames ?? false)) {
      const headers = new Set(state.records.map((r) => r.header).filter((h) => h.length > 0));
      if (all.some((c) => headers.has(c))) problems.push('a record name');
      if (all.includes(oc.store.meta().alias) || all.includes(src.fileName)) problems.push('the name of the case or of its file');
    }
    if (!(req.includeSequences ?? false)) {
      const rows = new Set(state.records.map((r) => r.row).filter((r) => r.length >= 4));
      if (all.some((c) => rows.has(c))) problems.push('the text of a row');
    }
    const place = [src.originPath, this.cases.paths.root].filter((p): p is string => typeof p === 'string' && p.length > 3);
    if (all.some((c) => place.some((p) => c.includes(p)))) problems.push('a file location');
    return problems.length === 0
      ? { name: 'Nothing left out is in the report', passed: true, detail: `${all.length.toLocaleString('en-US')} cells and facts checked: no file location${req.includeNames ? '' : ', no record name'}${req.includeSequences ? '' : ', no row text'}.` }
      : { name: 'Nothing left out is in the report', passed: false, detail: `The report holds ${problems.join(', ')}.` };
  }

  private readBack(written: Buffer, format: ReportReq['format'], d: ReportData, table: ReportTable | null): ExportCheck {
    if (format === 'html') {
      const text = written.toString('utf8');
      const tables = (text.match(/<table data-table="/g) ?? []).length;
      const ok = text.startsWith('<!DOCTYPE html>') && text.endsWith('</html>\n') && tables === d.tables.length + 1 && !/<script|<link|<img|src=|href=/i.test(text);
      return { name: 'Read back', passed: ok, detail: ok ? `A self-contained HTML file with ${tables} tables, no script and no outside file.` : 'The saved file is not the HTML that was built.' };
    }
    const rows = parseCsv(written.toString('utf8'));
    const want = [(table as ReportTable).columns, ...(table as ReportTable).rows].map((r) => r.map((c) => csvCellText(c as Cell)));
    const same = rows.length === want.length && rows.every((r, i) => r.length === (want[i] as string[]).length && r.every((c, j) => c === (want[i] as string[])[j]));
    return { name: 'Read back with a CSV reader', passed: same, detail: same ? `${rows.length - 1} rows of ${rows[0]?.length ?? 0} columns read back equal to the table.` : 'The cells read back differ from the table.' };
  }
}

