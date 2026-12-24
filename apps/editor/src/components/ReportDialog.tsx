import { useState } from 'react';
import { writeReport, useStore } from '../store';
import { Modal } from './Dialogs';

type Format = 'html' | 'records-csv' | 'identity-csv' | 'runs-csv';
const FORMATS: { id: Format; label: string; help: string }[] = [
  { id: 'html', label: 'Report (HTML, every table and the methods)', help: 'One file that opens in a browser: the case, the records table, the identity table for an aligned case, the saved runs and the methods.' },
  { id: 'records-csv', label: 'Records table (CSV)', help: 'One row for each record: residues, gaps and, for DNA and RNA, the base counts, GC % and Ambiguous %.' },
  { id: 'identity-csv', label: 'Percent identity table (CSV)', help: 'For an aligned case of 2 to 100 records.' },
  { id: 'runs-csv', label: 'Saved runs (CSV)', help: 'The analyses that were run on this case, with their settings, times, programs, digests and whether they are stale.' },
];

/**
 * Write a report of the open case (Milestone 3, G3). By default the records are called R001, R002 and so on and the file holds no record
 * name, no sequence text, no file location and no time of writing; each is a choice made here. The same case and the same choices give
 * the same file.
 */
export function ReportDialog({ caseId, onClose }: { caseId: string; onClose: () => void }) {
  const s = useStore((x) => x.sessions[caseId]);
  const [format, setFormat] = useState<Format>('html');
  const [names, setNames] = useState(false);
  const [sequences, setSequences] = useState(false);
  const [time, setTime] = useState(false);
  if (!s) return null;
  const aligned = s.summary.aligned && s.summary.records.length >= 2 && s.summary.records.length <= 100;
  const blocked = format === 'identity-csv' && !aligned ? 'This needs an aligned case of 2 to 100 records.' : null;
  const go = () => {
    if (blocked) return;
    onClose();
    void writeReport(format, { includeNames: names, includeSequences: sequences, includeTime: time });
  };
  const sel = FORMATS.find((f) => f.id === format) as (typeof FORMATS)[number];
  return (
    <Modal title="Write a report" onClose={onClose} testid="report-dialog" footer={<><button type="button" onClick={onClose}>Cancel</button><button type="button" className="primary" disabled={!!blocked} onClick={go} data-testid="report-go">Choose where to save…</button></>}>
      <div className="stack">
        <div className="field">
          <label htmlFor="report-format">What to write</label>
          <select id="report-format" value={format} onChange={(e) => setFormat(e.target.value as Format)} data-testid="report-format">
            {FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
          <span className="sub" data-testid="report-help">{sel.help}</span>
        </div>
        {blocked && <div className="notice" role="status" data-testid="report-blocked">{blocked}</div>}
        <fieldset className="stack" style={{ border: 'none', padding: 0, margin: 0 }}>
          <legend className="sub">Left out unless you choose it</legend>
          <label className="row"><input type="checkbox" checked={names} onChange={(e) => setNames(e.target.checked)} data-testid="report-names" /> Record names, the name of the case and the name of the file it was made from (otherwise records are called R001, R002 and so on)</label>
          <label className="row"><input type="checkbox" checked={sequences} onChange={(e) => setSequences(e.target.checked)} data-testid="report-sequences" /> The text of every row</label>
          <label className="row"><input type="checkbox" checked={time} onChange={(e) => setTime(e.target.checked)} data-testid="report-time" /> The time of writing (the file then differs each time it is written)</label>
        </fieldset>
        <div className="sub" data-testid="report-promise">A file location is never written. The report is built twice and the two must be the same before anything is saved; it is saved only to a new file, read back, and checked.</div>
      </div>
    </Modal>
  );
}
