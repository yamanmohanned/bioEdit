/**
 * Test entry point. It is built into a separate folder and is never part of the packaged program.
 * It replaces the native dialogs with a scripted queue and takes its profile folder from SSTUDIO_PROFILE.
 */
import { app, Menu } from 'electron';
import type { BrowserWindow } from 'electron';
import { setInternalErrorSink } from '@seqstudio/application';
import type { DialogPort, Faults } from '@seqstudio/application';
import { createFixtureProvider } from '@seqstudio/test-support';
import type { FixtureScript } from '@seqstudio/test-support';
import { hardenChromium, startShell } from '../src/shell.js';
import type { Shell } from '../src/shell.js';

interface E2E {
  openQueue: (string[] | null)[];
  saveQueue: (string | null)[];
  faults: Faults;
  shell: Shell | null;
}

const e2e: E2E = { openQueue: [], saveQueue: [], faults: { failCommits: 0, failSourceWrites: 0 }, shell: null };
(globalThis as unknown as { __e2e: E2E }).__e2e = e2e;

hardenChromium();
const profile = process.env['SSTUDIO_PROFILE'];
if (!profile) throw new Error('SSTUDIO_PROFILE is required for the test entry point.');
app.setPath('userData', profile);
setInternalErrorSink((e) => { console.error('[internal]', e instanceof Error ? `${e.name}: ${e.message}\n${e.stack ?? ''}` : String(e)); });

function dialogs(_win: () => BrowserWindow | null): DialogPort {
  return {
    pickOpen: async () => e2e.openQueue.shift() ?? null,
    pickSave: async () => e2e.saveQueue.shift() ?? null,
  };
}

void app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  e2e.shell = await startShell({
    profileDir: profile,
    dialogs,
    kind: 'test',
    resume: process.env['SSTUDIO_RESUME'] !== '0',
    faults: e2e.faults,
    providers: [createFixtureProvider((process.env['SSTUDIO_FIXTURE'] as FixtureScript | undefined) ?? 'a01-substitution')],
    devTools: false,
    width: Number(process.env['SSTUDIO_WIDTH'] ?? 1366),
    height: Number(process.env['SSTUDIO_HEIGHT'] ?? 768),
    contentSize: true,
  });
});
