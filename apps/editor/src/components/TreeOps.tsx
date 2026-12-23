import { useMemo, useState } from 'react';
import type { AnalysisResult, AppError, TreeComparisonView, TreeRooting, TreeView } from '@seqstudio/contracts';
import { api, ApiError } from '../api';
import type { Session } from '../store';
import { TreeDrawing } from './TreeDrawing';
import { TreeSave, goToRecord, treeLinks } from './TreeTools';

const asError = (e: unknown): AppError => (e instanceof ApiError ? e.error : { code: 'INTERNAL', message: e instanceof Error ? e.message : String(e) });

/** A tree kept in the dialog so that two of them can be compared. */
export interface KeptTree { id: number; label: string; newick: string }

const leavesOf = (t: TreeView): TreeView[] => (t.children.length ? t.children.flatMap(leavesOf) : [t]);

/**
 * Puts a root on the tree shown: on the branch of an outgroup the person chooses, or at the midpoint (said to be an assumption).
 * The tree is read again by the program from its Newick text; nothing is written to the case.
 */
export function RootPanel({ s, onClose, result, onKeep }: { s: Session; onClose: () => void; result: AnalysisResult; onKeep: (label: string, newick: string) => void }) {
  const tree = result.tree as TreeView;
  const newick = (result.blocks[0] as { text: string }).text;
  const leaves = useMemo(() => leavesOf(tree), [tree]);
  const [mode, setMode] = useState<'outgroup' | 'midpoint'>('outgroup');
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [rooted, setRooted] = useState<TreeRooting | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [busy, setBusy] = useState(false);
  const alreadyRooted = tree.children.length === 2;
  const toggle = (name: string) => setChosen((c) => { const n = new Set(c); if (n.has(name)) n.delete(name); else n.add(name); return n; });
  const root = async () => {
    setBusy(true); setError(null); setRooted(null);
    try {
      const leafRecords = Object.fromEntries(leaves.filter((l) => l.recordId !== undefined && l.name !== null).map((l) => [l.name as string, l.recordId as string]));
      setRooted(await api<TreeRooting>('analysis.treeRoot', {
        caseId: s.caseId, newick, leafRecords,
        mode: mode === 'midpoint' ? { kind: 'midpoint' } : { kind: 'outgroup', leaves: leaves.map((l) => l.name as string).filter((n) => chosen.has(n)) },
      }));
    } catch (e) { setError(asError(e)); } finally { setBusy(false); }
  };
  return (
    <div className="stack" data-testid="tree-root">
      <div className="lbl">Root this tree</div>
      <div className="sub">
        {alreadyRooted ? 'This tree has a root already (its method puts one there). Rooting it again moves the root.' : 'This tree has no root: it is drawn with a three-way split at the top.'}{' '}
        A root is a claim the alignment cannot make. Name an outgroup yourself, or use the midpoint, which assumes about equal rates of change on every lineage.
      </div>
      <div className="row">
        <div className="field"><label htmlFor="tree-root-mode">Root</label>
          <select id="tree-root-mode" value={mode} onChange={(e) => { setMode(e.target.value as typeof mode); setRooted(null); setError(null); }} data-testid="tree-root-mode">
            <option value="outgroup">on the branch of an outgroup I choose</option>
            <option value="midpoint">at the midpoint of the longest path (assumes equal rates)</option>
          </select></div>
        <button type="button" className="primary" disabled={busy || (mode === 'outgroup' && chosen.size === 0)} onClick={() => void root()} data-testid="tree-root-run">{busy ? 'Working…' : 'Root the tree'}</button>
      </div>
      {mode === 'outgroup' && (
        <fieldset className="stack" style={{ border: 'none', padding: 0, margin: 0 }} data-testid="tree-root-outgroup">
          <legend className="sub">Outgroup ({chosen.size} chosen). It has to be one clade of the tree; the other side needs at least two leaves.</legend>
          <div style={{ maxHeight: '9rem', overflow: 'auto' }}>
            {leaves.map((l) => (
              <label key={l.name} className="row"><input type="checkbox" checked={chosen.has(l.name as string)} onChange={() => toggle(l.name as string)} data-testid="tree-root-leaf" /> {l.name}</label>
            ))}
          </div>
        </fieldset>
      )}
      {error && <div className="notice error" role="alert" data-testid="tree-root-error"><strong>{error.message}</strong>{error.action && <div className="sub">{error.action}</div>}</div>}
      {rooted && (
        <div className="stack" data-testid="tree-rooted">
          <div className="sub" data-testid="tree-rooted-definition">{rooted.definition}</div>
          {rooted.warnings.length > 0 && <ul className="issues">{rooted.warnings.map((w, i) => <li key={i} className="warn">{w}</li>)}</ul>}
          <TreeDrawing tree={rooted.tree} links={treeLinks(s)} idPrefix="rooted-tree" fileBase={`${s.summary.alias.replace(/[^A-Za-z0-9._-]+/g, '-')}.rooted`} onLeaf={(id) => { goToRecord(s.caseId, id); onClose(); }} supportNote="Numbers on inner nodes are the support values of the tree above; each stays with its split, and the two halves of the branch that holds the root both carry the value of that split." />
          <div className="row">
            <TreeSave newick={rooted.newick} suggested={`${s.summary.alias.replace(/[^A-Za-z0-9._-]+/g, '-')}.rooted.nwk`} />
            <button type="button" onClick={() => onKeep(`${result.algorithm}, rooted ${rooted.method === 'midpoint' ? 'at the midpoint' : `on an outgroup (${rooted.outgroup?.join(', ')})`}`, rooted.newick)} data-testid="tree-keep-rooted">Keep for comparison</button>
          </div>
          <pre className="seqtext" data-testid="tree-rooted-newick">{rooted.newick}</pre>
        </div>
      )}
    </div>
  );
}

