// Assembles a portable folder of the program: the Electron runtime of this machine's platform, the built shell and
// editor, and only the production dependencies. No installer is produced and nothing is signed.
//
//   node scripts/package.mjs [--out release] [--skip-build]
//
// Needs: pnpm (for `pnpm deploy`, which resolves production dependencies only) and a completed `pnpm install`.
// Linux and Windows folders are built by running this script on that platform; it does not cross-build.
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

if (!['linux', 'win32'].includes(process.platform)) {
  console.error(`Packaging is implemented for linux and win32; this is ${process.platform}.`);
  process.exit(2);
}
const run = (cmd, argv, cwd = root) => {
  const r = spawnSync(cmd, argv, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) {
    console.error(`\nFailed: ${cmd} ${argv.join(' ')}`);
    process.exit(r.status ?? 1);
  }
};

if (!flag('--skip-build')) run(process.execPath, [join(root, 'scripts/build.mjs')]);
for (const p of ['apps/desktop/dist/src/main.js', 'apps/desktop/dist/src/preload.cjs', 'apps/desktop/dist/renderer/index.html']) {
  if (!existsSync(join(root, p))) {
    console.error(`Missing ${p}. Run the build first.`);
    process.exit(1);
  }
}

const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const desktopRequire = createRequire(join(root, 'apps/desktop/package.json'));
const electronPkgPath = desktopRequire.resolve('electron/package.json');
const electronVersion = JSON.parse(readFileSync(electronPkgPath, 'utf8')).version;
const electronDist = join(dirname(electronPkgPath), 'dist');
if (!existsSync(electronDist)) {
  console.error('The Electron runtime is not downloaded. Run `pnpm install` (it fetches Electron for this platform).');
  process.exit(1);
}

const name = `SequenceStudio-${process.platform}-${process.arch}`;
const out = join(root, option('--out', 'release'), name);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// 1. Electron runtime
cpSync(electronDist, out, { recursive: true });
const exeFrom = process.platform === 'win32' ? 'electron.exe' : 'electron';
const exeTo = process.platform === 'win32' ? 'SequenceStudio.exe' : 'SequenceStudio';
renameSync(join(out, exeFrom), join(out, exeTo));
if (process.platform !== 'win32') chmodSync(join(out, exeTo), 0o755);
rmSync(join(out, 'resources', 'default_app.asar'), { force: true });

// 1b. official branding: the exact files from assets/branding travel with the program (window and taskbar icon at run time,
// shortcut and installer icon). They are copied byte for byte; nothing is redrawn or recompressed.
const brandingFiles = ['sequence-studio-icon.png', 'sequence-studio-icon.ico'];
const brandingOut = join(out, 'resources', 'app', 'branding');
mkdirSync(brandingOut, { recursive: true });
for (const f of brandingFiles) {
  const from = join(root, 'assets', 'branding', f);
  if (!existsSync(from)) { console.error(`Missing branding file assets/branding/${f}`); process.exit(1); }
  cpSync(from, join(brandingOut, f));
}

// 2. the program itself: built shell and renderer, no maps, no declarations, no test entry
const app = join(out, 'resources', 'app');
mkdirSync(app, { recursive: true });
const keepBuilt = (src) => {
  const n = basename(src);
  if (n.endsWith('.map') || n.endsWith('.d.ts') || n.endsWith('.d.cts') || n.endsWith('.tsbuildinfo')) return false;
  return true;
};
cpSync(join(root, 'apps/desktop/dist/src'), join(app, 'dist/src'), { recursive: true, filter: keepBuilt });
cpSync(join(root, 'apps/desktop/dist/renderer'), join(app, 'dist/renderer'), { recursive: true, filter: keepBuilt });
writeFileSync(join(app, 'package.json'), JSON.stringify({
  name: 'sequence-studio', productName: 'Sequence Studio', version: rootPkg.version, description: rootPkg.description,
  main: 'dist/src/main.js', type: 'module', private: true,
}, null, 2));

