import { Inject, Injectable } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { findMafft, runMafft, sha256 } from '@seqstudio/adapters';
import {
  applySupport, bootstrap, buildTree, distances, modelsFor, negativeBranches, siteTable, type BootstrapResult, type DistanceModel, outline, toNewick, codonTable, columnStats, composition, consensus, countGroups, findOrfsJob, findScheme, identityMatrixJob, makeState, recordMeasures, schemesFor, symbolsByGroup, translate, ungap,
  type AlphabetKind, type CaseState, type SeqRecord,
} from '@seqstudio/domain';
import { channels, type AlignResult, type AnalysisResult, type AnalysisRunView, type AnalysisTable, type EngineInfo, type GroupComposition, type GroupSchemeView, type Request, type RowMeasures } from '@seqstudio/contracts';
import { JobCancelled, runDomainJob } from '@seqstudio/workers';
import { CaseManager } from './case-manager.service.js';
import { JobService, type JobContext } from './jobs.service.js';
import { AppFailure } from './errors.js';
import { moleculeOf, withRecordIds } from './tree-view.js';
import { MlTreeService } from './ml-tree.service.js';
import { RunLog } from './run-log.service.js';
import { CLOCK, type Clock } from './tokens.js';

const ROW_CAP = 20_000;
const modelText = (m: DistanceModel): string => ({ p: 'p-distance', jc: 'Jukes-Cantor', k2p: 'Kimura two-parameter', poisson: 'Poisson-corrected', jtt: 'JTT maximum-likelihood', wag: 'WAG maximum-likelihood' }[m]);

type RunReq = Request<'analysis.run'>['request'];

/**
 * Read-only analysis of a stored revision, and derived alignments. Results are bound to the exact revision and to a digest
 * of the input rows, and say what they define. Nothing here writes to the case that was analysed: a new alignment becomes a
 * new case that remembers its parent, the engine, its version and its parameters.
 */
