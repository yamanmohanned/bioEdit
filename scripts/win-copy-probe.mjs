// Diagnostic for the Windows workflow: copies a folder the way the packaged test does (fs.cpSync) and compares the result with the source.
import { cpSync, lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const [from, to] = process.argv.slice(2);
cpSync(from, to, { recursive: true });
function walk(d, out = { files: 0, links: 0, bytes: 0, names: new Set() }, root = d) {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    const s = lstatSync(p);
    if (s.isSymbolicLink()) { out.links++; out.names.add(`LINK ${p.slice(root.length)}`); }
    else if (s.isDirectory()) walk(p, out, root);
    else { out.files++; out.bytes += s.size; out.names.add(p.slice(root.length)); }
  }
  return out;
}
const a = walk(from), b = walk(to);
console.log(`  source: ${a.files} files, ${a.links} links, ${a.bytes} bytes; copy: ${b.files} files, ${b.links} links, ${b.bytes} bytes`);
const missing = [...a.names].filter((x) => !b.names.has(x));
console.log(`  missing in copy: ${missing.length}${missing.length ? ' e.g. ' + missing.slice(0, 5).join(', ') : ''}`);
for (const n of [...a.names].filter((x) => x.startsWith('LINK')).slice(0, 5)) console.log(`  ${n}`);
