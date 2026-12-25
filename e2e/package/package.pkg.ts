/**
 * The packaged folder, started like a person would start it: no test entry point, no scripted dialogs, a file named on
 * the command line, a path with spaces and Arabic letters. Checks the release items that only a packaged program can
 * show: production build kind, no test provider, no debug hooks, an isolated page, no network attempt, restart, and a
 * second start handing its file to the running program.
 */
import { _electron as electron } from 'playwright-core';
import type { ElectronApplication, Page } from 'playwright-core';
import { expect } from '@playwright/test';
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, it } from 'vitest';
import type { AppInfo, CaseListItem, CaseSummary, ProviderInfo } from '@seqstudio/contracts';
import { networkAttempts, parseFastaForTest, writeText } from '../launch.js';
import { arabicWord } from '../../packages/test-support/src/unicode.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const folder = join(root, 'release', `SequenceStudio-${process.platform}-${process.arch}`);
const exe = join(folder, process.platform === 'win32' ? 'SequenceStudio.exe' : 'SequenceStudio');
const A01 = readFileSync(join(root, 'fixtures', 'a01.fasta'), 'utf8');
const B = readFileSync(join(root, 'fixtures', 'synthetic-24x600.fasta'), 'utf8');
const truthA = parseFastaForTest(A01);

const work = mkdtempSync(join(tmpdir(), `sstudio-${arabicWord(0)} ${arabicWord(1)}-`));
const profile = join(work, 'user data');
afterAll(() => rmSync(work, { recursive: true, force: true }));

const flags = ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'];
async function start(files: string[], netlog?: string, executable = exe, data = profile): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    executablePath: executable,
    args: [...flags, `--user-data-dir=${data}`, ...(netlog ? [`--log-net-log=${netlog}`, '--net-log-capture-mode=Everything'] : []), ...files],
    env: { ...(process.env as Record<string, string>), NODE_NO_WARNINGS: '1' },
  });
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid=app]', { timeout: 30000 });
  return { app, page };
}
async function call<T>(page: Page, channel: string, payload: Record<string, unknown> = {}): Promise<{ ok: boolean; data?: T; error?: { code: string } }> {
  return page.evaluate(([c, p]) => (window as unknown as { studio: { invoke(c: string, p: unknown): Promise<never> } }).studio.invoke(c as string, p), [channel, payload] as const);
}

/**
 * Copies a folder file by file. `fs.cpSync` is not used here: on Windows it turned a destination folder named with Arabic letters
 * into a folder with garbled letters (measured on the hosted runner, `scripts/win-copy-probe.mjs`), so the copy did not exist
 * where the test then looked for it. Plain `mkdirSync` and `copyFileSync` keep the letters.
 */
function copyTree(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    const a = join(from, name);
    const b = join(to, name);
    if (statSync(a).isDirectory()) copyTree(a, b);
    else copyFileSync(a, b);
  }
}

