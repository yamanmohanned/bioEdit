import { Inject, Injectable } from '@nestjs/common';
import { channels, isChannel, CONTRACT_VERSION, type AppInfo, type ChannelName, type Result } from '@seqstudio/contracts';
import { AnalysisService } from './analysis.service.js';
import { JobService } from './jobs.service.js';
import { TraceService } from './trace.service.js';
import { TraceCaseService } from './trace-case.service.js';
import { BlastService } from './blast.service.js';
import { MlTreeService } from './ml-tree.service.js';
import { TreeOpsService } from './tree-ops.service.js';
import { BlastDatabaseService } from './blast-db.service.js';
import { TreeFileService } from './tree-file.service.js';
import { BulkService } from './bulk.service.js';
import { CaseManager } from './case-manager.service.js';
import { EditService } from './edit.service.js';
import { toAppError } from './errors.js';
import { ExportService } from './export.service.js';
import { ReportService } from './report.service.js';
import { PipelineService } from './pipeline.service.js';
import { ProjectService } from './project.service.js';
import { GrantService } from './grants.service.js';
import { ImportService } from './import.service.js';
import { MarksService } from './marks.service.js';
import { ReviewService } from './review.service.js';
import { BUILD, type BuildInfo } from './tokens.js';
import { FeatureService } from './features.service.js';
import { AnnotationService } from './annotation.service.js';
import { ViewService } from './view.service.js';

type Handler = (req: never) => unknown;

/**
 * The single entry point for the shell. A channel must be in the contract allowlist, its request must
 * pass the runtime schema, and every failure is returned as a typed error, never as a stack trace.
 */
@Injectable()
export class StudioFacade {
  private readonly handlers: Partial<Record<ChannelName, Handler>>;

