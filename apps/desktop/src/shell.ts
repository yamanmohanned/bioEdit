import { app, BrowserWindow, ipcMain, session } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createStudio } from '@seqstudio/application';
import { isApplicationPage } from './trust.js';
import { APP_USER_MODEL_ID, windowIconPath } from './branding.js';
import type { BuildInfo, DialogPort, Faults, ReviewProvider, Studio } from '@seqstudio/application';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Chromium may try to reach update and telemetry services by itself. The program never needs any network, so those
 * background features are switched off before the application starts.
 */
export function hardenChromium(): void {
  // The interface is English only: Chromium's own strings (file pickers, context menus, spell check) use one explicit locale.
  app.commandLine.appendSwitch('lang', 'en-US');
  app.commandLine.appendSwitch('disable-background-networking');
  app.commandLine.appendSwitch('disable-component-update');
  app.commandLine.appendSwitch('disable-sync');
  app.commandLine.appendSwitch('no-pings');
  app.commandLine.appendSwitch('disable-features', 'OptimizationHints,MediaRouter,CertificateTransparencyComponentUpdater,Translate');
  app.commandLine.appendSwitch('metrics-recording-only');
  app.commandLine.appendSwitch('no-default-browser-check');
}

export interface ShellOptions {
  profileDir: string;
  dialogs: (win: () => BrowserWindow | null) => DialogPort;
  kind: 'production' | 'test';
  faults?: Faults | null;
  /** Extra review providers. The application only accepts them in a build of kind 'test'. */
  providers?: ReviewProvider[];
  /** Only a test build may start without reopening the tabs of the last session; a production build always reopens them. */
  resume?: boolean;
  devTools?: boolean;
  width?: number;
  height?: number;
  /** `width` and `height` are the size of the page itself, without the window frame (the end-to-end tests ask for exact page sizes). */
  contentSize?: boolean;
}

/** Files named on the command line (a double click on an associated file, or Open with). Switches and folders are ignored. */
export function launchPaths(argv: readonly string[], workingDir: string = process.cwd()): string[] {
  const skip = process.defaultApp ? 2 : 1;
  const out: string[] = [];
  for (const a of argv.slice(skip)) {
    if (a.startsWith('-') || a.length === 0) continue;
    const p = isAbsolute(a) ? a : resolve(workingDir, a);
    try {
      if (statSync(p).isFile()) out.push(p);
    } catch {
      /* not a file: ignore */
    }
  }
  return out;
}

export interface Shell {
  /** Offer files to the window: they appear as an import preview. Used for the start-up arguments and a second start. */
  openPaths(paths: string[]): void;
  studio: Studio;
  window: () => BrowserWindow | null;
  /** Network requests that were refused (scheme and host only). */
  blocked: string[];
}

function rendererIndex(): string {
  // dist/src/shell.js -> dist/renderer/index.html
  return join(here, '..', 'renderer', 'index.html');
}

