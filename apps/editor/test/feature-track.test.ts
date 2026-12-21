import { describe, expect, it } from 'vitest';
import type { FeatureEntry, FeatureList, FeaturePart, FeatureStatus } from '@seqstudio/contracts';
import { FEATURE_STATUS_WORDS, MAX_TRACK_LANES, buildTrack, coveringAt, describeItem, featureLabel, itemAt } from '../src/feature-track';

const part = (c0: number | null, c1: number | null, strand: 1 | -1 = 1, remote: string | null = null): FeaturePart => ({
  start: c0, end: c1 === null ? null : c1 + 1, originalStart: 1, originalEnd: 2, strand, startPartial: false, endPartial: false, betweenBases: false, remote, columnStart: c0, columnEnd: c1,
});
let n = 0;
const feat = (key: string, parts: FeaturePart[], status: FeatureStatus = 'unchanged', gene?: string): FeatureEntry => ({
  index: ++n, ref: `own:r1:${n}`, origin: 'file', key, location: parts.map((p) => `${p.originalStart}..${p.originalEnd}`).join(','), line: 1, operator: parts.length > 1 ? 'join' : null, parts, status, reason: null,
  qualifiers: gene ? [{ name: 'gene', value: gene }] : [], qualifiersTruncated: false,
});
const list = (...records: { recordId: string; annotationId?: string | null; sourceName?: string | null; features: FeatureEntry[] }[]): FeatureList => ({
  attachments: [], available: true, reason: null, revision: 'rev', sourceFileName: 'x.gb', truncated: false, counts: { unchanged: 0, moved: 0, edited: 0, unplaced: 0, unreadable: 0 },
  records: records.map((r) => ({ annotationId: r.annotationId ?? null, sourceName: r.sourceName ?? null, recordId: r.recordId, header: r.recordId, locus: r.recordId, topology: 'linear', features: r.features, deleted: [] })),
});

