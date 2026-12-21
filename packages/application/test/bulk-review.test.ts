/**
 * Independent review of the bulk path (Update 2.1 A02): what a client that skips the interface can do. The window never
 * offers Apply for a plan that changes nothing, but the channel is public to the page, so the service must refuse it too.
 * Expected values come from the input text.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { BulkPreviewView, CaseSummary } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });
let n = 0;
const rid = () => `rev-${(++n).toString(36)}`;

const open = (harness: Harness, caseId: string) => harness.ok<CaseSummary>('cases.open', { caseId });

describe('bulk commit refuses a plan that changes nothing', () => {
  it('a replacement identical to the match writes no revision', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'a.fasta', '>a\nACGT\n>b\nACGT\n');
    const pv = await h.ok<BulkPreviewView>('bulk.preview', {
      caseId, baseRevision: summary.revision, query: 'AC', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'replace', replacement: 'AC' },
    });
    expect(pv.canApply).toBe(false);
    const res = await h.call('bulk.commit', { caseId, baseRevision: summary.revision, previewId: pv.previewId, requestId: rid(), acknowledged: pv.acknowledgments.map((a) => a.code) });
    expect(res.ok).toBe(false);
    const after = await open(h, caseId);
    expect(after.revision).toBe(summary.revision);
    expect(after.canUndo).toBe(summary.canUndo);
  });

  it('a search with no match writes no revision', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'a.fasta', '>a\nACGT\n>b\nACGT\n');
    const pv = await h.ok<BulkPreviewView>('bulk.preview', {
      caseId, baseRevision: summary.revision, query: 'TTT', caseSensitive: true, scope: { kind: 'file' }, action: { kind: 'delete' },
    });
    expect(pv.canApply).toBe(false);
    const res = await h.call('bulk.commit', { caseId, baseRevision: summary.revision, previewId: pv.previewId, requestId: rid(), acknowledged: [] });
    expect(res.ok).toBe(false);
    expect((await open(h, caseId)).revision).toBe(summary.revision);
  });

  it('removing all-gap columns when there are none is refused at preview and nothing is written', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'a.fasta', '>a\nAC-GT\n>b\nACAGT\n');
    const pv = await h.call('gaps.preview', { caseId, baseRevision: summary.revision, scope: { kind: 'file' } });
    expect(pv.ok).toBe(false);
    expect(!pv.ok && pv.error.code).toBe('NOOP');
    expect((await open(h, caseId)).revision).toBe(summary.revision);
  });
});
