// Copies a file or a folder tree file by file with plain `mkdirSync` and `copyFileSync`.
//
// `fs.cpSync` is not used by the build and the packaging: on Windows, with Node 22, a destination path that holds letters outside
// plain ASCII made it write the folder under garbled letters or end the whole process with exit code 0xC0000409 (the build run in
// a checkout folder named with Arabic letters, CI job "non-ascii-build", and probes L1 to L4 in docs/update-2.1/windows-validation.md).
// `copyFileSync` and `mkdirSync` keep the letters (the packaged-program test copies the program folder into an Arabic-named folder
// with them).
//
// `filter(src, dest)` is called for every entry, the root included, before it is read; a false answer skips that entry and
// everything under it, as with `cpSync`. Links are not followed and not copied: a link in a tree that is copied is an error, because
// the trees this program copies (the built folders, the Electron runtime, the production dependencies) hold none, and copying a link
// as a file would hide a change in what they hold.
import { copyFileSync, lstatSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export function copyTree(from, to, filter) {
  if (filter && !filter(from, to)) return;
  const st = lstatSync(from);
  if (st.isSymbolicLink()) throw new Error(`copyTree: "${from}" is a link; links are not copied`);
  if (st.isDirectory()) {
    mkdirSync(to, { recursive: true });
    for (const name of readdirSync(from)) copyTree(join(from, name), join(to, name), filter);
  } else {
    copyFileSync(from, to);
  }
}