  constructor(
    @Inject(GrantService) readonly grants: GrantService,
    @Inject(ImportService) private readonly imports: ImportService,
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(ViewService) private readonly views: ViewService,
    @Inject(FeatureService) private readonly features: FeatureService,
    @Inject(AnnotationService) private readonly annotations: AnnotationService,
    @Inject(EditService) private readonly edits: EditService,
    @Inject(ExportService) private readonly exports: ExportService,
    @Inject(ReportService) private readonly reports: ReportService,
    @Inject(PipelineService) private readonly pipeline: PipelineService,
    @Inject(ProjectService) private readonly projects: ProjectService,
    @Inject(ReviewService) private readonly reviews: ReviewService,
    @Inject(BulkService) private readonly bulk: BulkService,
    @Inject(MarksService) private readonly marks: MarksService,
    @Inject(AnalysisService) private readonly analysis: AnalysisService,
    @Inject(TraceService) private readonly traces: TraceService,
    @Inject(TraceCaseService) private readonly traceCases: TraceCaseService,
    @Inject(BlastService) private readonly blast: BlastService,
    @Inject(MlTreeService) private readonly ml: MlTreeService,
    @Inject(TreeOpsService) private readonly treeOps: TreeOpsService,
    @Inject(BlastDatabaseService) private readonly blastDbs: BlastDatabaseService,
    @Inject(TreeFileService) private readonly treeFiles: TreeFileService,
    @Inject(JobService) private readonly jobs: JobService,
    @Inject(BUILD) private readonly build: BuildInfo,
  ) {
    const h = <C extends ChannelName>(fn: (r: ReqOf<C>) => unknown) => fn as unknown as Handler;
    this.handlers = {
      'app.info': h<'app.info'>(() => this.info()),
      'files.pickOpen': h<'files.pickOpen'>((r) => this.grants.pickOpen(r.multiple ?? false, r.kind)),
      'files.takeLaunch': h<'files.takeLaunch'>(() => this.grants.takeLaunch()),
      'files.pickSave': h<'files.pickSave'>((r) => this.grants.pickSave(r.suggestedName, r.kind)),
      'cases.list': h<'cases.list'>(() => this.views.list()),
      'cases.open': h<'cases.open'>((r) => this.views.open(r.caseId)),
      'cases.rename': h<'cases.rename'>((r) => this.views.rename(r.caseId, r.alias)),
      'cases.pin': h<'cases.pin'>((r) => this.views.pin(r.caseId, r.pinned)),
      'cases.verifySource': h<'cases.verifySource'>((r) => this.views.verifySource(r.caseId)),
      'cases.locateSource': h<'cases.locateSource'>((r) => this.views.locateSource(r.caseId, r.grantId)),
      'import.preview': h<'import.preview'>((r) => this.imports.preview(r.grantId, r.jobId)),
      'job.cancel': h<'job.cancel'>((r) => ({ cancelled: this.jobs.cancel(r.jobId) })),
      'import.revalidate': h<'import.revalidate'>((r) => this.imports.revalidate(r.previewId, r.aligned, r.alphabet, r.alignment)),
      'import.commit': h<'import.commit'>((r) => this.imports.commit(r.previewId, r.aligned, r.alphabet, r.alias, r.alignment)),
      'sample.open': h<'sample.open'>(() => this.imports.sample()),
      'import.batch': h<'import.batch'>((r) => this.imports.batch(r.grantIds, r.commit, r.assumeAlphabet, r.jobId)),
      'case.window': h<'case.window'>((r) => this.views.window(r.caseId, r.revision, r.rowStart, r.rowEnd, r.colStart, r.colEnd)),
      'case.locate': h<'case.locate'>((r) => this.views.locate(r.caseId, r.revision, r.recordId, r.sequence)),
      'case.quality': h<'case.quality'>((r) => this.views.quality(r.caseId, r.revision, r.recordId, r.start, r.end)),
      'case.readout': h<'case.readout'>((r) => this.views.readout(r.caseId, r.revision, r.recordId, r.column)),
      'case.overview': h<'case.overview'>((r) => this.views.overview(r.caseId, r.revision, r.bins)),
      'edit.preview': h<'edit.preview'>((r) => this.edits.preview(r.caseId, r.baseRevision, r.operation)),
      'edit.commit': h<'edit.commit'>((r) => this.edits.commit(r)),
      'edit.undo': h<'edit.undo'>((r) => this.edits.undo(r.caseId, r.baseRevision)),
      'edit.redo': h<'edit.redo'>((r) => this.edits.redo(r.caseId, r.baseRevision)),
      'history.list': h<'history.list'>((r) => this.edits.list(r.caseId)),
      'history.restore': h<'history.restore'>((r) => this.edits.restore(r)),
      'history.label': h<'history.label'>((r) => this.edits.label(r.caseId, r.revision, r.label)),
      'history.compare': h<'history.compare'>((r) => this.edits.compare(r.caseId, r.revision, r.against)),
      'view.save': h<'view.save'>((r) => this.views.saveView(r.caseId, r.view)),
      'workspace.save': h<'workspace.save'>((r) => this.views.saveWorkspace(r)),
      'workspace.load': h<'workspace.load'>(() => this.views.loadWorkspace()),
      'projects.list': h<'projects.list'>(() => this.projects.list()),
      'projects.get': h<'projects.get'>((r) => this.projects.get(r.projectId)),
      'projects.create': h<'projects.create'>((r) => this.projects.create(r.name)),
      'projects.rename': h<'projects.rename'>((r) => this.projects.rename(r.projectId, r.name)),
      'projects.delete': h<'projects.delete'>((r) => this.projects.delete(r.projectId)),
      'projects.addCase': h<'projects.addCase'>((r) => this.projects.addCase(r.projectId, r.caseId, r.role)),
      'projects.setMember': h<'projects.setMember'>((r) => this.projects.setMember(r.projectId, r.caseId, r.role, r.associatedWith)),
      'projects.removeCase': h<'projects.removeCase'>((r) => this.projects.removeCase(r.projectId, r.caseId)),
      'cases.find': h<'cases.find'>((r) => this.projects.find(r.query)),
      'filters.list': h<'filters.list'>(() => this.projects.filters()),
      'filters.save': h<'filters.save'>((r) => this.projects.saveFilter(r.name, r.query)),
      'filters.delete': h<'filters.delete'>((r) => this.projects.deleteFilter(r.filterId)),
      'pipeline.status': h<'pipeline.status'>((r) => this.pipeline.status(r.caseId)),
      'pipeline.set': h<'pipeline.set'>((r) => this.pipeline.set(r.caseId, r.step, r.state, r.note ?? '')),
      'search.run': h<'search.run'>((r) => this.views.search(r.caseId, r.revision, r.query, r.scope, r.caseSensitive)),
      'case.step': h<'case.step'>((r) => this.views.step(r.caseId, r.revision, r.recordId, r.from, r.direction === 'next' ? 1 : -1, r.kind)),
      'motif.find': h<'motif.find'>((r) => this.views.motif(r.caseId, r.revision, r.pattern, r.bothStrands, r.ambiguity)),
      'match.find': h<'match.find'>((r) => this.bulk.find(r)),
      'bulk.preview': h<'bulk.preview'>((r) => this.bulk.preview(r)),
      'gaps.preview': h<'gaps.preview'>((r) => this.bulk.previewGaps(r)),
      'bulk.commit': h<'bulk.commit'>((r) => this.bulk.commit(r)),
      'copy.preview': h<'copy.preview'>((r) => this.marks.previewCopy(r.caseId, r.revision, r.scope)),
      'copy.removeGaps': h<'copy.removeGaps'>((r) => this.marks.removeGapsInCopy(r)),
      'protect.list': h<'protect.list'>((r) => this.bulk.listProtections(r.caseId, r.revision)),
      'protect.add': h<'protect.add'>((r) => this.bulk.addProtection(r)),
      'protect.remove': h<'protect.remove'>((r) => this.bulk.removeProtection(r.caseId, r.protectionId)),
      'marks.window': h<'marks.window'>((r) => this.marks.window(r)),
      'marks.step': h<'marks.step'>((r) => this.marks.step(r)),
      'reference.differences': h<'reference.differences'>((r) => this.views.referenceDifferences(r.caseId, r.revision, r.referenceId)),
      'features.list': h<'features.list'>((r) => this.features.list(r.caseId, r.revision)),
      'features.draft': h<'features.draft'>((r) => this.features.draft(r.caseId, r.revision, r.recordId, r.ref, r.colStart !== undefined && r.colEnd !== undefined ? { start: Math.min(r.colStart, r.colEnd), end: Math.max(r.colStart, r.colEnd) } : null)),
      'annotation.preview': h<'annotation.preview'>((r) => this.annotations.preview(r.caseId, r.grantId)),
      'annotation.check': h<'annotation.check'>((r) => this.annotations.check(r.caseId, r.previewId, r.choices)),
      'annotation.attach': h<'annotation.attach'>((r) => this.annotations.attach(r.caseId, r.previewId, r.choices)),
      'annotation.remove': h<'annotation.remove'>((r) => this.annotations.remove(r.caseId, r.annotationId)),
      'bookmarks.list': h<'bookmarks.list'>((r) => this.views.bookmarks(r.caseId)),
      'bookmarks.add': h<'bookmarks.add'>((r) => this.views.addBookmark(r.caseId, r.revision, r.recordId, r.column, r.note)),
      'bookmarks.update': h<'bookmarks.update'>((r) => this.views.updateBookmark(r.caseId, r.bookmarkId, r.note, r.resolved)),
      'bookmarks.relocate': h<'bookmarks.relocate'>((r) => this.views.relocateBookmark(r.caseId, r.revision, r.bookmarkId, r.recordId, r.column)),
      'bookmarks.delete': h<'bookmarks.delete'>((r) => this.views.deleteBookmark(r.caseId, r.bookmarkId)),
      'analysis.run': h<'analysis.run'>((r) => this.analysis.run(r.caseId, r.revision, r.request, r.jobId)),
      'report.write': h<'report.write'>((r) => this.reports.write(r)),
      'analysis.runs': h<'analysis.runs'>((r) => this.analysis.runs(r.caseId)),
      'analysis.runResult': h<'analysis.runResult'>((r) => this.analysis.runResult(r.caseId, r.runId)),
      'analysis.rerun': h<'analysis.rerun'>((r) => this.analysis.rerun(r.caseId, r.runId, r.jobId)),
      'trace.open': h<'trace.open'>((r) => this.traces.open(r.grantId, r.encoding)),
      'trace.fastqTrim': h<'trace.fastqTrim'>((r) => this.traces.fastqTrim(r.grantId, r.encoding, r.params)),
      'trace.fastqSave': h<'trace.fastqSave'>((r) => this.traces.fastqSave(r.grantId, r.saveGrantId, r.encoding, r.params, r.overwrite ?? false)),
      'trace.fastqEditView': h<'trace.fastqEditView'>((r) => this.traces.fastqEditView(r.grantId, r.encoding, r.readIndex, r.ops)),
      'trace.fastqEditSave': h<'trace.fastqEditSave'>((r) => this.traces.fastqEditSave(r.grantId, r.saveGrantId, r.reportGrantId, r.encoding, r.edits, r.declaredQuality, r.overwrite ?? false)),
      'trace.pairTrim': h<'trace.pairTrim'>((r) => this.traces.pairTrim(r.grantId, r.mateGrantId, r.encoding, r.params)),
      'trace.pairSave': h<'trace.pairSave'>((r) => this.traces.pairSave(r.grantId, r.mateGrantId, r.saveGrantId, r.mateSaveGrantId, r.encoding, r.params)),
      'trace.fastqCase': h<'trace.fastqCase'>((r) => this.traces.fastqCase(r.grantId, r.encoding, r.params)),
      'trace.baseCallCase': h<'trace.baseCallCase'>((r) => this.traces.baseCallCase(r.grantId)),
      'trace.caseSamples': h<'trace.caseSamples'>((r) => this.traceCases.samples(r.caseId)),
      'trace.caseCalls': h<'trace.caseCalls'>((r) => this.traceCases.calls(r.caseId, r.revision, r.recordId)),
      'analysis.engines': h<'analysis.engines'>(() => this.analysis.engines()),
      'analysis.blastStatus': h<'analysis.blastStatus'>(() => this.blast.status()),
      'analysis.blast': h<'analysis.blast'>((r) => this.blast.run(r)),
      'analysis.treeImport': h<'analysis.treeImport'>((r) => this.treeFiles.import(r.caseId, r.grantId)),
      'analysis.treeImage': h<'analysis.treeImage'>((r) => this.treeFiles.saveImage(r)),
      'analysis.treeSave': h<'analysis.treeSave'>((r) => this.treeFiles.save(r.newick, r.saveGrantId, r.overwrite ?? false)),
      'analysis.treeRoot': h<'analysis.treeRoot'>((r) => this.treeOps.root(r)),
      'analysis.treeCompare': h<'analysis.treeCompare'>((r) => this.treeOps.compare(r.a, r.b)),
      'analysis.mlStatus': h<'analysis.mlStatus'>(() => this.ml.status()),
      'analysis.mlTree': h<'analysis.mlTree'>((r) => this.ml.run(r)),
      'analysis.blastImport': h<'analysis.blastImport'>((r) => this.blast.import(r)),
      'analysis.blastDbList': h<'analysis.blastDbList'>(() => this.blastDbs.list()),
      'analysis.blastDbBuild': h<'analysis.blastDbBuild'>((r) => this.blastDbs.build(r)),
      'analysis.blastDbRemove': h<'analysis.blastDbRemove'>((r) => this.blastDbs.remove(r.dbId)),
      'analysis.blastHitCase': h<'analysis.blastHitCase'>((r) => this.blast.hitCase(r)),
      'analysis.blastLocate': h<'analysis.blastLocate'>((r) => this.blast.locate(r.resultId, r.revision)),
      'analysis.blastSave': h<'analysis.blastSave'>((r) => this.blast.save(r.resultId, r.saveGrantId, r.overwrite ?? false)),
      'analysis.measures': h<'analysis.measures'>((r) => this.analysis.measures(r.caseId, r.revision, r.referenceId)),
      'groups.schemes': h<'groups.schemes'>((r) => this.analysis.groupSchemes(r.alphabet)),
      'groups.composition': h<'groups.composition'>((r) => this.analysis.groupComposition(r.caseId, r.revision, r.schemeId, r.recordId)),
      'groups.step': h<'groups.step'>((r) => this.views.stepGroups(r.caseId, r.revision, r.recordId, r.from, r.direction === 'next' ? 1 : -1, r.schemeId, r.groupIds)),
      'analysis.align': h<'analysis.align'>((r) => this.analysis.align(r)),
      'export.run': h<'export.run'>((r) => this.exports.run(r)),
      'backup.create': h<'backup.create'>((r) => this.exports.createBackup(r.caseId, r.grantId)),
      'backup.restore': h<'backup.restore'>((r) => this.exports.restoreBackup(r.grantId)),
      'review.providers': h<'review.providers'>(() => this.reviews.providers()),
      'review.run': h<'review.run'>((r) => this.reviews.run(r)),
      'review.list': h<'review.list'>((r) => this.reviews.list(r.caseId)),
      'review.preview': h<'review.preview'>((r) => this.reviews.preview(r)),
      'review.decide': h<'review.decide'>((r) => this.reviews.decide(r)),
    };
  }

