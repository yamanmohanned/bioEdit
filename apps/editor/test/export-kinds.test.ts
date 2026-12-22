/**
 * What the export commands ask the application for: the file name they suggest, the kind of save dialog they ask for and the kind of
 * export they run. A scripted bridge answers the save dialog with "cancelled", so nothing is written; the real window tests
 * (e2e/alignment-files.e2e.ts) cover what is written.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { activeSession, exportCopy, openCase, store } from '../src/store';
import { Env } from './env';

let env: Env;
beforeEach(async () => { env = await Env.start(); });
afterEach(async () => { await env.close(); });

interface Ask { channel: string; payload: Record<string, unknown> }
function spy(): Ask[] {
  const asked: Ask[] = [];
  const w = (globalThis as unknown as { window: { studio: { invoke: (c: string, p?: unknown) => Promise<unknown> } } }).window.studio;
  const inner = w.invoke;
  w.invoke = async (channel, payload) => {
    if (channel === 'files.pickSave') {
      asked.push({ channel, payload: payload as Record<string, unknown> });
      return { ok: true, data: { cancelled: true } };
    }
    return inner(channel, payload);
  };
  return asked;
}

describe('export commands in the editor store', () => {
  it('ask for the right file name and save dialog for every alignment format, and the first-word option passes through', async () => {
    const caseId = await env.importCase('Panel A.fasta', '>a\nACGT-A\n>b\nACGTTA\n');
    await openCase(caseId);
    expect(activeSession(store.state)).not.toBeNull();
    const asked = spy();
    const want: [Parameters<typeof exportCopy>[0], string, string][] = [
      ['clustal', '.aln', 'clustal'], ['phylip', '.phy', 'phylip'], ['nexus', '.nex', 'nexus'], ['msf', '.msf', 'msf'], ['stockholm', '.sto', 'stockholm'],
      ['genbank', '.gb', 'genbank'], ['embl', '.embl', 'embl'], ['gff3', '.gff3', 'gff3'], ['aligned-fasta', '-reviewed.fasta', 'fasta'], ['change-report', '-changes.tsv', 'report'],
    ];
    for (const [kind, suffix, dialog] of want) {
      asked.length = 0;
      await exportCopy(kind);
      expect(asked, kind).toHaveLength(1);
      const p = asked[0]!.payload as { suggestedName: string; kind: string };
      expect(p.suggestedName.endsWith(suffix), `${kind}: ${p.suggestedName}`).toBe(true);
      expect(p.kind, kind).toBe(dialog);
    }
    // a cancelled dialog leaves no export dialog behind
    expect(store.state.exporting).toBeNull();
  });
  it('runs the export with the kind asked for and the name option, once the save dialog is answered', async () => {
    const caseId = await env.importCase('names.fasta', '>one x\nACGT-A\n>two y\nACGTTA\n');
    await openCase(caseId);
    const out = `${env.work}/names.msf`;
    const w = (globalThis as unknown as { window: { studio: { invoke: (c: string, p?: unknown) => Promise<unknown> } } }).window.studio;
    const inner = w.invoke;
    const runs: Record<string, unknown>[] = [];
    w.invoke = async (channel, payload) => {
      if (channel === 'files.pickSave') return { ok: true, data: { cancelled: false, grant: { grantId: env.studio.facade.grants.grantSave(out).grantId } } };
      if (channel === 'export.run') runs.push(payload as Record<string, unknown>);
      return inner(channel, payload);
    };
    await exportCopy('msf', { nameMode: 'first-word' });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ kind: 'msf', nameMode: 'first-word' });
    expect(store.state.exporting?.result?.verified).toBe(true);
    expect(store.state.exporting?.kind).toBe('msf');
  });
});
