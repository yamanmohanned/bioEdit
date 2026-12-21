import { describe, expect, it } from 'vitest';
import { TOUR_STEPS, advance, stepAt } from '../src/tour';
import type { TourContext } from '../src/tour';

const base: TourContext = { base: 'r0', revision: 'r0', hasSelection: false, hasDraft: false, hasPreview: false, findOpen: false };
const idx = (id: string) => TOUR_STEPS.findIndex((s) => s.id === id);

describe('guided tour logic', () => {
  it('has the steps in the order a first edit needs them, and the English text only', () => {
    expect(TOUR_STEPS.map((s) => s.id)).toEqual(['look', 'select', 'type', 'confirm', 'undo', 'find', 'finish']);
    for (const s of TOUR_STEPS) expect(/[^\x20-\x7e]/.test(s.title + s.text + (s.waiting ?? ''))).toBe(false);
    expect(stepAt(99)).toBeNull();
  });

  it('waits on a step that needs a person, and on the steps that only need Next', () => {
    expect(advance(idx('look'), { ...base, hasSelection: true })).toBe(idx('look'));
    expect(advance(idx('select'), base)).toBe(idx('select'));
    expect(advance(idx('finish'), base)).toBe(idx('finish'));
  });

  it('finishes a step when the person does what it asks, and not before', () => {
    expect(advance(idx('select'), { ...base, hasSelection: true })).toBe(idx('type'));
    expect(advance(idx('type'), { ...base, hasSelection: true, hasDraft: true })).toBe(idx('confirm'));
    expect(advance(idx('type'), { ...base, hasSelection: true, hasPreview: true })).toBe(idx('confirm'));
    expect(advance(idx('confirm'), { ...base, hasSelection: true })).toBe(idx('confirm'));
  });

  it('an edit completes the confirm step, and returning to the starting revision completes the undo step', () => {
    const edited = { ...base, revision: 'r1', hasSelection: true };
    expect(advance(idx('confirm'), edited)).toBe(idx('undo'));
    expect(advance(idx('undo'), edited)).toBe(idx('undo'));
    expect(advance(idx('undo'), { ...edited, revision: 'r0' })).toBe(idx('find'));
  });

  it('several steps are finished at once when the person did all of them between two checks', () => {
    expect(advance(idx('select'), { ...base, revision: 'r1', hasSelection: true, hasDraft: true })).toBe(idx('undo'));
  });

  it('opening Find completes the find step; the last step never advances past the end', () => {
    expect(advance(idx('find'), { ...base, findOpen: true })).toBe(idx('finish'));
    expect(advance(idx('finish'), { ...base, findOpen: true })).toBe(TOUR_STEPS.length - 1);
  });
});
