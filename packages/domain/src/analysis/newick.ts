/**
 * Reading Newick text. The reader is strict: it names the place of the first thing it cannot read and uses nothing of a file it
 * refused. What it accepts: nested parentheses, labels (plain, or in single quotes with '' for a quote), branch lengths after a
 * colon (decimal or exponent form, negative allowed and kept), comments in square brackets (skipped, may nest), white space between
 * tokens, a terminating semicolon, and several trees one after another. A numeric label on an inner node is read as support (the
 * number as written: whether it is a share or a percentage is not known from the file); any other inner label is kept as a name.
 * Refused: unbalanced parentheses, a missing semicolon, an empty leaf name, two leaves with the same name, an inner node with a single child,
 * a branch length that is not a number, text after the last semicolon that is not white space or a comment, a tree with fewer than two leaves.
 */
import { DomainError } from '../errors.js';
import type { TreeNode } from './tree.js';

export interface ParsedTree { root: TreeNode; leaves: string[]; negativeLengths: number; hasLengths: boolean; hasSupport: boolean; polytomies: number }

class Reader {
  pos = 0;
  constructor(readonly s: string) {}
  fail(msg: string, at = this.pos): never {
    const before = this.s.slice(0, at);
    const line = before.split('\n').length;
    const col = at - (before.lastIndexOf('\n') + 1) + 1;
    throw new DomainError('INVARIANT', `Not a valid Newick tree: ${msg} (line ${line}, column ${col}).`);
  }
  skip(): void {
    for (;;) {
      const c = this.s[this.pos];
      if (c === undefined) return;
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { this.pos++; continue; }
      if (c === '[') {
        const start = this.pos;
        let depth = 0;
        for (; this.pos < this.s.length; this.pos++) {
          const d = this.s[this.pos];
          if (d === '[') depth++;
          else if (d === ']' && --depth === 0) break;
        }
        if (depth !== 0) this.fail('a comment is not closed', start);
        this.pos++;
        continue;
      }
      return;
    }
  }
  peek(): string | undefined { this.skip(); return this.s[this.pos]; }
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

function label(r: Reader): string | null {
  const c = r.peek();
  if (c === "'") {
    const start = r.pos;
    r.pos++;
    let out = '';
    for (;;) {
      const ch = r.s[r.pos];
      if (ch === undefined) r.fail('a quoted name is not closed', start);
      if (ch === "'") {
        if (r.s[r.pos + 1] === "'") { out += "'"; r.pos += 2; continue; }
        r.pos++;
        return out;
      }
      out += ch; r.pos++;
    }
  }
  const start = r.pos;
  while (r.pos < r.s.length && !'(),:;[]\' \t\r\n'.includes(r.s[r.pos] as string)) r.pos++;
  return r.pos > start ? r.s.slice(start, r.pos) : null;
}

function length(r: Reader): number | null {
  if (r.peek() !== ':') return null;
  r.pos++;
  r.skip();
  const start = r.pos;
  while (r.pos < r.s.length && !'(),:;[] \t\r\n'.includes(r.s[r.pos] as string)) r.pos++;
  const text = r.s.slice(start, r.pos);
  if (!NUMBER.test(text)) r.fail(text === '' ? 'a branch length is missing after ":"' : `"${text}" is not a branch length`, start);
  const v = Number(text);
  if (!Number.isFinite(v)) r.fail(`"${text}" is not a finite branch length`, start);
  return v;
}

function node(r: Reader, depth: number): TreeNode {
  if (depth > 10_000) r.fail('the tree is nested too deeply');
  const n: TreeNode = { name: null, length: null, children: [] };
  if (r.peek() === '(') {
    const open = r.pos;
    r.pos++;
    for (;;) {
      n.children.push(node(r, depth + 1));
      const c = r.peek();
      if (c === ',') { r.pos++; continue; }
      if (c === ')') { r.pos++; break; }
      r.fail(c === undefined ? 'the parenthesis opened here is never closed' : `expected "," or ")" but found "${c}"`, c === undefined ? open : r.pos);
    }
    if (n.children.length < 2) r.fail('an inner node has a single child', open);
    const l = label(r);
    if (l !== null) {
      if (NUMBER.test(l)) n.support = Number(l); else n.name = l;
    }
  } else {
    const at = r.pos;
    const l = label(r);
    if (l === null || l === '') r.fail('a leaf has no name', at);
    n.name = l;
  }
  n.length = length(r);
  return n;
}

function collect(n: TreeNode, st: { leaves: string[]; neg: number; lengths: boolean; support: boolean; poly: number }): void {
  if (n.length !== null) { st.lengths = true; if (n.length < 0) st.neg++; }
  if (n.children.length === 0) { st.leaves.push(n.name as string); return; }
  if (n.support !== undefined && n.support !== null) st.support = true;
  if (n.children.length > 2) st.poly++;
  for (const c of n.children) collect(c, st);
}

/** Every tree in the text, in order. */
export function parseNewick(text: string): ParsedTree[] {
  const r = new Reader(text.replace(/^\uFEFF/, ''));
  const trees: ParsedTree[] = [];
  while (r.peek() !== undefined) {
    const start = r.pos;
    const root = node(r, 0);
    if (r.peek() !== ';') r.fail(r.peek() === undefined ? 'the tree does not end with ";"' : `expected ";" but found "${r.peek()}"`);
    r.pos++;
    const st = { leaves: [] as string[], neg: 0, lengths: false, support: false, poly: 0 };
    collect(root, st);
    if (st.leaves.length < 2) r.fail('a tree needs at least two leaves', start);
    const seen = new Set<string>();
    for (const l of st.leaves) { if (seen.has(l)) r.fail(`the leaf name "${l}" is used twice`, start); seen.add(l); }
    trees.push({ root, leaves: st.leaves, negativeLengths: st.neg, hasLengths: st.lengths, hasSupport: st.support, polytomies: st.poly });
  }
  if (trees.length === 0) throw new DomainError('INVARIANT', 'Not a valid Newick tree: the text holds no tree.');
  return trees;
}
