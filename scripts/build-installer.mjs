// Builds the per-user Windows installer from the portable folder with NSIS (makensis).
//
//   node scripts/build-installer.mjs [release/SequenceStudio-win32-x64]
//
// Needs: a folder made by `pnpm package` on Windows, and `makensis` (NSIS 3) on PATH. Produces <folder>-Setup.exe next to it.
// The installer is not signed; signing is an owner decision. Nothing is uploaded.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = resolve(process.argv[2] ?? join(root, 'release', `SequenceStudio-${process.platform}-${process.arch}`));
const nsi = join(root, 'installer', 'sequence-studio.nsi');
const icon = join(root, 'assets', 'branding', 'sequence-studio-icon.ico');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
if (!existsSync(join(dir, 'SequenceStudio.exe'))) { console.error(`No Windows program folder at ${dir}. Run pnpm package on Windows first.`); process.exit(2); }
const out = `${dir}-Setup.exe`;
const r = spawnSync('makensis', ['-V2', `-DAPP_DIR=${dir}`, `-DOUT_FILE=${out}`, `-DICON_FILE=${icon}`, `-DVERSION=${version}`, nsi], { stdio: 'inherit' });
if (r.error) { console.error('makensis was not found. Install NSIS 3 and put makensis on PATH.'); process.exit(2); }
process.exit(r.status ?? 1);
