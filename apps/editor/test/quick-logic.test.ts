import { describe, expect, it } from 'vitest';
import { editChip, quickDecision, symbolFor } from '../src/quick-logic';

const clean = { kind: 'overwrite', warnings: [], widthDelta: 0, effects: [{}], anchors: { unresolved: 0 } };

describe('symbolFor', () => {
  it('keeps a soft-masked run lower case and otherwise writes upper case', () => {
    expect(symbolFor('g', 'a')).toBe('g');
    expect(symbolFor('G', 'a')).toBe('g');
    expect(symbolFor('g', 'A')).toBe('G');
    expect(symbolFor('g', null)).toBe('G');
    expect(symbolFor('-', 'a')).toBe('-');
    expect(symbolFor('*', 'a')).toBe('*');
  });
});

describe('quickDecision', () => {
  it('writes a plain one-symbol substitution at once', () => {
    expect(quickDecision(clean)).toEqual({ apply: true });
  });
  it('writes a row move at once; its note about the row order is not a warning', () => {
    expect(quickDecision({ ...clean, kind: 'moveRecord', effects: [] })).toEqual({ apply: true });
    expect(quickDecision({ ...clean, kind: 'moveRecord', warnings: ['Changes row order only.'] })).toEqual({ apply: true });
  });
  it('asks first for anything that is not that', () => {
    expect(quickDecision({ ...clean, kind: 'insertSymbols' })).toMatchObject({ apply: false });
    expect(quickDecision({ ...clean, warnings: ['Sequence length changes by -1'] })).toMatchObject({ apply: false, reason: 'Sequence length changes by -1' });
    expect(quickDecision({ ...clean, widthDelta: 2 })).toMatchObject({ apply: false });
    expect(quickDecision({ ...clean, effects: [{}, {}] })).toMatchObject({ apply: false });
    expect(quickDecision({ ...clean, effects: [] })).toMatchObject({ apply: false });
    expect(quickDecision({ ...clean, anchors: { unresolved: 1 } })).toMatchObject({ apply: false, reason: 'A bookmark would lose its place.' });
    expect(quickDecision({ ...clean, anchors: { unresolved: 3 } })).toMatchObject({ apply: false, reason: '3 bookmarks would lose their place.' });
  });
});

describe('editChip', () => {
  const base = { hasDraft: false, hasPreview: false, quickBusy: 0, status: 'Saved locally', changed: false };
  it('walks Pending → Confirming → Applying → Saved, and shows Failed in words', () => {
    expect(editChip(base).chip).toBe('ready');
    expect(editChip({ ...base, hasDraft: true }).chip).toBe('pending');
    expect(editChip({ ...base, hasDraft: true, hasPreview: true }).chip).toBe('confirming');
    expect(editChip({ ...base, hasDraft: true, hasPreview: true, status: 'Saving…' }).chip).toBe('applying');
    expect(editChip({ ...base, quickBusy: 2 }).chip).toBe('applying');
    expect(editChip({ ...base, changed: true }).chip).toBe('saved');
    expect(editChip({ ...base, status: 'Save failed', hasDraft: true })).toEqual({ chip: 'failed', label: 'Failed · not saved' });
    expect(editChip({ ...base, status: 'Not saved' }).label).toBe('Failed · nothing changed');
  });
});
