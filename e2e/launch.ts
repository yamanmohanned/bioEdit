import { _electron as electron } from 'playwright-core';
import type { ElectronApplication, Page } from 'playwright-core';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
export const root = join(here, '..');
const require = createRequire(join(root, 'apps/desktop/package.json'));
const electronPath = require('electron') as unknown as string;

export interface Session {
  app: ElectronApplication;
  page: Page;
  profile: string;
  work: string;
  close(): Promise<void>;
}

/** The process numbers of the programs this test file has started, for the report of a locked file. */
const launchedPids: number[] = [];

export function makeWork(prefix = 'sstudio-e2e-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function writeText(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

export function fixture(name: string): string {
  return readFileSync(join(root, 'fixtures', name), 'utf8');
}

export async function launch(opts: { profile: string; work: string; width?: number; height?: number; scale?: number; env?: Record<string, string>; netlog?: string; extraArgs?: string[]; resume?: boolean }): Promise<Session> {
  const args = [join(root, 'apps/desktop/dist/e2e/e2e-main.js'), '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'];
  if (opts.scale && opts.scale !== 1) args.push(`--force-device-scale-factor=${opts.scale}`);
  if (opts.extraArgs) args.unshift(...opts.extraArgs);
  if (opts.netlog) args.push(`--log-net-log=${opts.netlog}`, '--net-log-capture-mode=Everything');
  const app = await electron.launch({
    executablePath: electronPath,
    args,
    env: {
      ...(process.env as Record<string, string>),
      SSTUDIO_PROFILE: opts.profile,
      SSTUDIO_WIDTH: String(opts.width ?? 1366),
      SSTUDIO_HEIGHT: String(opts.height ?? 768),
      // Every test written before the session was kept starts at the list of cases after a restart, as it was written to expect.
      // A test of the kept session asks for `resume: true`.
      SSTUDIO_RESUME: opts.resume ? '1' : '0',
      NODE_NO_WARNINGS: '1',
      ...(opts.env ?? {}),
    },
  });
  const pid = app.process().pid;
  if (pid !== undefined) launchedPids.push(pid);
  const page = await app.firstWindow();
  if (process.env['DEBUG_E2E']) page.on('console', (m) => console.log('[page]', m.text()));
  await page.waitForSelector('[data-testid=app]', { timeout: 20000 });
  return {
    app, page, profile: opts.profile, work: opts.work,
    close: async () => { try { await app.close(); } catch { /* already gone */ } },
  };
}

/** Queue the answers of the next native dialogs. */
export async function queueOpen(s: Session, paths: string[] | null): Promise<void> {
  await s.app.evaluate((_e, p) => { (globalThis as unknown as { __e2e: { openQueue: unknown[] } }).__e2e.openQueue.push(p); }, paths);
}
export async function queueSave(s: Session, path: string | null): Promise<void> {
  await s.app.evaluate((_e, p) => { (globalThis as unknown as { __e2e: { saveQueue: unknown[] } }).__e2e.saveQueue.push(p); }, path);
}
export async function blockedRequests(s: Session): Promise<string[]> {
  return s.app.evaluate(() => (globalThis as unknown as { __e2e: { shell: { blocked: string[] } | null } }).__e2e.shell?.blocked ?? []);
}

export async function invoke<T>(s: Session, channel: string, payload: Record<string, unknown> = {}): Promise<T> {
  const r = await s.page.evaluate(([c, p]) => (window as unknown as { studio: { invoke(c: string, p: unknown): Promise<unknown> } }).studio.invoke(c as string, p), [channel, payload] as const) as { ok: boolean; data?: T; error?: unknown };
  if (!r.ok) throw new Error(`${channel} failed: ${JSON.stringify(r.error)}`);
  return r.data as T;
}

/**
 * End a program without an orderly shutdown, as a crash or a power cut would. On Windows `kill` ends only the process that Playwright
 * started; in the process list of the Windows run 51678484362 that process had a child with the same command line, still running with the
 * case files open after the first had been ended (the window of the next program then shared the folder with it). `taskkill /T` ends
 * the process and everything it started. What it ended is printed.
 */
export function killApp(s: Session): void {
  const pid = s.app.process().pid;
  if (process.platform === 'win32' && pid !== undefined) {
    const r = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8' });
    console.log(`killApp: taskkill /PID ${pid} /T /F: ${`${r.stdout} ${r.stderr}`.replace(/\s+/g, ' ').trim()}`);
    return;
  }
  s.app.process().kill('SIGKILL');
}

export function cleanup(dir: string): void {
  // a file that a program which has just ended held can stay locked for a moment on Windows: try again before giving up
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 40, retryDelay: 250 });
  } catch (e) {
    lockReport(e);
    throw e;
  }
}

/**
 * On Windows, say which program holds a file that cannot be removed (Windows Restart Manager) and which program processes are alive,
 * and whether the programs this test file started are still running. Printed to the log; changes nothing. Elsewhere it prints nothing.
 */
