// Static checks of a packaged folder (release checklist: the packaged build excludes the test provider, debug entry
// points, test files, research material and source maps; the program files match their recorded digests).
//
//   node scripts/verify-package.mjs [release/SequenceStudio-<platform>-<arch>]
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = process.argv[2] ? join(process.cwd(), process.argv[2]) : join(root, 'release', `SequenceStudio-${process.platform}-${process.arch}`);
const app = join(dir, 'resources', 'app');
const failures = [];
const note = (ok, what) => { if (!ok) failures.push(what); };

if (!existsSync(app)) {
  console.error(`No packaged program at ${dir}. Run node scripts/package.mjs first.`);
  process.exit(2);
}

const files = [];
const walk = (d) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
};
walk(app);
const rel = (p) => relative(app, p).split(sep).join('/');

// 1. nothing that belongs to development, testing or research
const forbiddenPath = [
  [/(^|\/)e2e(\/|$)/, 'test entry point'], [/test-support/, 'test review provider'], [/(^|\/)tests?(\/|$)/, 'tests'], [/\.(test|bench|e2e)\.[cm]?[jt]s$/, 'test file'],
  [/(^|\/)(fixtures|sandbox|bioedit_modernization_research|docs)(\/|$)/, 'fixtures, sandbox or research material'], [/\.map$/, 'source map'],
  [/(^|\/)(playwright|playwright-core|vitest|typescript|@types)(\/|$)/, 'development dependency'], [/^(dist|node_modules\/@seqstudio)\/.*\.d\.[cm]?ts$/, 'declaration file'],
];
for (const f of files) for (const [re, what] of forbiddenPath) note(!re.test(rel(f)), `${what} in the package: ${rel(f)}`);

// 2. nothing in the program code names the test entry, the test provider or a debug hook
const forbiddenCode = [/createFixtureProvider/, /e2e-main/, /__e2e\b/, /SSTUDIO_PROFILE/, /SSTUDIO_FIXTURE/, /kind:\s*['"]test['"]/, /remote-debugging-port/, /--inspect/];
const programJs = files.filter((f) => /\.(js|cjs|mjs)$/.test(f) && (rel(f).startsWith('dist/src/') || rel(f).startsWith('node_modules/@seqstudio/')));
for (const f of programJs) {
  const text = readFileSync(f, 'utf8');
  for (const re of forbiddenCode) note(!re.test(text), `${re} found in ${rel(f)}`);
}

// 2b. the window is created with the hardened settings (the packaged test shows the page really has no Node)
const shellJs = readFileSync(join(app, 'dist/src/shell.js'), 'utf8');
for (const setting of ['sandbox: true', 'contextIsolation: true', 'nodeIntegration: false', 'webSecurity: true', 'webviewTag: false']) note(shellJs.includes(setting), `shell.js does not set ${setting}`);
note(/devTools:\s*o\.devTools\s*\?\?\s*false/.test(shellJs), 'developer tools are not off by default');
const mainJs = readFileSync(join(app, 'dist/src/main.js'), 'utf8');
note(/kind:\s*['"]production['"]/.test(mainJs) && !/devTools/.test(mainJs), 'main.js does not start a production shell without developer tools');

// 2c. official branding travels with the program, byte for byte, and the Windows executable carries the icon
{
  const { readIco, pngInfo } = await import('./ico.mjs');
  for (const f of ['sequence-studio-icon.png', 'sequence-studio-icon.ico']) {
    const packed = join(app, 'branding', f);
    const source = join(root, 'assets', 'branding', f);
    note(existsSync(packed), `branding/${f} is missing from the package`);
    if (existsSync(packed) && existsSync(source)) note(readFileSync(packed).equals(readFileSync(source)), `branding/${f} differs from assets/branding/${f}`);
  }
  const icoFile = join(app, 'branding', 'sequence-studio-icon.ico');
  if (existsSync(icoFile)) {
    const images = readIco(readFileSync(icoFile));
    const sizes = images.map((i) => i.width).sort((a, b) => a - b).join(',');
    note(sizes === '16,24,32,48,64,128,256', `icon sizes are ${sizes}`);
    for (const i of images) { try { note(pngInfo(i.data).colorType === 6, `${i.width}px icon image is not RGBA`); } catch { note(false, `${i.width}px icon image is not a PNG`); } }
    if (process.platform === 'win32') {
      const exe = readFileSync(join(dir, 'SequenceStudio.exe'));
      for (const i of images) note(exe.includes(i.data), `SequenceStudio.exe does not embed the ${i.width}px icon image`);
    }
  }
}

// 3. the page loads nothing from a network address
const html = readFileSync(join(app, 'dist/renderer/index.html'), 'utf8');
note(!/(src|href)\s*=\s*["']https?:/i.test(html), 'index.html references a network address');
note(/Content-Security-Policy/i.test(html), 'index.html has no Content-Security-Policy');
for (const f of files.filter((p) => p.endsWith('.css'))) note(!/url\(\s*["']?https?:/i.test(readFileSync(f, 'utf8')), `${rel(f)} loads a network address`);

// 4. the record of what this folder is
const info = JSON.parse(readFileSync(join(app, 'BUILD-INFO.json'), 'utf8'));
note(info.kind === 'production', 'BUILD-INFO kind is not production');
const pkg = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8'));
note(pkg.main === 'dist/src/main.js' && existsSync(join(app, pkg.main)), 'package main is missing');

// 4b. the worker threads that keep long tasks stoppable ship with the program: without them the tasks would silently run on the main thread
for (const w of ['parse-worker.js', 'domain-worker.js']) {
  note(existsSync(join(app, 'node_modules', '@seqstudio', 'workers', 'dist', w)), `the worker file ${w} is missing from the package (long tasks could not be stopped at once)`);
}

// 5. digests
const sums = readFileSync(join(dir, 'SHA256SUMS.txt'), 'utf8').trim().split('\n');
let bad = 0;
for (const line of sums) {
  const [digest, ...nameParts] = line.split('  ');
  const p = join(app, nameParts.join('  '));
  if (!existsSync(p) || createHash('sha256').update(readFileSync(p)).digest('hex') !== digest) bad++;
}
note(bad === 0, `${bad} file(s) differ from SHA256SUMS.txt`);
note(sums.length === files.length, `SHA256SUMS lists ${sums.length} files, the folder has ${files.length}`);

if (failures.length) {
  console.error(`${failures.length} problem(s) in ${relative(root, dir)}:\n${failures.slice(0, 40).map((f) => `  - ${f}`).join('\n')}${failures.length > 40 ? '\n  - …' : ''}`);
  process.exit(1);
}
console.log(`verify-package: ${files.length} program files in ${relative(root, dir)}: no test entry, no test provider, no maps, no development packages, digests match.`);
