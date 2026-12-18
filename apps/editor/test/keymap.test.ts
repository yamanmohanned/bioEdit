import { describe, expect, it } from 'vitest';
import { BINDABLE, assign, effectiveBindings, eventBinding, lookup, refusal, sanitize } from '../src/keymap';

const ev = (key: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }> = {}) =>
  ({ key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });

describe('keymap', () => {
  it('names key events the way the defaults are written', () => {
    expect(eventBinding(ev('g', { ctrlKey: true }))).toBe('Ctrl+G');
    expect(eventBinding(ev('F8', { shiftKey: true }))).toBe('Shift+F8');
    expect(eventBinding(ev('ArrowLeft', { altKey: true }))).toBe('Alt+Left');
    expect(eventBinding(ev('+', { ctrlKey: true, shiftKey: true }))).toBe('Ctrl+=');
    expect(eventBinding(ev('Control', { ctrlKey: true }))).toBeNull();
  });
  it('has no two commands on one key by default', () => {
    const keys = BINDABLE.map((b) => b.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('refuses keys that would take over typing or fixed jobs, and never reassigns silently', () => {
    expect(refusal('G', 'goto', {})).toMatch(/Ctrl or Alt/);
    expect(refusal('Escape', 'goto', {})).toMatch(/fixed job/);
    expect(refusal('Ctrl+C', 'goto', {})).toMatch(/text in fields/);
    expect(refusal('Ctrl+F', 'goto', {})).toMatch(/already runs "Find"/);
    expect(refusal('Ctrl+G', 'goto', {})).toBeNull();
    expect(refusal('F4', 'goto', {})).toBeNull();
    expect(refusal('Alt+G', 'goto', {})).toBeNull();
  });
  it('gives find, replace, next and previous match, deletion marks and locking their own keys', () => {
    const eff = effectiveBindings({});
    expect(eff['search']).toBe('Ctrl+F');
    expect(eff['replace']).toBe('Ctrl+Alt+H');
    expect(eff['find-next']).toBe('F3');
    expect(eff['find-prev']).toBe('Shift+F3');
    expect(eff['toggle-marks']).toBe('Ctrl+Alt+M');
    expect(eff['next-mark']).toBe('Alt+Down');
    expect(eff['prev-mark']).toBe('Alt+Up');
    expect(eff['protect-lock']).toBe('Ctrl+Alt+L');
    // Every default must be a key the guard itself would accept, or it could never be restored.
    for (const b of BINDABLE) expect(refusal(b.key, b.id, {})).toBeNull();
    expect(eventBinding(ev('F3', { shiftKey: true }))).toBe('Shift+F3');
    expect(eventBinding(ev('ArrowDown', { altKey: true }))).toBe('Alt+Down');
  });
  it('remaps, looks up by the new key and frees the old one', () => {
    const o = assign({}, 'goto', 'Alt+G');
    expect(effectiveBindings(o)['goto']).toBe('Alt+G');
    expect(lookup(o).get('Alt+G')).toBe('goto');
    expect(lookup(o).get('Ctrl+G')).toBeUndefined();
    expect(refusal('Ctrl+G', 'search', o)).toBeNull();
    expect(assign(o, 'goto', 'Ctrl+G')).toEqual({});
  });
  it('drops unknown commands, malformed keys and colliding overrides when loading', () => {
    expect(sanitize({ nope: 'Ctrl+Q', goto: 'Ctrl+<script>', search: 'Alt+S' })).toEqual({ search: 'Alt+S' });
    expect(sanitize({ goto: 'Ctrl+F' })).toEqual({});
    expect(sanitize('x')).toEqual({});
  });
});
