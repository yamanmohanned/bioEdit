/**
 * Annotation edits as revisions. A change to a feature is a patch that leaves the content of the case as it is; the annotation of a
 * revision is read from the patches on the way to it. Expected values are written out by hand; the random check compares the whole
 * history (commit, undo, redo, a new branch) with a plain model that shares no code with the fold.
 */
import { describe, expect, it } from 'vitest';
import {
  DomainError, History, annotationEdits, applyPatches, canonicalize, checkFeatureData, invertPatch, makeState, overrideEqual, parseFeatureRef, planOperation, statesEqual,
  type AnnotationPatch, type CaseState, type FeatureData, type FeatureOverride, type Operation,
} from '@seqstudio/domain';
import { rng } from './helpers.js';

const state = (): CaseState => makeState('dna', false, [{ id: 'r1', header: 'seq1 a test sequence', row: 'ACGTACGTAC'.repeat(12) }, { id: 'r2', header: 'seq2', row: 'TTTT' }]);
const data = (over: Partial<FeatureData> = {}): FeatureData => ({ key: 'gene', location: '10..20', qualifiers: [{ name: 'gene', value: 'abc' }], ...over });
const set = (feature: FeatureData | 'removed' | null, over: Record<string, unknown> = {}): Operation => ({
  kind: 'setFeature', recordId: 'r1', ref: 'new:a', feature, before: null, label: 'gene 10..20', ...over,
}) as Operation;
function refusal(s: CaseState, op: Operation): DomainError {
  try { planOperation(s, op); } catch (e) { if (e instanceof DomainError) return e; throw e; }
  throw new Error('the operation was not refused');
}

describe('references', () => {
  it('name where a feature comes from, and nothing else is a reference', () => {
    expect(parseFeatureRef('own:r1:12')).toEqual({ kind: 'own', recordId: 'r1', index: 12 });
    expect(parseFeatureRef('att:a-1f:r2:0')).toEqual({ kind: 'att', annotationId: 'a-1f', recordId: 'r2', index: 0 });
    expect(parseFeatureRef('new:f-t000001')).toEqual({ kind: 'new', id: 'f-t000001' });
    for (const bad of ['', 'own:r1', 'own:r1:-1', 'own:r1:x', 'own::1', 'att:a:r1', 'new:', 'new:a b', 'other:r1:1', 'own:r1:1:2', 'own:r1:12345678']) expect(parseFeatureRef(bad), bad).toBeNull();
  });
});

describe('checking a feature against the sequence it is on', () => {
  it('accepts every location form and writes it without white space', () => {
    for (const loc of ['1', '1..120', '<1..>120', 'complement(5..9)', 'join(1..10,20..30)', 'complement(join(1..10,20..30))', 'order(1..3,5..9)', 'join(1..5,complement(10..20))', '50^51', 'J00194.1:100..202', '(5.8)..20']) {
      expect(() => checkFeatureData(data({ location: loc }), 120), loc).not.toThrow();
    }
    expect(checkFeatureData(data({ location: ' join( 1..10 , 20..30 ) ' }), 120).location).toBe('join(1..10,20..30)');
  });
  it('refuses a key, qualifier or location that could not be written or read back, and says why', () => {
    const why = (d: FeatureData, length = 120) => { try { checkFeatureData(d, length); } catch (e) { return (e as DomainError).message; } return null; };
    expect(why(data({ key: '' }))).toMatch(/feature key/);
    expect(why(data({ key: 'abcdefghijklmnop' }))).toMatch(/feature key/); // 16
    expect(why(data({ key: 'ab cd' }))).toMatch(/feature key/);
    expect(why(data({ key: "a'b*c-d_e1" }))).toBeNull();
    expect(why(data({ qualifiers: [{ name: '', value: 'x' }] }))).toMatch(/qualifier name/);
    expect(why(data({ qualifiers: [{ name: 'a b', value: 'x' }] }))).toMatch(/qualifier name/);
    expect(why(data({ qualifiers: [{ name: 'x'.repeat(41), value: 'x' }] }))).toMatch(/qualifier name/);
    expect(why(data({ qualifiers: [{ name: 'note', value: 'a\tb' }] }))).toMatch(/control character/);
    expect(why(data({ qualifiers: [{ name: 'note', value: 'a\u007fb' }] }))).toMatch(/control character/);
    expect(why(data({ qualifiers: [{ name: 'note', value: 'x'.repeat(100_001) }] }))).toMatch(/100,000/);
    expect(why(data({ qualifiers: [{ name: 'note', value: 'x'.repeat(100_000) }] }))).toBeNull();
    expect(why(data({ qualifiers: Array.from({ length: 201 }, (_, i) => ({ name: `q${i}`, value: null })) }))).toMatch(/at most 200/);
    expect(why(data({ location: '' }))).toMatch(/location is empty/);
    expect(why(data({ location: '0..5' }))).toMatch(/zero or negative/);
    expect(why(data({ location: '5..121' }))).toMatch(/outside the sequence \(length 120\).*Positions run from 1 to 120/);
    expect(why(data({ location: '121' }))).toMatch(/outside the sequence/);
    expect(why(data({ location: '30..20' }))).toMatch(/after its end.*join\(start\.\.length,1\.\.end\)/);
    expect(why(data({ location: 'join(1..5,200..210)' }))).toMatch(/outside the sequence/);
    expect(why(data({ location: '1..2' }), 0)).toMatch(/no sequence/);
    expect(why(data({ location: '1'.repeat(20_001) }))).toMatch(/longer than 20,000/);
    expect(why(data({ location: `join(${Array.from({ length: 2001 }, () => '1').join(',')})` }))).toMatch(/at most 2,000 parts/);
  });
});

