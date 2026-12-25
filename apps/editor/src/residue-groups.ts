import type { GroupSchemeView } from '@seqstudio/contracts';

/**
 * Residue groups in the editor: which cells are tinted, and with what. The rules for which symbol belongs to which group live
 * in the application (the same code that counts and walks the groups); the editor only draws from the symbol lists it was sent.
 */

/** The tints cycle after this many groups. No scheme has more than seven. */
export const GROUP_COLOURS = 8;

/** The share of a cell's own colour that a tint adds to the paper. Chosen so that text keeps its contrast (see the contrast test). */
export const GROUP_TINT_ALPHA = 0.32;

export interface GroupPaint {
  /** For a character code below 128, the number of its group in the scheme (the colour is chosen by it), or -1 for no tint. */
  readonly index: Int8Array;
}

/**
 * The tint table for the highlighted groups of a scheme. A group keeps its colour whichever other groups are highlighted, so
 * switching one on or off never recolours the rest. Both cases of a letter are tinted.
 */
export function buildGroupPaint(scheme: GroupSchemeView, on: readonly string[]): GroupPaint {
  const index = new Int8Array(128).fill(-1);
  scheme.groups.forEach((g, i) => {
    if (!on.includes(g.id)) return;
    for (const ch of g.symbols) {
      index[ch.charCodeAt(0)] = i % GROUP_COLOURS;
      index[ch.toLowerCase().charCodeAt(0)] = i % GROUP_COLOURS;
    }
  });
  return { index };
}

/** The group a symbol is in, for any group of the scheme (not only the highlighted ones), or null. */
export function groupOfLetter(scheme: GroupSchemeView, symbol: string | null): { id: string; label: string; number: number } | null {
  if (!symbol || symbol.length !== 1) return null;
  const u = symbol.toUpperCase();
  const i = scheme.groups.findIndex((g) => g.symbols.includes(u));
  const g = scheme.groups[i];
  return g ? { id: g.id, label: g.label, number: i } : null;
}

/**
 * The groups to highlight after a stored choice is read back: only ones the scheme still has, each once, in the scheme's order.
 * Null means "never chosen", which highlights every group.
 */
export function resolveGroups(scheme: GroupSchemeView, chosen: readonly string[] | null): string[] {
  if (chosen === null) return scheme.groups.map((g) => g.id);
  const set = new Set(chosen);
  return scheme.groups.map((g) => g.id).filter((id) => set.has(id));
}

/** The highlighted groups with one of them switched on or off. */
export function toggledGroups(scheme: GroupSchemeView, on: readonly string[], id: string): string[] {
  if (!scheme.groups.some((g) => g.id === id)) return resolveGroups(scheme, on);
  return resolveGroups(scheme, on.includes(id) ? on.filter((x) => x !== id) : [...on, id]);
}

/** "12 of 40 (30%)", or "none" when there is nothing to take a share of. */
export function shareText(n: number, total: number): string {
  if (total <= 0) return 'none';
  const pct = (100 * n) / total;
  const shown = n === 0 ? '0' : pct < 0.1 ? '<0.1' : pct < 10 ? pct.toFixed(1) : String(Math.round(pct));
  return `${n.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} (${shown}%)`;
}

/** WCAG relative luminance of a colour given as 0 to 255 channels. */
function luminance([r, g, b]: readonly [number, number, number]): number {
  const f = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrastRatio(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** The colour a tint gives a cell: the tint at `GROUP_TINT_ALPHA` over the paper. */
export function tintedPaper(tint: readonly [number, number, number], paper: readonly [number, number, number]): [number, number, number] {
  return [0, 1, 2].map((i) => GROUP_TINT_ALPHA * (tint[i] as number) + (1 - GROUP_TINT_ALPHA) * (paper[i] as number)) as [number, number, number];
}
