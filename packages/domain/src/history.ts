import { DomainError } from './errors.js';
import type { OperationKind, Plan } from './ops.js';
import {
  applyPatches,
  invertPatches,
  invertSeqEdits,
  verifyTransition,
  type Effect,
  type Patch,
  type RecordSlot,
  type SeqEdit,
} from './patch.js';
import { statesEqual, type CaseState } from './state.js';

export type AuthorType = 'human' | 'review' | 'system';

export interface RevisionNode {
  readonly id: string;
  readonly parent: string | null;
  readonly kind: OperationKind | 'import';
  readonly summary: string;
  readonly patches: readonly Patch[];
  readonly seqEdits: readonly SeqEdit[];
  readonly effects: readonly Effect[];
  readonly author: AuthorType;
  readonly createdAt: string;
  readonly reason?: string;
  /** Named checkpoint label, if any. Branches abandoned by a new edit are labelled automatically. */
  label?: string;
  /** The child that Redo returns to. */
  redoChild: string | null;
}

export interface CommitMeta {
  readonly id: string;
  readonly author: AuthorType;
  readonly createdAt: string;
  readonly reason?: string;
}

export interface MoveResult {
  readonly from: string;
  readonly to: string;
  /** Effects of the revision that was undone or redone, for refreshing only affected ranges. */
  readonly effects: readonly Effect[];
  readonly seqEdits: readonly SeqEdit[];
}

/**
 * Revision tree with a head. Undo and redo move the head; a new edit from a non-tip head starts a branch
 * and the former branch stays reachable by its label. Nothing is ever deleted.
 */
export class History {
  private readonly nodes = new Map<string, RevisionNode>();
  private current: CaseState;
  private headId: string;
  readonly rootId: string;

  constructor(rootId: string, rootState: CaseState, createdAt: string) {
    this.rootId = rootId;
    this.headId = rootId;
    this.current = rootState;
    this.nodes.set(rootId, {
      id: rootId,
      parent: null,
      kind: 'import',
      summary: 'Imported source',
      patches: [],
      seqEdits: [],
      effects: [],
      author: 'system',
      createdAt,
      redoChild: null,
    });
  }

  /** Rebuild from persisted nodes (root first). Verifies each step against the recorded patches. */
  static rebuild(rootState: CaseState, nodes: readonly RevisionNode[], headId: string): History {
    const root = nodes.find((n) => n.parent === null);
    if (!root) throw new DomainError('HISTORY', 'History has no root revision.');
    const h = new History(root.id, rootState, root.createdAt);
    h.nodes.clear();
    for (const n of nodes) h.nodes.set(n.id, { ...n });
    if (!h.nodes.has(headId)) throw new DomainError('HISTORY', `Head ${headId} is not part of this history.`);
    h.headId = root.id;
    h.current = rootState;
    h.moveTo(headId);
    return h;
  }

  get head(): string {
    return this.headId;
  }
  get state(): CaseState {
    return this.current;
  }
  node(id: string): RevisionNode {
    const n = this.nodes.get(id);
    if (!n) throw new DomainError('HISTORY', `Unknown revision ${id}.`);
    return n;
  }
  all(): RevisionNode[] {
    return [...this.nodes.values()];
  }
  get canUndo(): boolean {
    return this.node(this.headId).parent !== null;
  }
  get canRedo(): boolean {
    return this.node(this.headId).redoChild !== null;
  }

  /** Revisions from the root to `id`, oldest first. */
  chain(id: string): RevisionNode[] {
    const out: RevisionNode[] = [];
    for (let n: RevisionNode | undefined = this.node(id); n; n = n.parent ? this.node(n.parent) : undefined) out.push(n);
    return out.reverse();
  }

  /** Move head to `target` by undoing then redoing along the tree. Returns the sequence edits crossed, in order. */
  private moveTo(target: string): SeqEdit[] {
    const up = this.chain(this.headId);
    const down = this.chain(target);
    let common = 0;
    while (common < up.length && common < down.length && (up[common] as RevisionNode).id === (down[common] as RevisionNode).id) common++;
    const edits: SeqEdit[] = [];
    let s = this.current;
    for (let i = up.length - 1; i >= common; i--) {
      const n = up[i] as RevisionNode;
      s = applyPatches(s, invertPatches(n.patches));
      // a loop, not a spread: one change can carry the edits of 200,000 reads, more than a call can take as arguments
      for (const e of invertSeqEdits(n.seqEdits)) edits.push(e);
    }
    for (let i = common; i < down.length; i++) {
      const n = down[i] as RevisionNode;
      s = applyPatches(s, n.patches);
      for (const e of n.seqEdits) edits.push(e);
    }
    this.current = s;
    this.headId = target;
    return edits;
  }

  /** State of any revision without moving head. */
  stateAt(id: string): CaseState {
    const saveHead = this.headId;
    const saveState = this.current;
    try {
      this.moveTo(id);
      return this.current;
    } finally {
      this.headId = saveHead;
      this.current = saveState;
    }
  }