  private info(): AppInfo {
    return {
      name: 'Sequence Studio', version: this.build.version, contract: CONTRACT_VERSION, runtime: this.build.runtime,
      offline: true, assistance: 'off', buildKind: this.build.kind, resumeOnStart: this.build.kind === 'production' || this.build.resume !== false,
    };
  }

  async handle(channel: unknown, payload: unknown): Promise<Result<unknown>> {
    if (!isChannel(channel)) {
      return { ok: false, error: { code: 'UNKNOWN_CHANNEL', message: 'That operation is not available.' } };
    }
    const parsed = channels[channel].safeParse(payload ?? {});
    if (!parsed.success) {
      return {
        ok: false,
        error: { code: 'BAD_REQUEST', message: 'The request was not valid.', detail: { fields: parsed.error.issues.slice(0, 5).map((i) => i.path.join('.')) } },
      };
    }
    const fn = this.handlers[channel];
    if (!fn) return { ok: false, error: { code: 'UNSUPPORTED', message: 'That operation is not available in this build.' } };
    try {
      const data = await (fn as (r: unknown) => unknown)(parsed.data);
      return { ok: true, data: data ?? null };
    } catch (e) {
      return { ok: false, error: toAppError(e) };
    }
  }

  /** Test and shell helper: release every database handle. */
  shutdown(): void {
    this.cases.closeAll();
  }
}

type ReqOf<C extends ChannelName> = import('@seqstudio/contracts').Request<C>;
