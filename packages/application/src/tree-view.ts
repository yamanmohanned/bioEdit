import type { TreeView } from '@seqstudio/contracts';
import type { TreeNode } from '@seqstudio/domain';

/** nucleotide when nearly every residue is a nucleotide code, protein otherwise */
export function moleculeOf(rows: string[]): 'nucleotide' | 'protein' {
  let nuc = 0, all = 0;
  for (const r of rows) for (const ch of r) {
    const c = ch.toUpperCase();
    if (c === '-' || c === '*' || c === '.') continue;
    all++;
    if ('ACGTUN'.includes(c)) nuc++;
  }
  return all > 0 && nuc / all >= 0.9 ? 'nucleotide' : 'protein';
}

/** The tree for the page, with the record each leaf is. */
export function withRecordIds(n: TreeNode, ids: Map<string, string>): TreeView {
  const v: TreeView = { name: n.name, length: n.length, children: n.children.map((c) => withRecordIds(c, ids)) };
  if (n.support !== undefined && n.support !== null && n.children.length) v.support = n.support;
  if (!n.children.length && n.name !== null && ids.has(n.name)) v.recordId = ids.get(n.name) as string;
  return v;
}