/** Start the application services and the window. Shared by the production and the test entry points. */
export async function startShell(o: ShellOptions): Promise<Shell> {
  if (process.platform === 'win32') app.setAppUserModelId(APP_USER_MODEL_ID);
  let win: BrowserWindow | null = null;
  const blocked: string[] = [];
  const indexUrl = pathToFileURL(rendererIndex()).href;

  const studio = await createStudio({
    profileDir: o.profileDir,
    dialogs: o.dialogs(() => win),
    build: {
      kind: o.kind,
      ...(o.resume === false ? { resume: false } : {}),
      version: app.getVersion(),
      runtime: { node: process.versions.node, electron: process.versions.electron ?? '', chrome: process.versions.chrome ?? '' },
    } satisfies BuildInfo,
    faults: o.faults ?? null,
    ...(o.providers ? { providers: o.providers } : {}),
  });

  const trusted = (e: IpcMainInvokeEvent): boolean => {
    const url = e.senderFrame?.url ?? '';
    return isApplicationPage(url, indexUrl);
  };

  ipcMain.handle('studio:invoke', async (e, channel: unknown, payload: unknown) => {
    if (!trusted(e)) return { ok: false, error: { code: 'BAD_REQUEST', message: 'That request did not come from the application window.' } };
    return studio.facade.handle(channel, payload);
  });
  ipcMain.handle('studio:drop', async (e, path: unknown) => {
    if (!trusted(e)) return { ok: false, error: { code: 'BAD_REQUEST', message: 'That request did not come from the application window.' } };
    if (typeof path !== 'string' || path.length === 0) {
      return { ok: false, error: { code: 'IO_ERROR', message: 'That item cannot be opened.', action: 'Use Open to choose the file.' } };
    }
    try {
      return { ok: true, data: studio.facade.grants.grantOpen(path) };
    } catch {
      return { ok: false, error: { code: 'IO_ERROR', message: 'That file cannot be read.', action: 'Choose the file again.' } };
    }
  });

  studio.events.on((ev) => {
    win?.webContents.send('studio:event', { channel: ev.channel, ...ev.payload });
  });

  const ses = session.defaultSession;
  // Nothing in the program talks to a network. Anything that is not a local file or an internal scheme is refused.
  ses.webRequest.onBeforeRequest((details, cb) => {
    let ok = false;
    try {
      const u = new URL(details.url);
      ok = u.protocol === 'file:' || u.protocol === 'devtools:' || u.protocol === 'data:' || u.protocol === 'blob:' || u.protocol === 'chrome-extension:';
      if (!ok && blocked.length < 200) blocked.push(`${u.protocol}//${u.host}`);
    } catch {
      /* unparsable: refuse */
    }
    cb({ cancel: !ok });
  });
  // Spell checking downloads a dictionary from the network the first time a text field is focused, and flags every
  // sequence symbol run as a misspelling. It is off: the product makes no network requests at all.
  ses.setSpellCheckerEnabled(false);
  ses.setSpellCheckerLanguages([]);
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);

  const create = async (): Promise<void> => {
    win = new BrowserWindow({
      width: o.width ?? 1366,
      height: o.height ?? 768,
      useContentSize: o.contentSize ?? false,
      minWidth: 640,
      minHeight: 420,
      show: false,
      title: 'Sequence Studio',
      ...(windowIconPath() ? { icon: windowIconPath() as string } : {}),
      backgroundColor: '#F7F8F6',
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(here, 'preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: false,
        devTools: o.devTools ?? false,
        webviewTag: false,
        additionalArguments: [],
      },
    });
    win.setMenuBarVisibility(false);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (ev, url) => { if (url !== indexUrl) ev.preventDefault(); });
    win.webContents.on('will-attach-webview', (ev) => ev.preventDefault());
    win.webContents.on('render-process-gone', () => {
      // Everything is stored on disk; a reload returns to the last saved revision.
      void win?.loadFile(rendererIndex());
    });
    win.once('ready-to-show', () => win?.show());
    win.on('closed', () => { win = null; });
    await win.loadFile(rendererIndex());
  };

  await create();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) void create(); });
  app.on('window-all-closed', () => { app.quit(); });
  let closing = false;
  app.on('before-quit', (e) => {
    if (closing) return;
    closing = true;
    e.preventDefault();
    // Let the page save where the person was (selection, scroll), then release the databases.
    const flushed = new Promise<void>((resolve) => {
      const w = win;
      if (!w || w.isDestroyed()) { resolve(); return; }
      const timer = setTimeout(resolve, 1500);
      ipcMain.once('studio:flushed', () => { clearTimeout(timer); resolve(); });
      w.webContents.send('studio:flush');
    });
    void flushed.then(() => studio.close()).finally(() => app.exit(0));
  });
  const openPaths = (paths: string[]): void => {
    if (studio.facade.grants.queueLaunchPaths(paths) === 0) return;
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
      win.webContents.send('studio:event', { channel: 'launch.files' });
    }
  };
  return { openPaths, studio, window: () => win, blocked };
}
