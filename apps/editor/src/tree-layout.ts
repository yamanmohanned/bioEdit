import type { TreeView } from '@seqstudio/contracts';

/** One node of a drawn tree. `x` is the distance from the root (never negative), `y` the row, both in tree units / rows. */
export interface DrawnNode {
  id: number;
  parent: number | null;
  children: number[];
  name: string | null;
  /** The branch length as computed (may be negative); the drawing uses `Math.max(0, length)`. */
  length: number | null;
  x: number;
  y: number;
  leaf: boolean;
  /** Branches between the root and this node. */
  steps: number;
  /** Support of the split above an inner node, when there is one. */
  support: number | null;
  /** The record of the open case that this leaf is, when known. */
  recordId: string | null;
}
export interface TreeLayout {
  nodes: DrawnNode[];
  leaves: number;
  /** The largest x. */
  depth: number;
  /** Branches with a negative length, drawn with zero length. */
  negative: number;
  /** True when every branch length is zero: the drawing then uses the number of branches from the root so the shape can still be seen. */
  topologyOnly: boolean;
}

/** Lays a tree out as a left-to-right phylogram: leaves one row each in the order given, an inner node centred on its children. */
export function layoutTree(root: TreeView): TreeLayout {
  const nodes: DrawnNode[] = [];
  let row = 0, negative = 0;
  const walk = (t: TreeView, parent: number | null, x: number, steps: number): number => {
    const id = nodes.length;
    const len = t.length === null ? 0 : Math.max(0, t.length);
    if (t.length !== null && t.length < -1e-12) negative++;
    const node: DrawnNode = { id, parent, children: [], name: t.name, length: t.length, x: x + len, y: 0, leaf: t.children.length === 0, steps, support: t.children.length > 0 && t.support !== undefined && t.support !== null ? t.support : null, recordId: t.recordId ?? null };
    nodes.push(node);
    if (node.leaf) { node.y = row++; return id; }
    for (const c of t.children) node.children.push(walk(c, id, node.x, steps + 1));
    node.y = node.children.reduce((s, c) => s + (nodes[c] as DrawnNode).y, 0) / node.children.length;
    return id;
  };
  walk(root, null, 0, 0);
  let depth = Math.max(0, ...nodes.map((n) => n.x));
  const topologyOnly = depth === 0 && nodes.length > 1;
  if (topologyOnly) {
    for (const n of nodes) n.x = n.steps;
    depth = Math.max(...nodes.map((n) => n.x));
  }
  return { nodes, leaves: row, depth, negative, topologyOnly };
}

/** A round scale-bar length (1, 2 or 5 times a power of ten) that is at most `max`, or null when `max` is not a positive number. */
export function niceLength(max: number): number | null {
  if (!(max > 0) || !Number.isFinite(max)) return null;
  const p = 10 ** Math.floor(Math.log10(max));
  for (const m of [5, 2, 1]) if (m * p <= max) return m * p;
  return p;
}
