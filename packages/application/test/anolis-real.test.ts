/**
 * anolis-raw.fst (Zenodo 11089653, CC-BY-4.0) imported as unaligned DNA. Skipped unless SEQSTUDIO_ANOLIS_FST points at a local copy
 * kept outside the repository. Records what the importer does with a ragged, unaligned file and checks nothing is lost.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CaseSummary, ImportPreview } from '@seqstudio/contracts';
import { startHarness, type Harness } from './harness.js';

const SRC = process.env.SEQSTUDIO_ANOLIS_FST;
let h: Harness | undefined;
afterEach(async () => { await h?.close(); h = undefined; });
const parse = (t: string) => t.split('>').slice(1).map((b) => ({ header: b.split('\n')[0]!, seq: b.split('\n').slice(1).join('') }));

describe.skipIf(!SRC)('anolis-raw.fst as unaligned DNA (SEQSTUDIO_ANOLIS_FST)', () => {
  it('previews as ragged, refuses to open as an alignment, opens unaligned with every residue intact, exports the same records', async () => {
    const bytes = readFileSync(SRC!);
    const recs = parse(bytes.toString('utf8'));
    h = await startHarness();
    const p = await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(SRC!) });
    console.log('ANOLIS preview', JSON.stringify({ format: p.format, lineEnding: p.lineEnding, recordCount: p.recordCount, width: p.width, rectangular: p.rectangular, hasGaps: p.hasGaps, suggested: p.suggested, detection: p.detection, canOpen: p.canOpen, issues: p.issues }));
    expect(p.recordCount).toBe(recs.length);
    expect(p.rectangular).toBe(false);
    // the preview lists only the first records (a sample), so compare that prefix
    expect(p.records.map((r) => r.symbols)).toEqual(recs.slice(0, p.records.length).map((r) => r.seq.length));
    console.log('ANOLIS preview lists', p.records.length, 'of', p.recordCount, 'records');

    expect(await h.call('import.commit', { previewId: p.previewId, aligned: true, alphabet: 'dna' })).toMatchObject({ ok: false });
    expect((await h.ok<unknown[]>('cases.list')).length).toBe(0);

    const p2 = await h.ok<ImportPreview>('import.preview', { grantId: h.openGrant(SRC!) });
    const { caseId } = await h.ok<{ caseId: string }>('import.commit', { previewId: p2.previewId, aligned: false, alphabet: 'dna' });
    const s = await h.ok<CaseSummary>('cases.open', { caseId });
    expect(s.records.map((r) => r.header)).toEqual(recs.map((r) => r.header));
    expect(s.records.map((r) => r.symbols)).toEqual(recs.map((r) => r.seq.length));

    const out = join(h.work, 'anolis-out.fasta');
    await h.ok('export.run', { caseId, requestId: 'anolis-exp', grantId: h.saveGrant(out), kind: 'aligned-fasta' });
    const back = readFileSync(out);
    expect(parse(back.toString('utf8'))).toEqual(recs);
    console.log('ANOLIS export byte-identical to source:', back.equals(bytes), 'bytes', bytes.length, back.length);
  });
});
