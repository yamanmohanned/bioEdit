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

describe('quickDecision for gap-only changes', () => {
  const slide = { ...clean, kind: 'slide', warnings: ['Gap-only change: every sequence stays exactly as it was.'] };
  const gap = { ...clean, kind: 'insertGaps', operation: { strategy: 'consume-gaps' }, warnings: ['Uses existing gap space to the right; no symbol is discarded.'] };
  it('writes a slide through gap space and a gap that uses gap space at once', () => {
    expect(quickDecision(slide)).toEqual({ apply: true });
    expect(quickDecision(gap)).toEqual({ apply: true });
  });
  it('asks first when a gap would add columns, when the width changes, or when any other note is present', () => {
    expect(quickDecision({ ...gap, operation: { strategy: 'add-columns' }, warnings: ['Adds 1 gap column to every row.'], widthDelta: 1 })).toMatchObject({ apply: false });
    expect(quickDecision({ ...gap, operation: { strategy: 'add-columns' }, warnings: [] })).toMatchObject({ apply: false });
    expect(quickDecision({ ...slide, warnings: [...slide.warnings, 'Part of this range is marked as caution.'] })).toMatchObject({ apply: false, reason: 'Part of this range is marked as caution.' });
    expect(quickDecision({ ...slide, widthDelta: 1 })).toMatchObject({ apply: false });
    expect(quickDecision({ ...slide, effects: [{}, {}] })).toMatchObject({ apply: false });
  });
  it('does not let the gap-only notes excuse a change that is not gap-only', () => {
    expect(quickDecision({ ...clean, warnings: slide.warnings })).toMatchObject({ apply: false });
    expect(quickDecision({ ...clean, kind: 'deleteSymbols', warnings: [] })).toMatchObject({ apply: false });
  });
});
