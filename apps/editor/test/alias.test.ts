import { describe, expect, it } from 'vitest';
import { ACCENTED_LATIN, CJK_WORD, CYRILLIC_WORD, GREEK_WORD, HEBREW_WORD, arabicDigits, arabicWord } from '@seqstudio/test-support';
import { aliasOf, describedName, displayName, distinctLabels, needsAlias, runTag } from '../src/alias';

describe('English display aliases', () => {
  it('leaves English text, digits, punctuation and accented Latin letters alone', () => {
    for (const t of ['sample-001 | clade D | Delta', 'Mixed Case 12 | site Delta', ACCENTED_LATIN, '  spaced  name', 'a_b.c (x) [y]']) {
      expect(aliasOf(t)).toEqual({ text: t, aliased: false });
    }
    expect(aliasOf('')).toEqual({ text: '(no name)', aliased: false });
  });

  it('replaces text in other scripts by a tag that depends only on that text', () => {
    for (const word of [arabicWord(0), CYRILLIC_WORD, HEBREW_WORD, GREEK_WORD, CJK_WORD]) {
      const a = aliasOf(`${word} | clade B`);
      expect(a.aliased).toBe(true);
      expect(a.text).toBe(`[text ${runTag(word)}] | clade B`);
      expect(a.text).not.toContain(word);
      expect(aliasOf(`${word} | clade B`)).toEqual(a); // stable
    }
  });

  it('treats a run with its spaces, hyphens and digits as one piece, and keeps English words and numbers around it', () => {
    const run = `${arabicWord(0)}-${arabicDigits(8)} ${arabicWord(1)}`;
    const a = aliasOf(`${run} | clade B`);
    expect(a.text).toBe(`[text ${runTag(run)}] | clade B`);
    const mixed = aliasOf(`Mixed ${arabicWord(0)} 12 | site Delta`);
    expect(mixed.text).toBe(`Mixed [text ${runTag(arabicWord(0))}] 12 | site Delta`);
  });

  it('keeps combining marks of a foreign letter inside its run', () => {
    const marked = `${arabicWord(0)}${String.fromCodePoint(0x64e)}`; // the last letter carries a vowel mark
    const a = aliasOf(`${marked} x`);
    expect(a.text).toBe(`[text ${runTag(marked)}] x`);
  });

  it('gives different texts different aliases', () => {
    const tags = new Set([arabicWord(0), arabicWord(1), arabicWord(2), arabicWord(3), arabicWord(4), arabicWord(5), CYRILLIC_WORD, HEBREW_WORD, GREEK_WORD, CJK_WORD].map(runTag));
    expect(tags.size).toBe(10);
  });

  it('flags the alias and describes it in words for assistive technology', () => {
    expect(needsAlias(arabicWord(0))).toBe(true);
    expect(needsAlias('plain')).toBe(false);
    expect(describedName(arabicWord(0))).toMatch(/English alias for a name in another script/);
    expect(describedName('plain')).toBe('plain');
    expect(displayName(arabicDigits(7))).toMatch(/^\[text [0-9a-f]{6}\]$/);
  });

  it('tells identical names and names that share an alias apart in a list', () => {
    const labels = distinctLabels([
      { id: 'a', name: 'sample.fasta' }, { id: 'b', name: 'sample.fasta' }, { id: 'c', name: `${arabicWord(0)}.fasta` }, { id: 'd', name: `${arabicWord(0)}.fasta` }, { id: 'e', name: 'sample.fasta' },
    ]);
    expect(labels.get('a')).toBe('sample.fasta');
    expect(labels.get('b')).toBe('sample.fasta (2)');
    expect(labels.get('e')).toBe('sample.fasta (3)');
    expect(labels.get('c')).toBe(`[text ${runTag(arabicWord(0))}].fasta`);
    expect(labels.get('d')).toBe(`[text ${runTag(arabicWord(0))}].fasta (2)`);
    expect(new Set(labels.values()).size).toBe(5);
  });
});
