import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Decides whether a request comes from the application's own page.
 *
 * The page is a local file, so its address depends on where the program folder sits. A folder name with non-English
 * letters or spaces, a short (8.3) Windows folder name, or a different letter case must not make the window "foreign".
 * Both addresses are therefore turned back into paths, resolved to the real folder, normalised (Unicode NFC) and, on
 * Windows, compared without letter case. Any other kind of address (a web page, another file, a different path) is refused.
 */
export function canonicalFilePath(fileUrl: string, windows: boolean = process.platform === 'win32'): string | null {
  let url: URL;
  try {
    url = new URL(fileUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'file:') return null;
  let path: string;
  try {
    path = fileURLToPath(url, { windows });
  } catch {
    return null;
  }
  try {
    path = realpathSync.native(path);
  } catch {
    // The file may not exist for a hypothetical address; compare the plain path then.
  }
  path = path.normalize('NFC');
  return windows ? path.toLowerCase().replace(/\//g, '\\') : path;
}

export function isApplicationPage(senderUrl: string, indexUrl: string, windows: boolean = process.platform === 'win32'): boolean {
  if (senderUrl === indexUrl || senderUrl.startsWith(`${indexUrl}#`)) return true;
  const hashAt = senderUrl.indexOf('#');
  const bare = hashAt >= 0 ? senderUrl.slice(0, hashAt) : senderUrl;
  if (bare.includes('?')) return false;
  const a = canonicalFilePath(bare, windows);
  const b = canonicalFilePath(indexUrl, windows);
  return a !== null && b !== null && a === b;
}