describe('packaged program', () => {
  it('exists and was built as a production folder', () => {
    expect(existsSync(exe), `run "node scripts/package.mjs" first (${exe})`).toBe(true);
    const info = JSON.parse(readFileSync(join(folder, 'resources', 'app', 'BUILD-INFO.json'), 'utf8')) as { kind: string; installer: string; signing: string };
    expect(info).toMatchObject({ kind: 'production', installer: 'none (portable folder)', signing: 'not signed' });
  });

  it('carries the official icon files and shows the mark and the real version in About', async () => {
    for (const f of ['sequence-studio-icon.png', 'sequence-studio-icon.ico']) {
      expect(readFileSync(join(folder, 'resources', 'app', 'branding', f)).equals(readFileSync(join(root, 'assets', 'branding', f))), f).toBe(true);
    }
    const version = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version;
    const { app, page } = await start([], undefined, exe, join(work, 'branding profile'));
    try {
      await expect(page.getByTestId('brand-mark').first()).toBeVisible();
      await page.getByTestId('brand').click();
      await expect(page.getByTestId('about-facts')).toContainText(`Version${version}`);
      await expect(page.getByTestId('about-facts')).toContainText('Production');
      const natural = await page.evaluate(() => (document.querySelector('[data-testid=about-dialog] [data-testid=brand-mark]') as HTMLImageElement).naturalWidth);
      expect(natural).toBe(512);
    } finally {
      await app.close();
    }
  });

  it('opens a file named at start, keeps the original, isolates the page, refuses debug channels, makes no network attempt', async () => {
    const file = writeText(join(work, `${arabicWord(2)} ${arabicWord(3)} with spaces`, `${arabicWord(0)} 1.fasta`), A01);
    const before = readFileSync(file);
    const netlog = join(work, 'net.json');
    const { app, page } = await start([file], netlog);
    try {
      // the file arrives as an import preview, not as a silent open
      await expect(page.getByTestId('import-confirm')).toBeVisible();
      await page.getByTestId('alpha-dna').check();
      await page.getByTestId('import-confirm').click();
      await expect(page.getByTestId('sequence-grid')).toBeVisible();
      const list = (await call<CaseListItem[]>(page, 'cases.list')).data ?? [];
      expect(list).toHaveLength(1);
      const caseId = list[0]!.caseId;
      const sum = (await call<CaseSummary>(page, 'cases.open', { caseId })).data!;
      const w = (await call<{ rows: string[] }>(page, 'case.window', { caseId, revision: sum.revision, rowStart: 0, rowEnd: sum.records.length, colStart: 0, colEnd: sum.width })).data!;
      expect(w.rows).toEqual(truthA.rows);

      // production build, assistance off, no test provider
      const info = (await call<AppInfo>(page, 'app.info')).data!;
      expect(info).toMatchObject({ buildKind: 'production', offline: true, assistance: 'off' });
      const providers = (await call<ProviderInfo[]>(page, 'review.providers')).data!;
      expect(providers.map((p) => p.id)).toEqual(['deterministic']);
      expect(providers.some((p) => p.kind === 'test-fixture')).toBe(false);

      // the page has only the four bridge functions and no Node
      const page_ = await page.evaluate(() => {
        const g = globalThis as unknown as Record<string, unknown>;
        return {
          bridge: Object.keys(g['studio'] as object).sort(),
          require: typeof g['require'], process: typeof g['process'], buffer: typeof g['Buffer'], module: typeof g['module'],
          electron: typeof g['electron'], e2e: typeof g['__e2e'],
        };
      });
      expect(page_).toEqual({ bridge: ['grantDroppedFile', 'invoke', 'onEvent', 'onFlush'], require: 'undefined', process: 'undefined', buffer: 'undefined', module: 'undefined', electron: 'undefined', e2e: 'undefined' });

      // channels that are not in the contract do not exist, whatever they are called
      for (const c of ['debug.eval', 'debug.dump', 'app.exit', 'shell.openPath', '__e2e', 'files.read', 'case.__proto__', 'constructor']) {
        const r = await call(page, c, {});
        expect(r.ok, c).toBe(false);
      }
      // a file path cannot be passed where a grant is expected
      const forged = await call(page, 'import.preview', { grantId: join(work, `${arabicWord(2)} ${arabicWord(3)} with spaces`, `${arabicWord(0)} 1.fasta`) });
      expect(forged.ok).toBe(false);

      // main process: no test hook, hardened window
      const main = await app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows()[0]!;
        return {
          e2e: typeof (globalThis as unknown as Record<string, unknown>)['__e2e'], defaultApp: Boolean(process.defaultApp),
          devTools: w.webContents.isDevToolsOpened(), windows: BrowserWindow.getAllWindows().length, title: w.getTitle(),
        };
      });
      expect(main).toEqual({ e2e: 'undefined', defaultApp: false, devTools: false, windows: 1, title: 'Sequence Studio' });

      // a second start with another file hands it to this program instead of opening a second copy
      const second = writeText(join(work, 'second start', `${arabicWord(5)}.fasta`), B);
      await new Promise<void>((resolve, reject) => {
        execFile(exe, [...flags, `--user-data-dir=${profile}`, second], { timeout: 30000 }, (err) => (err && (err as NodeJS.ErrnoException).code === 'ETIMEDOUT' ? reject(err) : resolve()));
      });
      await expect(page.getByTestId('import-confirm')).toBeVisible();
      await page.getByTestId('alpha-dna').check();
      await page.getByTestId('import-confirm').click();
      await expect(page.getByTestId('tab')).toHaveCount(2);
    } finally {
      await app.close().catch(() => undefined);
    }
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(networkAttempts(netlog)).toEqual([]);
  });

  it('restarts into the same cases with the same content', async () => {
    const { app, page } = await start([]);
    try {
      const list = (await call<CaseListItem[]>(page, 'cases.list')).data ?? [];
      expect(list).toHaveLength(2);
      const first = list.find((c) => c.alias.includes(arabicWord(0)))!;
      const sum = (await call<CaseSummary>(page, 'cases.open', { caseId: first.caseId })).data!;
      const w = (await call<{ rows: string[] }>(page, 'case.window', { caseId: first.caseId, revision: sum.revision, rowStart: 0, rowEnd: sum.records.length, colStart: 0, colEnd: sum.width })).data!;
      expect(w.rows).toEqual(truthA.rows);
    } finally {
      await app.close().catch(() => undefined);
    }
  });

  it('runs an analysis task (pairwise alignment) in the packaged program', async () => {
    const file = writeText(join(work, 'worker run', `${arabicWord(3)}.fasta`), A01);
    const { app, page } = await start([file], undefined, exe, join(work, 'worker profile'));
    try {
      await page.getByTestId('alpha-dna').check();
      await page.getByTestId('import-confirm').click();
      await expect(page.getByTestId('sequence-grid')).toBeVisible();
      const list = (await call<CaseListItem[]>(page, 'cases.list')).data ?? [];
      const caseId = list[0]!.caseId;
      const sum = (await call<CaseSummary>(page, 'cases.open', { caseId })).data!;
      const [a, b] = sum.records;
      const res = await call<{ task: string }>(page, 'analysis.run', {
        caseId, revision: sum.revision, jobId: crypto.randomUUID(),
        request: { task: 'pairwise', aRecordId: a!.id, bRecordId: b!.id, mode: 'global', match: 2, mismatch: -1, gapOpen: 3, gapExtend: 1 },
      });
      expect(res.ok, JSON.stringify(res)).toBe(true);
      expect(res.data!.task).toBe('pairwise');
    } finally {
      await app.close().catch(() => undefined);
    }
  });

  it('runs from a copy in a folder with spaces and Arabic letters (portable use, clean profile)', async () => {
    const copy = join(work, `${arabicWord(1)} ${arabicWord(2)} with spaces`);
    copyTree(folder, copy);
    const portableExe = join(copy, process.platform === 'win32' ? 'SequenceStudio.exe' : 'SequenceStudio');
    const file = writeText(join(work, 'clean run', `${arabicWord(4)}.fasta`), A01);
    const { app, page } = await start([file], undefined, portableExe, join(work, 'clean profile'));
    try {
      await expect(page.getByTestId('import-confirm')).toBeVisible();
      await page.getByTestId('alpha-dna').check();
      await page.getByTestId('import-confirm').click();
      await expect(page.getByTestId('sequence-grid')).toBeVisible();
      const list = (await call<CaseListItem[]>(page, 'cases.list')).data ?? [];
      expect(list).toHaveLength(1);
    } finally {
      await app.close().catch(() => undefined);
    }
  });
});
