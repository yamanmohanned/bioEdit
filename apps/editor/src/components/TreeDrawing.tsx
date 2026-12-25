import { useMemo, useRef, useState } from 'react';
import type { AppError, PickSaveResult, TreeSaveResult, TreeView } from '@seqstudio/contracts';
import { api, ApiError } from '../api';
import { copyText } from '../clipboard';
import { exportSvg, rasterise } from '../tree-export';
import { layoutTree, niceLength, type DrawnNode } from '../tree-layout';

const ROW = 20;       // pixels per leaf row
const LEFT = 12;
const LABEL = 190;    // room for the leaf names
const WIDTH = 720;
const MAX_NAME = 36;
const ACCENT = '#0f766e';

/** What the drawing needs to be linked with the alignment: which rows are selected there, and what a clade may do to the rows shown. */
export interface TreeLinks {
  /** Records that are selected in the alignment. Their leaves are marked in the drawing. */
  selected: ReadonlySet<string>;
  /** Records that are hidden in the alignment now. */
  hiddenCount: number;
  onlyRows: (recordIds: string[]) => void;
  hideRows: (recordIds: string[]) => void;
  showAll: () => void;
}

/** The inner nodes of the subtree that starts at `root` (itself included). */
function collectInner(nodes: DrawnNode[], root: number): number[] {
  const out: number[] = [];
  const walk = (i: number): void => { const n = nodes[i] as DrawnNode; if (!n.leaf) { out.push(i); n.children.forEach(walk); } };
  walk(root);
  return out;
}

