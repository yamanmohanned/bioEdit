import { useRef, useState } from 'react';
import type { TreeView } from '@seqstudio/contracts';
import { copyText } from '../clipboard';
import { layoutTree, niceLength } from '../tree-layout';

const ROW = 20;       // pixels per leaf row
const LEFT = 12;
const LABEL = 190;    // room for the leaf names
const WIDTH = 720;
const MAX_NAME = 36;

/** A tree drawn left to right with its branch lengths, a scale bar and the leaf names; reads the tree the analysis returned. */
export function TreeDrawing({ tree, onLeaf, supportNote }: { tree: TreeView; onLeaf?: (recordId: string) => void; supportNote?: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const [copied, setCopied] = useState(false);
  const lay = layoutTree(tree);
  const plotW = WIDTH - LEFT - LABEL;
  const unit = lay.depth > 0 ? plotW / lay.depth : plotW;
  const X = (x: number) => LEFT + x * unit;
  const Y = (y: number) => 14 + y * ROW;
  const height = Y(Math.max(0, lay.leaves - 1)) + 44;
  const bar = lay.topologyOnly ? 1 : niceLength(lay.depth * 0.3);
  const hasSupport = lay.nodes.some((n) => n.support !== null);
  const fmt = (v: number) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10));
  const short = (s: string) => (s.length > MAX_NAME ? `${s.slice(0, MAX_NAME - 1)}…` : s);
  const copySvg = async (): Promise<void> => {
    if (!ref.current) return;
    const svg = new XMLSerializer().serializeToString(ref.current);
    setCopied(await copyText(svg));
  };
  return (
    <div className="stack" data-testid="an-tree-drawing">
      <div className="row">
        <span className="lbl">Tree drawing</span>
        <button type="button" onClick={() => void copySvg()} data-testid="an-tree-copy-svg">Copy the drawing (SVG)</button>
        {copied && <span role="status" className="sub" data-testid="an-tree-copied">Copied.</span>}
      </div>
      <div style={{ overflow: 'auto', maxHeight: '26rem' }}>
        <svg ref={ref} xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${WIDTH} ${height}`} width={WIDTH} height={height} role="img"
          aria-label={`Tree of ${lay.leaves} sequences`} data-testid="an-tree-svg" fontSize={12} fontFamily="sans-serif">
          <g stroke="currentColor" strokeWidth={1.2} fill="none" strokeLinecap="square">
            {lay.nodes.map((n) => {
              const p = n.parent === null ? null : lay.nodes[n.parent]!;
              const kids = n.children.map((c) => lay.nodes[c]!);
              return (
                <g key={n.id}>
                  {p && <line x1={X(p.x)} x2={X(n.x)} y1={Y(n.y)} y2={Y(n.y)}><title>{n.length === null ? '' : `Branch length ${n.length}`}</title></line>}
                  {kids.length > 0 && <line x1={X(n.x)} x2={X(n.x)} y1={Y(Math.min(...kids.map((k) => k.y)))} y2={Y(Math.max(...kids.map((k) => k.y)))} />}
                </g>
              );
            })}
          </g>
          {lay.nodes.filter((n) => !n.leaf && n.support !== null).map((n) => (
            <text key={n.id} x={X(n.x) - 3} y={Y(n.y) - 3} textAnchor="end" fontSize={10} fill="currentColor" data-testid="an-tree-support">{fmt(n.support as number)}</text>
          ))}
          {lay.nodes.filter((n) => n.leaf).map((n) => {
            const go = onLeaf && n.recordId ? () => onLeaf(n.recordId as string) : null;
            return (
              <g key={n.id}><title>{go ? `${n.name ?? ''} — go to this sequence` : (n.name ?? '')}</title>
                <text x={X(n.x) + 6} y={Y(n.y) + 4} fill="currentColor" data-testid="an-tree-leaf" {...(go ? { role: 'button', tabIndex: 0, style: { cursor: 'pointer', textDecoration: 'underline' }, onClick: go, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } } } : {})}>{short(n.name ?? '')}</text></g>
            );
          })}
          {bar !== null && (
            <g transform={`translate(${LEFT}, ${height - 18})`} stroke="currentColor" fill="currentColor">
              <line x1={0} x2={bar * unit} y1={0} y2={0} strokeWidth={1.5} />
              <line x1={0} x2={0} y1={-3} y2={3} /><line x1={bar * unit} x2={bar * unit} y1={-3} y2={3} />
              <text x={bar * unit + 6} y={4} stroke="none" data-testid="an-tree-scale">{lay.topologyOnly ? '1 branch (all lengths are zero)' : `${bar} substitutions per site`}</text>
            </g>
          )}
        </svg>
      </div>
      {hasSupport && <div className="sub" data-testid="an-tree-support-note">{supportNote ?? 'Numbers on inner nodes are support values.'}</div>}
      {lay.negative > 0 && <div className="sub" data-testid="an-tree-negative">{lay.negative} negative branch length{lay.negative === 1 ? ' is' : 's are'} drawn with zero length. The computed values are in the Newick text below.</div>}
    </div>
  );
}
