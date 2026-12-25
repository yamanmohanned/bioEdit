// Sequence Studio | Read-only diagnostic of a specific Git snapshot.
// Run from the repository root with Node 24: node Sequence_Studio_Baseline.mjs
// Optional: node Sequence_Studio_Baseline.mjs /path/to/checkout
// Does not install packages, start Electron, open real cases or change repository files.
// A successful execution means the observations were collected, not that the product passed.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { stripTypeScriptTypes } from 'node:module'
import assert from 'node:assert/strict'

const revision = 'cd27a1f6776d2a6f17afdabe657b410ce82a4f51'
const root = resolve(process.argv[2] || '.')
const digests = {
  "packages/domain/src/alphabet.ts": "f329c78be7b89e6fee573e682dee0496c8ad51978ca9a0383560ff5070f59de8",
  "packages/domain/src/anchors.ts": "edb220e088611eb738bb5a13ff5f83553c538678ead3ba624325d7aa32744dd6",
  "packages/domain/src/coords.ts": "3f1dffe4bbe43912bd0978a71c269708e9eed0910cbcf7e27084259cc0d6e341",
  "packages/domain/src/diff.ts": "7f409a0c2d01552ab6ae5acddd475f905da22dc326ad735c5ebc3630e910ec1f",
  "packages/domain/src/errors.ts": "5e06e081113105bfe227ad960b65f6405a3dc0463764ad1173b2a70e8229e376",
  "packages/domain/src/history.ts": "ba613f9add479cbcde4448932d6783e6cdf6d5ea93e97db7ef4727c169f320e4",
  "packages/domain/src/index.ts": "525e5290ef665fd6ab47ee91e17fa0d48f44f93e4589f6f3314c761e2e232cbb",
  "packages/domain/src/ops.ts": "9f5dae5a1a86be98d25f48b621d70c39dd17a9397d80a614dd8831e78638402d",
  "packages/domain/src/patch.ts": "913b99f388d8cf303e5e029e78c32da9bce47f7448068ef4a152703d9499a45a",
  "packages/domain/src/search.ts": "933ce4fe856a46abd39ba6c5c2dbbf9020015c377ecc93e1ebb7756dd4e8fe0b",
  "packages/domain/src/state.ts": "be900302c2933179803d05d6e4091fe703cb45f4b34fd699fd86540b73444861",
  "apps/editor/src/api.ts": "f62985aae14f6c544416926352b32b338db8316c64e622f5bc516d7d369a508a",
  "apps/editor/src/store.ts": "1337e884c7915ffd2b75a13e2cd96bc0fae0daf2dda0ce440bd5b8be478499bd",
  "apps/editor/src/keymap.ts": "16606fcb1135426f9433fef328336c5de3344a74a5314f8de1f2f8af64c6ca11",
  "apps/editor/src/tiles.ts": "cc49b282373f1b43930979da0c08614ca2f25651d238b52f8ed44ac4b39ac6ab",
  "packages/adapters/src/fasta.ts": "44a71f60a2ba37a098952b7c152b5ab7a8fb75ef5830f61f9b6a974bd5f11383",
  "packages/application/src/export.service.ts": "6aac6a6305bb055f97982b2ad529e939c630de30cea8f6cfeb42f30101a737c9"
}

function verified(path) {
  let bytes
  try {
    bytes = execFileSync('git', ['-C', root, 'show', revision + ':' + path],
      { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1_000_000, windowsHide: true })
  } catch {
    bytes = readFileSync(join(root, path))
  }
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== digests[path]) throw Error('Baseline source mismatch. Fetch the cited revision before running. File ' + path)
  return bytes.toString('utf8')
}

const scratch = mkdtempSync(join(tmpdir(), 'studio-baseline-'))
const load = name => import(pathToFileURL(join(scratch, name)).href)
const observed = {}
const log = (name, data) => { observed[name] = data }
const getCode = fn => { try { fn(); return 'NO_ERROR' } catch (e) { return e.code || e.message } }
const nextTurn = () => new Promise(done => setImmediate(done))
function compile() {
  for (const path of Object.keys(digests)) {
    let source = verified(path)
    if (path.endsWith('export.service.ts')) {
      // Exercise only the actual formatting method and its text helper. No native writes or database.
      const tsv = source.slice(source.indexOf('function tsv('), source.indexOf('@Injectable()'))
      const method = source.slice(source.indexOf('  private report('), source.indexOf('  // ---- native case backup'))
      source = "import {ungap} from './index.js'\n" + tsv + 'export class ReportOnly {\n' + method + '}\n'
    }
    const code = stripTypeScriptTypes(source, { mode: 'transform' })
      .replace(/from 'react'/g, "from './react-stub.js'")
      .replace(/from '(\.\/[^'.]+)'/g, "from '$1.js'")
      .replaceAll("'@seqstudio/domain'", "'./index.js'")
    writeFileSync(join(scratch, basename(path, '.ts') + '.js'), code)
  }
  writeFileSync(join(scratch, 'package.json'), '{"type":"module"}')
  writeFileSync(join(scratch, 'react-stub.js'), 'export function useSyncExternalStore(){throw Error("No rendering in store tests")}')
}

