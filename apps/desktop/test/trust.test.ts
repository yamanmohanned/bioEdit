/** The check that a request comes from the application's own page must hold for any folder the program is placed in. */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { isApplicationPage, canonicalFilePath } from '../src/trust';

const arabic = String.fromCodePoint(0x0639, 0x0631, 0x0628, 0x064a); // four Arabic letters
const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

function page(folder: string): string {
  const root = mkdtempSync(join(tmpdir(), 'trust-'));
  made.push(root);
  const dir = join(root, folder, 'renderer');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'index.html');
  writeFileSync(file, '<html></html>');
  return file;
}

describe('isApplicationPage', () => {
  it('accepts the exact address and the address with a fragment', () => {
    const idx = pathToFileURL(page('app')).href;
    expect(isApplicationPage(idx, idx)).toBe(true);
    expect(isApplicationPage(`${idx}#/x`, idx)).toBe(true);
  });

  it('accepts a folder with Arabic letters and spaces however the address is written', () => {
    const file = page(`Sequence Studio ${arabic}`);
    const idx = pathToFileURL(file).href;
    expect(idx).toContain('%D8');
    const lower = idx.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
    const raw = decodeURI(idx);
    expect(isApplicationPage(lower, idx)).toBe(true);
    expect(isApplicationPage(raw, idx)).toBe(true);
    expect(isApplicationPage(`${lower}#a`, idx)).toBe(true);
  });

  it('treats composed and decomposed letters as the same folder', () => {
    const file = page('caf\u00e9');
    const idx = pathToFileURL(file).href;
    const decomposed = idx.replace('caf%C3%A9', 'cafe%CC%81');
    expect(decomposed).not.toBe(idx);
    expect(isApplicationPage(decomposed, idx, false)).toBe(true);
  });

  it('compares Windows paths without letter case and with either slash', () => {
    expect(isApplicationPage('file:///C:/Users/Me/App/renderer/index.html', 'file:///c:/users/me/app/renderer/index.html', true)).toBe(true);
    expect(canonicalFilePath('file:///C:/A/b.html', true)).toBe('c:\\a\\b.html');
  });

  it('refuses anything else', () => {
    const idx = pathToFileURL(page('app')).href;
    const other = pathToFileURL(page('app2')).href;
    for (const u of ['', 'https://example.com/', 'http://localhost/index.html', other, `${idx}?x=1`, `${idx}.evil`, 'about:blank', 'not a url', `${idx}/../other`]) {
      expect(isApplicationPage(u, idx), u).toBe(false);
    }
    expect(isApplicationPage(idx.toUpperCase(), idx, false)).toBe(false);
  });
});
