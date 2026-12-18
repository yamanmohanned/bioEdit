// Builds every package, the editor bundle, and assembles the desktop renderer folder.
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, args, cwd = root) => {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) {
    console.error(`\nFailed: ${cmd} ${args.join(' ')}`);
    process.exit(r.status ?? 1);
  }
};

run('npx', ['tsc', '-b']);
run('npx', ['vite', 'build'], join(root, 'apps/editor'));
const dest = join(root, 'apps/desktop/dist/renderer');
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
cpSync(join(root, 'apps/editor/dist'), dest, { recursive: true });
if (!existsSync(join(dest, 'index.html'))) {
  console.error('Renderer was not assembled.');
  process.exit(1);
}
console.log('Build complete.');