async function inspect() {
  const {makeState, searchState, planOperation, applyPlan, compareStates, History, statesEqual, ungap, applyPatches} = await load('index.js')
  const {parseFasta, serializeFasta} = await load('fasta.js')
  const {ReportOnly} = await load('export.service.js')
  const S = await load('store.js')
  const make = (aligned, ...strings) => makeState('dna', aligned,
    strings.map((row, i) => ({ id: 'r' + (i + 1), header: 'same-label', row })))
  const find = (s, query) => searchState(s, query, { scope: 'symbols', caseSensitive: true })
  const a = make(true, 'A--C-G', 'AT-C-G')
  const large = find(make(false, 'A'.repeat(1001)), 'A')
  log('search', { literalGaps: 5, returned: find(a, '-').hits.length,
    ungappedAC: find(a, 'AC').hits, of1001: large.hits.length, truncated: large.truncated })
  const remove = (state, start, end) => planOperation(state, {kind:'removeGapColumns', start, end})
  const deletion = (state, start, end) => planOperation(state, {kind:'deleteSymbols', recordId:'r1', start, end})
  const p = remove(a, 2, 3)
  const c = applyPlan(a, p)
  log('gaps', { deleteGaps: getCode(() => deletion(a, 1, 3)),
    removeMixed: getCode(() => remove(a, 1, 2)),
    duplicateRowPatch: getCode(() => applyPatches(a, [...p.patches, ...p.patches])),
    gapOnlyComparison: compareStates(a, c) })
  const h = new History('orig', a, '0')
  h.commit(p, {id:'one', author:'human', createdAt:'1'})
  h.undo()
  assert(statesEqual(a, h.state))
  h.redo()
  assert(statesEqual(c, h.state))
  assert.deepEqual(parseFasta(serializeFasta(c.records)).records.map(r => r.seq), c.records.map(r => r.row))
  let count = 0
  // Every pair of binary five-column rows. Only shared gap columns can be removed.
  for (let i = 0; i < 1024; i++) {
    const rows = [0,5].map(k => Array.from({length:5}, (_,j) => i & (1 << (j+k)) ? 'A' : '-').join(''))
    const state = make(true, ...rows)
    for (let j = 0; j < 5; j++) {
      if (rows.some(r => r[j] !== '-')) assert.equal(getCode(() => remove(state, j, j+1)), 'COLUMN_NOT_EMPTY')
      else {
        const changed = applyPlan(state, remove(state, j, j+1))
        assert.equal(changed.width, 4)
        assert.deepEqual(changed.records.map(r => ungap(r.row)), rows.map(ungap))
      }
      count++
    }
  }
  log('controls', { singleColumnGapChecks: count, undoRedo: 'pass', fastaInMemoryRoundTrip: 'pass' })
  const x = planOperation(a, {kind:'overwrite', recordId:'r1', start:0, text:'-', policy:'allow-gaps'})
  const vary = make(false, 'ACGT', 'GA')
  const pd = deletion(vary, 1, 3)
  const single = make(false, 'A')
  log('previews', { gapSummary: x.summary, gapWarning: x.warnings, widthReported: pd.widthDelta,
    widthActual: applyPlan(vary,pd).width - vary.width, lastSymbolWarnings: deletion(single,0,1).warnings })
  const sample = make(false, 'AAAC', 'TG')
  const removeFirst = deletion(sample, 0, 1)
  log('repeatedSymbol', { deletedColumn1Based: removeFirst.patches[0].start+1,
    diffColumn1Based: compareStates(sample, applyPlan(sample,removeFirst))[0].sequenceEdits[0].sourceColumns.start+1 })
  const hist = new History('v0', vary, '0')
  hist.commit(planOperation(vary, {kind:'overwrite', recordId:'r1', start:1, text:'T'}), {id:'v1', author:'human', createdAt:'1'})
  const report = new ReportOnly().report({history:hist, store:{db:{all:()=>[]}, numberOf:()=>1}}, false, false)
  log('reportWithSymbolsAndHeadersDisabled', report.toString().trim().split('\n')[1])

  // Real store methods with synthetic sessions and a deliberately delayed IPC transport.
  const pending = []
  globalThis.window = { studio: { invoke: async (channel,args) => {
    if (channel === 'search.run' || channel === 'edit.preview') {
      return new Promise(resolve => pending.push({channel,args,resolve: data => resolve({ok:true,data})}))
    }
    return {ok:true, data:null}
  }}}
  function session(caseId) {
    return {caseId, summary:{caseId, revision:'rev-'+caseId, width:7, aligned:true,
      records:[{id:'r1',header:'row A'},{id:'r2',header:'row B'}]}, sel:{recordId:'r1', col:2, colEnd:2},
      pinned:[], scroll:{top:0,left:0}, zoom:1, nav:[], draft:null, preview:null}
  }
  S.store.set({sessions:{A:session('A'),B:session('B')}, tabs:['A','B'], active:'A',
    search:{query:'AA',scope:'symbols',caseSensitive:true,result:null,busy:false}})
  const cur = () => S.store.state.sessions.A
  S.moveSelection('A',0,1,true)
  S.moveSelection('A',0,-1,true)
  log('shiftRightThenLeftFromColumn3', { start:cur().sel.col+1, end:cur().sel.colEnd+1 })
  S.select('A','r1',2)
  S.beginDraft('A','overwrite')
  S.updateDraft('A',{text:'C'})
  const preview = S.requestPreview('A')
  const old = pending.shift()
  S.updateDraft('A',{text:'T'})
  old.resolve({previewId:'pv-C',operation:old.args.operation,baseRevision:'rev-A'})
  await preview
  log('delayedPreview',{ draft:cur().draft.text, preview:cur().preview?.operation.text })
  S.select('A','r2',1)
  const second = S.requestPreview('A')
  const moved = pending.shift()
  log('draftRetargetedFromR1', moved.args.operation)
  moved.resolve({previewId:'pv-T',operation:moved.args.operation,baseRevision:'rev-A'})
  await second
  const run = S.runSearch()
  const search = pending.shift()
  S.switchTab('B')
  search.resolve({hits:[{recordId:'r1',header:'A-only'}],truncated:false})
  await run
  log('crossTabSearch', { active:S.store.state.active, queryOwner:search.args.caseId,
    firstResult:S.store.state.search.result.hits[0].header })

  // Real openCase, applyResult and TileCache. Simulate the case summary and row-window responses.
  const original = make(false, 'A'.repeat(256)+'C'+'G'.repeat(43), 'T'.repeat(340))
  let state = original
  const edit = deletion(original,0,1)
  window.studio.invoke = async (channel,params) => {
    const summary = {caseId:'T',revision:state===original?'v1':'v2',
      records:state.records.map(r=>({id:r.id,header:r.header,symbols:r.row.length})),
      width:state.width,aligned:false,saveStatus:'saved-locally',sourceRevision:'v1'}
    const values = {'cases.open':summary,'history.compare':{records:[]},'review.list':[],
      'bookmarks.list':[],'case.overview':{bins:[]},'cases.list':[]}
    if (channel==='case.window') return {ok:true,data:{rows:state.records.slice(params.rowStart,params.rowEnd)
      .map(r=>r.row.slice(params.colStart,params.colEnd))}}
    return {ok:true,data:values[channel]}
  }
  await S.openCase('T')
  const cache = S.store.state.sessions.T.tiles
  cache.ensure(0,2,0,340)
  await nextTurn()
  assert.equal(cache.charAt(0,256),'C')
  state = applyPlan(original,edit)
  await S.applyResult('T',{effects:edit.effects,saveStatus:'saved-locally',revision:'v2'},true)
  cache.ensure(0,2,0,340)
  await nextTurn()
  log('displayCacheColumn257',{ cached:cache.charAt(0,256), actual:state.records[0].row[256] })
}

try {
  compile()
  await inspect()
  console.log(JSON.stringify({revision, runtime:process.version, mode:'Baseline observations only. No Electron or database.',observed},null,2))
} finally {
  rmSync(scratch,{recursive:true,force:true})
}
