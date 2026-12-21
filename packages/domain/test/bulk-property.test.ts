/**
 * Property test of the bulk planner against a naive oracle written here (no code shared with `planBulk`): 3,000 random cases, aligned and
 * unaligned, with random queries, replacements, exclusions, locks and cautions. The oracle finds leftmost non-overlapping matches with
 * indexOf, builds each new row with string slices, and decides which matches are blocked. Then the plan's patches are applied, undone and
 * redone, the declared sequence edits are checked against the ungapped rows, and a mutation (a guard removed) is shown to be caught.
 */
import { describe, expect, it } from 'vitest';
import {
  applyPatches, applySeqEdits, invertPatch, makeState, planBulk, ungap,
  type BulkRequest, type CaseState, type ProtectedRange,
} from '@seqstudio/domain';

function rng(seed: number) {
  let s = seed >>> 0;
  return (n: number) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return (s >>> 8) % n; };
}

interface Case { state: CaseState; req: BulkRequest; locks: ProtectedRange[]; }

function makeCase(r: (n: number) => number): Case {
  const aligned = r(2) === 0;
  const nRec = 1 + r(4);
  const width = 12 + r(30);
  const rows: { id: string; header: string; row: string }[] = [];
  for (let i = 0; i < nRec; i++) {
    let row = '';
    const len = aligned ? width : 8 + r(40);
    for (let k = 0; k < len; k++) row += r(9) === 0 && aligned ? '-' : 'ACGT'[r(4)];
    if (ungap(row).length === 0) row = `A${row.slice(1)}`;
    rows.push({ id: `r${i}`, header: `rec ${i}`, row });
  }
  const state = makeState('dna', aligned, rows);
  const qlen = 1 + r(2);
  let query = '';
  for (let k = 0; k < qlen; k++) query += 'ACGT'[r(4)];
  const isDelete = r(3) === 0;
  let replacement = '';
  const rl = aligned ? qlen : 1 + r(4);
  for (let k = 0; k < rl; k++) replacement += (aligned && r(6) === 0 ? '-' : 'ACGT'[r(4)]);
  const locks: ProtectedRange[] = [];
  for (let k = r(3); k > 0; k--) {
    const rec = rows[r(rows.length)]!;
    const s = r(rec.row.length);
    locks.push({ id: `p${k}`, recordId: rec.id, start: s, end: Math.min(rec.row.length, s + 1 + r(6)), level: r(2) === 0 ? 'lock' : 'caution' });
  }
  const req: BulkRequest = { query, caseSensitive: true, scope: { kind: 'file' }, action: isDelete ? { kind: 'delete' } : { kind: 'replace', replacement } };
  return { state, req, locks };
}

/** Leftmost non-overlapping starts of `q` in `row`. */
function starts(row: string, q: string): number[] {
  const out: number[] = [];
  for (let i = row.indexOf(q); i >= 0; i = row.indexOf(q, i + q.length)) out.push(i);
  return out;
}

