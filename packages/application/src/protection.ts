import { mapBoundaryAlong, pathBetween, type ProtectedRange } from '@seqstudio/domain';
import type { ProtectionView } from '@seqstudio/contracts';
import type { OpenCase } from './case-manager.service.js';

export interface MappedProtection {
  range: ProtectedRange;
  status: ProtectionView['status'];
  createdRevision: string;
}

/** Protected ranges carried to `revision`, by walking the operation log from the revision each was drawn on. */
export function protectionsAt(oc: OpenCase, revision: string): MappedProtection[] {
  const chainOf = (id: string) => oc.history.chain(id);
  const out: MappedProtection[] = [];
  for (const row of oc.store.protections()) {
    let a = row.start;
    let b = row.end;
    let status: ProtectionView['status'] = 'ok';
    try {
      const path = pathBetween(chainOf, row.createdRevision, revision);
      const m1 = mapBoundaryAlong(path, row.recordId, row.start);
      const m2 = mapBoundaryAlong(path, row.recordId, row.end);
      a = m1.boundary;
      b = Math.max(m1.boundary, m2.boundary);
      if (m1.status === 'unresolved' || m2.status === 'unresolved') status = 'unresolved';
      else if (b === a) status = 'collapsed';
    } catch {
      status = 'unresolved';
    }
    out.push({ range: { id: row.id, recordId: row.recordId, start: a, end: b, level: row.level }, status, createdRevision: row.createdRevision });
  }
  return out;
}

/**
 * The ranges a change is checked against. A lock that could not be placed (its text was replaced by text of another length and the
 * revision was then undone, say) is a guess; it is treated as covering the whole record rather than trusted, so it can only
 * block more, never less. A caution range keeps its mapped place (it only asks for an acknowledgment).
 */
export function guardRanges(list: readonly MappedProtection[]): ProtectedRange[] {
  return list.map((p) => (p.range.level === 'lock' && p.status === 'unresolved' ? { ...p.range, start: 0, end: Number.MAX_SAFE_INTEGER } : p.range));
}
