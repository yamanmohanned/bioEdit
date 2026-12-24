import { Fragment, useMemo, useState } from 'react';
import { BIOEDIT_MAP, filterMap, type MapRow } from '../bioedit-map';
import { Modal } from './Dialogs';
import type { Command } from './Panels';

type RowState = 'ready' | 'unavailable' | 'missing' | 'none';

function stateOf(r: MapRow, commands: readonly Command[]): RowState {
  if (r.kind !== 'command' || r.command === null) return 'none';
  const c = commands.find((x) => x.id === r.command);
  if (!c) return 'missing';
  return c.enabled === false ? 'unavailable' : 'ready';
}

const KIND_TEXT: Record<MapRow['kind'], string> = { command: 'Command', gesture: 'In the grid', 'not-offered': 'Not offered' };

/**
 * Where a function that is known from BioEdit is found here. The table says that a function exists and where; it does not say that
 * the result equals BioEdit's, because the two were not compared.
 */
export function BioeditMapDialog({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const rows = useMemo(() => filterMap(BIOEDIT_MAP, q), [q]);
  const run = (id: string) => {
    const c = commands.find((x) => x.id === id);
    if (!c || c.enabled === false) return;
    onClose();
    setTimeout(() => c.run(), 0);
  };
  let lastGroup = '';
  return (
    <Modal title="Coming from BioEdit" onClose={onClose} testid="bioedit-map" wide
      footer={<button type="button" className="primary" onClick={onClose} data-testid="bioedit-close">Close</button>}>
      <p className="sub" style={{ marginTop: 0 }}>
        Where each function of BioEdit 7.2.5 is found here. A row says that Sequence Studio has the function and where; it does not say that the
        result equals BioEdit&rsquo;s, because the two programs were not compared. The same names find the command in the command search (Ctrl+K).
      </p>
      <input data-autofocus type="search" style={{ width: '100%' }} aria-label="Find a BioEdit function" placeholder="A BioEdit function, for example Degap or Sort"
        value={q} onChange={(e) => setQ(e.target.value)} data-testid="bioedit-q" />
      <div className="sub" aria-live="polite" data-testid="bioedit-count">{rows.length} of {BIOEDIT_MAP.length} functions</div>
      <div style={{ maxHeight: '55vh', overflow: 'auto' }}>
        <table className="t" data-testid="bioedit-table">
          <thead><tr><th scope="col">BioEdit function</th><th scope="col">In Sequence Studio</th><th scope="col"><span className="sr">Run</span></th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const head = r.group !== lastGroup;
              lastGroup = r.group;
              const st = stateOf(r, commands);
              return (
                <Fragment key={r.bioedit}>
                  {head && <tr><th colSpan={3} scope="colgroup" className="sub" style={{ textAlign: 'left' }}>{r.group}</th></tr>}
                  <tr data-testid="bioedit-row" data-kind={r.kind} data-state={st} data-command={r.command ?? ''}>
                    <td>{r.bioedit}</td>
                    <td>
                      <strong>{KIND_TEXT[r.kind]}.</strong> {r.where}
                      {r.differs && <div className="sub">Different: {r.differs}</div>}
                      {st === 'missing' && <div className="sub" role="alert">This command is not in the command list.</div>}
                    </td>
                    <td>
                      {r.kind === 'command' && r.command !== null && (
                        <button type="button" disabled={st !== 'ready'} onClick={() => run(r.command as string)} data-testid="bioedit-run"
                          title={st === 'unavailable' ? 'Not available now: open a case it applies to first' : undefined}>Go</button>
                      )}
                    </td>
                  </tr>
                </Fragment>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={3} className="sub">No BioEdit function matches.</td></tr>}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
