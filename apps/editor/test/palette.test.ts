/**
 * The colour-blind-safe symbol palette is checked against numbers, not by eye: every base keeps at least the WCAG text contrast
 * (4.5) on the paper of its theme, and the four bases stay far apart (CIE76 distance in Lab) as seen with protan, deutan and
 * tritan vision (Machado et al. 2009 matrices, full severity). The standard palette is measured in the same way so the
 * improvement is shown, not claimed.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '..', 'src', 'styles.css'), 'utf8');

function vars(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`no rule ${selector}`);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[\w-]+):\s*(#[0-9A-Fa-f]{6})/g)) out[m[1]!] = m[2]!;
  return out;
}
const light = { ...vars(':root {') };
const dark = { ...light, ...vars(":root[data-theme='dark'] {") };
const lightCb = { ...light, ...vars(":root[data-palette='color-blind'] {") };
const darkCb = { ...dark, ...vars(":root[data-theme='dark'][data-palette='color-blind'] {") };

const rgb = (h: string): number[] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = (h: string) => { const [r, g, b] = rgb(h).map(lin) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number]; return (x + 0.05) / (y + 0.05); };

const MATRICES: Record<string, number[][]> = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
function lab(v: number[]): number[] {
  const [r, g, b] = v as [number, number, number];
  const X = 0.4124 * r + 0.3576 * g + 0.1805 * b, Y = 0.2126 * r + 0.7152 * g + 0.0722 * b, Z = 0.0193 * r + 0.1192 * g + 0.9505 * b;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(X / 0.95047), fy = f(Y), fz = f(Z / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
function seen(h: string, m: number[][] | null): number[] {
  const v = rgb(h).map(lin);
  return lab(m ? m.map((row) => row[0]! * v[0]! + row[1]! * v[1]! + row[2]! * v[2]!) : v);
}
function minDistance(cols: Record<string, string>, m: number[][] | null): number {
  const keys = ['--sym-a', '--sym-c', '--sym-g', '--sym-t'];
  let best = Infinity;
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
    const a = seen(cols[keys[i]!]!, m), b = seen(cols[keys[j]!]!, m);
    best = Math.min(best, Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!));
  }
  return best;
}

describe('colour-blind safe symbol palette', () => {
  for (const [name, set, paper] of [['light', lightCb, light['--paper']!], ['dark', darkCb, dark['--paper']!]] as const) {
    it(`${name}: every base reads as text on the paper and the four stay apart for protan, deutan and tritan vision`, () => {
      for (const k of ['--sym-a', '--sym-c', '--sym-g', '--sym-t']) expect(contrast(set[k]!, paper), k).toBeGreaterThanOrEqual(4.5);
      for (const [kind, m] of Object.entries(MATRICES)) expect(minDistance(set, m), kind).toBeGreaterThanOrEqual(30);
    });
  }
  it('measures the standard palette the same way, and the safe one is clearly better where it matters', () => {
    for (const [std, cb] of [[light, lightCb], [dark, darkCb]] as const) {
      for (const kind of ['protan', 'deutan'] as const) expect(minDistance(cb, MATRICES[kind]!), kind).toBeGreaterThan(minDistance(std, MATRICES[kind]!) * 2);
    }
    // the numbers behind the statement above, for the record
    expect(minDistance(light, MATRICES.protan!)).toBeLessThan(10);
  });
});