describe('feature track layout', () => {
  it('has nothing to draw without a list, a record or annotation', () => {
    expect(buildTrack(null, 'r1').items).toEqual([]);
    expect(buildTrack(list({ recordId: 'r1', features: [feat('gene', [part(1, 5)])] }), null).items).toEqual([]);
    expect(buildTrack({ ...list(), available: false, reason: 'none' }, 'r1').total).toBe(0);
  });
  it('turns the first and last column of a part into a half-open span, whichever way round they are given', () => {
    const t = buildTrack(list({ recordId: 'r1', features: [feat('gene', [part(4, 19)]), feat('CDS', [part(30, 25, -1)])] }), 'r1');
    expect(t.items.map((i) => [i.key, i.c0, i.c1, i.strand])).toEqual([['gene', 4, 20, 1], ['CDS', 25, 31, -1]]);
  });
  it('keeps only the record asked for, and takes the features of every annotation source for it', () => {
    const l = list(
      { recordId: 'r1', features: [feat('gene', [part(0, 9)], 'unchanged', 'a')] },
      { recordId: 'r2', features: [feat('gene', [part(0, 9)])] },
      { recordId: 'r1', annotationId: 'ann1', sourceName: 'extra.gff3', features: [feat('exon', [part(2, 5)])] },
    );
    const t = buildTrack(l, 'r1');
    expect(t.items.map((i) => [i.key, i.source])).toEqual([['gene', null], ['exon', 'extra.gff3']]);
    expect(t.items[0]?.label).toBe('a');
    expect(t.items.map((i) => i.lane)).toEqual([0, 1]); // overlapping features go to different rows
  });
  it('hides "source" unless asked, and counts what has no place instead of drawing it', () => {
    const l = list({ recordId: 'r1', features: [feat('source', [part(0, 39)]), feat('gene', [part(1, 5)]), feat('CDS', [part(null, null)], 'unplaced'), feat('misc', [part(1, 2)], 'unreadable'), feat('tRNA', [part(3, 4, 1, 'OTHER.1')])] });
    const t = buildTrack(l, 'r1');
    expect(t.items.map((i) => i.key)).toEqual(['gene']);
    expect(t.notPlaced).toBe(3);
    expect(t.total).toBe(4);
    expect(buildTrack(l, 'r1', { hideSource: false }).items.map((i) => i.key)).toEqual(['source', 'gene']);
  });
  it('draws the parts of a join in column order and spans them as one feature', () => {
    const t = buildTrack(list({ recordId: 'r1', features: [feat('CDS', [part(14, 19), part(0, 3)])] }), 'r1');
    expect(t.items[0]).toMatchObject({ c0: 0, c1: 20, parts: [{ c0: 0, c1: 4 }, { c0: 14, c1: 20 }], operator: 'join' });
    expect(itemAt(t, 2, 0)?.part).toBe(0);
    expect(itemAt(t, 10, 0)?.part).toBe(-1); // between the parts
    expect(itemAt(t, 14, 0)?.part).toBe(1);
    expect(itemAt(t, 20, 0)).toBeNull();
    expect(itemAt(t, 2, 1)).toBeNull();
  });
  it('mixed strands in one feature have no single direction', () => {
    expect(buildTrack(list({ recordId: 'r1', features: [feat('x', [part(0, 2, 1), part(5, 7, -1)])] }), 'r1').items[0]?.strand).toBe(0);
  });
  it('puts features that do not overlap in one row, and counts those that do not fit', () => {
    const adjacent = buildTrack(list({ recordId: 'r1', features: [feat('exon', [part(0, 9)]), feat('exon', [part(10, 19)]), feat('exon', [part(20, 29)])] }), 'r1');
    expect(adjacent.lanes).toBe(1);
    const stacked = list({ recordId: 'r1', features: Array.from({ length: 9 }, (_, i) => feat('f', [part(i, 40)])) });
    const t = buildTrack(stacked, 'r1');
    expect(t.lanes).toBe(MAX_TRACK_LANES);
    expect(t.hidden).toBe(3);
    expect(t.items.filter((i) => i.lane < 0)).toHaveLength(3);
    expect(coveringAt(t, 20)).toHaveLength(9); // all nine cover column 20, drawn or not
  });
  it('never draws two features on top of each other, on 300 random sets', () => {
    let seed = 12345;
    const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    for (let t = 0; t < 300; t++) {
      const features = Array.from({ length: 1 + Math.floor(rand() * 40) }, () => {
        const a = Math.floor(rand() * 200), len = 1 + Math.floor(rand() * 60);
        return feat('f', [part(a, a + len - 1)]);
      });
      const layout = buildTrack(list({ recordId: 'r1', features }), 'r1');
      const byLane = new Map<number, { c0: number; c1: number }[]>();
      for (const it of layout.items) if (it.lane >= 0) byLane.set(it.lane, [...(byLane.get(it.lane) ?? []), it]);
      for (const spans of byLane.values()) {
        spans.sort((x, y) => x.c0 - y.c0);
        for (let i = 1; i < spans.length; i++) expect((spans[i] as { c0: number }).c0).toBeGreaterThanOrEqual((spans[i - 1] as { c1: number }).c1);
      }
      // a feature is hidden only when every row is taken at its start
      for (const it of layout.items.filter((x) => x.lane < 0)) {
        for (let lane = 0; lane < MAX_TRACK_LANES; lane++) expect(layout.items.some((o) => o.lane === lane && o.c0 < it.c1 && o.c1 > it.c0 && o !== it)).toBe(true);
      }
      expect(layout.items.filter((x) => x.lane < 0)).toHaveLength(layout.hidden);
    }
  });
  it('words a feature for a tooltip or a screen reader', () => {
    const it = buildTrack(list({ recordId: 'r1', annotationId: 'a', sourceName: 'g.gff3', features: [feat('CDS', [part(4, 13, -1)], 'moved', 'aaa')] }), 'r1').items[0];
    expect(describeItem(it as never)).toBe('CDS aaa: columns 5 to 14, reverse strand, moved, intact, from g.gff3');
    expect(featureLabel({ qualifiers: [{ name: 'product', value: 'p' }, { name: 'locus_tag', value: 'L1' }] })).toBe('L1');
    expect(Object.keys(FEATURE_STATUS_WORDS)).toHaveLength(5);
  });
});
