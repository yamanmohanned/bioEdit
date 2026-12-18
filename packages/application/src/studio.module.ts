import 'reflect-metadata';
import { Global, Module, type DynamicModule, type OnModuleDestroy, Inject, Injectable } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { ProfilePaths, type WriteOps } from '@seqstudio/adapters';
import { CaseManager } from './case-manager.service.js';
import { EditService } from './edit.service.js';
import { ExportService, WRITE_OPS } from './export.service.js';
import { GrantService } from './grants.service.js';
import { ImportService } from './import.service.js';
import { ReviewService } from './review.service.js';
import { StudioFacade } from './rpc.js';
import {
  BUILD, CLOCK, DIALOGS, EVENTS, FAULTS, IDS, PROFILE, EventBus,
  type BuildInfo, type Clock, type DialogPort, type Faults, type IdSource,
} from './tokens.js';
import { ViewService } from './view.service.js';

export interface StudioOptions {
  profileDir: string;
  dialogs: DialogPort;
  build: BuildInfo;
  faults?: Faults | null;
  writeOps?: WriteOps | null;
  clock?: Clock;
  ids?: IdSource;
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
        CaseManager, GrantService, Lifecycle,
      ],
      exports: [PROFILE, CLOCK, IDS, DIALOGS, BUILD, FAULTS, WRITE_OPS, EVENTS, CaseManager, GrantService],
    };
  }
}

@Module({ providers: [ImportService], exports: [ImportService] })
class ImportModule {}
@Module({ providers: [EditService], exports: [EditService] })
class EditingModule {}
@Module({ providers: [ViewService], exports: [ViewService] })
class CasesModule {}
@Module({ providers: [ExportService], exports: [ExportService] })
class ExportModule {}
@Module({ providers: [ReviewService], exports: [ReviewService] })
class ReviewModule {}

@Module({})
class StudioModule {
  static register(o: StudioOptions): DynamicModule {
    return {
      module: StudioModule,
      imports: [CoreModule.register(o), ImportModule, EditingModule, CasesModule, ExportModule, ReviewModule],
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