describe('planBulk against a naive oracle', () => {
  it('matches the oracle on 3,000 random cases and every applied plan undoes and redoes exactly', () => {
    const r = rng(20260101);
    const seen = { applied: 0, blocked: 0, noop: 0, aligned: 0, unaligned: 0, deletes: 0 };
    for (let i = 0; i < 3000; i++) {
      const { state, req, locks } = makeCase(r);
      let plan;
      try {
        plan = planBulk(state, req, locks);
      } catch (e) {
        // only the documented refusals: gap-only delete in an alignment, or a replacement length that differs in an alignment (not generated)
        expect((e as { code?: string }).code, `case ${i}`).toBe('UNSUPPORTED');
        continue;
      }
      const q = req.query;
      const repl = req.action.kind === 'replace' ? req.action.replacement : '';
      let expectBlocked = 0;
      let expectApplied = 0;
      const newRows = new Map<string, string>();
      for (const rec of state.records) {
        const mine = locks.filter((l) => l.recordId === rec.id && l.level === 'lock');
        const ms = starts(rec.row, q);
        const edits: { at: number; removed: string; inserted: string }[] = [];
        let blockedHere = 0;
        for (const at of ms) {
          if (mine.some((l) => at < l.end && at + q.length > l.start)) { blockedHere++; continue; }
          const old = rec.row.slice(at, at + q.length);
          const next = req.action.kind === 'delete' ? (state.aligned ? old.replace(/[^-]/g, '-') : '') : repl;
          if (next !== old) edits.push({ at, removed: old, inserted: next });
        }
        expectBlocked += blockedHere;
        let row = rec.row;
        for (let k = edits.length - 1; k >= 0; k--) { const e = edits[k]!; row = row.slice(0, e.at) + e.inserted + row.slice(e.at + e.removed.length); }
        if (edits.length > 0 && ungap(row).length === 0) { expectBlocked += edits.length; continue; }
        expectApplied += edits.length;
        newRows.set(rec.id, row);
      }
      expect(plan.bulk.blocked, `case ${i} blocked`).toBe(expectBlocked);
      expect(plan.canApply, `case ${i} canApply`).toBe(expectBlocked === 0 && expectApplied > 0);
      if (state.aligned) seen.aligned++; else seen.unaligned++;
      if (req.action.kind === 'delete') seen.deletes++;
      if (!plan.canApply) {
        // a plan that cannot be applied carries nothing that could be written by mistake
        expect(plan.patches, `case ${i}`).toEqual([]);
        expect(plan.seqEdits, `case ${i}`).toEqual([]);
        if (expectBlocked > 0) seen.blocked++; else seen.noop++;
        continue;
      }
      seen.applied++;
      expect(plan.bulk.applied, `case ${i} applied`).toBe(expectApplied);
      const after = applyPatches(state, plan.patches);
      for (const rec of after.records) expect(rec.row, `case ${i} row ${rec.id}`).toBe(newRows.get(rec.id) ?? state.records.find((x) => x.id === rec.id)!.row);
      if (state.aligned) expect(after.width, `case ${i} width`).toBe(state.width);
      // the declared sequence edits describe exactly the change of the ungapped rows
      for (const rec of state.records) {
        const mine = plan.seqEdits.filter((e) => e.recordId === rec.id);
        const got = applySeqEdits(ungap(rec.row), mine);
        expect(got, `case ${i} seqEdits ${rec.id}`).toBe(ungap(after.records.find((x) => x.id === rec.id)!.row));
      }
      // undo restores every row, redo returns to the changed rows
      const back = applyPatches(after, [...plan.patches].reverse().map(invertPatch));
      expect(back.records.map((x) => x.row), `case ${i} undo`).toEqual(state.records.map((x) => x.row));
      expect(applyPatches(back, plan.patches).records.map((x) => x.row), `case ${i} redo`).toEqual(after.records.map((x) => x.row));
    }
    // the generator really exercised every branch
    expect(seen.applied).toBeGreaterThan(500);
    expect(seen.blocked).toBeGreaterThan(30);
    expect(seen.aligned).toBeGreaterThan(1000);
    expect(seen.unaligned).toBeGreaterThan(1000);
    expect(seen.deletes).toBeGreaterThan(500);
  });

  it('a plan with a lock in the way is blocked even when the lock is the only difference', () => {
    const state = makeState('dna', false, [{ id: 'a', header: 'a', row: 'ACGTACGT' }]);
    const req: BulkRequest = { query: 'CG', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'delete' } };
    expect(planBulk(state, req, []).canApply).toBe(true);
    const locked = planBulk(state, req, [{ id: 'p', recordId: 'a', start: 6, end: 7, level: 'lock' }]);
    expect(locked.canApply).toBe(false);
    expect(locked.bulk.blocked).toBe(1);
    expect(locked.patches).toEqual([]);
  });
});
