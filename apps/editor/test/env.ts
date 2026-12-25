/**
 * A real application core behind the editor store, with no Electron and no DOM. The page talks to the core only through
 * `window.studio.invoke`, so tests install a bridge that calls the same facade the desktop shell calls. Individual calls can be
 * held back, to make an answer arrive late exactly where a late answer used to cause harm.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStudio, type DialogPort, type Studio } from '@seqstudio/application';
import type { ChannelName, ImportPreview, Result } from '@seqstudio/contracts';
import { store } from '../src/store';

class NoDialogs implements DialogPort {
  async pickOpen(): Promise<string[] | null> {
    return null;
  }
  async pickSave(): Promise<string | null> {
    return null;
  }
}

export interface Hold {
  /** Resolves when the held call has reached the bridge (and been answered by the core, but not yet returned to the page). */
  reached: Promise<void>;
  release(): void;
}

interface Pending {
  channel: ChannelName;
  match: (payload: unknown) => boolean;
  used: boolean;
  gate: Promise<void>;
  open(): void;
  arrive(): void;
}

let counter = 0;

export class Env {
  studio!: Studio;
  readonly work = mkdtempSync(join(tmpdir(), 'sstudio-editor-work-'));
  private readonly profile = mkdtempSync(join(tmpdir(), 'sstudio-editor-profile-'));
  private holds: Pending[] = [];
  private inFlight = 0;
  private closed = false;

  static async start(): Promise<Env> {
    const env = new Env();
    env.studio = await createStudio({
      profileDir: env.profile,
      dialogs: new NoDialogs(),
      build: { kind: 'test', version: '0.0.0-test', runtime: { node: process.versions.node } },
      faults: null,
      ids: { next: () => `e${(++counter).toString(36).padStart(6, '0')}` },
    });
    Object.assign(globalThis, {
      window: {
        studio: {
          invoke: (channel: ChannelName, payload?: unknown) => env.invoke(channel, payload),
          onEvent: () => () => undefined,
          grantDroppedFile: async () => ({ ok: false, error: { code: 'INTERNAL', message: 'not available in tests' } }),
        },
      },
    });
    resetStore();
    return env;
  }

  private async invoke(channel: ChannelName, payload?: unknown): Promise<Result<unknown>> {
    if (this.closed) return new Promise(() => undefined);
    this.inFlight++;
    try {
      const hold = this.holds.find((h) => !h.used && h.channel === channel && h.match(payload ?? {}));
      if (hold) hold.used = true;
      const result = (await this.studio.facade.handle(channel, payload ?? {})) as Result<unknown>;
      if (hold) {
        hold.arrive();
        await hold.gate;
      }
      return result;
    } finally {
      this.inFlight--;
    }
  }

  /** Hold back the answer of the next matching call until `release()`. The core still handles the request at once. */
  hold(channel: ChannelName, match: (payload: unknown) => boolean = () => true): Hold {
    let open!: () => void;
    let arrive!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    const reached = new Promise<void>((r) => { arrive = r; });
    this.holds.push({ channel, match, used: false, gate, open, arrive });
    return { reached, release: open };
  }

  /** Call a channel directly, as the page would. */
  async ok<T>(channel: ChannelName, payload: Record<string, unknown> = {}): Promise<T> {
    const r = (await this.studio.facade.handle(channel, payload)) as Result<unknown>;
    if (!r.ok) throw new Error(`${channel} failed: ${r.error.code}: ${r.error.message}`);
    return r.data as T;
  }

  /** Write a file and import it as a new case. */
  async importCase(name: string, text: string, opts: { aligned?: boolean } = {}): Promise<string> {
    const path = join(this.work, name);
    writeFileSync(path, text);
    const grantId = this.studio.facade.grants.grantOpen(path).grantId;
    const preview = await this.ok<ImportPreview>('import.preview', { grantId });
    const { caseId } = await this.ok<{ caseId: string }>('import.commit', { previewId: preview.previewId, aligned: opts.aligned ?? true, alphabet: 'dna' });
    return caseId;
  }

  /** Let calls the page started on its own (side panels, marks, the view save) finish before the core goes away. */
  async settle(): Promise<void> {
    for (let i = 0; i < 100; i++) {
      await new Promise((r) => setTimeout(r, 10));
      if (this.inFlight === 0) {
        await new Promise((r) => setTimeout(r, 10));
        if (this.inFlight === 0) return;
      }
    }
  }

  async close(): Promise<void> {
    for (const h of this.holds) h.open();
    await this.settle();
    this.closed = true;
    resetStore();
    await this.studio.close();
  }
}

export function resetStore(): void {
  store.set({ tabs: [], sessions: {}, active: null, panel: null, toasts: [], importing: null, batch: null, exporting: null, pinnedTabs: [], closing: null, batchRunning: false, featureEdit: null });
}

/** Poll until a condition holds; the message names what was awaited if it never does. */
export async function until(cond: () => boolean, what: string, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