export function lockReport(error: unknown): void {
  if (process.platform !== 'win32') return;
  const path = (error as { path?: string }).path ?? '';
  const alive = launchedPids.map((pid) => {
    try { process.kill(pid, 0); return `${pid} alive`; } catch { return `${pid} gone`; }
  });
  console.log(`lockReport: ${(error as Error).message}\nlockReport: programs started by this test file: ${alive.join(', ') || 'none'}`);
  try {
    console.log(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(root, 'scripts', 'win-who-holds.ps1'), path], { encoding: 'utf8', timeout: 60000 }));
  } catch (e) {
    console.log(`lockReport: the report could not be made: ${(e as Error).message}`);
  }
}

/**
 * Remove a folder as a person deleting files by hand would, after the program that held it has ended. On Windows a file of a program that
 * has just ended (or was killed) can stay locked for a moment, so a locked file is tried again every 250 ms for 10 s; a file that is still
 * locked after that fails the test. The wait is printed, so that a run that needed one can be told from one that did not.
 */
export async function removeTree(dir: string): Promise<void> {
  for (let waits = 0; ; waits++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      if (waits > 0) console.log(`removeTree: waited ${waits * 250} ms for ${dir} to be released`);
      return;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EBUSY') throw e;
      if (waits === 0 || waits >= 40) lockReport(e);
      if (waits >= 40) throw e;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}

export { copyFileSync };

/** Centre of a grid cell in page coordinates. */
export async function cellPoint(page: Page, row: number, col: number): Promise<{ x: number; y: number }> {
  const g = page.getByTestId('sequence-grid');
  const box = await g.boundingBox();
  if (!box) throw new Error('grid not visible');
  const m = await g.evaluate((el) => ({ w: Number((el as HTMLElement).dataset['cellW']), h: Number((el as HTMLElement).dataset['cellH']), sl: el.scrollLeft, st: el.scrollTop }));
  return { x: box.x + (col + 0.5) * m.w - m.sl, y: box.y + (row + 0.5) * m.h - m.st };
}

/**
 * Every URL the whole Chromium process (browser and renderer) tried to load, read from a net log written with
 * `launch({ netlog })`. Only file:, data: and blob: addresses are expected from this product; the log is read after the
 * app has closed. Returns scheme and host only, so nothing sensitive is kept.
 */
export function networkAttempts(netlogPath: string): string[] {
  const d = JSON.parse(readFileSync(netlogPath, 'utf8')) as { events: { source: { id: number }; params?: { url?: string } }[] };
  const out = new Set<string>();
  for (const e of d.events) {
    const u = e.params?.url;
    if (!u) continue;
    try {
      const url = new URL(u);
      if (['file:', 'data:', 'blob:', 'devtools:', 'chrome-extension:'].includes(url.protocol)) continue;
      out.add(`${url.protocol}//${url.host}`);
    } catch { out.add('unparsable-url'); }
  }
  return [...out];
}

/** Open a FASTA file through the real dialogs as a DNA alignment. */
export async function openAligned(s: Session, path: string): Promise<void> {
  await queueOpen(s, [path]);
  if (await s.page.getByTestId('empty-open').count()) await s.page.getByTestId('empty-open').click();
  else await s.page.getByTestId('open-file').click();
  await s.page.getByTestId('alpha-dna').check();
  await s.page.getByTestId('import-confirm').click();
  await s.page.getByTestId('sequence-grid').waitFor();
  await s.page.waitForTimeout(250);
}

/** A reader for the expected values of the tests. It does not share code with the product's parser. */
export function parseFastaForTest(text: string): { names: string[]; rows: string[] } {
  const names: string[] = [];
  const rows: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('>')) { names.push(line.slice(1)); rows.push(''); }
    else if (line.length > 0) rows[rows.length - 1] += line.trim();
  }
  return { names, rows };
}

/** Page-relative centre of the cell at (row, col) given the grid element's current scroll. */
export async function clickCell(page: Page, row: number, col: number): Promise<void> {
  const p = await cellPoint(page, row, col);
  await page.mouse.click(p.x, p.y);
}

/** Wait until the grid has drawn the current scroll position (two animation frames). */
export async function settled(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

/** The id of the case in the active tab. */
export async function activeCaseId(page: Page): Promise<string> {
  const id = await page.evaluate(() => document.querySelector('[role=tab][aria-selected=true]')?.getAttribute('data-tab') ?? '');
  if (!id) throw new Error('no active tab');
  return id;
}

/** The committed rows of the active case, read from the core (not from the screen). */
export async function activeRows(s: Session): Promise<string[]> {
  const caseId = await activeCaseId(s.page);
  const sum = await invoke<{ revision: string; width: number; records: unknown[] }>(s, 'cases.open', { caseId });
  return (await invoke<{ rows: string[] }>(s, 'case.window', { caseId, revision: sum.revision, rowStart: 0, rowEnd: sum.records.length, colStart: 0, colEnd: sum.width })).rows;
}
