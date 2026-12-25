import { Inject, Injectable } from '@nestjs/common';
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { checkPng, checkSvg, sha256, writeAtomic } from '@seqstudio/adapters';
import { DomainError, parseNewick, toNewick, type TreeNode } from '@seqstudio/domain';
import type { Request, TreeImport, TreeSaveResult, TreeView } from '@seqstudio/contracts';
import { CaseManager } from './case-manager.service.js';
import { AppFailure } from './errors.js';
import { GrantService } from './grants.service.js';

const MAX_FILE_BYTES = 20 * 1024 * 1024;

function view(n: TreeNode, ids: Map<string, string>): TreeView {
  const v: TreeView = { name: n.name, length: n.length, children: n.children.map((c) => view(c, ids)) };
  if (n.children.length) { if (n.support !== undefined && n.support !== null) v.support = n.support; } else if (n.name !== null && ids.has(n.name)) v.recordId = ids.get(n.name) as string;
  return v;
}

/**
 * Newick files: reading one against the open case (which leaves are records), and writing Newick text to a file the person chose.
 * Reading changes nothing. Writing re-reads the text as a tree first and reads the file back afterwards.
 */
@Injectable()
export class TreeFileService {
  constructor(
    @Inject(CaseManager) private readonly cases: CaseManager,
    @Inject(GrantService) private readonly grants: GrantService,
  ) {}

  import(caseId: string, grantId: string): TreeImport {
    const path = this.grants.resolve(grantId, 'open');
    if (statSync(path).size > MAX_FILE_BYTES) throw new AppFailure('TOO_LARGE', 'That file is larger than a tree file should be (20 MB).', 'Choose a Newick file.');
    const bytes = readFileSync(path);
    if (bytes.includes(0)) throw new AppFailure('UNSUPPORTED', 'That file is not text, so it is not a Newick tree.', 'Choose a Newick file (.nwk, .newick, .tree).');
    let trees;
    try { trees = parseNewick(bytes.toString('utf8')); } catch (e) {
      if (e instanceof DomainError) throw new AppFailure('UNSUPPORTED', e.message, 'Nothing of the file was used. Fix the file, or export the tree again from the program that made it.');
      throw e;
    }
    const first = trees[0] as (typeof trees)[number];
    const oc = this.cases.load(caseId);
    const state = this.cases.stateOf(oc, oc.history.head);
    const byName = new Map<string, string>();
    const ambiguous = new Set<string>();
    for (const r of state.records) {
      const n = this.cases.headerOf(oc, state, r.id);
      if (byName.has(n)) ambiguous.add(n); else byName.set(n, r.id);
    }
    for (const n of ambiguous) byName.delete(n);
    const unmatched = first.leaves.filter((l) => !byName.has(l));
    const inTree = new Set(first.leaves);
    const missing = state.records.map((r) => this.cases.headerOf(oc, state, r.id)).filter((n) => !inTree.has(n));
    const warnings: string[] = [];
    if (trees.length > 1) warnings.push(`The file holds ${trees.length} trees. The first one is shown; the others were not read into the program.`);
    if (first.negativeLengths > 0) warnings.push(`${first.negativeLengths} branch${first.negativeLengths === 1 ? ' has' : 'es have'} a negative length. They are shown as written.`);
    if (first.hasSupport) warnings.push('Numbers on inner nodes are shown as written. The file does not say whether they are bootstrap shares, percentages or something else.');
    if (ambiguous.size > 0) warnings.push(`${ambiguous.size} record name${ambiguous.size === 1 ? ' is' : 's are'} used by more than one record, so leaves with ${ambiguous.size === 1 ? 'that name are' : 'those names are'} not linked to a row.`);
    if (unmatched.length > 0) warnings.push(`${unmatched.length} leaf name${unmatched.length === 1 ? ' is' : 's are'} not the name of a record of this case.`);
    if (missing.length > 0) warnings.push(`${missing.length} record${missing.length === 1 ? ' is' : 's are'} of this case but not in the tree.`);
    return {
      fileName: basename(path), fileSha256: sha256(bytes), treesInFile: trees.length, tree: view(first.root, byName), newick: toNewick(first.root), leaves: first.leaves.length,
      unmatched, missingRecords: missing, hasLengths: first.hasLengths, hasSupport: first.hasSupport, negativeLengths: first.negativeLengths, polytomies: first.polytomies, warnings,
    };
  }

  /** The drawing of a tree as an SVG or a PNG: checked before it is written, written atomically, read back and checked again. */
  saveImage(req: Request<'analysis.treeImage'>): TreeSaveResult {
    const check = (bytes: Buffer): void => {
      if (req.image.format === 'svg') {
        const info = checkSvg(bytes.toString('utf8'));
        if (info.texts.length === 0) throw new Error('The SVG has no leaf names, so it is not the drawing of a tree.');
      } else {
        const info = checkPng(bytes);
        if (info.width !== req.image.width || info.height !== req.image.height) throw new Error(`The PNG is ${info.width} by ${info.height} where ${req.image.width} by ${req.image.height} was said.`);
      }
    };
    const bytes = req.image.format === 'svg' ? Buffer.from(req.image.svg, 'utf8') : Buffer.from(req.image.pngBase64, 'base64');
    try { check(bytes); } catch (e) {
      throw new AppFailure('UNSUPPORTED', `${e instanceof Error ? e.message : 'The image is not valid.'} Nothing was written.`, 'Try saving again. If it happens again, copy the drawing as SVG instead.');
    }
    const dest = this.grants.resolve(req.saveGrantId, 'save');
    const w = writeAtomic(dest, bytes, { overwrite: req.overwrite ?? false, protectedDirs: [this.cases.paths.root] });
    const back = readFileSync(dest);
    if (sha256(back) !== w.digest || back.length !== bytes.length) throw new AppFailure('STORAGE_FAILED', 'The saved file does not match what was written.', 'Try another folder.');
    try { check(back); } catch { throw new AppFailure('STORAGE_FAILED', 'The saved image does not read back as a valid picture.', 'Try another folder.'); }
    return { fileName: basename(dest), bytes: w.bytes, sha256: w.digest };
  }

  save(newick: string, saveGrantId: string, overwrite: boolean): TreeSaveResult {
    let trees;
    try { trees = parseNewick(newick); } catch (e) {
      if (e instanceof DomainError) throw new AppFailure('UNSUPPORTED', `The text is not a valid tree, so nothing was written. ${e.message}`);
      throw e;
    }
    const text = `${trees.map((t) => toNewick(t.root)).join('\n')}\n`;
    const dest = this.grants.resolve(saveGrantId, 'save');
    const w = writeAtomic(dest, Buffer.from(text, 'utf8'), { overwrite, protectedDirs: [this.cases.paths.root] });
    const back = readFileSync(dest);
    if (sha256(back) !== w.digest) throw new AppFailure('STORAGE_FAILED', 'The saved file does not match what was written.', 'Try another folder.');
    const again = parseNewick(back.toString('utf8'));
    if (again.length !== trees.length || again.some((t, i) => toNewick(t.root) !== toNewick((trees[i] as (typeof trees)[number]).root))) throw new AppFailure('STORAGE_FAILED', 'The saved tree does not read back as the same tree.', 'Try another folder.');
    return { fileName: basename(dest), bytes: w.bytes, sha256: w.digest };
  }
}