  commit(plan: Plan, meta: CommitMeta): { node: RevisionNode; branchedFrom: RevisionNode | null; rollback: () => void } {
    const before = this.current;
    const next = applyPatches(this.current, plan.patches);
    verifyTransition(this.current, next, plan.seqEdits);
    const parent = this.node(this.headId);
    let branchedFrom: RevisionNode | null = null;
    const previousRedo = parent.redoChild;
    let addedLabel = false;
    if (parent.redoChild) {
      const old = this.node(parent.redoChild);
      if (!old.label) {
        old.label = `Branch before “${plan.summary}”`;
        addedLabel = true;
      }
      branchedFrom = old;
    }
    const node: RevisionNode = {
      id: meta.id,
      parent: parent.id,
      kind: plan.kind,
      summary: plan.summary,
      patches: plan.patches,
      seqEdits: plan.seqEdits,
      effects: plan.effects,
      author: meta.author,
      createdAt: meta.createdAt,
      ...(meta.reason !== undefined ? { reason: meta.reason } : {}),
      redoChild: null,
    };
    this.nodes.set(node.id, node);
    parent.redoChild = node.id;
    this.headId = node.id;
    this.current = next;
    const rollback = () => {
      if (this.headId !== node.id) throw new DomainError('HISTORY', 'Only the newest revision can be rolled back.');
      this.nodes.delete(node.id);
      parent.redoChild = previousRedo;
      if (addedLabel && branchedFrom) delete branchedFrom.label;
      this.headId = parent.id;
      this.current = before;
    };
    return { node, branchedFrom, rollback };
  }

  undo(): MoveResult {
    const n = this.node(this.headId);
    if (!n.parent) throw new DomainError('HISTORY', 'Nothing to undo.');
    this.current = applyPatches(this.current, invertPatches(n.patches));
    this.headId = n.parent;
    this.node(n.parent).redoChild = n.id;
    return { from: n.id, to: n.parent, effects: n.effects, seqEdits: invertSeqEdits(n.seqEdits) };
  }

  redo(): MoveResult {
    const parent = this.node(this.headId);
    if (!parent.redoChild) throw new DomainError('HISTORY', 'Nothing to redo.');
    const n = this.node(parent.redoChild);
    this.current = applyPatches(this.current, n.patches);
    this.headId = n.id;
    return { from: parent.id, to: n.id, effects: n.effects, seqEdits: n.seqEdits };
  }

  /**
   * Make the content of revision `target` current by adding a new revision. Earlier revisions,
   * including the one being left, stay in history; this is what lets an exported revision stay recoverable.
   */
  restore(target: string, meta: CommitMeta): { node: RevisionNode; plan: Plan; branchedFrom: RevisionNode | null; rollback: () => void } {
    const before = this.current;
    const saveHead = this.headId;
    const edits = this.moveTo(target);
    const wanted = this.current;
    this.headId = saveHead;
    this.current = before;
    if (statesEqual(before, wanted)) throw new DomainError('NOOP', 'This revision is already the current content.');
    const patches = diffStates(before, wanted);
    const plan: Plan = {
      kind: 'restore',
      summary: `Restore revision ${this.chain(target).length - 1}`,
      patches,
      seqEdits: edits,
      effects: [],
      warnings: ['Adds a new revision; the revision you are leaving stays in history.'],
      widthDelta: wanted.width - before.width,
    };
    const { node, branchedFrom, rollback } = this.commit(plan, meta);
    return { node, plan, branchedFrom, rollback };
  }

  /** Name a revision. */
  setLabel(id: string, label: string | undefined): void {
    const n = this.node(id);
    if (label === undefined) delete n.label;
    else n.label = label;
  }
}

/**
 * Patches that turn `from` into `to`. When both hold the same record IDs these are row, header and order patches. When records were
 * removed or brought back in between, one records patch does it: the records that are the same in both (same ID, name and row, in the
 * same relative order) stay, and every other record of `from` is replaced by the records of `to` that are not among them.
 */
export function diffStates(from: CaseState, to: CaseState): Patch[] {
  const ids = new Set(from.records.map((r) => r.id));
  if (from.records.length !== to.records.length || to.records.some((r) => !ids.has(r.id))) return replacePatches(from, to);
  const toById = new Map(to.records.map((r) => [r.id, r] as const));
  const patches: Patch[] = [];
  for (const r of from.records) {
    const t = toById.get(r.id) as NonNullable<ReturnType<typeof toById.get>>;
    if (t.row !== r.row) patches.push({ t: 'row', recordId: r.id, start: 0, removed: r.row, inserted: t.row });
    if (t.header !== r.header) patches.push({ t: 'header', recordId: r.id, before: r.header, after: t.header });
  }
  const a = from.records.map((r) => r.id);
  const b = to.records.map((r) => r.id);
  if (a.some((id, i) => id !== b[i])) patches.push({ t: 'order', before: a, after: b });
  return patches;
}

function replacePatches(from: CaseState, to: CaseState): Patch[] {
  const wanted = new Map(to.records.map((r) => [r.id, r] as const));
  let keep = from.records.filter((r) => {
    const t = wanted.get(r.id);
    return t !== undefined && t.header === r.header && t.row === r.row;
  });
  const keepIds = new Set(keep.map((r) => r.id));
  const inTo = to.records.filter((r) => keepIds.has(r.id)).map((r) => r.id);
  // The records that stay must come in the same order in both; when they do not, every record is replaced.
  if (keep.some((r, i) => r.id !== inTo[i])) keep = [];
  const stay = new Set(keep.map((r) => r.id));
  const removed: RecordSlot[] = [];
  from.records.forEach((r, index) => { if (!stay.has(r.id)) removed.push({ index, id: r.id, header: r.header, row: r.row }); });
  const inserted: RecordSlot[] = [];
  to.records.forEach((r, index) => { if (!stay.has(r.id)) inserted.push({ index, id: r.id, header: r.header, row: r.row }); });
  return [{ t: 'records', removed, inserted }];
}
