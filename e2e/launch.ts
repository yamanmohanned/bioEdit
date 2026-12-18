import { _electron as electron } from 'playwright-core';
import type { ElectronApplication, Page } from 'playwright-core';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

export async function launch(opts: { profile: string; work: string; width?: number; height?: number; scale?: number; env?: Record<string, string> }): Promise<Session> {
  const args = [join(root, 'apps/desktop/dist/e2e/e2e-main.js'), '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'];
  if (opts.scale && opts.scale !== 1) args.push(`--force-device-scale-factor=${opts.scale}`);
  const app = await electron.launch({
    executablePath: electronPath,
    args,
    env: {
      ...(process.env as Record<string, string>),
      SSTUDIO_PROFILE: opts.profile,
      SSTUDIO_WIDTH: String(opts.width ?? 1366),
      SSTUDIO_HEIGHT: String(opts.height ?? 768),
      NODE_NO_WARNINGS: '1',
      ...(opts.env ?? {}),
    },
  });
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

export function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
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
