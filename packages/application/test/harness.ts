import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStudio, type DialogPort, type Faults, type Studio, type StudioOptions } from '@seqstudio/application';
import type { ChannelName, Request, Result } from '@seqstudio/contracts';

export const A01_TEXT = '>row-a\nAC-GTNA\n>row-b\nACTGTCA\n';

export interface Harness {
  studio: Studio;
  profile: string;
  work: string;
  dialogs: ScriptedDialogs;
  call<T = unknown>(channel: ChannelName, payload?: Record<string, unknown>): Promise<Result<T>>;
  ok<T = unknown>(channel: ChannelName, payload?: Record<string, unknown>): Promise<T>;
  openGrant(path: string): string;
  saveGrant(path: string): string;
  restart(): Promise<void>;
  close(): Promise<void>;
}

export class ScriptedDialogs implements DialogPort {
  open: string[] | null = null;
  save: string | null = null;
  async pickOpen(): Promise<string[] | null> {
    return this.open;
  }
  async pickSave(): Promise<string | null> {
    return this.save;
  }
}

let counter = 0;
const ids = { next: () => `t${(++counter).toString(36).padStart(6, '0')}` };

export function tempDir(prefix = 'sstudio-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function writeFixture(dir: string, name: string, content: string | Buffer): string {
  const p = join(dir, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(p, content);
  return p;
}

export async function startHarness(opts: { profile?: string; work?: string; faults?: Faults | null; extra?: Partial<StudioOptions> } = {}): Promise<Harness> {
  const profile = opts.profile ?? tempDir('sstudio-profile-');
  const work = opts.work ?? tempDir('sstudio-work-');
  const dialogs = new ScriptedDialogs();
  const make = () =>
    createStudio({
      profileDir: profile,
      dialogs,
      build: { kind: 'test', version: '0.0.0-test', runtime: { node: process.versions.node } },
      faults: opts.faults ?? null,
      ids,
      ...opts.extra,
    });
  const h: Harness = {
    studio: await make(),
    profile,
    work,
    dialogs,
    call: (channel, payload = {}) => h.studio.facade.handle(channel, payload) as Promise<Result<never>>,
    async ok(channel, payload = {}) {
      const r = await h.studio.facade.handle(channel, payload);
      if (!r.ok) throw new Error(`${channel} failed: ${r.error.code}: ${r.error.message}`);
      return r.data as never;
    },
    openGrant: (path) => h.studio.facade.grants.grantOpen(path).grantId,
    saveGrant: (path) => h.studio.facade.grants.grantSave(path).grantId,
    async restart() {
      await h.studio.close();
      h.studio = await make();
    },
    close: () => h.studio.close(),
  };
  return h;
}

export type Req<C extends ChannelName> = Request<C>;

export async function importText(
  h: Harness, name: string, text: string | Buffer, opts: { aligned?: boolean; alphabet?: 'dna' | 'rna' | 'protein' | 'unknown' } = {},
): Promise<{ caseId: string; summary: import('@seqstudio/contracts').CaseSummary }> {
  const path = writeFixture(h.work, name, text);
  const preview = await h.ok<import('@seqstudio/contracts').ImportPreview>('import.preview', { grantId: h.openGrant(path) });
  const { caseId } = await h.ok<{ caseId: string }>('import.commit', {
    previewId: preview.previewId, aligned: opts.aligned ?? true, alphabet: opts.alphabet ?? 'dna',
  });
  const summary = await h.ok<import('@seqstudio/contracts').CaseSummary>('cases.open', { caseId });
  return { caseId, summary };
}
