/**
 * A case that is refused when it is opened must not stay open. On Windows an open file cannot be moved or removed, so a case whose
 * history does not reproduce its recorded content (the person is told to restore it from a backup) kept its file locked until the
 * program was closed. Linux lets an open file be removed, so the handle is counted through /proc.
 */
import { readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary } from '@seqstudio/contracts';
import { importText, startHarness, type Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

function handlesOn(file: string): number {
  const real = realpathSync(file);
  let n = 0;
  for (const fd of readdirSync('/proc/self/fd')) {
    try { if (readlinkSync(`/proc/self/fd/${fd}`).startsWith(real)) n++; } catch { /* the descriptor closed meanwhile */ }
  }
  return n;
}

describe.skipIf(process.platform !== 'linux')('a case that is refused when it is opened', () => {
  it('leaves no handle on its file, and is opened again once the damage is mended', async () => {
    h = await startHarness();
    const { caseId, summary } = await importText(h, 'refused.fasta', '>a\nACGTTT\n>b\nACGTTA\n');
    await h.restart(); // nothing of the case is open any more
    const file = join(h.profile, 'cases', caseId, 'case.db');
    const db = new DatabaseSync(file);
    let was = '';
    try {
      was = (db.prepare('SELECT content_digest AS d FROM revision LIMIT 1').get() as { d: string }).d;
      db.prepare('UPDATE revision SET content_digest=?').run('0'.repeat(was.length));
    } finally { db.close(); }

    const refused = await h.call('cases.open', { caseId });
    expect(refused).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(handlesOn(file)).toBe(0);
    // asking again is refused the same way and leaves nothing open either
    expect(await h.call('cases.open', { caseId })).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(handlesOn(file)).toBe(0);

    const mend = new DatabaseSync(file);
    try { mend.prepare('UPDATE revision SET content_digest=?').run(was); } finally { mend.close(); }
    const opened = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(opened.revision).toBe(summary.revision);
  });
});
