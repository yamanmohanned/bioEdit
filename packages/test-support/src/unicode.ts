/**
 * Text in other writing systems for the tests that prove names, paths and headers survive unchanged.
 *
 * Every string is built from code points, so no source file, fixture or document in the repository contains text in
 * another script. That keeps the language audit (`pnpm lint`) a plain "no such text anywhere" check, and keeps these
 * strings out of anything that is shipped: only tests import this module.
 */
const cp = (...codes: number[]): string => String.fromCodePoint(...codes);

/** Six different short Arabic words, so a test can build several distinct names. */
const ARABIC_WORDS: number[][] = [
  [0x639, 0x64a, 0x646, 0x629], // sample
  [0x645, 0x643, 0x627, 0x646], // place
  [0x645, 0x62c, 0x644, 0x62f], // folder
  [0x639, 0x631, 0x628, 0x64a], // Arabic
  [0x645, 0x644, 0x641], // file
  [0x62b, 0x627, 0x646, 0x64a], // second
];

export function arabicWord(i: number): string {
  return cp(...(ARABIC_WORDS[i % ARABIC_WORDS.length] as number[]));
}

/** Arabic-Indic digits for 0..9 combined, e.g. `arabicDigits(8)` is the digit string for 08. */
export function arabicDigits(n: number): string {
  return String(n).padStart(2, '0').split('').map((d) => cp(0x660 + Number(d))).join('');
}

export const CYRILLIC_WORD = cp(0x41e, 0x431, 0x440, 0x430, 0x437, 0x435, 0x446);
export const HEBREW_WORD = cp(0x5d3, 0x5d2, 0x5d9, 0x5de, 0x5d4);
export const GREEK_WORD = cp(0x3b4, 0x3b5, 0x3af, 0x3b3, 0x3bc, 0x3b1);
export const CJK_WORD = cp(0x6837, 0x672c);
/** Latin letters with accents are English-script text and need no alias. */
export const ACCENTED_LATIN = cp(0x43, 0x61, 0x66, 0xe9, 0x20, 0x4d, 0xfc, 0x6c, 0x6c, 0x65, 0x72);
