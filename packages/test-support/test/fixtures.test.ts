import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { syntheticAlignment, syntheticNames } from '../src/synthetic';

const root = join(__dirname, '..', '..', '..');

describe('bundled example data', () => {
  it('fixtures/synthetic-24x600.fasta is exactly what the generator writes (seed 7), so it can be regenerated and reviewed', () => {
    const generated = syntheticAlignment({ rows: 24, cols: 600, seed: 7 }).fasta;
    expect(readFileSync(join(root, 'fixtures', 'synthetic-24x600.fasta'), 'utf8')).toBe(generated);
  });

  it('every example name is plain English text: ASCII only', () => {
    for (const plain of [false, true]) {
      for (const name of syntheticNames(40, 7, plain)) expect(/^[\x20-\x7e]+$/.test(name), name).toBe(true);
    }
  });
});
