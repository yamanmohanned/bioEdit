// Diagnostic for the Windows workflow: copies a folder the way the packaged test does (fs.cpSync) and compares the result with the source.
import { cpSync, existsSync, lstatSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { join } from 'node:path';
const [from, to] = process.argv.slice(2);
const hex = (t) => [...t].filter((c) => c.codePointAt(0) > 126 || c === '?').map((c) => c.codePointAt(0).toString(16)).join(' ') || '(plain ASCII)';
console.log(`  destination argument: ${to.length} characters; non-ASCII code points: ${hex(to)}`);
try { cpSync(from, to, { recursive: true }); } catch (e) { console.log(`  cpSync threw: ${e.message}`); }
console.log(`  destination exists: ${existsSync(to)}; parent holds: ${existsSync(dirname(to)) ? readdirSync(dirname(to)).map((n) => `${n} [${hex(n)}]`).join(' | ') : '(no parent)'}`);
if (!existsSync(to)) process.exit(0);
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
console.log(`  longest path in the copy: ${Math.max(...[...b.names].map((n) => to.length + n.length))} characters`);
console.log(`  source: ${a.files} files, ${a.links} links, ${a.bytes} bytes; copy: ${b.files} files, ${b.links} links, ${b.bytes} bytes`);
const missing = [...a.names].filter((x) => !b.names.has(x));
console.log(`  missing in copy: ${missing.length}${missing.length ? ' e.g. ' + missing.slice(0, 5).join(', ') : ''}`);
for (const n of [...a.names].filter((x) => x.startsWith('LINK')).slice(0, 5)) console.log(`  ${n}`);
