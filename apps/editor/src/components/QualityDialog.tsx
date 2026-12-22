import { useEffect, useMemo, useState } from 'react';
import type { PreviewResult } from '@seqstudio/contracts';
import { commitQualityOp, previewQualityOp, useStore } from '../store';
import type { QualityOpInput } from '../store';
import { DEFAULT_REMOVE_FORM, DEFAULT_TRIM_FORM, removeOperation, reportLines, trimOperation } from '../quality-logic';
import type { RemoveForm, TrimForm } from '../quality-logic';
import { Modal } from './Dialogs';

type Check = { state: 'idle' } | { state: 'busy' } | { state: 'ok'; preview: PreviewResult } | { state: 'refused'; message: string; action?: string | undefined };

/**
 * Trim the low-quality ends off the reads of a case, or remove the reads that fail a rule on mean quality, length or N. The settings
 * are the person's; which bases go and which reads go is worked out by the application layer from the quality measured for the
 * revision on screen, and shown here before anything is written. A read with a base that has no measured quality (an edit changed or
 * added it) is not judged by quality: it is listed as not judged and left as it is. Either change is one revision that Undo reverses.
 */
export function QualityDialog({ caseId, mode, onClose }: { caseId: string; mode: 'trim' | 'remove'; onClose: () => void }) {
  const s = useStore((x) => x.sessions[caseId]);
  const [trim, setTrim] = useState<TrimForm>(DEFAULT_TRIM_FORM);
  const [remove, setRemove] = useState<RemoveForm>(DEFAULT_REMOVE_FORM);
  const [check, setCheck] = useState<Check>({ state: 'idle' });
  const [working, setWorking] = useState(false);
  const revision = s?.summary.revision ?? '';
  const built = useMemo(() => (mode === 'trim' ? trimOperation(trim) : removeOperation(remove)), [mode, trim, remove]);
  const key = JSON.stringify(built.ok ? built.op : built.problem);
  useEffect(() => {
    if (!built.ok) { setCheck({ state: 'idle' }); return; }
    let current = true;
    setCheck({ state: 'busy' });
    // a short wait, so that typing a number does not ask for a preview of every digit
    const timer = setTimeout(() => {
      void previewQualityOp(caseId, built.op as QualityOpInput).then((r) => {
        if (current) setCheck(r.ok ? { state: 'ok', preview: r.preview } : { state: 'refused', message: r.message, action: r.action });
      });
    }, 250);
    return () => { current = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, key, revision]);
  if (!s) return null;
  const apply = async () => {
    if (check.state !== 'ok' || working) return;
    setWorking(true);
    const done = await commitQualityOp(caseId, check.preview);
    setWorking(false);
    if (done) onClose();
  };
  const report = check.state === 'ok' ? check.preview.qualityReport : undefined;
  const removeOp = built.ok && built.op.kind === 'qualityRemove' ? built.op : null;
  const lines = report ? reportLines(report, removeOp) : [];
  const num = (text: string, change: (v: string) => void, testid: string, label: string, disabled = false) => (
    <label className="field">
      <span className="lbl">{label}</span>
      <input type="text" inputMode="decimal" value={text} disabled={disabled} onChange={(e) => change(e.target.value)} data-testid={testid} size={6} />
    </label>
  );
  return (
    <Modal
      title={mode === 'trim' ? 'Trim the reads by quality' : 'Remove reads by quality, length or N'}
      onClose={onClose}
      testid={mode === 'trim' ? 'quality-trim-dialog' : 'quality-remove-dialog'}
      wide
      footer={<><button type="button" onClick={onClose} data-testid="quality-cancel">Cancel</button><button type="button" className="primary" disabled={check.state !== 'ok' || working} onClick={() => void apply()} data-testid="quality-apply">{mode === 'trim' ? 'Trim the reads' : 'Remove the reads'}</button></>}
    >
      <div className="stack">
        {mode === 'trim' ? (
          <>
            <p className="sub">Cuts the ends of every read by the quality the instrument measured for each base, with the rules of the FASTQ trimming tool. Reads stay in the case; a read is never cut down to nothing.</p>
            <div className="row" style={{ flexWrap: 'wrap', gap: 12 }}>
              {num(trim.cut5, (v) => setTrim({ ...trim, cut5: v }), 'qt-cut5', 'Cut the start (5′ end) below quality')}
              {num(trim.cut3, (v) => setTrim({ ...trim, cut3: v }), 'qt-cut3', 'Cut the end (3′ end) below quality')}
            </div>
            <div className="row" style={{ flexWrap: 'wrap', gap: 12 }}>
              <label><input type="checkbox" checked={trim.window} onChange={(e) => setTrim({ ...trim, window: e.target.checked })} data-testid="qt-window" /> Also cut at the first low-quality stretch</label>
              {trim.window && num(trim.windowSize, (v) => setTrim({ ...trim, windowSize: v }), 'qt-window-size', 'Stretch of (bases)')}
              {trim.window && num(trim.windowMean, (v) => setTrim({ ...trim, windowMean: v }), 'qt-window-mean', 'with average quality below')}
            </div>
          </>
        ) : (
          <>
            <p className="sub">Takes out the reads that fail any rule that is switched on. The mean quality is the plain mean of the Phred values measured for the bases of the read. Undo brings the reads back with their quality.</p>
            <div className="row" style={{ flexWrap: 'wrap', gap: 12, alignItems: 'end' }}>
              <label><input type="checkbox" checked={remove.mean} onChange={(e) => setRemove({ ...remove, mean: e.target.checked })} data-testid="qr-mean-on" /> Mean quality below</label>
              {num(remove.meanBelow, (v) => setRemove({ ...remove, meanBelow: v }), 'qr-mean', 'Phred value', !remove.mean)}
            </div>
            <div className="row" style={{ flexWrap: 'wrap', gap: 12, alignItems: 'end' }}>
              <label><input type="checkbox" checked={remove.short} onChange={(e) => setRemove({ ...remove, short: e.target.checked })} data-testid="qr-short-on" /> Shorter than</label>
              {num(remove.shorter, (v) => setRemove({ ...remove, shorter: v }), 'qr-short', 'Bases', !remove.short)}
            </div>
            <div className="row" style={{ flexWrap: 'wrap', gap: 12, alignItems: 'end' }}>
              <label><input type="checkbox" checked={remove.n} onChange={(e) => setRemove({ ...remove, n: e.target.checked })} data-testid="qr-n-on" /> More than</label>
              {num(remove.moreN, (v) => setRemove({ ...remove, moreN: v }), 'qr-n', 'N (unknown bases)', !remove.n)}
            </div>
          </>
        )}
        <div className="card" aria-live="polite" data-testid="quality-preview">
          {!built.ok && <span data-testid="quality-problem">{built.problem}</span>}
          {built.ok && check.state === 'busy' && <span className="sub">Checking…</span>}
          {built.ok && check.state === 'ok' && <strong data-testid="quality-summary">{check.preview.summary}</strong>}
          {built.ok && check.state === 'refused' && <span data-testid="quality-refused">{check.message}{check.action ? ` ${check.action}` : ''}</span>}
        </div>
        {lines.length > 0 && (
          <ul data-testid="quality-report" style={{ margin: 0, paddingLeft: '1.2rem' }}>
            {lines.map((l, i) => <li key={i}>{l}</li>)}
          </ul>
        )}
        {report && report.examples.length > 0 && (
          <table className="mono" data-testid="quality-examples" style={{ borderCollapse: 'collapse' }}>
            <tbody>
              {report.examples.map((e, i) => (
                <tr key={i}><td style={{ paddingRight: 12 }}>{e.name}</td><td style={{ paddingRight: 12 }}>{e.length.toLocaleString('en-US')}{e.after !== null ? ` → ${e.after.toLocaleString('en-US')} bases` : ' bases'}</td><td>{e.note}</td></tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="sub">The files the case was opened from are not touched. A base that has no measured quality (an edit changed or added it) is never guessed at: a read that has one is not judged by quality.</div>
      </div>
    </Modal>
  );
}
