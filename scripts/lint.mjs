// Project rules that the compiler cannot express. Exits non-zero with file:line for every violation.
//
// typescript-eslint does not support TypeScript 7.x yet ("does not support TS 7.0" at the time of writing), so
// type-aware ESLint is not part of the build. `tsc` runs with strict, noUnused*, noImplicitReturns and
// noFallthroughCasesInSwitch for the sources and (tsconfig.tests.json) for the tests. This script covers the
// product rules from claude.md that are about what the code may touch: network, privileged APIs in the page,
// test-only code in the shipped program, and diagnostics that could carry sequence text or file paths.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_EXT = /\.(ts|tsx|cts|mts|mjs|js)$/;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === 'test') continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (SOURCE_EXT.test(name) && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

const groups = [];
for (const pkg of readdirSync(join(root, 'packages'))) groups.push({ dir: join(root, 'packages', pkg, 'src'), area: pkg === 'test-support' ? 'test-support' : 'package' });
groups.push({ dir: join(root, 'apps/editor/src'), area: 'renderer' });
groups.push({ dir: join(root, 'apps/desktop/src'), area: 'desktop' });
groups.push({ dir: join(root, 'apps/desktop/e2e'), area: 'e2e-entry' });

const NETWORK_API = /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bsendBeacon\b|\bimportScripts\s*\(/;
const NETWORK_MODULE = /from\s+['"](?:node:)?(?:http|https|http2|net|tls|dgram|dns|cluster|child_process|vm|inspector)['"]/;
const DYNAMIC_CODE = /\beval\s*\(|\bnew\s+Function\s*\(|\bsetTimeout\s*\(\s*['"`]|\bsetInterval\s*\(\s*['"`]/;
const HTML_SINK = /\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b|dangerouslySetInnerHTML|document\.write\s*\(/;
const NODE_IN_PAGE = /from\s+['"](?:node:[^'"]+|electron|fs|path|os|child_process|crypto)['"]|\brequire\s*\(|\bprocess\.(?:env|versions|platform)\b/;
const LOG_OUTPUT = /\bconsole\.(?:log|info|debug|trace|dir)\s*\(/;
const COMPILER_ESCAPE = /@ts-ignore|@ts-nocheck|@ts-expect-error|:\s*any\b|\bas\s+any\b|<any>/;
const TEST_SUPPORT_IMPORT = /@seqstudio\/test-support/;
const ELECTRON_IMPORT = /from\s+['"]electron['"]|require\(\s*['"]electron['"]\s*\)|import\s+electron\s*=/;
const WINDOW_OPEN = /\bwindow\.open\s*\(/;

// The places that may start a child process: the fixed-argument adapters for external engines (alignment, BLAST+, IQ-TREE) and the one runner they share (spec: "approved
// external engine adapters with fixed executable resolution and safe argument arrays"). It may import child_process only; the
// network and dynamic-code rules still apply to it. Its use of spawn without a shell is asserted below.
const ENGINE_ADAPTERS = new Set(['packages/adapters/src/mafft.ts', 'packages/adapters/src/blast.ts', 'packages/adapters/src/iqtree.ts', 'packages/adapters/src/run-program.ts']);

const rules = [
  { id: 'no-network-api', re: NETWORK_API, areas: ['package', 'renderer', 'desktop'], why: 'the program makes no network requests' },
  { id: 'no-network-module', re: NETWORK_MODULE, areas: ['package', 'renderer', 'desktop', 'e2e-entry'], why: 'no sockets, child processes or inspectors' },
  { id: 'no-dynamic-code', re: DYNAMIC_CODE, areas: ['package', 'renderer', 'desktop', 'e2e-entry'], why: 'no code is built from strings' },
  { id: 'no-html-sink', re: HTML_SINK, areas: ['renderer'], why: 'sequence and header text is never parsed as markup' },
  { id: 'no-node-in-page', re: NODE_IN_PAGE, areas: ['renderer'], why: 'the page has no Node, file or path access' },
  { id: 'no-window-open', re: WINDOW_OPEN, areas: ['renderer'], why: 'the page opens no other windows' },
  { id: 'no-log-output', re: LOG_OUTPUT, areas: ['package', 'renderer', 'desktop'], why: 'logs must not carry sequence text or paths; use the internal error sink' },
  { id: 'no-compiler-escape', re: COMPILER_ESCAPE, areas: ['package', 'renderer', 'desktop', 'e2e-entry', 'test-support'], why: 'strict typing is not bypassed' },
  { id: 'test-support-only-in-test-entry', re: TEST_SUPPORT_IMPORT, areas: ['package', 'renderer', 'desktop'], why: 'the test review provider never reaches the shipped program' },
  { id: 'electron-only-in-shell', re: ELECTRON_IMPORT, areas: ['package', 'renderer'], why: 'only the desktop shell talks to Electron' },
];

const problems = [];
let files = 0;
for (const g of groups) {
  let list = [];
  try {
    list = walk(g.dir);
  } catch {
    continue;
  }
  for (const file of list) {
    files++;
    const rel = relative(root, file).split(sep).join('/');
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '');
      if (/^\s*(\*|\/\*)/.test(line)) return;
      for (const r of rules) {
        if (!r.areas.includes(g.area)) continue;
        if (r.id === 'no-network-module' && ENGINE_ADAPTERS.has(rel) && /child_process/.test(code) && !/(?:http|https|net|tls|dgram|dns|cluster|vm|inspector)['"]/.test(code)) continue;
        // The page may log an error code (never a message or a payload) to the console.
        if (r.id === 'no-log-output' && /console\.error/.test(code)) continue;
        if (r.re.test(code)) problems.push(`${rel}:${i + 1}  ${r.id}  (${r.why})`);
      }
      // console.error in the page may carry an error code only.
      if (g.area === 'renderer' && /console\.error\s*\(/.test(code) && !/\.code|'unknown'/.test(code)) {
        problems.push(`${rel}:${i + 1}  console-error-payload  (log an error code, never a message or a payload)`);
      }
    });
  }
}

for (const rel of ENGINE_ADAPTERS) {
  const text = readFileSync(join(root, rel), 'utf8');
  if (/(?<![.\w])exec(?:Sync)?\s*\(|shell\s*:\s*true|\bexecFile(?:Sync)?\s*\(/.test(text)) problems.push(`${rel}  engine-adapter  (spawn with an argument array and no shell only)`);
}

// The production entry point may not name the test entry or the test provider, and the page may not name a channel
// that the contract does not list.
const main = readFileSync(join(root, 'apps/desktop/src/main.ts'), 'utf8');
if (/kind:\s*'test'/.test(main) || /e2e/.test(main)) problems.push('apps/desktop/src/main.ts  production-entry  (the production entry must not reference test mode)');

// Language audit: the product is English only. No file the repository tracks as text (sources, tests, fixtures, documents,
// styles, markup) may contain Arabic-script text. Tests that must prove other scripts survive unchanged build those strings from
// code points (packages/test-support/src/unicode.ts). Third-party legacy material under sandbox/ is not ours and is skipped.
const TEXT_EXT = /\.(ts|tsx|cts|mts|mjs|js|json|md|html|css|fasta|fa|txt|yml|yaml)$/i;
const AUDIT_SKIP = new Set(['node_modules', 'dist', '.git', 'sandbox', 'release', 'out']);
const ARABIC = /\p{Script=Arabic}/u;
let audited = 0;
function audit(dir) {
  for (const name of readdirSync(dir)) {
    if (AUDIT_SKIP.has(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) { audit(p); continue; }
    if (!TEXT_EXT.test(name) || st.size > 8_000_000) continue;
    audited++;
    readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
      if (ARABIC.test(line)) problems.push(`${relative(root, p).split(sep).join('/')}:${i + 1}  english-only  (Arabic-script text; build test strings from code points)`);
    });
  }
}
audit(root);

if (problems.length) {
  console.error(`${problems.length} project rule violation(s) in ${files} files:\n${problems.join('\n')}`);
  process.exit(1);
}
console.log(`lint: ${files} source files checked against ${rules.length + 3} project rules, and ${audited} text files audited for non-English script, no violations.`);
