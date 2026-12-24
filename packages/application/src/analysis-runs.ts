import { sha256 } from '@seqstudio/adapters';
import type { AnalysisResult } from '@seqstudio/contracts';

/** The largest result that is kept with a run, in bytes of its JSON. A larger one is not kept; the run says so and can be run again. */
export const RESULT_KEEP_LIMIT = 4 * 1024 * 1024;

/** JSON with the keys of every object in order, so the same value always gives the same text. `undefined` members are left out. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map((x) => canonicalJson(x === undefined ? null : x)).join(',')}]`;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
}

/**
 * A digest of what a result says: the task, the digest of the rows it read, the method, the parameters, the definition, the warnings, the
 * table, the blocks and the tree. It leaves out the case, the revision and the time it took, so that two runs of one deterministic task on
 * the same rows have the same digest whichever revision they read and however long they took.
 */
export function resultDigest(r: AnalysisResult): string {
  return sha256(canonicalJson({
    task: r.task, inputDigest: r.inputDigest, algorithm: r.algorithm, parameters: r.parameters, definition: r.definition,
    warnings: r.warnings, table: r.table, blocks: r.blocks, tree: r.tree ?? null,
  }));
}

/** A digest of one record as a run reads it: the length and text of its header, then of its row. */
export function recordDigest(r: { readonly header: string; readonly row: string }): string {
  return sha256(`${r.header.length}:${r.header}${r.row.length}:${r.row}`);
}

export interface InputComparison {
  /** Records read then and now whose header or row differs. */
  changed: string[];
  /** Records read then that are not there now. */
  removed: string[];
  /** Records a whole-case run would read now that it did not read then. */
  added: string[];
  /** The same records, in another order. */
  reordered: boolean;
  stale: boolean;
}

/** What differs between the records a run read and the records the same request would read now. */
export function compareInputs(then: readonly { id: string; digest: string }[], now: readonly { id: string; digest: string }[]): InputComparison {
  const nowById = new Map(now.map((x) => [x.id, x.digest] as const));
  const thenIds = new Set(then.map((x) => x.id));
  const changed = then.filter((x) => nowById.has(x.id) && nowById.get(x.id) !== x.digest).map((x) => x.id);
  const removed = then.filter((x) => !nowById.has(x.id)).map((x) => x.id);
  const added = now.filter((x) => !thenIds.has(x.id)).map((x) => x.id);
  const thenCommon = then.filter((x) => nowById.has(x.id)).map((x) => x.id);
  const nowCommon = now.filter((x) => thenIds.has(x.id)).map((x) => x.id);
  const reordered = thenCommon.length === nowCommon.length && thenCommon.some((id, i) => id !== nowCommon[i]);
  return { changed, removed, added, reordered, stale: changed.length > 0 || removed.length > 0 || added.length > 0 || reordered };
}