// 2b. Windows only: the executable carries the icon and the version resource (Explorer, taskbar, shortcuts, Task Manager).
// rcedit edits the .exe in place and only runs on Windows; on other platforms this step does not exist and nothing is claimed.
if (process.platform === 'win32') {
  const { rcedit } = await import('rcedit');
  await rcedit(join(out, exeTo), {
    icon: join(root, 'assets', 'branding', 'sequence-studio-icon.ico'),
    'file-version': `${rootPkg.version}.0`,
    'product-version': `${rootPkg.version}.0`,
    'version-string': { ProductName: 'Sequence Studio', FileDescription: 'Sequence Studio', InternalName: 'SequenceStudio', OriginalFilename: 'SequenceStudio.exe', CompanyName: 'Sequence Studio' },
  });
  // Shortcut helper for the portable folder: creates a Start menu or desktop shortcut that uses the same icon.
  cpSync(join(root, 'installer', 'Create-Shortcut.ps1'), join(out, 'Create-Shortcut.ps1'));
}

// 3. production dependencies only, flat, from pnpm
// `pnpm deploy` joins a target on another drive to the working directory (Windows: D:\repo + C:\Temp\x fails with ENOENT),
// so the stage lives next to the checkout when the temporary folder is on a different drive.
const driveOf = (p) => (process.platform === 'win32' ? p.slice(0, 2).toLowerCase() : '');
const stageBase = driveOf(tmpdir()) === driveOf(root) ? tmpdir() : dirname(root);
const stage = mkdtempSync(join(stageBase, 'sstudio-stage-'));
try {
  run('pnpm', ['--config.node-linker=hoisted', '--filter', '@seqstudio/desktop', 'deploy', '--prod', '--legacy', stage]);
  const nm = join(stage, 'node_modules');
  const ours = `${sep}@seqstudio${sep}`;
  cpSync(nm, join(app, 'node_modules'), {
    recursive: true,
    filter: (src) => {
      const rel = relative(nm, src);
      if (rel === '') return true;
      const top = rel.split(sep)[0];
      if (top === '.pnpm' || top === '.modules.yaml' || top === '.bin' || top === '.pnpm-workspace-state-v1.json') return false;
      // third-party packages ship source maps and their own tests; the program needs neither
      const leaf = basename(src);
      if (leaf.endsWith('.map') || /\.(test|spec)\./.test(leaf) || ['test', 'tests', '__tests__'].includes(leaf)) return false;
      if (src.includes(ours)) {
        const inner = src.slice(src.indexOf(ours) + ours.length).split(sep).slice(1); // path inside the package
        const first = inner[0];
        if (first && ['src', 'test', 'tsconfig.json', 'tsconfig.tsbuildinfo', 'node_modules'].includes(first)) return false;
        const n = basename(src);
        if (n.endsWith('.map') || n.endsWith('.d.ts') || n.endsWith('.tsbuildinfo')) return false;
      }
      return true;
    },
  });
} finally {
  rmSync(stage, { recursive: true, force: true });
}

// 4. record what this folder is
let commit = 'unknown';
const g = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' });
if (g.status === 0) commit = g.stdout.trim();
writeFileSync(join(app, 'BUILD-INFO.json'), JSON.stringify({
  product: 'Sequence Studio', version: rootPkg.version, kind: 'production', platform: process.platform, arch: process.arch,
  electron: electronVersion, node: process.versions.node, sourceCommit: commit,
  signing: 'not signed', installer: 'none (portable folder)',
}, null, 2));

// 5. digests of everything under resources/app, so a copy can be compared with the build
const sums = [];
const walk = (dir) => {
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p);
    else sums.push(`${createHash('sha256').update(readFileSync(p)).digest('hex')}  ${relative(app, p).split(sep).join('/')}`);
  }
};
walk(app);
writeFileSync(join(out, 'SHA256SUMS.txt'), `${sums.join('\n')}\n`);

console.log(`Packaged ${sums.length} program files into ${relative(root, out)}`);
console.log(`Launch: ${relative(root, join(out, exeTo))}`);