@Injectable()
export class AnalysisService {
  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(JobService) private readonly jobs: JobService,
    @Inject(RunLog) private readonly log: RunLog,
    @Inject(MlTreeService) private readonly ml: MlTreeService,
  ) {}

  private pick(state: CaseState, ids: string[] | undefined): SeqRecord[] {
    if (!ids) return [...state.records];
    const byId = new Map(state.records.map((r) => [r.id, r] as const));
    return ids.map((i) => {
      const r = byId.get(i);
      if (!r) throw new AppFailure('UNKNOWN_RECORD', 'One of the selected records does not exist in this revision.');
      return r;
    });
  }

  private digest(recs: SeqRecord[]): string {
    return sha256(recs.map((r) => `${r.header.length}:${r.header}${r.row.length}:${r.row}`).join('\n'));
  }

  /**
   * The values a row filter compares, for one stored revision, computed by the same functions Sort uses. Nothing is written,
   * and the answer names the revision and the records it is for so a caller can drop it when the case has moved on.
   */
  measures(caseId: string, revision: string, referenceId?: string): RowMeasures {
    const oc = this.cases.load(caseId);
    const rev = revision === 'head' ? oc.history.head : revision;
    const state = this.cases.stateOf(oc, rev);
    if (referenceId !== undefined) {
      if (!state.aligned) throw new AppFailure('UNSUPPORTED', 'Identity needs an alignment. These records are not aligned.');
      if (!state.records.some((r) => r.id === referenceId)) throw new AppFailure('UNKNOWN_RECORD', 'The reference record does not exist in this revision.');
    }
    const m = recordMeasures(state, referenceId);
    return {
      caseId, revision: rev, recordIds: state.records.map((r) => r.id), symbols: [...m.symbols],
      gapShare: m.gapShare && [...m.gapShare], ambiguous: m.ambiguous && [...m.ambiguous], identity: m.identity && [...m.identity],
    };
  }

  /** The residue-group schemes for an alphabet, each with the symbols of every group. Constants of the program: no case is read. */
  groupSchemes(alphabet: AlphabetKind): GroupSchemeView[] {
    return schemesFor(alphabet).map((s) => {
      const symbols = symbolsByGroup(alphabet, s);
      return { id: s.id, label: s.label, note: s.note, groups: s.groups.map((g) => ({ id: g.id, label: g.label, members: g.members, symbols: symbols[g.id] ?? '' })) };
    });
  }

  /** Counts of each group over a stored revision, for the whole case and for one record. Read-only. */
  groupComposition(caseId: string, revision: string, schemeId: string, recordId?: string): GroupComposition {
    const oc = this.cases.load(caseId);
    const rev = revision === 'head' ? oc.history.head : revision;
    const state = this.cases.stateOf(oc, rev);
    const scheme = findScheme(state.alphabet, schemeId);
    if (!scheme) throw new AppFailure('UNSUPPORTED', state.alphabet === 'unknown' ? 'Groups are only known for DNA, RNA and protein. This case uses "any letters".' : 'That group scheme does not exist for this kind of sequence.');
    let record: SeqRecord | null = null;
    if (recordId !== undefined) {
      record = state.records.find((r) => r.id === recordId) ?? null;
      if (!record) throw new AppFailure('UNKNOWN_RECORD', 'That record does not exist in this revision.');
    }
    const all = countGroups(state.alphabet, scheme, state.records.map((r) => r.row));
    const one = record ? countGroups(state.alphabet, scheme, [record.row]) : null;
    return {
      caseId, revision: rev, schemeId, recordId: record?.id ?? null,
      groups: scheme.groups.map((g, i) => ({ id: g.id, label: g.label, case: (all.groups[i] as { count: number }).count, record: one ? (one.groups[i] as { count: number }).count : null })),
      unclassified: { case: all.unclassified, record: one ? one.unclassified : null },
      gaps: { case: all.gaps, record: one ? one.gaps : null },
      residues: { case: all.residues, record: one ? one.residues : null },
    };
  }

  /** A pairwise alignment is the one analysis that can take long: it runs in a worker thread, reports its progress and can be stopped. */
  async run(caseId: string, revision: string, req: RunReq, jobId?: string): Promise<AnalysisResult> {
    return this.runAndKeep(caseId, revision, req, jobId, null);
  }

  private async runAndKeep(caseId: string, revision: string, req: RunReq, jobId: string | undefined, rerunOf: string | null): Promise<AnalysisResult> {
    const result = await this.jobs.run(jobId, req.task === 'pairwise' ? 'Aligning the two records' : 'Analysing', (job) => this.runTask(caseId, revision, req, job));
    const oc = this.cases.load(caseId);
    let inputs: SeqRecord[] = [];
    try { inputs = this.inputsOf(this.cases.stateOf(oc, result.revision), req); } catch { /* the run succeeded, so its inputs exist; a failure here only leaves the run without them */ }
    return this.log.keep({ caseId, asked: { channel: 'analysis.run', request: req as unknown as Record<string, unknown> }, inputs, result, rerunOf });
  }

  /** The records a request reads, in the order it reads them. The digest of these is the `inputDigest` of its result. */
  private inputsOf(state: CaseState, req: RunReq): SeqRecord[] {
    switch (req.task) {
      case 'composition': case 'identity': case 'tree': case 'columns': return this.pick(state, req.recordIds);
      case 'translate': case 'codons': case 'orfs': return this.pick(state, [req.recordId]);
      case 'pairwise': return this.pick(state, [req.aRecordId, req.bRecordId]);
    }
  }

  /** The runs kept with a case, the latest first, each saying whether the rows it read are still as they were at the head of the case. */
  runs(caseId: string): AnalysisRunView[] {
    return this.log.list(caseId);
  }

  /** The result of a kept run, as it was shown. */
  runResult(caseId: string, runId: string): AnalysisResult {
    return this.log.result(caseId, runId);
  }

  /** Runs a kept run's request again on the head of the case. The new run is added next to the old one; the old one is not changed. */
  async rerun(caseId: string, runId: string, jobId?: string): Promise<AnalysisResult> {
    const asked = this.log.asked(caseId, runId);
    if (asked.channel === 'analysis.mlTree') {
      const parsed = channels['analysis.mlTree'].safeParse({ ...asked.request, caseId, revision: 'head', ...(jobId ? { jobId } : {}) });
      if (!parsed.success) throw new AppFailure('BAD_REQUEST', 'The request of this run cannot be read by this version of the program.');
      return this.ml.run(parsed.data, runId);
    }
    const parsed = channels['analysis.run'].shape.request.safeParse(asked.request);
    if (!parsed.success) throw new AppFailure('BAD_REQUEST', 'The request of this run cannot be read by this version of the program.');
    return this.runAndKeep(caseId, 'head', parsed.data, jobId, runId);
  }

  private async runTask(caseId: string, revision: string, req: RunReq, job: JobContext): Promise<AnalysisResult> {
    const t0 = Date.now();
    const oc = this.cases.load(caseId);
    const rev = revision === 'head' ? oc.history.head : revision;
    const state = this.cases.stateOf(oc, rev);
    const name = (r: SeqRecord) => this.cases.headerOf(oc, state, r.id);
    const base = { caseId, revision: rev, warnings: [] as string[], blocks: [] as { title: string; text: string }[] };
    const table = (columns: string[], rows: (string | number | null)[][]): AnalysisTable => ({ columns, rows: rows.slice(0, ROW_CAP), truncated: rows.length > ROW_CAP });
    const one = (id: string): SeqRecord => this.pick(state, [id])[0] as SeqRecord;
    const done = (r: Omit<AnalysisResult, 'elapsedMs' | 'caseId' | 'revision' | 'warnings' | 'blocks'> & Partial<Pick<AnalysisResult, 'warnings' | 'blocks'>>): AnalysisResult =>
      ({ ...base, ...r, warnings: [...base.warnings, ...(r.warnings ?? [])], blocks: [...base.blocks, ...(r.blocks ?? [])], elapsedMs: Date.now() - t0 });

    switch (req.task) {
      case 'composition': {
        const recs = this.pick(state, req.recordIds);
        const rows = recs.map((r) => {
          const c = composition(r.row);
          const ac = (k: string) => c.counts[k] ?? 0;
          return [name(r), c.length, c.gaps, ac('A'), ac('C'), ac('G'), ac('T') + ac('U'), c.gcPercent === null ? null : round(c.gcPercent, 2), c.ambiguousPercent === null ? null : round(c.ambiguousPercent, 2)];
        });
        return done({
          task: 'composition', inputDigest: this.digest(recs), algorithm: 'symbol counts', parameters: { records: recs.length },
          definition: 'Counts are of symbols as written (case folded), gaps excluded. GC % = (G + C) / (A + C + G + T or U): ambiguity codes and gaps are in neither numerator nor denominator. Ambiguous % = IUPAC codes other than A C G T U as a share of all residues. For protein records the nucleotide columns are not meaningful.',
          table: table(['Record', 'Residues', 'Gaps', 'A', 'C', 'G', 'T/U', 'GC %', 'Ambiguous %'], rows),
        });
      }
      case 'identity': {
        if (!state.aligned) throw new AppFailure('UNSUPPORTED', 'Identity needs an alignment.', 'Align the records first (Tools, Align).');
        const recs = this.pick(state, req.recordIds);
        if (recs.length < 2) throw new AppFailure('OUT_OF_RANGE', 'Choose at least two records.');
        const m = await identityMatrixJob(recs.map((r) => r.row), { denominator: req.denominator, caseSensitive: req.caseSensitive ?? false }, { check: () => job.check(), progress: (d, t) => job.progress(d, t), yieldNow: () => job.yieldNow() });
        const denomText = { compared: 'columns where both rows have a residue', shorter: 'residues in the shorter row', alignment: 'columns where at least one row has a residue (a gap against a residue counts as different)' }[req.denominator];
        return done({
          task: 'identity', inputDigest: this.digest(recs), algorithm: 'pairwise identity of aligned rows', parameters: { denominator: req.denominator, caseSensitive: req.caseSensitive ?? false },
          definition: `Percent identity = identical columns / ${denomText}. Empty cells mean the denominator is 0. Identity of an alignment depends on the alignment; it is not a measure of relatedness by itself.`,
          table: table(['Record', ...recs.map((r) => name(r))], m.map((row, i) => [name(recs[i] as SeqRecord), ...row.map((v) => (v === null ? null : round(v, 2)))])),
        });
      }
      case 'tree': {
        if (!state.aligned) throw new AppFailure('UNSUPPORTED', 'A tree needs an alignment.', 'Align the records first (Tools, Align).');
        const recs = this.pick(state, req.recordIds);
        if (recs.length < 2) throw new AppFailure('OUT_OF_RANGE', 'Choose at least two records.');
        if (req.bootstrap && recs.length < 4) throw new AppFailure('OUT_OF_RANGE', 'A bootstrap needs at least four records: a tree of fewer has no inner split to support.');
        const molecule = moleculeOf(recs.map((r) => r.row));
        const model: DistanceModel = req.model ?? 'p';
        const deletion = req.deletion ?? 'pairwise';
        if (!modelsFor(molecule).includes(model)) {
          throw new AppFailure('UNSUPPORTED', `The ${modelText(model)} distance is for ${molecule === 'nucleotide' ? 'protein' : 'nucleotide'} sequences, and these records read as ${molecule === 'nucleotide' ? 'nucleotides' : 'protein'}.`, `Choose ${modelsFor(molecule).map(modelText).join(' or ')}.`);
        }
        const names = recs.map((r) => name(r));
        const sites = siteTable(recs.map((r) => r.row), molecule, deletion);
        if (sites.columns.length === 0) {
          throw new AppFailure('UNSUPPORTED', 'Every column has a gap or an ambiguity code in some row, so complete deletion leaves nothing to compare.', 'Use pairwise deletion, or leave out the rows with the most gaps.');
        }
        const m = distances(sites, sites.columns, model);
        if (m.undefinedPair) {
          const { i, j, reason } = m.undefinedPair;
          throw new AppFailure('UNSUPPORTED', `The distance between "${names[j]}" and "${names[i]}" (${modelText(model)}) does not exist: ${reason}.`, model === 'p' ? 'Leave one of them out, or align the records again.' : 'Use the plain proportion of differences, leave one of them out, or align the records again.');
        }
        const dist = m.d;
        // distinct labels: a repeated name would make the tree ambiguous, so repeats get their row number
        const counts = new Map<string, number>();
        for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
        const labels = names.map((n, i) => ((counts.get(n) ?? 0) > 1 ? `${n} (row ${i + 1})` : n));
        const tree = buildTree(req.method, labels, dist);
        const methodText = req.method === 'nj' ? 'neighbour joining (Saitou and Nei 1987)' : 'UPGMA (average linkage)';
        const negative = negativeBranches(tree);
        const warnings: string[] = [];
        let boot: BootstrapResult | null = null;
        if (req.bootstrap) {
          boot = await bootstrap(sites, model, req.method, labels, tree, req.bootstrap.replicates, req.bootstrap.seed, {
            check: () => job.check(), progress: (d, n) => job.progress(d, n), yieldNow: () => job.yieldNow(),
          });
          if (boot.valid === 0) throw new AppFailure('UNSUPPORTED', 'In every bootstrap replicate some distance did not exist, so no support could be worked out.', 'Use the plain proportion of differences or pairwise deletion.');
          applySupport(tree, labels, boot);
          if (boot.failed > 0) warnings.push(`${boot.failed} of ${boot.replicates} replicates were left out because a distance did not exist in them; the support is the share of the other ${boot.valid}.`);
        }
        const leafIds = new Map(labels.map((l, i) => [l, (recs[i] as SeqRecord).id] as const));
        const view = withRecordIds(tree, leafIds);
        const molText = molecule === 'nucleotide' ? 'nucleotide' : 'protein';
        const distText = {
          p: 'the proportion of compared sites at which the two rows differ (p-distance, no correction for multiple changes at a site)',
          jc: 'the Jukes-Cantor (1969) distance, -3/4 ln(1 - 4p/3), where p is the proportion of compared sites that differ',
          k2p: 'the Kimura (1980) two-parameter distance, -1/2 ln(1 - 2P - Q) - 1/4 ln(1 - 2Q), where P and Q are the proportions of compared sites that differ by a transition and by a transversion',
          poisson: 'the Poisson-corrected distance, -ln(1 - p), where p is the proportion of compared sites that differ',
          jtt: 'the maximum-likelihood distance under the JTT substitution model (Jones, Taylor and Thornton 1992): for each pair of rows, the number of expected substitutions per site that makes the observed pairs of residues most probable, with the model\'s own exchangeabilities and amino-acid frequencies and the same rate at every site',
          wag: 'the maximum-likelihood distance under the WAG substitution model (Whelan and Goldman 2001): for each pair of rows, the number of expected substitutions per site that makes the observed pairs of residues most probable, with the model\'s own exchangeabilities and amino-acid frequencies and the same rate at every site',
        }[model];
        const delText = deletion === 'pairwise'
          ? `A site is compared for two rows only when both hold an unambiguous ${molText} residue (pairwise deletion): gaps and ambiguity codes take the site out for that pair only.`
          : `Columns in which any chosen row has a gap or an ambiguity code are left out for every pair (complete deletion): ${sites.columns.length} of ${sites.width} columns are used.`;
        return done({
          task: 'tree', inputDigest: this.digest(recs), algorithm: `distance tree by ${methodText}`,
          parameters: { method: req.method, model, deletion, records: recs.length, molecule: molText, columnsUsed: sites.columns.length, ...(boot ? { bootstrapReplicates: boot.replicates, bootstrapSeed: boot.seed, bootstrapValid: boot.valid } : {}) },
          definition: `Distance = ${distText}. ${delText} The tree is built from these distances by ${methodText}. `
            + (req.method === 'nj' ? 'Neighbour joining gives an unrooted tree (written with a three-way split at the top); the position of a root is not claimed. ' : 'UPGMA gives a rooted tree and assumes the same rate of change in every branch. ')
            + 'Branch lengths are in expected substitutions per site under the chosen distance. '
            + (boot
              ? `Numbers on inner nodes are bootstrap percentages (Felsenstein 1985): ${boot.replicates} replicates, columns drawn with replacement, random generator mulberry32 with seed ${boot.seed}; each is the share of valid replicates whose tree contains the same split. A split with high support is stable under resampling of the columns of this alignment; it is not a probability that the split is true. `
              : 'There are no bootstrap values. ')
            + 'This is a distance tree, not a maximum-likelihood or Bayesian tree, and it describes this alignment; it is not a tested phylogeny.'
            + (negative > 0 ? ` ${negative} branch${negative === 1 ? ' has' : 'es have'} a negative length: the distances do not fit a tree well. The lengths are shown as computed.` : ''),
          warnings,
          table: table(['Record', ...labels], dist.map((row, i) => [labels[i] as string, ...row.map((v) => round(v, 4))])),
          blocks: [{ title: 'Newick', text: toNewick(tree) }, { title: 'Outline (branch length in brackets)', text: outline(tree) }],
          tree: view,
        });
      }
      case 'columns': {
        if (!state.aligned) throw new AppFailure('UNSUPPORTED', 'Column statistics need an alignment.', 'Align the records first (Tools, Align).');
        const recs = this.pick(state, req.recordIds);
        const rows = recs.map((r) => r.row);
        const stats = columnStats(rows);
        const cons = consensus(rows, { ...(req.threshold !== undefined ? { threshold: req.threshold } : {}), ...(req.gapShare !== undefined ? { gapShare: req.gapShare } : {}) });
        const lines = stats.map((s, i) => [i + 1, s.residues, s.gaps, s.top, s.tie ? 'tie' : '', s.conservation === null ? null : round(s.conservation, 4), s.entropy === null ? null : round(s.entropy, 4), cons[i] as string]);
        return done({
          task: 'columns', inputDigest: this.digest(recs), algorithm: 'column conservation, Shannon entropy, consensus',
          parameters: { threshold: req.threshold ?? 0.5, gapShare: req.gapShare ?? 0.5, rows: recs.length },
          definition: 'Conservation = share of residues in the column that are the most frequent symbol (gaps excluded). Entropy = Shannon entropy in bits over the residue frequencies of the column (0 = one symbol). Consensus: a gap where gaps exceed the gap share of the rows; otherwise the most frequent base if its share of voting rows reaches the threshold and it is not tied; otherwise the IUPAC code of every base in the column (IUPAC codes in rows vote for each base they allow, equally). The consensus is a description of the rows, not a corrected sequence, and is never written back.',
          table: table(['Column', 'Residues', 'Gaps', 'Most frequent', 'Tie', 'Conservation', 'Entropy (bits)', 'Consensus'], lines),
          blocks: [{ title: 'Consensus', text: cons }],
        });
      }
      case 'translate': {
        const r = one(req.recordId);
        const seq = ungap(r.row);
        if (state.alphabet === 'protein') throw new AppFailure('UNSUPPORTED', 'This record is protein; translation needs nucleotides.');
        const t = translate(seq, { code: req.code, frame: req.frame, strand: req.strand });
        const w: string[] = [];
        if (t.ambiguousCodons) w.push(`${t.ambiguousCodons} codon(s) contain ambiguity codes and gave X.`);
        if (t.incompleteBases) w.push(`${t.incompleteBases} base(s) at the end do not make a codon and were not translated.`);
        if (t.stops) w.push(`${t.stops} stop codon(s) (*) are kept in the text.`);
        return done({
          task: 'translate', inputDigest: this.digest([r]), algorithm: 'codon translation', parameters: { geneticCode: req.code, frame: req.frame, strand: req.strand },
          definition: 'The gap-free sequence of the record is read in the chosen frame (1 = first base) on the chosen strand ("-" reads the reverse complement) with the chosen NCBI genetic code. An ambiguous codon is resolved only when all of its expansions give the same amino acid, else X.',
          warnings: w, table: null, blocks: [{ title: `${name(r)} (frame ${req.frame}, strand ${req.strand}, ${t.protein.length} aa)`, text: t.protein }],
        });
      }
      case 'codons': {
        const r = one(req.recordId);
        const seq = ungap(r.row);
        if (state.alphabet === 'protein') throw new AppFailure('UNSUPPORTED', 'This record is protein; codon usage needs nucleotides.');
        const t = codonTable(seq, req.code, req.frame);
        const w: string[] = [];
        if (t.skipped) w.push(`${t.skipped} codon(s) contain an ambiguity code or another symbol and were left out of every count.`);
        if (t.incompleteBases) w.push(`${t.incompleteBases} base(s) at the end do not make a codon and were not counted.`);
        if (t.total === 0) w.push('No codon was counted.');
        return done({
          task: 'codons', inputDigest: this.digest([r]), algorithm: 'codon usage', parameters: { geneticCode: req.code, frame: req.frame, codonsCounted: t.total, ...(t.gc3 === null ? {} : { gc3Percent: round(t.gc3, 2) }) },
          definition: 'The gap-free sequence is read from the chosen base on the forward strand, three bases at a time, U read as T. Count = how often the codon occurs; per 1000 = 1000 x count / counted codons; RSCU = count / (mean count of the codons for the same amino acid in the chosen NCBI genetic code), so 1 means no preference and a family that does not occur is empty. The stop family is treated like any other. Nothing here says the record is a coding sequence.',
          warnings: w, table: table(['Codon', 'Amino acid', 'Count', 'Per 1000', 'RSCU'], t.rows.map((x) => [x.codon, x.aa, x.count, round(x.perThousand, 2), x.rscu === null ? null : round(x.rscu, 3)])),
        });
      }
      case 'orfs': {
        const r = one(req.recordId);
        const seq = ungap(r.row);
        const orfs = await findOrfsJob(seq, { code: req.code, minAminoAcids: req.minAminoAcids, allowOpenEnd: req.allowOpenEnd, strands: req.strands }, { check: () => job.check(), progress: (d, t) => job.progress(d, t), yieldNow: () => job.yieldNow() });
        return done({
          task: 'orfs', inputDigest: this.digest([r]), algorithm: 'ORF scan', parameters: { geneticCode: req.code, minAminoAcids: req.minAminoAcids, strands: req.strands.join(''), allowOpenEnd: req.allowOpenEnd },
          definition: 'An ORF runs from a start codon of the chosen code to the next stop in the same frame and strand. Positions are one-based, inclusive, on the gap-free forward sequence of the record (a reverse-strand ORF is reported in forward coordinates). An ORF is a feature of the sequence, not evidence of a gene.',
          table: table(['Strand', 'Frame', 'Start', 'End', 'Amino acids', 'Stop'], orfs.map((o) => [o.strand, o.frame, o.start + 1, o.end, o.length, o.hasStop ? 'yes' : 'no'])),
          warnings: orfs.length === 0 ? ['No ORF met these settings.'] : [],
        });
      }
      case 'pairwise': {
        const a = one(req.aRecordId), b = one(req.bRecordId);
        const sa = ungap(a.row), sb = ungap(b.row);
        if (req.matrix && state.alphabet !== 'protein') throw new AppFailure('UNSUPPORTED', `${req.matrix} scores protein residues. This case is ${state.alphabet === 'unknown' ? 'of unspecified alphabet' : state.alphabet.toUpperCase()}.`, 'Use match and mismatch scores for nucleotides, or open the case as protein.');
        let r;
        try {
          r = await runDomainJob({ kind: 'pairwise', a: sa, b: sb, options: { mode: req.mode, match: req.match, mismatch: req.mismatch, gapOpen: req.gapOpen, gapExtend: req.gapExtend, ...(req.matrix ? { matrix: req.matrix } : {}) } }, { signal: job.signal, onProgress: job.progress });
        } catch (e) {
          if (e instanceof JobCancelled) throw e;
          throw new AppFailure('OUT_OF_RANGE', e instanceof Error ? e.message : 'The alignment failed.', 'Choose shorter records or a local alignment of a region.');
        }
        const pct = r.columns === 0 ? null : round((100 * r.identities) / r.columns, 2);
        return done({
          task: 'pairwise', inputDigest: this.digest([a, b]), algorithm: req.mode === 'global' ? 'Needleman-Wunsch, affine gaps (Gotoh)' : 'Smith-Waterman, affine gaps (Gotoh)',
          parameters: req.matrix ? { matrix: req.matrix, gapOpen: req.gapOpen, gapExtend: req.gapExtend } : { match: req.match, mismatch: req.mismatch, gapOpen: req.gapOpen, gapExtend: req.gapExtend },
          definition: (req.matrix ? `Score = sum of ${req.matrix} scores of the residue pairs minus gap costs (residues the table does not list are scored as X); similar % = columns with a positive ${req.matrix} score / alignment columns; ` : 'Score = sum of match/mismatch scores minus gap costs; ') + 'a gap of length k costs open + (k - 1) x extend. Identity here = identical columns / alignment columns. Positions are one-based, inclusive, on each record\'s gap-free sequence. Several alignments can share the best score; the one shown follows a fixed tie order.',
          table: table(['', 'Record', 'From', 'To'], [['A', name(a), r.aStart + 1, r.aEnd], ['B', name(b), r.bStart + 1, r.bEnd], ['Score', r.score, null, null], ['Identity %', pct, null, null], ...(req.matrix ? [['Similar %', r.columns === 0 ? null : round((100 * r.positives) / r.columns, 2), null, null] as (string | number | null)[]] : []), ['Columns', r.columns, null, null]]),
          blocks: [{ title: 'Alignment', text: formatPair(r.alignedA, r.alignedB) }],
        });
      }
    }
  }

  engines(): EngineInfo[] {
    const m = findMafft();
    return [
      { id: 'centre-star', name: 'Built-in centre-star (basic)', available: true, version: '1', note: 'A simple heuristic that aligns every sequence to one centre sequence. Good for similar DNA or RNA records; not an optimal or biologically validated alignment.' },
      { id: 'mafft', name: 'MAFFT', available: m !== null, version: m?.version ?? null, note: m ? 'External program found on this computer. Sequence Studio runs it locally with fixed arguments; nothing is sent anywhere.' : 'Not installed. Install MAFFT and restart, or set SEQSTUDIO_MAFFT to its full path.' },
    ];
  }

  /** Align selected records into a NEW case. The records are taken gap-free from the chosen revision; the parent is never changed. */
  async align(args: { caseId: string; revision: string; requestId: string; jobId?: string | undefined; recordIds?: string[] | undefined; engine: 'centre-star' | 'mafft'; alias?: string | undefined }): Promise<AlignResult> {
    return this.jobs.run(args.jobId, args.engine === 'mafft' ? 'Aligning with MAFFT' : 'Aligning', (job) => this.alignTask(args, job));
  }

  private async alignTask(args: { caseId: string; revision: string; requestId: string; recordIds?: string[] | undefined; engine: 'centre-star' | 'mafft'; alias?: string | undefined }, job: JobContext): Promise<AlignResult> {
    const oc = this.cases.load(args.caseId);
    const revision = args.revision === 'head' ? oc.history.head : args.revision;
    const state = this.cases.stateOf(oc, revision);
    const recs = this.pick(state, args.recordIds);
    if (recs.length < 2) throw new AppFailure('OUT_OF_RANGE', 'Choose at least two records to align.');
    if (state.alphabet === 'protein' || state.alphabet === 'unknown') throw new AppFailure('UNSUPPORTED', 'Automatic alignment is offered for DNA and RNA records in this release.', 'Protein alignment needs a substitution matrix that is not included yet.');
    const hash = sha256(JSON.stringify(['align', args.caseId, revision, recs.map((r) => r.id), args.engine, args.alias ?? null]));
    const prior = oc.store.request(args.requestId);
    if (prior) {
      if (prior.payloadHash !== hash) throw new AppFailure('REQUEST_REUSED', 'That request ID was already used for a different action.');
      return prior.result as AlignResult;
    }
    const seqs = recs.map((r) => ungap(r.row));
    if (seqs.reduce((n, s) => n + s.length, 0) > 5_000_000) throw new AppFailure('OUT_OF_RANGE', 'These records are too large to align in one run.', 'Choose fewer records.');
    const inputDigest = sha256(seqs.map((s, i) => `${recs[i]?.id}:${s}`).join('\n'));
    const t0 = Date.now();
    let rows: string[], engineName: string, engineVersion: string, params: Record<string, unknown>;
    const warnings: string[] = [];
    if (args.engine === 'mafft') {
      const loc = findMafft();
      if (!loc) throw new AppFailure('UNSUPPORTED', 'MAFFT is not installed on this computer.', 'Install MAFFT, or choose the built-in aligner.');
      try {
        job.progress(0, 1);
        const run = await runMafft(loc, seqs, { signal: job.signal });
        rows = run.rows; engineName = 'MAFFT'; engineVersion = run.version; params = { argv: run.argv };
      } catch (e) {
        if (job.signal.aborted) throw new JobCancelled();
        throw new AppFailure('ENGINE_FAILED', e instanceof Error ? e.message : 'MAFFT failed.', 'Nothing was created. Try the built-in aligner or fewer records.');
      }
    } else {
      try {
        const r = await runDomainJob({ kind: 'centreStar', seqs, options: {} }, { signal: job.signal, onProgress: job.progress });
        rows = r.rows; engineName = 'centre-star (built in)'; engineVersion = '1'; params = { ...r.params, centreRecord: recs[r.centre]?.id };
      } catch (e) {
        if (e instanceof JobCancelled) throw e;
        throw new AppFailure('OUT_OF_RANGE', e instanceof Error ? e.message : 'The alignment failed.', 'Choose shorter records.');
      }
      warnings.push('Basic heuristic alignment: check it by eye before relying on it.');
    }
    // fail closed: the engine must return every input sequence unchanged, in order, in one rectangle
    const width = rows[0]?.length ?? -1;
    const ok = rows.length === seqs.length && width > 0 && rows.every((r, i) => r.length === width && ungap(r) === seqs[i]);
    if (!ok) throw new AppFailure('ENGINE_FAILED', 'The alignment engine returned rows that do not match the input sequences. Nothing was created.', 'Try the other engine.');
    // The last point at which a stop is honoured: from here on the new case is written, and a written case is complete or removed.
    job.check();
    const out: SeqRecord[] = recs.map((r, i) => ({ id: r.id, header: this.cases.headerOf(oc, state, r.id), row: rows[i] as string }));
    const derived = makeState(state.alphabet, true, out);
    const childId = `c-${sha256(`${args.caseId}\u0000${args.requestId}`).slice(0, 16)}`;
    const dir = this.cases.paths.caseDir(childId);
    const alias = args.alias?.trim() || `${oc.store.meta().alias} (aligned, ${engineName.split(' ')[0]})`;
    const result: AlignResult = {
      caseId: childId, alias, records: out.length, columns: derived.width, engine: engineName, engineVersion, elapsedMs: Date.now() - t0,
      parentCaseId: args.caseId, parentRevision: revision, inputDigest, warnings,
    };
    if (existsSync(dir)) {
      try {
        if (this.cases.load(childId).store.derivation()?.parentCaseId === args.caseId) { oc.store.logRequest(args.requestId, hash, result, this.clock.now()); return result; }
      } catch { this.cases.deleteCaseFiles(childId); }
    }
    this.cases.createDerived({
      childId, alias, derived, parentCaseId: args.caseId, parentRevision: revision, kind: 'aligned-copy', what: 'The alignment',
      provenance: (outputDigest, createdAt) => ({ engine: engineName, engineVersion, parameters: params, inputDigest, outputDigest, records: out.map((r) => r.id), parentCaseId: args.caseId, parentRevision: revision, createdAt }),
    });
    try {
      oc.store.logRequest(args.requestId, hash, result, this.clock.now());
    } catch (e) {
      this.cases.deleteCaseFiles(childId);
      throw e instanceof AppFailure ? e : new AppFailure('STORAGE_FAILED', 'The alignment could not be saved locally. Nothing was created.');
    }
    return result;
  }
}

function round(v: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function formatPair(a: string, b: string, width = 60): string {
  const lines: string[] = [];
  for (let i = 0; i < a.length; i += width) {
    const x = a.slice(i, i + width), y = b.slice(i, i + width);
    let mid = '';
    for (let k = 0; k < x.length; k++) mid += x[k] !== '-' && y[k] !== '-' && (x[k] as string).toUpperCase() === (y[k] as string).toUpperCase() ? '|' : ' ';
    lines.push(`A ${x}\n  ${mid}\nB ${y}`, '');
  }
  return lines.join('\n').trimEnd();
}
