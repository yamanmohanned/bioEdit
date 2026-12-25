import { Inject, Injectable } from '@nestjs/common';
import { findIqtree, ML_NUCLEOTIDE_MODELS, ML_PROTEIN_MODELS, IQTREE_MIN_VERSION, modelArgument, runIqtree, sha256, checkMlOptions, type MlModelChoice } from '@seqstudio/adapters';
import { leaves, outline, parseNewick, toNewick, type SeqRecord, type TreeNode } from '@seqstudio/domain';
import type { AnalysisResult, MlStatus, Request } from '@seqstudio/contracts';
import { CaseManager } from './case-manager.service.js';
import { JobService, type JobContext } from './jobs.service.js';
import { AppFailure } from './errors.js';
import { moleculeOf, withRecordIds } from './tree-view.js';
import { RunLog } from './run-log.service.js';

type MlReq = Request<'analysis.mlTree'>;

const NUCLEOTIDE = /^[ACGTNRYKMSWBDHV-]*$/;
const PROTEIN = /^[ACDEFGHIKLMNPQRSTVWYXBZ-]*$/;

/**
 * Maximum-likelihood trees made by an installed IQ-TREE (Milestone 3, D1). The program writes no likelihood code of its own: the
 * adapter runs IQ-TREE on the rows of the alignment and this service reads back what IQ-TREE wrote, refuses a result that is not a
 * tree of exactly these records, and labels the result with the program, its version, the model, the seed and the log-likelihood.
 * Nothing is written to the case.
 */
