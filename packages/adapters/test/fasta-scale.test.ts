import { describe, expect, it } from 'vitest';
import { parseFasta } from '../src/fasta.js';

/** A generated alignment of long lines: `rows` records of `cols` symbols, one line each. */
function fasta(rows: number, cols: number, eol: string): Buffer {
  const parts: string[] = [];
  const unit = 'ACGTTGCA-ACGGTAC';
  const line = unit.repeat(Math.ceil(cols / unit.length)).slice(0, cols);
  for (let r = 0; r < rows; r++) parts.push(`>row-${r}${eol}${line}${eol}`);
  return Buffer.from(parts.join(''));
}

describe('parsing time grows with the size of the file, not with lines × size', () => {
  // Before the fix, 600 long lines in a 6 MB file took about 9 s; now it takes well under a second.
  for (const eol of ['\n', '\r\n']) {
    it(`6 MB, 1,200 lines, ${eol === '\n' ? 'LF' : 'CRLF'}: parsed in under 2 seconds, nothing cut`, () => {
      const buf = fasta(600, 10_000, eol);
      const t = performance.now();
      const r = parseFasta(buf);
      const ms = performance.now() - t;
      expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
      expect(r.records).toHaveLength(600);
      expect(r.records[599]!.seq).toHaveLength(10_000);
      expect(r.lineEnding).toBe(eol === '\n' ? 'LF' : 'CRLF');
      expect(ms).toBeLessThan(2000);
    });
  }

  it('a lone carriage return later in a long file is still found and located', () => {
    const body = fasta(300, 10_000, '\n').toString('latin1');
    const at = body.indexOf('row-250');
    const broken = Buffer.from(body.slice(0, at) + body.slice(at).replace('\n', '\r'), 'latin1');
    const r = parseFasta(broken);
    expect(r.issues.map((i) => i.code)).toContain('BARE_CR');
  });
});
