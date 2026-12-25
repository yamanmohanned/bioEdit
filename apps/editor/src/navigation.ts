/** Pure navigation helpers, kept apart from the store so they can be tested without a window. */

/** The next (dir 1) or previous (dir -1) column in a set, after or before `from`, wrapping round. Null when the set is empty. */
export function stepColumn(columns: Iterable<number>, from: number, dir: 1 | -1): { col: number; wrapped: boolean; index: number; total: number } | null {
  const sorted = [...new Set(columns)].sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  if (dir === 1) {
    const i = sorted.findIndex((c) => c > from);
    return i >= 0 ? { col: sorted[i] as number, wrapped: false, index: i + 1, total: sorted.length } : { col: sorted[0] as number, wrapped: true, index: 1, total: sorted.length };
  }
  for (let i = sorted.length - 1; i >= 0; i--) if ((sorted[i] as number) < from) return { col: sorted[i] as number, wrapped: false, index: i + 1, total: sorted.length };
  const last = sorted.length - 1;
  return { col: sorted[last] as number, wrapped: true, index: sorted.length, total: sorted.length };
}