/** A tree drawn left to right with its branch lengths, a scale bar and the leaf names; reads the tree the analysis returned. */
export function TreeDrawing({ tree, onLeaf, supportNote, idPrefix = 'an-tree', fileBase = 'tree', links }: { tree: TreeView; onLeaf?: (recordId: string) => void; supportNote?: string; idPrefix?: string; fileBase?: string; links?: TreeLinks }) {
  const ref = useRef<SVGSVGElement>(null);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<AppError | null>(null);
  const [saving, setSaving] = useState(false);
  const lay = useMemo(() => layoutTree(tree), [tree]);
  const [clade, setClade] = useState<number | null>(null);
  // the leaves below every node, and the records they are
  const below = useMemo(() => {
    const out: number[][] = lay.nodes.map(() => []);
    for (let i = lay.nodes.length - 1; i >= 0; i--) {
      const n = lay.nodes[i] as (typeof lay.nodes)[number];
      out[i] = n.leaf ? [i] : n.children.flatMap((c) => out[c] as number[]);
    }
    return out;
  }, [lay]);
  const inClade = useMemo(() => new Set(clade === null ? [] : [...(below[clade] as number[]), ...collectInner(lay.nodes, clade)]), [lay, below, clade]);
  const cladeIds = clade === null ? [] : (below[clade] as number[]).map((i) => lay.nodes[i]?.recordId).filter((x): x is string => typeof x === 'string');
  const marked = (id: string | null): boolean => links !== undefined && id !== null && links.selected.has(id);
  const markedLeaves = lay.nodes.filter((n) => n.leaf && marked(n.recordId));
  /** The smallest clade that holds every leaf selected in the alignment. */
  const smallestClade = (): void => {
    const want = new Set(markedLeaves.map((n) => n.id));
    if (want.size === 0) return;
    let best: number | null = null;
    for (const n of lay.nodes) {
      if (n.leaf) continue;
      const set = new Set(below[n.id] as number[]);
      if ([...want].every((w) => set.has(w)) && (best === null || set.size < (below[best] as number[]).length)) best = n.id;
    }
    setClade(best);
  };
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
    setCopied(await copyText(exportSvg(ref.current).svg));
  };
  /** Saves the drawing to a file the person chooses: the program checks the picture before writing and reads the file back. */
  const saveImage = async (format: 'svg' | 'png'): Promise<void> => {
    if (!ref.current) return;
    setSaved(null); setSaveError(null); setSaving(true);
    try {
      const drawing = exportSvg(ref.current);
      const picked = await api<PickSaveResult>('files.pickSave', { suggestedName: `${fileBase}.${format}`, kind: format });
      if (picked.cancelled) return;
      const image = format === 'svg'
        ? { format: 'svg' as const, svg: drawing.svg }
        : await rasterise(drawing).then((p) => ({ format: 'png' as const, pngBase64: p.base64, width: p.width, height: p.height }));
      const r = await api<TreeSaveResult>('analysis.treeImage', { saveGrantId: picked.grant.grantId, image });
      setSaved(`Saved ${r.fileName} (${r.bytes.toLocaleString('en-US')} bytes) and read it back.`);
    } catch (e) {
      setSaveError(e instanceof ApiError ? e.error : { code: 'INTERNAL', message: e instanceof Error ? e.message : String(e) });
    } finally { setSaving(false); }
  };
  return (
    <div className="stack" data-testid={`${idPrefix}-drawing`}>
      <div className="row">
        <span className="lbl">Tree drawing</span>
        <button type="button" onClick={() => void copySvg()} data-testid={`${idPrefix}-copy-svg`}>Copy the drawing (SVG)</button>
        {copied && <span role="status" className="sub" data-testid={`${idPrefix}-copied`}>Copied.</span>}
        <button type="button" disabled={saving} onClick={() => void saveImage('svg')} data-testid={`${idPrefix}-save-svg`}>Save as SVG…</button>
        <button type="button" disabled={saving} onClick={() => void saveImage('png')} data-testid={`${idPrefix}-save-png`}>Save as PNG…</button>
        {saved && <span role="status" className="sub" data-testid={`${idPrefix}-image-saved`}>{saved}</span>}
        {saveError && <span role="alert" className="sub" data-testid={`${idPrefix}-image-error`}>{saveError.message}</span>}
      </div>
      <div style={{ overflow: 'auto', maxHeight: '26rem' }}>
        <svg ref={ref} xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${WIDTH} ${height}`} width={WIDTH} height={height} role="img"
          aria-label={`Tree of ${lay.leaves} sequences`} data-testid={`${idPrefix}-svg`} fontSize={12} fontFamily="sans-serif">
          <g stroke="currentColor" strokeWidth={1.2} fill="none" strokeLinecap="square">
            {lay.nodes.map((n) => {
              const p = n.parent === null ? null : lay.nodes[n.parent]!;
              const kids = n.children.map((c) => lay.nodes[c]!);
              return (
                <g key={n.id}>
                  {p && <line x1={X(p.x)} x2={X(n.x)} y1={Y(n.y)} y2={Y(n.y)} {...(inClade.has(n.id) ? { stroke: ACCENT, strokeWidth: 2.4 } : {})}><title>{n.length === null ? '' : `Branch length ${n.length}`}</title></line>}
                  {kids.length > 0 && <line x1={X(n.x)} x2={X(n.x)} y1={Y(Math.min(...kids.map((k) => k.y)))} y2={Y(Math.max(...kids.map((k) => k.y)))} {...(inClade.has(n.id) ? { stroke: ACCENT, strokeWidth: 2.4 } : {})} />}
                </g>
              );
            })}
          </g>
          {links && lay.nodes.filter((n) => !n.leaf).map((n) => {
            const pick = () => setClade((c) => (c === n.id ? null : n.id));
            return (
              <g key={n.id} data-ui="1">
                <circle cx={X(n.x)} cy={Y(n.y)} r={n.id === clade ? 4 : 2.5} fill={n.id === clade ? ACCENT : 'currentColor'} stroke="none" />
                <circle cx={X(n.x)} cy={Y(n.y)} r={8} fill="transparent" stroke="none" data-testid={`${idPrefix}-node`} data-leaves={(below[n.id] as number[]).length}
                  {...{ role: 'button', tabIndex: 0, style: { cursor: 'pointer' }, 'aria-label': `Select the ${(below[n.id] as number[]).length} sequences below this node`, onClick: pick, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } } }}><title>{`Select the ${(below[n.id] as number[]).length} sequences below this node`}</title></circle>
              </g>
            );
          })}
          {lay.nodes.filter((n) => !n.leaf && n.support !== null).map((n) => (
            <text key={n.id} x={X(n.x) - 3} y={Y(n.y) - 3} textAnchor="end" fontSize={10} fill="currentColor" data-testid={`${idPrefix}-support`}>{fmt(n.support as number)}</text>
          ))}
          {lay.nodes.filter((n) => n.leaf).map((n) => {
            const go = onLeaf && n.recordId ? () => onLeaf(n.recordId as string) : null;
            return (
              <g key={n.id}><title>{go ? `${n.name ?? ''} — go to this sequence` : (n.name ?? '')}</title>
                {marked(n.recordId) && <circle data-ui="1" cx={X(n.x) + 2.5} cy={Y(n.y)} r={2.5} fill={ACCENT} stroke="none" data-testid={`${idPrefix}-leaf-marked`} />}
                <text x={X(n.x) + 9} y={Y(n.y) + 4} fill={inClade.has(n.id) ? ACCENT : 'currentColor'} {...(inClade.has(n.id) ? { fontWeight: 700 } : {})} data-testid={`${idPrefix}-leaf`} {...(go ? { role: 'button', tabIndex: 0, style: { cursor: 'pointer', textDecoration: 'underline' }, onClick: go, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } } } : {})}>{short(n.name ?? '')}</text></g>
            );
          })}
          {bar !== null && (
            <g transform={`translate(${LEFT}, ${height - 18})`} stroke="currentColor" fill="currentColor">
              <line x1={0} x2={bar * unit} y1={0} y2={0} strokeWidth={1.5} />
              <line x1={0} x2={0} y1={-3} y2={3} /><line x1={bar * unit} x2={bar * unit} y1={-3} y2={3} />
              <text x={bar * unit + 6} y={4} stroke="none" data-testid={`${idPrefix}-scale`}>{lay.topologyOnly ? '1 branch (all lengths are zero)' : `${bar} substitutions per site`}</text>
            </g>
          )}
        </svg>
      </div>
      {links && (
        <div className="stack" data-testid={`${idPrefix}-link`}>
          <div className="sub">Click a dot on the tree to select the clade below it. A marked leaf (●) is a row that is selected in the alignment.</div>
          <div className="row">
            <button type="button" disabled={markedLeaves.length === 0} onClick={smallestClade} data-testid={`${idPrefix}-clade-of-selection`}>
              {markedLeaves.length === 0 ? 'No row selected in the alignment is in this tree' : `Select the smallest clade with the ${markedLeaves.length} selected row${markedLeaves.length === 1 ? '' : 's'}`}
            </button>
            {links.hiddenCount > 0 && <button type="button" onClick={links.showAll} data-testid={`${idPrefix}-show-all`}>Show all rows ({links.hiddenCount} hidden)</button>}
          </div>
          {clade !== null && (
            <div className="row" data-testid={`${idPrefix}-clade`}>
              <span data-testid={`${idPrefix}-clade-info`}>
                Clade of {(below[clade] as number[]).length} sequences{cladeIds.length < (below[clade] as number[]).length ? ` (${cladeIds.length} are rows of this case)` : ''}
                {markedLeaves.length > 0 ? `; ${cladeIds.filter((i) => links.selected.has(i)).length} of ${markedLeaves.length} selected rows are in it` : ''}
              </span>
              <button type="button" disabled={cladeIds.length === 0} onClick={() => links.onlyRows(cladeIds)} data-testid={`${idPrefix}-clade-only`}>Show only these rows</button>
              <button type="button" disabled={cladeIds.length === 0} onClick={() => links.hideRows(cladeIds)} data-testid={`${idPrefix}-clade-hide`}>Hide these rows</button>
              <button type="button" onClick={() => setClade(null)} data-testid={`${idPrefix}-clade-clear`}>Clear</button>
            </div>
          )}
        </div>
      )}
      {hasSupport && <div className="sub" data-testid={`${idPrefix}-support-note`}>{supportNote ?? 'Numbers on inner nodes are support values.'}</div>}
      {lay.negative > 0 && <div className="sub" data-testid={`${idPrefix}-negative`}>{lay.negative} negative branch length{lay.negative === 1 ? ' is' : 's are'} drawn with zero length. The computed values are in the Newick text below.</div>}
    </div>
  );
}
