import { describe, expect, it } from 'vitest';
import type { FeatureDraft } from '@seqstudio/contracts';
import { COMMON_FEATURE_KEYS, COMMON_QUALIFIERS, formMatchesDraft, formProblem, formTitle, qualifiersFromRows, rowsFromQualifiers, toggleComplement } from '../src/feature-form';

const draft = (over: Partial<FeatureDraft> = {}): FeatureDraft => ({
  recordId: 'r1', recordLength: 120, topology: 'linear', ref: 'own:r1:1', origin: 'file', key: 'gene', location: '5..20', locationNote: null, fileLocation: '5..20',
  qualifiers: [{ name: 'gene', value: 'aaa' }, { name: 'pseudo', value: null }], status: 'unchanged', sourceName: 'x.gb', restorable: false, label: 'gene 5..20', ...over,
});
let id = 0;
const next = () => ++id;

describe('the feature form', () => {
  it('turns qualifiers into rows and back without changing a value or a flag', () => {
    const rows = rowsFromQualifiers(draft().qualifiers, next);
    expect(rows.map((r) => [r.name, r.value, r.flag])).toEqual([['gene', 'aaa', false], ['pseudo', '', true]]);
    expect(new Set(rows.map((r) => r.id)).size).toBe(2);
    expect(qualifiersFromRows(rows)).toEqual(draft().qualifiers);
  });

  it('keeps an empty value (a value of nothing is not a flag) and ignores a flag box on a row that has a value written in it', () => {
    const rows = [{ id: 1, name: 'note', value: '', flag: false }, { id: 2, name: 'pseudo', value: 'ignored', flag: true }];
    expect(qualifiersFromRows(rows)).toEqual([{ name: 'note', value: '' }, { name: 'pseudo', value: null }]);
  });

  it('drops a row with nothing in it, takes a leading slash off a name, and sends a row with a value but no name on to be refused', () => {
    const rows = [
      { id: 1, name: '', value: '', flag: false },
      { id: 2, name: '  /note ', value: 'x', flag: false },
      { id: 3, name: '', value: 'orphan', flag: false },
    ];
    expect(qualifiersFromRows(rows)).toEqual([{ name: 'note', value: 'x' }, { name: '', value: 'orphan' }]);
  });

  it('puts a location on the other strand and back', () => {
    expect(toggleComplement('10..20')).toBe('complement(10..20)');
    expect(toggleComplement(' complement(10..20) ')).toBe('10..20');
    expect(toggleComplement('join(1..5,9..12)')).toBe('complement(join(1..5,9..12))');
    expect(toggleComplement('complement(join(1..5,9..12))')).toBe('join(1..5,9..12)');
    expect(toggleComplement('')).toBe('');
    // an expression that only starts and ends like a complement is wrapped, never torn apart
    expect(toggleComplement('complement(1..5),complement(9..12)')).toBe('complement(complement(1..5),complement(9..12))');
    expect(toggleComplement('complement()')).toBe('complement(complement())');
  });

  it('says what to fix first and nothing once the form can be sent', () => {
    const rows = rowsFromQualifiers([], next);
    expect(formProblem({ key: ' ', location: '1..2', rows })).toMatch(/key/);
    expect(formProblem({ key: 'gene', location: ' ', rows })).toMatch(/where the feature is/);
    expect(formProblem({ key: 'gene', location: '1..2', rows })).toBeNull();
  });

  it('knows when the form still holds exactly what the feature has, and never for a new one', () => {
    const d = draft();
    const rows = rowsFromQualifiers(d.qualifiers, next);
    expect(formMatchesDraft({ key: 'gene', location: '5..20', rows }, d)).toBe(true);
    expect(formMatchesDraft({ key: ' gene ', location: ' 5..20 ', rows }, d)).toBe(true);
    expect(formMatchesDraft({ key: 'CDS', location: '5..20', rows }, d)).toBe(false);
    expect(formMatchesDraft({ key: 'gene', location: '5..21', rows }, d)).toBe(false);
    expect(formMatchesDraft({ key: 'gene', location: '5..20', rows: rows.slice(0, 1) }, d)).toBe(false);
    expect(formMatchesDraft({ key: 'gene', location: '5..20', rows: [rows[0]!, { ...rows[1]!, flag: false, value: 'x' }] }, d)).toBe(false);
    expect(formMatchesDraft({ key: 'misc_feature', location: '', rows: [] }, draft({ ref: null, origin: 'new', key: 'misc_feature', location: null, qualifiers: [] }))).toBe(false);
  });

  it('titles the form by what it does and offers only keys and names a person can write', () => {
    expect(formTitle(null)).toBe('Add a feature');
    expect(formTitle({ ref: null, origin: 'new' })).toBe('Add a feature');
    expect(formTitle({ ref: 'own:r1:1', origin: 'file' })).toBe('Edit a feature');
    expect(formTitle({ ref: 'new:f-1', origin: 'added' })).toBe('Edit a feature added here');
    for (const k of COMMON_FEATURE_KEYS) expect(k).toMatch(/^[A-Za-z0-9_'*-]{1,15}$/);
    for (const q of COMMON_QUALIFIERS) expect(q).toMatch(/^[A-Za-z0-9_-]{1,40}$/);
    expect(new Set(COMMON_FEATURE_KEYS).size).toBe(COMMON_FEATURE_KEYS.length);
    expect(new Set(COMMON_QUALIFIERS).size).toBe(COMMON_QUALIFIERS.length);
  });
});
