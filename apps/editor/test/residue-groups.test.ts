import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { GroupSchemeView } from '@seqstudio/contracts';
import { GROUP_COLOURS, GROUP_TINT_ALPHA, buildGroupPaint, contrastRatio, groupOfLetter, resolveGroups, shareText, tintedPaper, toggledGroups } from '../src/residue-groups';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PURINES: GroupSchemeView = {
  id: 'purine-pyrimidine', label: 'Purine or pyrimidine', note: '',
  groups: [{ id: 'purine', label: 'Purine', members: 'AG', symbols: 'AGR' }, { id: 'pyrimidine', label: 'Pyrimidine', members: 'CT', symbols: 'CTY' }],
};
const CHARGE: GroupSchemeView = {
  id: 'charge', label: 'Charge near pH 7', note: '',
  groups: [
    { id: 'positive', label: 'Positive', members: 'KR', symbols: 'KR' }, { id: 'negative', label: 'Negative', members: 'DE', symbols: 'DE' },
    { id: 'histidine', label: 'Histidine', members: 'H', symbols: 'H' }, { id: 'uncharged', label: 'Uncharged', members: 'ACFGILMNPQSTVWY', symbols: 'ACFGILMNPQSTVWYJ' },
  ],
};

describe('tint table', () => {
  it('tints exactly the symbols of the highlighted groups, both cases, and nothing else', () => {
    const paint = buildGroupPaint(PURINES, ['purine']);
    for (const ch of 'AGRagr') expect(paint.index[ch.charCodeAt(0)], ch).toBe(0);
    for (const ch of 'CTYctyNn-U*') expect(paint.index[ch.charCodeAt(0)], ch).toBe(-1);
    expect(buildGroupPaint(PURINES, []).index.every((v) => v === -1)).toBe(true);
  });

  it('a group keeps its colour whichever other groups are highlighted', () => {
    const both = buildGroupPaint(PURINES, ['purine', 'pyrimidine']);
    const only = buildGroupPaint(PURINES, ['pyrimidine']);
    for (const ch of 'CTY') { expect(both.index[ch.charCodeAt(0)]).toBe(1); expect(only.index[ch.charCodeAt(0)]).toBe(1); }
  });

  it('agrees with a plain lookup on 300 seeded random choices and sequences', () => {
    const r = rng(20261220);
    const schemes = [PURINES, CHARGE];
    let tinted = 0;
    for (let n = 0; n < 300; n++) {
      const scheme = schemes[Math.floor(r() * schemes.length)] as GroupSchemeView;
      const on = scheme.groups.filter(() => r() < 0.5).map((g) => g.id);
      const paint = buildGroupPaint(scheme, on);
      const text = Array.from({ length: 40 }, () => 'ACDEFGHIKLMNPQRSTVWYacgtrn-*XJ'[Math.floor(r() * 30)]).join('');
      for (const ch of text) {
        const g = scheme.groups.findIndex((x) => x.symbols.includes(ch.toUpperCase()));
        const want = g >= 0 && on.includes((scheme.groups[g] as { id: string }).id) ? g : -1;
        expect(paint.index[ch.charCodeAt(0)], `${scheme.id} ${on.join()} ${ch}`).toBe(want);
        if (want >= 0) tinted++;
      }
    }
    expect(tinted).toBeGreaterThan(500);
  });
});

describe('the highlighted choice', () => {
  it('reads back only groups the scheme has, once each, in the scheme\'s order; never chosen means all', () => {
    expect(resolveGroups(PURINES, null)).toEqual(['purine', 'pyrimidine']);
    expect(resolveGroups(PURINES, ['pyrimidine', 'ghost', 'pyrimidine'])).toEqual(['pyrimidine']);
    expect(resolveGroups(PURINES, [])).toEqual([]);
  });

  it('switches one group on or off and ignores a group that does not exist', () => {
    expect(toggledGroups(PURINES, ['purine', 'pyrimidine'], 'purine')).toEqual(['pyrimidine']);
    expect(toggledGroups(PURINES, ['pyrimidine'], 'purine')).toEqual(['purine', 'pyrimidine']);
    expect(toggledGroups(PURINES, ['purine'], 'ghost')).toEqual(['purine']);
  });

  it('names the group of a letter, whichever groups are highlighted', () => {
    expect(groupOfLetter(PURINES, 'g')).toEqual({ id: 'purine', label: 'Purine', number: 0 });
    expect(groupOfLetter(PURINES, 'Y')).toEqual({ id: 'pyrimidine', label: 'Pyrimidine', number: 1 });
    expect(groupOfLetter(PURINES, 'N')).toBeNull();
    expect(groupOfLetter(PURINES, null)).toBeNull();
    expect(groupOfLetter(PURINES, 'AG')).toBeNull();
  });

  it('writes shares in words a reader can check', () => {
    expect(shareText(0, 0)).toBe('none');
    expect(shareText(0, 10)).toBe('0 of 10 (0%)');
    expect(shareText(1, 3)).toBe('1 of 3 (33%)');
    expect(shareText(1, 1000)).toBe('1 of 1,000 (0.1%)');
    expect(shareText(1, 3000)).toBe('1 of 3,000 (<0.1%)');
    expect(shareText(3, 1_000_000)).toBe('3 of 1,000,000 (<0.1%)');
    expect(shareText(5, 8)).toBe('5 of 8 (63%)');
    expect(shareText(12, 400)).toBe('12 of 400 (3.0%)');
  });
});

describe('contrast of letters on a tint', () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/styles.css'), 'utf8');
  const block = (start: RegExp): string => {
    const at = css.search(start);
    expect(at, String(start)).toBeGreaterThanOrEqual(0);
    return css.slice(at, css.indexOf('}', at));
  };
  const colour = (b: string, name: string): [number, number, number] => {
    const m = new RegExp(`${name}:\\s*#([0-9A-Fa-f]{6})`).exec(b);
    expect(m, name).not.toBeNull();
    const h = (m as RegExpExecArray)[1] as string;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  };
  const light = block(/^:root \{/m);
  const dark = block(/^:root\[data-theme='dark'\] \{/m);

  it('has one tint per colour slot, the Okabe-Ito set that stays apart for common colour-vision differences', () => {
    const okabeIto = ['E69F00', '56B4E9', '009E73', 'F0E442', '0072B2', 'D55E00', 'CC79A7', '999999'];
    for (let i = 1; i <= GROUP_COLOURS; i++) {
      const m = new RegExp(`--grp-${i}:\\s*#([0-9A-Fa-f]{6})`).exec(light);
      expect(m?.[1]?.toUpperCase(), `--grp-${i}`).toBe(okabeIto[i - 1]);
    }
  });

  it.each([['light', light], ['dark', dark]] as const)('keeps the ink colour at WCAG AA (4.5:1) on every tint, in the %s theme', (_name, b) => {
    const paper = colour(b, '--paper');
    const ink = colour(b, '--ink');
    const rest = (light.match(/--grp-\d:\s*#([0-9A-Fa-f]{6})/g) ?? []).map((x) => (x.match(/#([0-9A-Fa-f]{6})/) as RegExpMatchArray)[1] as string);
    expect(rest).toHaveLength(GROUP_COLOURS);
    let worst = Infinity;
    for (const hex of rest) {
      const tint: [number, number, number] = [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
      worst = Math.min(worst, contrastRatio(ink, tintedPaper(tint, paper)));
    }
    expect(GROUP_TINT_ALPHA).toBeGreaterThan(0.2);
    expect(worst).toBeGreaterThanOrEqual(4.5);
  });
});
