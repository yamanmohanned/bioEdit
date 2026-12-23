import { useState } from 'react';
import type { AppError, BlastSaveResult, PickOpenResult, PickSaveResult, TreeImport } from '@seqstudio/contracts';
import { api, ApiError } from '../api';
import { gotoRange, hideRecords, selectedRowIds, showAllRows, showOnlyRecords } from '../store';
import type { Session } from '../store';
import { TreeDrawing, type TreeLinks } from './TreeDrawing';

const asError = (e: unknown): AppError => (e instanceof ApiError ? e.error : { code: 'INTERNAL', message: e instanceof Error ? e.message : String(e) });

/** The ties between a tree drawn in the dialog and the rows of the alignment behind it: which rows are selected, and what a clade may do to the rows shown. */
export function treeLinks(s: Session): TreeLinks {
  return {
    selected: new Set(selectedRowIds(s)),
    hiddenCount: s.hidden.length,
    onlyRows: (ids) => { showOnlyRecords(s.caseId, ids); },
    hideRows: (ids) => { hideRecords(s.caseId, ids); },
    showAll: () => showAllRows(s.caseId),
  };
}

/** Select the first cell of a record in the grid: what a click on a leaf of a tree does. */
export function goToRecord(caseId: string, recordId: string): void { gotoRange(caseId, { recordId, col: 0, colEnd: 0 }); }

/** Writes Newick text to a file the person chooses; the program reads the text as a tree before writing and the file after. */
export function TreeSave({ newick, suggested }: { newick: string; suggested: string }) {
  const [saved, setSaved] = useState<BlastSaveResult | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const save = async () => {
    setError(null); setSaved(null);
    try {
      const picked = await api<PickSaveResult>('files.pickSave', { suggestedName: suggested, kind: 'newick' });
      if (picked.cancelled) return;
      setSaved(await api<BlastSaveResult>('analysis.treeSave', { newick, saveGrantId: picked.grant.grantId }));
    } catch (e) { setError(asError(e)); }
  };
  return (
    <>
      <button type="button" onClick={() => void save()} data-testid="tree-save">Save tree (Newick)</button>
      {saved && <span className="sub" role="status" data-testid="tree-saved">Saved {saved.fileName} ({saved.bytes.toLocaleString()} bytes) and read it back.</span>}
      {error && <span className="sub" role="alert" data-testid="tree-save-error">{error.message}</span>}
    </>
  );
}

/** Opens a Newick file and draws it, saying which leaves are records of the open case. The file is only read. */
export function TreeImportPanel({ s, onClose, onKeep }: { s: Session; onClose: () => void; onKeep?: (label: string, newick: string) => void }) {
  const [imp, setImp] = useState<TreeImport | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setError(null); setBusy(true);
    try {
      const r = await api<PickOpenResult>('files.pickOpen', { multiple: false, kind: 'newick' });
      if (r.cancelled || !r.grants[0]) return;
      setImp(await api<TreeImport>('analysis.treeImport', { caseId: s.caseId, grantId: r.grants[0].grantId }));
    } catch (e) { setError(asError(e)); setImp(null); } finally { setBusy(false); }
  };
  return (
    <div className="stack" data-testid="tree-import">
      <div className="row">
        <button type="button" disabled={busy} onClick={() => void open()} data-testid="tree-import-open">Open a Newick file…</button>
        <span className="sub">Reads a tree made elsewhere and draws it. The file is not changed and the case is not changed.</span>
      </div>
      {error && <div className="notice error" role="alert" data-testid="tree-import-error"><strong>{error.message}</strong>{error.action && <div className="sub">{error.action}</div>}</div>}
      {imp && (
        <div className="stack" data-testid="tree-import-result">
          <div className="sub" data-testid="tree-import-info">
            {imp.fileName} · {imp.leaves} leaves ({imp.leaves - imp.unmatched.length} are records of this case) · {imp.hasLengths ? 'with branch lengths' : 'no branch lengths (the drawing shows the branching only)'} · sha-256 {imp.fileSha256.slice(0, 12)}…
          </div>
          {imp.warnings.length > 0 && <ul className="issues" data-testid="tree-import-warnings">{imp.warnings.map((w, i) => <li key={i} className="warn">{w}</li>)}</ul>}
          {imp.unmatched.length > 0 && <div className="sub" data-testid="tree-import-unmatched">Not in this case: {imp.unmatched.slice(0, 12).join(', ')}{imp.unmatched.length > 12 ? `, and ${imp.unmatched.length - 12} more` : ''}</div>}
          <TreeDrawing tree={imp.tree} links={treeLinks(s)} fileBase={imp.fileName.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9._-]+/g, '-')} onLeaf={(id) => { goToRecord(s.caseId, id); onClose(); }} supportNote="Numbers on inner nodes are shown as written in the file; the file does not say whether they are bootstrap shares or percentages." />
          <div className="row"><TreeSave newick={imp.newick} suggested={`${imp.fileName.replace(/\.[^.]*$/, '')}.nwk`} />{onKeep && <button type="button" onClick={() => onKeep(imp.fileName, imp.newick)} data-testid="tree-keep-imported">Keep for comparison</button>}</div>
        </div>
      )}
    </div>
  );
}
