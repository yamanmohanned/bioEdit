// Builds every package, the editor bundle, and assembles the desktop renderer folder.
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyTree } from './copy-tree.mjs';
import { runCommand } from './run-command.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, args, cwd = root) => runCommand(cmd, args, cwd);

run('npx', ['tsc', '-b']);
run('npx', ['vite', 'build'], join(root, 'apps/editor'));
const dest = join(root, 'apps/desktop/dist/renderer');
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
copyTree(join(root, 'apps/editor/dist'), dest);
if (!existsSync(join(dest, 'index.html'))) {
  console.error('Renderer was not assembled.');
  process.exit(1);
}
console.log('Build complete.');