/** Compares two kept trees with the Robinson-Foulds distance. */
export function ComparePanel({ kept, onRemove }: { kept: KeptTree[]; onRemove: (id: number) => void }) {
  const [a, setA] = useState<number | null>(null);
  const [b, setB] = useState<number | null>(null);
  const [out, setOut] = useState<TreeComparisonView | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [busy, setBusy] = useState(false);
  const ia = kept.find((k) => k.id === a) ?? kept[0];
  const ib = kept.find((k) => k.id === b) ?? kept[1];
  const compare = async () => {
    if (!ia || !ib) return;
    setBusy(true); setError(null); setOut(null);
    try { setOut(await api<TreeComparisonView>('analysis.treeCompare', { a: ia.newick, b: ib.newick })); } catch (e) { setError(asError(e)); } finally { setBusy(false); }
  };
  const split = (x: string[]) => x.join(', ');
  return (
    <div className="stack" data-testid="tree-compare">
      <div className="lbl">Compare two trees</div>
      {kept.length < 2
        ? <div className="sub" data-testid="tree-compare-hint">Use “Keep for comparison” under two trees (from this dialog or a Newick file) that have the same leaves, then compare them here. {kept.length === 1 ? 'One tree is kept.' : 'No tree is kept yet.'}</div>
        : (
          <>
            <ul className="issues" data-testid="tree-kept">{kept.map((k) => <li key={k.id}>{k.label} <button type="button" onClick={() => { onRemove(k.id); setOut(null); }} data-testid="tree-kept-remove">Remove</button></li>)}</ul>
            <div className="row">
              <div className="field"><label htmlFor="tree-compare-a">First tree</label>
                <select id="tree-compare-a" value={ia?.id} onChange={(e) => { setA(Number(e.target.value)); setOut(null); }} data-testid="tree-compare-a">{kept.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></div>
              <div className="field"><label htmlFor="tree-compare-b">Second tree</label>
                <select id="tree-compare-b" value={ib?.id} onChange={(e) => { setB(Number(e.target.value)); setOut(null); }} data-testid="tree-compare-b">{kept.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></div>
              <button type="button" className="primary" disabled={busy || !ia || !ib || ia.id === ib.id} onClick={() => void compare()} data-testid="tree-compare-run">{busy ? 'Working…' : 'Compare'}</button>
            </div>
          </>
        )}
      {error && <div className="notice error" role="alert" data-testid="tree-compare-error"><strong>{error.message}</strong>{error.action && <div className="sub">{error.action}</div>}</div>}
      {out && (
        <div className="stack" data-testid="tree-compare-result">
          <div data-testid="tree-compare-summary"><strong>Robinson-Foulds distance {out.rf}</strong> of at most {out.maxRf}{out.normalised === null ? '' : ` (${(100 * out.normalised).toFixed(1)}%)`} · {out.leaves.length} leaves · {out.shared.length} splits in both trees, {out.onlyA.length} only in the first, {out.onlyB.length} only in the second</div>
          <div className="sub" data-testid="tree-compare-definition">{out.definition}</div>
          {out.onlyA.length > 0 && <div><div className="lbl sub">Only in the first tree</div><ul className="issues" data-testid="tree-compare-only-a">{out.onlyA.slice(0, 50).map((x, i) => <li key={i}>{split(x)}</li>)}</ul></div>}
          {out.onlyB.length > 0 && <div><div className="lbl sub">Only in the second tree</div><ul className="issues" data-testid="tree-compare-only-b">{out.onlyB.slice(0, 50).map((x, i) => <li key={i}>{split(x)}</li>)}</ul></div>}
          {out.rf === 0 && <div className="sub" data-testid="tree-compare-identical">The two trees have the same splits: they are the same unrooted tree.</div>}
        </div>
      )}
    </div>
  );
}
