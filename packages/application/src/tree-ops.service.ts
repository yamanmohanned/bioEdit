import { Inject, Injectable } from '@nestjs/common';
import { DomainError, compareTrees, outline, parseNewick, rootAtMidpoint, rootAtOutgroup, toNewick, type TreeNode } from '@seqstudio/domain';
import type { TreeComparisonView, TreeRooting, Request } from '@seqstudio/contracts';
import { CaseManager } from './case-manager.service.js';
import { AppFailure } from './errors.js';
import { withRecordIds } from './tree-view.js';

type RootReq = Request<'analysis.treeRoot'>;

function readOne(text: string, which: string): TreeNode {
  let trees;
  try { trees = parseNewick(text); } catch (e) {
    if (e instanceof DomainError) throw new AppFailure('UNSUPPORTED', `${which}${e.message}`, 'Nothing was used.');
    throw e;
  }
  if (trees.length !== 1) throw new AppFailure('UNSUPPORTED', `${which}The text holds ${trees.length} trees where one was expected.`, 'Nothing was used.');
  return (trees[0] as (typeof trees)[number]).root;
}
const num = (v: number): string => String(Number(v.toPrecision(10)));

/**
 * Rooting a tree and comparing two trees. Both work on the Newick text of trees that were already shown, read again with the strict
 * reader, and change nothing: no case, no file. Every answer says what it assumes.
 */
@Injectable()
export class TreeOpsService {
  constructor(@Inject(CaseManager) private readonly cases: CaseManager) {}

  root(req: RootReq): TreeRooting {
    const oc = this.cases.load(req.caseId);
    const state = this.cases.stateOf(oc, oc.history.head);
    const tree = readOne(req.newick, '');
    const names: string[] = [];
    const collect = (n: TreeNode): void => { if (n.children.length === 0) names.push(n.name as string); else n.children.forEach(collect); };
    collect(tree);
    const warnings: string[] = [];
    let outgroup: string[] | null = null;
    let diameter: number | null = null;
    let between: [string, string] | null = null;
    let rooted: TreeNode;
    let notes: string[];
    try {
      if (req.mode.kind === 'outgroup') {
        outgroup = req.mode.leaves;
        ({ root: rooted, notes } = rootAtOutgroup(tree, outgroup));
      } else {
        const m = rootAtMidpoint(tree);
        ({ root: rooted, notes } = m);
        diameter = m.diameter;
        between = m.between;
      }
    } catch (e) {
      if (e instanceof DomainError) throw new AppFailure(e.code === 'UNSUPPORTED' ? 'UNSUPPORTED' : e.code === 'OUT_OF_RANGE' ? 'OUT_OF_RANGE' : 'BAD_REQUEST', e.message, 'The tree was not changed.');
      throw e;
    }
    warnings.push(...notes);
    // links to records: only for leaves of this tree, only for records of this case
    const have = new Set(state.records.map((r) => r.id));
    const links = new Map<string, string>();
    let dropped = 0;
    for (const [leaf, id] of Object.entries(req.leafRecords ?? {})) {
      if (!names.includes(leaf)) throw new AppFailure('BAD_REQUEST', `“${leaf}” is given a record but is not a leaf of the tree.`);
      if (have.has(id)) links.set(leaf, id); else dropped++;
    }
    if (dropped > 0) warnings.push(`${dropped} ${dropped === 1 ? 'leaf was' : 'leaves were'} linked to a record that is no longer in this case; ${dropped === 1 ? 'it is' : 'they are'} shown without a link.`);
    const definition = req.mode.kind === 'outgroup'
      ? `Rooted on the branch that separates the outgroup (${outgroup?.map((o) => `“${o}”`).join(', ')}) from the other ${names.length - (outgroup?.length ?? 0)} leaves, with the root in the middle of that branch (each half has half of its length). `
        + 'The data do not show where the root is: this is the choice of the person who named the outgroup, and it assumes the outgroup branched off before the other leaves did. The tree itself (its splits and the distance between any two leaves) is unchanged, and each support value stays with its split.'
      : `Rooted at the midpoint of the longest path between two leaves (“${between?.[0]}” and “${between?.[1]}”, ${num(diameter as number)} long). `
        + 'This ASSUMES that the rate of change was about the same along every lineage (a molecular clock). With unequal rates the midpoint is not the root. It is an assumption of the method, not something the alignment shows. '
        + 'The tree itself (its splits and the distance between any two leaves) is unchanged, and each support value stays with its split.';
    return {
      tree: withRecordIds(rooted, links), newick: toNewick(rooted), outline: outline(rooted), method: req.mode.kind, definition,
      outgroup, diameter, between, warnings,
    };
  }

  compare(a: string, b: string): TreeComparisonView {
    const ta = readOne(a, 'The first tree: '), tb = readOne(b, 'The second tree: ');
    let c;
    try { c = compareTrees(ta, tb); } catch (e) {
      if (e instanceof DomainError) throw new AppFailure('UNSUPPORTED', e.message, 'Robinson-Foulds needs two trees with the same leaves. Nothing was compared.');
      throw e;
    }
    return {
      ...c,
      definition: 'Robinson-Foulds distance (Robinson and Foulds 1981): the number of splits (a way of cutting the leaves into two groups along one branch) that are in one tree and not in the other. '
        + 'The trees are compared as unrooted trees: where the root is does not matter, and neither do branch lengths or support values. A tree with few splits (for example one with many three-way or larger splits) has a small maximum. '
        + `The most the distance could be for these two trees is ${c.maxRf} (every split of both trees in only one of them), so ${c.normalised === null ? 'no ratio is given because neither tree has a split' : `the distance is ${(100 * c.normalised).toFixed(1)}% of that`}. `
        + 'Each split is written as the leaves of its side that does not hold the first leaf in alphabetical order.',
    };
  }
}
