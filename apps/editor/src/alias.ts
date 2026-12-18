/**
 * English display aliases for identifiers written in other scripts.
 *
 * The interface is English only. A record name or a file name that contains text in another writing system is shown with a
 * stable alias instead, such as "sample-08 [text 3fa9c1]". The alias is computed from the text alone, so it is the same in
 * every tab, in every session and in every build, and two different texts do not share one. The underlying name is never
 * changed: it is what the file contains, what is saved and what an export writes back.
 *
 * Latin letters with accents ("Café Müller") are English-script text and are shown as they are.
 */

const SCRIPT_OK = /[\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;
const NON_ASCII_DIGIT = /\p{Nd}/u;
/** Characters that may sit between two foreign characters without ending the run. */
const JOINER = /[\s\-_.0-9\p{M}\p{Nd}]/u;

/** True for a character that is not English-script text. Arabic-Indic and other non-ASCII digits count as foreign. */
export function isForeign(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  if (code < 0x80) return false;
  if (NON_ASCII_DIGIT.test(ch) && !/\p{M}/u.test(ch)) return true;
  return !SCRIPT_OK.test(ch);
}

function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Six lower-case hex digits that depend only on the text of the run. */
export function runTag(run: string): string {
  return (fnv1a(run) & 0xffffff).toString(16).padStart(6, '0');
}

export interface Alias {
  /** What the interface shows. Equal to the original when nothing needed an alias. */
  text: string;
  aliased: boolean;
}

/** Split a name into pieces: text that stays, and runs in other scripts that are replaced by a tag. */
export function aliasOf(original: string): Alias {
  if (original === '') return { text: '(no name)', aliased: false };
  const chars = Array.from(original);
  let out = '';
  let aliased = false;
  let i = 0;
  while (i < chars.length) {
    const c = chars[i] as string;
    if (!isForeign(c)) {
      out += c;
      i++;
      continue;
    }
    // a run: foreign characters, and joiners (spaces, hyphens, digits, marks) that are followed by more foreign characters
    let end = i + 1;
    for (;;) {
      const n = chars[end];
      if (n === undefined) break;
      if (isForeign(n)) { end++; continue; }
      if (JOINER.test(n)) {
        let k = end;
        while (k < chars.length && !isForeign(chars[k] as string) && JOINER.test(chars[k] as string)) k++;
        if (k < chars.length && isForeign(chars[k] as string)) { end = k + 1; continue; }
      }
      break;
    }
    // combining marks that belong to the last foreign character go with it
    while (end < chars.length && /\p{M}/u.test(chars[end] as string)) end++;
    out += `[text ${runTag(chars.slice(i, end).join(''))}]`;
    aliased = true;
    i = end;
  }
  return { text: out, aliased };
}

/** The text the interface shows for a name. */
export function displayName(original: string): string {
  return aliasOf(original).text;
}

/** True when the interface shows an alias instead of the stored name. */
export function needsAlias(original: string): boolean {
  return aliasOf(original).aliased;
}

/** For accessible names and tooltips: the alias, with the plain statement that it is one. */
export function describedName(original: string): string {
  const a = aliasOf(original);
  return a.aliased ? `${a.text} (English alias for a name in another script)` : a.text;
}

/**
 * Labels for a list of cases that must be told apart. Two cases with the same displayed name get " (2)", " (3)" in list order,
 * so identical file names and different names that share an alias stay distinguishable.
 */
export function distinctLabels(items: { id: string; name: string }[]): Map<string, string> {
  const seen = new Map<string, number>();
  const out = new Map<string, string>();
  for (const it of items) {
    const base = displayName(it.name);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    out.set(it.id, n === 1 ? base : `${base} (${n})`);
  }
  // The first one of a repeated name keeps its plain label; only later ones are numbered.
  return out;
}
