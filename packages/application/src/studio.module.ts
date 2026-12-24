import 'reflect-metadata';
import { Global, Module, type DynamicModule, type OnModuleDestroy, Inject, Injectable } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { ProfilePaths, type WriteOps } from '@seqstudio/adapters';
import { JobService } from './jobs.service.js';
import { AnalysisService } from './analysis.service.js';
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
import { ExportService, WRITE_OPS } from './export.service.js';
import { GrantService } from './grants.service.js';
import { ImportService } from './import.service.js';
import { MarksService } from './marks.service.js';
import { ReviewService } from './review.service.js';
import type { ReviewProvider } from './review/provider.js';
import { StudioFacade } from './rpc.js';
import {
  BUILD, CLOCK, DIALOGS, EVENTS, FAULTS, IDS, PROFILE, PROVIDER_LIST, REVIEW_TIMEOUT, EventBus,
  type BuildInfo, type Clock, type DialogPort, type Faults, type IdSource,
} from './tokens.js';
import { FeatureService } from './features.service.js';
import { FlatExportService } from './flat-export.service.js';
import { FastqExportService } from './fastq-export.service.js';
import { Gff3ExportService } from './gff3-export.service.js';
import { AnnotationService } from './annotation.service.js';
import { ViewService } from './view.service.js';
import { RunLog } from './run-log.service.js';
import { ReportService } from './report.service.js';
import { PipelineService } from './pipeline.service.js';
import { ProjectService } from './project.service.js';

export interface StudioOptions {
  profileDir: string;
  dialogs: DialogPort;
  build: BuildInfo;
  faults?: Faults | null;
  writeOps?: WriteOps | null;
  clock?: Clock;
  ids?: IdSource;
  /** Extra review providers. Only honoured by a build of kind 'test'. */
  providers?: ReviewProvider[];
  reviewTimeoutMs?: number;
}

const defaultClock: Clock = { now: () => new Date().toISOString() };
const defaultIds: IdSource = { next: () => randomUUID().replace(/-/g, '').slice(0, 12) };

@Injectable()
class Lifecycle implements OnModuleDestroy {
  constructor(@Inject(CaseManager) private readonly cases: CaseManager) {}
  onModuleDestroy(): void {
    this.cases.closeAll();
  }
}

@Global()
@Module({})
class CoreModule {
  static register(o: StudioOptions): DynamicModule {
    return {
      module: CoreModule,
      providers: [
        { provide: PROFILE, useValue: new ProfilePaths(o.profileDir) },
        { provide: CLOCK, useValue: o.clock ?? defaultClock },
        { provide: IDS, useValue: o.ids ?? defaultIds },
        { provide: DIALOGS, useValue: o.dialogs },
        { provide: BUILD, useValue: o.build },
        { provide: FAULTS, useValue: o.faults ?? null },
        { provide: WRITE_OPS, useValue: o.writeOps ?? null },
        { provide: EVENTS, useValue: new EventBus() },
        { provide: PROVIDER_LIST, useValue: o.providers ?? [] },
        { provide: REVIEW_TIMEOUT, useValue: o.reviewTimeoutMs ?? null },
        CaseManager, GrantService, Lifecycle, JobService,
      ],
      exports: [PROFILE, CLOCK, IDS, DIALOGS, BUILD, FAULTS, WRITE_OPS, EVENTS, PROVIDER_LIST, REVIEW_TIMEOUT, CaseManager, GrantService, JobService],
    };
  }
}

/** The annotation of a case is read by editing (a change to a feature), the exports and the views, so it is shared. */
@Global()
@Module({ providers: [FeatureService], exports: [FeatureService] })
class FeatureModule {}
@Module({ providers: [ImportService], exports: [ImportService] })
class ImportModule {}
@Module({ providers: [EditService, BulkService, MarksService], exports: [EditService, BulkService, MarksService] })
class EditingModule {}
@Module({ imports: [ImportModule], providers: [RunLog, AnalysisService, TraceService, TraceCaseService, BlastService, BlastDatabaseService, MlTreeService, TreeOpsService, TreeFileService], exports: [RunLog, AnalysisService, TraceService, TraceCaseService, BlastService, BlastDatabaseService, MlTreeService, TreeOpsService, TreeFileService] })
class AnalysisModule {}
@Module({ imports: [EditingModule], providers: [ReviewService], exports: [ReviewService] })
class ReviewModule {}
@Module({ imports: [ReviewModule], providers: [ViewService, AnnotationService, ProjectService], exports: [ViewService, AnnotationService, ProjectService] })
class CasesModule {}
@Module({ imports: [CasesModule, AnalysisModule], providers: [ExportService, ReportService, PipelineService, FlatExportService, Gff3ExportService, FastqExportService], exports: [ExportService, ReportService, PipelineService] })
class ExportModule {}

@Module({})
class StudioModule {
  static register(o: StudioOptions): DynamicModule {
    return {
      module: StudioModule,
      imports: [CoreModule.register(o), FeatureModule, ImportModule, EditingModule, CasesModule, ExportModule, ReviewModule, AnalysisModule],
      providers: [StudioFacade],
      exports: [StudioFacade],
    };
  }
}

export interface Studio {
  facade: StudioFacade;
  events: EventBus;
  close(): Promise<void>;
}

/** Start the application as a NestJS standalone context. No port is opened. */
export async function createStudio(options: StudioOptions): Promise<Studio> {
  const app = await NestFactory.createApplicationContext(StudioModule.register(options), { logger: false, abortOnError: false });
  return {
    facade: app.get(StudioFacade),
    events: app.get<EventBus>(EVENTS),
    close: () => app.close(),
  };
}
