import type { ProfilePaths } from '@seqstudio/adapters';

export const PROFILE = Symbol('PROFILE');
export const CLOCK = Symbol('CLOCK');
export const IDS = Symbol('IDS');
export const DIALOGS = Symbol('DIALOGS');
export const BUILD = Symbol('BUILD');
export const FAULTS = Symbol('FAULTS');
export const EVENTS = Symbol('EVENTS');
export const PROVIDER_LIST = Symbol('PROVIDER_LIST');
export const REVIEW_TIMEOUT = Symbol('REVIEW_TIMEOUT');

export interface Clock {
  now(): string;
}
export interface IdSource {
  next(): string;
}

/** The native dialogs. The shell implements this; paths never leave trusted code. */
export interface DialogPort {
  pickOpen(multiple: boolean, kind?: 'sequence' | 'blast-database' | 'fasta' | 'newick' | 'blast-xml'): Promise<string[] | null>;
  pickSave(suggestedName: string, kind: 'fasta' | 'report' | 'backup' | 'case' | 'clustal' | 'phylip' | 'stockholm' | 'msf' | 'nexus' | 'genbank' | 'embl' | 'gff3' | 'fastq' | 'blast' | 'newick' | 'svg' | 'png' | 'html' | 'csv'): Promise<string | null>;
}

export interface BuildInfo {
  kind: 'production' | 'test';
  /** A test build may start without reopening the tabs of the last session. */
  resume?: boolean;
  version: string;
  runtime: { node: string; electron?: string; chrome?: string };
}

/** Test-only fault switches. Always null in production. */
export interface Faults {
  failCommits: number;
  failSourceWrites: number;
}

export type ProfileValue = ProfilePaths;

export interface StudioEvent {
  channel: 'case.changed' | 'job.progress';
  payload: Record<string, unknown>;
}
export class EventBus {
  private readonly listeners = new Set<(e: StudioEvent) => void>();
  on(fn: (e: StudioEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit(e: StudioEvent): void {
    for (const l of this.listeners) l(e);
  }
}