describe('planning a change to a feature', () => {
  it('adds a feature as one patch that touches no row, header or order, with a summary and no sequence edit', () => {
    const s = state();
    const plan = planOperation(s, set(data()));
    expect(plan).toMatchObject({ kind: 'setFeature', summary: 'Add feature gene 10..20 to seq1', seqEdits: [], effects: [], widthDelta: 0 });
    expect(plan.patches).toEqual([{ t: 'annotation', recordId: 'r1', ref: 'new:a', before: null, after: data() }]);
    expect(plan.warnings.join(' ')).toMatch(/no original file changes/);
    expect(statesEqual(applyPatches(s, plan.patches), s)).toBe(true);
    expect(canonicalize(applyPatches(s, plan.patches))).toBe(canonicalize(s));
  });
  it('writes the summary for each kind of change, naming the record by its first word', () => {
    const s = state();
    const d = data();
    expect(planOperation(s, set(data({ location: '12..30' }), { ref: 'own:r1:3', before: null })).summary).toBe('Change feature gene 12..30 of seq1');
    expect(planOperation(s, set(data({ location: '12..30' }), { before: d })).summary).toBe('Change feature gene 12..30 of seq1');
    expect(planOperation(s, set('removed', { ref: 'own:r1:3', label: 'CDS join(1..5,9..12)' })).summary).toBe('Delete feature CDS join(1..5,9..12) of seq1');
    expect(planOperation(s, set(null, { before: d })).summary).toBe('Delete feature gene 10..20 of seq1');
    expect(planOperation(s, set(null, { ref: 'own:r1:3', before: d, label: 'gene 5..20' })).summary).toBe("Restore the file's version of gene 5..20 of seq1");
    expect(planOperation(s, set(null, { ref: 'own:r1:3', before: 'removed', label: 'gene 5..20' })).summary).toBe("Restore the file's version of gene 5..20 of seq1");
    // a long location is cut in the summary only
    const long = `join(${Array.from({ length: 30 }, (_, i) => `${i * 3 + 1}..${i * 3 + 2}`).join(',')})`;
    expect(planOperation(s, set(data({ location: long }))).summary).toMatch(/^Add feature gene join\(1\.\.2,4\.\.5,.*… to seq1$/);
    expect((planOperation(s, set(data({ location: long }))).patches[0] as AnnotationPatch).after).toMatchObject({ location: long });
    // an unnamed header falls back to the record id
    const bare = makeState('dna', false, [{ id: 'r9', header: '  ', row: 'ACGT' }]);
    expect(planOperation(bare, set(data({ location: '1..2' }), { recordId: 'r9' })).summary).toBe('Add feature gene 1..2 to r9');
  });
  it('warns about a translation that the program does not recompute, only when the place could have changed', () => {
    const s = state();
    const tr = data({ qualifiers: [{ name: 'translation', value: 'MKV' }] });
    expect(planOperation(s, set(tr, { ref: 'own:r1:0' })).warnings.join(' ')).toMatch(/\/translation.*not recomputed/);
    expect(planOperation(s, set(data({ key: 'CDS', qualifiers: tr.qualifiers, location: '10..21' }), { ref: 'own:r1:0', before: tr })).warnings.join(' ')).toMatch(/\/translation/);
    expect(planOperation(s, set(data({ key: 'CDS', qualifiers: [...tr.qualifiers, { name: 'note', value: 'x' }] }), { ref: 'own:r1:0', before: tr })).warnings.join(' ')).not.toMatch(/translation/);
    expect(planOperation(s, set('removed', { ref: 'own:r1:0' })).warnings.join(' ')).toMatch(/original file is not changed, and Undo brings it back/);
  });
  it('treats deleting a feature made here as dropping it, and refuses what changes nothing', () => {
    const s = state();
    const dropped = planOperation(s, set('removed', { before: data() }));
    expect((dropped.patches[0] as AnnotationPatch).after).toBeNull();
    expect(refusal(s, set(data(), { before: data() })).code).toBe('NOOP');
    expect(refusal(s, set(data({ location: ' 10..20 ' }), { before: data() })).code).toBe('NOOP');
    expect(refusal(s, set(null)).code).toBe('NOOP'); // nothing to take back, no such feature
    expect(refusal(s, set('removed')).code).toBe('NOOP');
    expect(refusal(s, set('removed', { ref: 'own:r1:3', before: 'removed' })).code).toBe('NOOP');
    expect(refusal(s, set(null, { ref: 'own:r1:3' })).code).toBe('NOOP');
  });
  it('refuses a feature of another record, a bad reference and an unknown record, writing nothing', () => {
    const s = state();
    expect(refusal(s, set(data(), { ref: 'own:r2:1' })).code).toBe('INVALID_FEATURE');
    expect(refusal(s, set(data(), { ref: 'whatever' })).code).toBe('INVALID_FEATURE');
    expect(refusal(s, set(data(), { recordId: 'nope' })).code).toBe('UNKNOWN_RECORD');
    expect(refusal(s, set(data({ location: '10..999' }))).code).toBe('INVALID_FEATURE');
    // the second record is 4 symbols long
    expect(refusal(s, set(data({ location: '1..5' }), { recordId: 'r2', ref: 'new:b' })).message).toMatch(/length 4/);
  });
  it('compares edits by what they say, not by how they are written', () => {
    expect(overrideEqual(null, null)).toBe(true);
    expect(overrideEqual('removed', 'removed')).toBe(true);
    expect(overrideEqual(null, 'removed')).toBe(false);
    expect(overrideEqual(data(), data({ location: '10 .. 20' }))).toBe(true);
    expect(overrideEqual(data(), data({ key: 'CDS' }))).toBe(false);
    expect(overrideEqual(data(), data({ qualifiers: [{ name: 'gene', value: 'abd' }] }))).toBe(false);
    expect(overrideEqual(data(), data({ qualifiers: [{ name: 'gene', value: null }] }))).toBe(false);
    expect(overrideEqual(data(), data({ qualifiers: [] }))).toBe(false);
    expect(overrideEqual(data(), 'removed')).toBe(false);
  });
});

describe('patches', () => {
  it('invert by swapping before and after, and applying one never changes the content', () => {
    const p: AnnotationPatch = { t: 'annotation', recordId: 'r1', ref: 'own:r1:2', before: null, after: data() };
    expect(invertPatch(p)).toEqual({ t: 'annotation', recordId: 'r1', ref: 'own:r1:2', before: data(), after: null });
    expect(invertPatch(invertPatch(p))).toEqual(p);
    const s = state();
    expect(applyPatches(s, [p])).toEqual(s);
    expect(() => applyPatches(s, [{ ...p, recordId: 'gone' }])).toThrow(/Unknown record gone/);
    // together with a row change of the same record: both apply
    const both = applyPatches(s, [p, { t: 'row', recordId: 'r2', start: 0, removed: 'T', inserted: 'G' }]);
    expect(both.records[1]!.row).toBe('GTTT');
  });
});

describe('the annotation at a revision', () => {
  function history(): History {
    return new History('v0', state(), 't0');
  }
  const commit = (h: History, id: string, op: Operation) => h.commit(planOperation(h.state, op), { id, author: 'human', createdAt: id });
  const mapOf = (h: History) => [...annotationEdits(h.chain(h.head)).values()].map((e) => [e.ref, e.recordId, e.value, e.at] as const);

  it('is the edits on the way from the root, the latest for each feature, in the order features were first edited', () => {
    const h = history();
    commit(h, 'v1', set(data(), { ref: 'new:a' }));
    commit(h, 'v2', set('removed', { ref: 'own:r1:5', label: 'x' }));
    commit(h, 'v3', set(data({ location: '30..40' }), { ref: 'new:a', before: data() }));
    commit(h, 'v4', { kind: 'overwrite', recordId: 'r1', start: 0, text: 'T' });
    // new:a was first edited before own:r1:5, so it stays first although its latest edit is the newest; `at` is where the latest one sits
    expect(mapOf(h)).toEqual([
      ['new:a', 'r1', data({ location: '30..40' }), 3],
      ['own:r1:5', 'r1', 'removed', 2],
    ]);
  });
  it('drops an edit that was undone, brings it back on redo, and never sees an abandoned branch', () => {
    const h = history();
    commit(h, 'v1', set(data(), { ref: 'new:a' }));
    expect(mapOf(h)).toHaveLength(1);
    h.undo();
    expect(mapOf(h)).toHaveLength(0);
    h.redo();
    expect(mapOf(h)).toHaveLength(1);
    h.undo();
    commit(h, 'v2', set(data({ key: 'CDS' }), { ref: 'new:b' }));
    expect(mapOf(h).map((m) => m[0])).toEqual(['new:b']);
    // the revision of the abandoned branch still has its own annotation
    expect([...annotationEdits(h.chain('v1')).keys()]).toEqual(['new:a']);
  });
  it('leaves the content alone: states are equal across any run of annotation edits', () => {
    const h = history();
    const before = canonicalize(h.state);
    commit(h, 'v1', set(data(), { ref: 'new:a' }));
    commit(h, 'v2', set(data({ key: 'CDS' }), { ref: 'new:b' }));
    expect(canonicalize(h.state)).toBe(before);
    h.undo(); h.undo();
    expect(canonicalize(h.state)).toBe(before);
    expect(h.stateAt('v2')).toEqual(h.stateAt('v0'));
  });
  it('returns the same revisions after the history is rebuilt from what was stored', () => {
    const h = history();
    commit(h, 'v1', set(data(), { ref: 'new:a' }));
    commit(h, 'v2', set('removed', { ref: 'own:r1:0', label: 'source 1..120' }));
    const stored = JSON.parse(JSON.stringify(h.all())) as ReturnType<History['all']>;
    const again = History.rebuild(state(), stored, 'v2');
    expect(mapOf(again)).toEqual(mapOf(h));
  });
  it('restoring an earlier revision adds a revision that carries no annotation edit of its own', () => {
    const h = history();
    commit(h, 'v1', { kind: 'overwrite', recordId: 'r1', start: 0, text: 'T' });
    commit(h, 'v2', set(data(), { ref: 'new:a' }));
    const { node } = h.restore('v0', { id: 'v3', author: 'human', createdAt: 't3' });
    expect(node.patches.some((p) => p.t === 'annotation')).toBe(false);
    expect(mapOf(h).map((m) => m[0])).toEqual(['new:a']); // the edit stays in force: the chain still has it
  });
});

describe('a random history of annotation edits equals a plain model', () => {
  const REFS = ['new:a', 'new:b', 'own:r1:0', 'own:r1:1', 'att:x1:r1:0'];
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    it(`seed ${seed}: 150 steps of set, delete, restore, undo, redo and branches`, () => {
      const rand = rng(seed);
      const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
      const h = new History('v0', state(), 't0');
      // the model: the operations applied on the current path, and the ones Undo set aside
      type Step = { ref: string; after: FeatureOverride };
      let applied: Step[] = [];
      let undone: Step[] = [];
      const modelOf = (steps: Step[]): [string, FeatureOverride][] => {
        const order: string[] = [];
        const now: Record<string, FeatureOverride> = {};
        for (const s of steps) {
          if (s.after === null) { const i = order.indexOf(s.ref); if (i >= 0) order.splice(i, 1); delete now[s.ref]; continue; }
          if (!(s.ref in now)) order.push(s.ref);
          now[s.ref] = s.after;
        }
        return order.map((r) => [r, now[r] as FeatureOverride]);
      };
      let id = 0;
      for (let i = 0; i < 150; i++) {
        const r = rand();
        if (r < 0.15 && h.canUndo) { h.undo(); undone.push(applied.pop() as Step); }
        else if (r < 0.25 && h.canRedo) { h.redo(); applied.push(undone.pop() as Step); }
        else {
          const ref = pick(REFS);
          const file = ref !== 'new:a' && ref !== 'new:b';
          const now = modelOf(applied).find(([k]) => k === ref)?.[1] ?? null;
          const want: FeatureData | 'removed' | null = rand() < 0.55
            ? { key: pick(['gene', 'CDS', 'misc_feature']), location: `${1 + Math.floor(rand() * 50)}..${60 + Math.floor(rand() * 50)}`, qualifiers: rand() < 0.5 ? [] : [{ name: 'note', value: `n${i}` }] }
            : file && rand() < 0.5 ? 'removed' : null;
          const after: FeatureOverride = !file && want === 'removed' ? null : want;
          if (overrideEqual(now, after)) continue; // the planner refuses it
          if (!file && after === null && now === null) continue;
          const plan = planOperation(h.state, { kind: 'setFeature', recordId: 'r1', ref, feature: want, before: now, label: 'x' });
          h.commit(plan, { id: `v${++id}`, author: 'human', createdAt: 't' });
          applied.push({ ref, after });
          undone = []; // a new edit ends the redo path
        }
        const got = [...annotationEdits(h.chain(h.head)).values()].map((e) => [e.ref, e.value] as [string, FeatureOverride]);
        expect(got).toEqual(modelOf(applied));
        expect(h.canRedo).toBe(undone.length > 0);
      }
      // and the content never moved
      expect(canonicalize(h.state)).toBe(canonicalize(state()));
    });
  }
});
