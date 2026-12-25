import { describe, expect, it } from 'vitest';
import type { QualityOpReport } from '@seqstudio/contracts';
import { DEFAULT_REMOVE_FORM, DEFAULT_TRIM_FORM, removeOperation, reportLines, trimOperation } from '../src/quality-logic';

const base: QualityOpReport = { kind: 'trim', reads: 100, judged: 98, notJudged: 2, affected: 40, basesCut5: 1, basesCut3: 300, basesCutWindow: 20, wouldBeEmpty: 1, failMean: 0, failLength: 0, failN: 0, examples: [] };

describe('the settings of a trim by quality', () => {
  it('start from the cut-offs of the FASTQ trimming tool and make the operation the application layer previews', () => {
    expect(trimOperation(DEFAULT_TRIM_FORM)).toEqual({ ok: true, op: { kind: 'qualityTrim', cut5: 0, cut3: 20, window: null } });
    expect(trimOperation({ cut5: '5', cut3: '10', window: true, windowSize: '4', windowMean: '15.5' })).toEqual({ ok: true, op: { kind: 'qualityTrim', cut5: 5, cut3: 10, window: { size: 4, minMean: 15.5 } } });
  });
  it('says what is wrong, in words, for each setting', () => {
    const p = (patch: object) => { const r = trimOperation({ ...DEFAULT_TRIM_FORM, ...patch }); return r.ok ? 'ok' : r.problem; };
    expect(p({ cut5: '' })).toMatch(/start must be a whole number from 0 to 93/);
    expect(p({ cut5: '94' })).toMatch(/start must be a whole number/);
    expect(p({ cut5: '-1' })).toMatch(/start must be a whole number/);
    expect(p({ cut3: '2.5' })).toMatch(/end must be a whole number/);
    expect(p({ window: true, windowSize: '0' })).toMatch(/length of the stretch/);
    expect(p({ window: true, windowSize: '1001' })).toMatch(/length of the stretch/);
    expect(p({ window: true, windowMean: '94' })).toMatch(/average quality of the stretch/);
    expect(p({ window: true, windowMean: 'x' })).toMatch(/average quality of the stretch/);
    expect(p({ cut5: '0', cut3: '0' })).toMatch(/Choose at least one rule/);
    expect(p({ cut5: '0', cut3: '0', window: true })).toBe('ok');
  });
});

describe('the settings of a removal by quality, length or N', () => {
  it('make the operation, and leave out the rules that are switched off', () => {
    expect(removeOperation(DEFAULT_REMOVE_FORM)).toEqual({ ok: true, op: { kind: 'qualityRemove', belowMean: 20, shorterThan: null, moreN: null } });
    expect(removeOperation({ mean: true, meanBelow: '25.5', short: true, shorter: '40', n: true, moreN: '0' })).toEqual({ ok: true, op: { kind: 'qualityRemove', belowMean: 25.5, shorterThan: 40, moreN: 0 } });
    expect(removeOperation({ ...DEFAULT_REMOVE_FORM, mean: false, short: true })).toEqual({ ok: true, op: { kind: 'qualityRemove', belowMean: null, shorterThan: 30, moreN: null } });
  });
  it('says what is wrong, in words', () => {
    const p = (patch: object) => { const r = removeOperation({ ...DEFAULT_REMOVE_FORM, ...patch }); return r.ok ? 'ok' : r.problem; };
    expect(p({ mean: false })).toBe('Choose at least one rule.');
    expect(p({ meanBelow: '94' })).toMatch(/mean quality must be a number from 0 to 93/);
    expect(p({ meanBelow: '' })).toMatch(/mean quality/);
    expect(p({ short: true, shorter: '0' })).toMatch(/length must be a whole number of at least 1/);
    expect(p({ n: true, moreN: '-1' })).toMatch(/number of N/);
    expect(p({ n: true, moreN: '0' })).toBe('ok');
  });
});

describe('the sentences under the settings', () => {
  it('trim: what is cut, what is not judged and why, and what would have nothing left', () => {
    expect(reportLines(base, null)).toEqual([
      '40 reads of 100 would be cut: 1 base at the start and 320 at the end (20 of them cut off by the low-quality stretch).',
      '2 reads not judged: a base of each has no measured quality because an edit changed or added it. They are left as they are.',
      '1 read would have no base left, so it is left as it is. Remove it with “Remove reads by quality, length or N”.',
    ]);
    expect(reportLines({ ...base, notJudged: 1, wouldBeEmpty: 0, basesCutWindow: 0, affected: 1 }, null)[1]).toMatch(/^1 read not judged: a base of it has no measured quality/);
  });
  it('remove: the count, each rule, and the reads that the mean could not judge', () => {
    const r: QualityOpReport = { ...base, kind: 'remove', affected: 7, failMean: 4, failLength: 3, failN: 1, notJudged: 2 };
    expect(reportLines(r, { belowMean: 20, shorterThan: 30, moreN: 2 })).toEqual([
      '7 reads of 100 would be removed.',
      '4 below the mean quality; 3 shorter than 30 bases; 1 with more than 2 N. A read can fail more than one rule.',
      '2 reads not judged by the mean quality: a base of each has no measured quality because an edit changed or added it. The length and N rules still apply to them.',
    ]);
    expect(reportLines({ ...r, notJudged: 0 }, { belowMean: null, shorterThan: 30, moreN: null })).toEqual(['7 reads of 100 would be removed.']);
  });
});
