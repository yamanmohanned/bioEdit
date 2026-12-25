import { buildRowIndex, columnRangeToSequenceRange } from './coords.js';
import type { RevisionNode } from './history.js';
import { ledgerOf, mapBoundaryAlong, type MappedEvent, type MarkStatus } from './marks.js';
import { ungap, type CaseState, type Range } from './state.js';

/**
 * What changed between a base revision and a later one on the same path, read from the operations that were committed.
 * A text comparison cannot say which of several equal symbols was removed; the operation log can.
 */
export type ProvenanceType = 'substitution' | 'insertion' | 'deletion' | 'gap-removal' | 'gap-insertion' | 'gap-shift';

export interface ProvenanceEdit {
  readonly type: ProvenanceType;
  readonly eventId: string;
  readonly revisionId: string;
  /** Sequence positions (symbols only) in the base and in the later revision. */
  readonly source: Range;
  readonly working: Range;
  /** Symbols only: gaps are described by `gaps`. */
  readonly before: string;
  readonly after: string;
  readonly sourceColumns: Range;
  readonly workingColumns: Range;
  /** Hyphens removed (gap-removal), added (gap-insertion) or moved (gap-shift) by this one run. */
  readonly gaps: number;
  readonly status: MarkStatus;
}

export interface ProvenanceComparison {
  readonly recordId: string;
  readonly headerChanged: boolean;
  /** True when any gap run was added, removed or moved. Per-run detail is in `edits`. */
  readonly gapsChanged: boolean;
  readonly edits: readonly ProvenanceEdit[];
}

function classify(e: MappedEvent['event']): ProvenanceType | null {
  const beforeSyms = e.removedSymbols;
  const afterSyms = e.insertedSymbols;
  if (beforeSyms > 0 && afterSyms > 0) {
    return ungap(e.removedText) === ungap(e.insertedText) ? 'gap-shift' : 'substitution';
  }
  if (beforeSyms > 0) return 'deletion';
  if (afterSyms > 0) return 'insertion';
  if (e.removedGaps > e.insertedGaps) return 'gap-removal';
  if (e.insertedGaps > e.removedGaps) return 'gap-insertion';
  return null;
}

/**
 * `chain` runs from the base revision (first) to the later one (last). `base` and `head` are their contents.
 * Changes whose new text was removed again leave nothing to show and are left out.
 */
export function compareByLedger(chain: readonly RevisionNode[], base: CaseState, head: CaseState): ProvenanceComparison[] {
  const ledger = ledgerOf(chain);
  const byRecord = new Map<string, { m: MappedEvent; k: number }[]>();
  const nodeIndex = new Map(chain.map((n, i) => [n.id, i] as const));
  for (const m of ledger) {
    const k = nodeIndex.get(m.event.revisionId) ?? 0;
    (byRecord.get(m.event.recordId) ?? byRecord.set(m.event.recordId, []).get(m.event.recordId)!).push({ m, k });
  }
  const baseById = new Map(base.records.map((r) => [r.id, r] as const));
  const out: ProvenanceComparison[] = [];
  for (const w of head.records) {
    const s = baseById.get(w.id);
    if (!s) continue;
    const events = byRecord.get(w.id) ?? [];
    const si = buildRowIndex(s.row);
    const wi = buildRowIndex(w.row);
    const edits: ProvenanceEdit[] = [];
    for (const { m, k } of events) {
      const ev = m.event;
      const type = classify(ev);
      if (!type) continue;
      if (ev.kind !== 'delete' && m.end === m.start && ev.insertedText.length > 0) continue; // the new text is gone again
      const back = chain.slice(1, k).reverse().map((node) => ({ node, dir: 'back' as const }));
      const a = mapBoundaryAlong(back, w.id, ev.removed.start);
      const b = ev.removed.end === ev.removed.start ? a : mapBoundaryAlong(back, w.id, ev.removed.end);
      const sourceColumns: Range = { start: Math.min(a.boundary, s.row.length), end: Math.min(Math.max(a.boundary, b.boundary), s.row.length) };
      const workingColumns: Range = { start: Math.min(m.start, w.row.length), end: Math.min(m.end, w.row.length) };
      const source = columnRangeToSequenceRange(si, sourceColumns);
      const working = columnRangeToSequenceRange(wi, workingColumns);
      edits.push({
        type, eventId: ev.eventId, revisionId: ev.revisionId, source, working, before: ungap(ev.removedText), after: ungap(ev.insertedText),
        sourceColumns, workingColumns, gaps: type === 'gap-removal' ? ev.removedGaps - ev.insertedGaps : type === 'gap-insertion' ? ev.insertedGaps - ev.removedGaps : ev.removedGaps,
        status: m.status,
      });
    }
    edits.sort((x, y) => x.workingColumns.start - y.workingColumns.start || x.sourceColumns.start - y.sourceColumns.start);
    out.push({
      recordId: w.id,
      headerChanged: s.header !== w.header,
      gapsChanged: edits.some((e) => e.type === 'gap-removal' || e.type === 'gap-insertion' || e.type === 'gap-shift'),
      edits,
    });
  }
  return out;
}