@Injectable()
export class MlTreeService {
  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(JobService) private readonly jobs: JobService,
    @Inject(RunLog) private readonly log: RunLog,
  ) {}

  status(): MlStatus {
    const i = findIqtree();
    return {
      available: i.path !== null && i.problems.length === 0, program: 'IQ-TREE', version: i.version, problems: i.problems,
      minVersion: IQTREE_MIN_VERSION.join('.'), nucleotideModels: [...ML_NUCLEOTIDE_MODELS], proteinModels: [...ML_PROTEIN_MODELS],
    };
  }

  async run(req: MlReq, rerunOf: string | null = null): Promise<AnalysisResult> {
    const result = await this.jobs.run(req.jobId, 'Building a maximum-likelihood tree with IQ-TREE', (job) => this.task(req, job));
    // the run is kept with the program that did the work and its version: IQ-TREE, not Sequence Studio
    const oc = this.cases.load(req.caseId);
    const state = this.cases.stateOf(oc, result.revision);
    const byId = new Map(state.records.map((r) => [r.id, r] as const));
    const inputs = (req.recordIds ?? state.records.map((r) => r.id)).map((id) => byId.get(id)).filter((r): r is SeqRecord => r !== undefined);
    const { caseId: _c, revision: _r, jobId: _j, ...asked } = req;
    return this.log.keep({
      caseId: req.caseId, asked: { channel: 'analysis.mlTree', request: asked }, inputs, result, rerunOf,
      engine: { name: 'IQ-TREE', version: String(result.parameters['programVersion'] ?? 'unknown') },
    });
  }

  private async task(req: MlReq, job: JobContext): Promise<AnalysisResult> {
    const t0 = Date.now();
    const inst = findIqtree();
    if (inst.path === null || inst.problems.length > 0) {
      throw new AppFailure('UNSUPPORTED', inst.problems[0] ?? 'IQ-TREE is not available.', 'Install IQ-TREE 2 (https://iqtree.github.io/) and start the program again; it is found on PATH.');
    }
    const oc = this.cases.load(req.caseId);
    const rev = req.revision === 'head' ? oc.history.head : req.revision;
    const state = this.cases.stateOf(oc, rev);
    if (!state.aligned) throw new AppFailure('UNSUPPORTED', 'A tree needs an alignment.', 'Align the records first (Tools, Align).');
    const byId = new Map(state.records.map((r) => [r.id, r] as const));
    const recs: SeqRecord[] = (req.recordIds ?? state.records.map((r) => r.id)).map((id) => {
      const r = byId.get(id);
      if (!r) throw new AppFailure('UNKNOWN_RECORD', 'One of the selected records does not exist in this revision.');
      return r;
    });
    if (new Set(recs.map((r) => r.id)).size !== recs.length) throw new AppFailure('BAD_REQUEST', 'A record was chosen twice.');
    if (recs.length < 3) throw new AppFailure('OUT_OF_RANGE', 'A maximum-likelihood tree needs at least three records.');
    const molecule = moleculeOf(recs.map((r) => r.row));
    const model: MlModelChoice = req.model.kind === 'auto' ? { kind: 'auto' } : { kind: 'fixed', name: req.model.name, gamma: req.model.gamma, invariant: req.model.invariant };
    const options = { molecule, model, seed: req.seed, ...(req.bootstrap ? { bootstrap: { replicates: req.bootstrap.replicates } } : {}) };
    const bad = checkMlOptions(options, recs.length);
    if (bad) throw new AppFailure(bad.startsWith('A bootstrap') || bad.includes('model') ? 'UNSUPPORTED' : 'OUT_OF_RANGE', bad, molecule === 'nucleotide' ? 'These records read as nucleotides.' : 'These records read as protein.');

    // ---- the rows as IQ-TREE will read them: upper case, RNA written as DNA, nothing it could take for something else
    const warnings: string[] = [];
    const names = recs.map((r) => this.cases.headerOf(oc, state, r.id));
    const counts = new Map<string, number>();
    for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
    const labels = names.map((n, i) => ((counts.get(n) ?? 0) > 1 ? `${n} (row ${i + 1})` : n));
    let uracils = 0;
    const rows = recs.map((r, i) => {
      let row = r.row.toUpperCase();
      if (molecule === 'nucleotide' && row.includes('U')) { uracils += (row.match(/U/g) ?? []).length; row = row.replace(/U/g, 'T'); }
      const ok = molecule === 'nucleotide' ? NUCLEOTIDE : PROTEIN;
      if (!ok.test(row)) {
        const ch = [...row].find((c) => !ok.test(c)) as string;
        throw new AppFailure('UNSUPPORTED', `The row of “${labels[i]}” has the symbol “${ch}”, which is not a ${molecule} residue or ambiguity code that IQ-TREE is given here.`, 'Edit the symbol or leave the record out.');
      }
      if (!/[^-]/.test(row)) throw new AppFailure('UNSUPPORTED', `The row of “${labels[i]}” has only gaps, so it says nothing about a tree.`, 'Leave the record out.');
      return row;
    });
    if (uracils > 0) warnings.push(`${uracils.toLocaleString('en-US')} U in the rows were given to IQ-TREE as T (it reads DNA).`);
    job.check();

    const run = await runIqtree(inst, rows, options, { signal: job.signal, progress: (d, t) => job.progress(d, t) }).catch((e: unknown) => {
      // a failure that happens after Stop was pressed is reported by the job service as a stop
      throw new AppFailure('ENGINE_FAILED', e instanceof Error ? e.message : 'IQ-TREE failed.', 'The alignment and the settings were not changed. See the message above for what IQ-TREE said.');
    });
    job.check();

    // ---- what IQ-TREE wrote must be one tree whose leaves are exactly the rows that were sent
    let parsed;
    try { parsed = parseNewick(run.tree); } catch (e) { throw new AppFailure('ENGINE_FAILED', `The tree IQ-TREE wrote could not be read: ${e instanceof Error ? e.message : 'not Newick'} Nothing was used.`); }
    if (parsed.length !== 1) throw new AppFailure('ENGINE_FAILED', `IQ-TREE wrote ${parsed.length} trees where one was expected. Nothing was used.`);
    const tree = (parsed[0] as (typeof parsed)[number]);
    const sent = recs.map((_, i) => `s${i + 1}`);
    if (tree.leaves.length !== sent.length || !sent.every((n) => tree.leaves.includes(n))) {
      throw new AppFailure('ENGINE_FAILED', 'The leaves of the tree IQ-TREE wrote are not the records that were sent. Nothing was used.');
    }
    if (!tree.hasLengths) throw new AppFailure('ENGINE_FAILED', 'The tree IQ-TREE wrote has no branch lengths. Nothing was used.');
    if (tree.negativeLengths > 0) throw new AppFailure('ENGINE_FAILED', 'The tree IQ-TREE wrote has a negative branch length, which a likelihood tree cannot have. Nothing was used.');
    if (Boolean(req.bootstrap) !== tree.hasSupport) {
      throw new AppFailure('ENGINE_FAILED', req.bootstrap ? 'IQ-TREE was asked for bootstrap support and the tree has none. Nothing was used.' : 'The tree has support values that were not asked for. Nothing was used.');
    }
    const rename = (n: TreeNode): void => {
      if (n.children.length === 0) n.name = labels[sent.indexOf(n.name as string)] as string;
      else n.children.forEach(rename);
    };
    rename(tree.root);
    const leafIds = new Map(labels.map((l, i) => [l, (recs[i] as SeqRecord).id] as const));
    const view = withRecordIds(tree.root, leafIds);
    if (leaves(tree.root).length !== recs.length) throw new AppFailure('ENGINE_FAILED', 'The tree has lost a record. Nothing was used.');

    const sites = (rows[0] as string).length;
    const used = modelArgument(model);
    const supportText = req.bootstrap
      ? `Numbers on inner nodes are ultrafast bootstrap approximation values (UFBoot2, Hoang et al. 2018): ${req.bootstrap.replicates.toLocaleString('en-US')} replicates, seed ${req.seed}. They are percentages but are not the same as the standard bootstrap of the distance tree: IQ-TREE advises reading 95 or more as reliable, where a standard bootstrap is usually read from about 70. `
      : 'There are no support values. ';
    const modelText = model.kind === 'auto'
      ? `The model was chosen by ModelFinder (Kalyaanamoorthy et al. 2017) among the models it tested, as the best by the Bayesian information criterion: ${run.report.bestFit ?? run.report.model} (written by IQ-TREE as ${run.report.model}). `
      : `The model was chosen by the person: ${used}; IQ-TREE writes it as ${run.report.model} (+F means base frequencies counted in the alignment, +G4 gamma-distributed rates in four categories, +I a share of invariable sites). `;
    const warns = [...warnings];
    if (run.notes.length > 0) warns.push(...run.notes.slice(0, 5).map((n) => `IQ-TREE: ${n.replace(/^(NOTE|WARNING):\s*/, '')}`));
    return {
      task: 'mltree', caseId: req.caseId, revision: rev, inputDigest: sha256(recs.map((r) => `${r.header.length}:${r.header}${r.row.length}:${r.row}`).join('\n')),
      algorithm: `maximum-likelihood tree by IQ-TREE ${run.version}`,
      parameters: {
        program: 'IQ-TREE', programVersion: run.version, model: run.report.model, modelAsked: used, ...(run.report.bestFit ? { modelFinderChose: run.report.bestFit } : {}),
        logLikelihood: run.report.logLikelihood, seed: req.seed, ...(req.bootstrap ? { ultrafastBootstrapReplicates: req.bootstrap.replicates } : {}),
        records: recs.length, sites, molecule, commandLine: `iqtree ${run.argv.join(' ')}`, threads: 1,
      },
      elapsedMs: Date.now() - t0,
      definition: `Maximum-likelihood tree made by IQ-TREE ${run.version} (Minh et al. 2020), not by Sequence Studio, from the ${recs.length} rows of this alignment (${sites.toLocaleString('en-US')} columns) under the ${run.report.model} substitution model. `
        + `IQ-TREE searches for the tree with the highest likelihood by a heuristic (nearest-neighbour interchange from several starting trees), so the tree is a good tree and not a proven best one, and another seed can give another tree (seed ${req.seed} here, one thread). `
        + `Log-likelihood of the tree: ${run.report.logLikelihood}. Branch lengths are in expected substitutions per site under the model. The tree is unrooted (written with a three-way split at the top); the position of a root is not claimed. `
        + modelText + supportText
        + 'A gap or an ambiguity code is treated by IQ-TREE as missing data. Sequence Studio checked that the tree has exactly these records as leaves and that IQ-TREE’s report is for this alignment; it did not recompute the likelihood. The tree describes this alignment; it is not a tested phylogeny.',
      warnings: warns, table: null,
      blocks: [{ title: 'Newick', text: toNewick(tree.root) }, { title: 'Outline (branch length in brackets)', text: outline(tree.root) }],
      tree: view,
    };
  }
}
