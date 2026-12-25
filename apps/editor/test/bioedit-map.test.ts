/**
 * The BioEdit to Sequence Studio map (Milestone 3, G1): its rows are the functions of the project's own BioEdit inventory, no more and
 * no fewer; every command it names exists; and no row claims that a result equals BioEdit's.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BIOEDIT_MAP, LEFT_OUT, aliasesByCommand, filterMap } from '../src/bioedit-map';

const root = join(__dirname, '..', '..', '..');
const inventory = readFileSync(join(root, 'bioedit_modernization_research', '02_BIOEDIT_FUNCTIONAL_INVENTORY.md'), 'utf8');
const app = readFileSync(join(__dirname, '..', 'src', 'App.tsx'), 'utf8');

/** The first column of every table row in the sections of the inventory that the map covers (2 to 5 and 9). */
function inventoryFunctions(): string[] {
  const out: string[] = [];
  let section = 0;
  for (const line of inventory.split('\n')) {
    const h = /^## (\d+)\./.exec(line);
    if (h) { section = Number(h[1]); continue; }
    if (![2, 3, 4, 5, 9].includes(section) || !line.startsWith('|')) continue;
    const cell = (line.split('|')[1] ?? '').trim();
    if (cell === '' || /^-+$/.test(cell) || cell === 'Function') continue;
    out.push(cell);
  }
  return out;
}

/** Ids of the commands the command list registers, read from the source of the list. */
function registeredCommands(): Set<string> {
  const start = app.indexOf('const commands: Command[]');
  const end = app.indexOf('].map(({ keysText', start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  return new Set([...app.slice(start, end).matchAll(/\{ id: '([a-z0-9-]+)'/g)].map((m) => m[1] as string));
}

describe('BioEdit map rows against the inventory', () => {
  const functions = inventoryFunctions();

  it('reads the inventory sections it covers', () => {
    expect(functions.length).toBeGreaterThanOrEqual(55);
    expect(new Set(functions).size).toBe(functions.length);
  });
  it('every function of the inventory is a row or is listed as left out with a reason', () => {
    const covered = new Set([...BIOEDIT_MAP.map((r) => r.bioedit), ...LEFT_OUT.map((r) => r.bioedit)]);
    expect(functions.filter((f) => !covered.has(f))).toEqual([]);
    for (const l of LEFT_OUT) expect(l.reason.trim().length).toBeGreaterThan(10);
  });
  it('every row names a function the inventory has, worded as there, once, and no left-out entry is also a row', () => {
    const inv = new Set(functions);
    expect(BIOEDIT_MAP.filter((r) => !inv.has(r.bioedit)).map((r) => r.bioedit)).toEqual([]);
    expect(new Set(BIOEDIT_MAP.map((r) => r.bioedit)).size).toBe(BIOEDIT_MAP.length);
    for (const l of LEFT_OUT) expect(BIOEDIT_MAP.some((r) => r.bioedit === l.bioedit)).toBe(false);
    for (const r of BIOEDIT_MAP) expect(inventory.includes(r.bioedit)).toBe(true);
  });
});

describe('BioEdit map rows against the program', () => {
  const ids = registeredCommands();

  it('finds the command list in the source', () => {
    expect(ids.size).toBeGreaterThan(60);
    expect(ids.has('analysis')).toBe(true);
  });
  it('every command a row names is in the command list', () => {
    expect(BIOEDIT_MAP.filter((r) => r.command !== null && !ids.has(r.command)).map((r) => `${r.bioedit} -> ${r.command}`)).toEqual([]);
  });
  it('a command row has a command and the other kinds have none; a row that is not offered says so', () => {
    for (const r of BIOEDIT_MAP) {
      expect(r.kind === 'command' ? r.command !== null : r.command === null, r.bioedit).toBe(true);
      expect(r.where.trim().length, r.bioedit).toBeGreaterThan(5);
      if (r.kind === 'not-offered') expect(r.where.startsWith('Not offered'), r.bioedit).toBe(true);
      else expect(r.where.startsWith('Not offered'), r.bioedit).toBe(false);
    }
  });
  it('no row claims that a result equals or beats the one BioEdit gives', () => {
    for (const r of BIOEDIT_MAP) {
      const text = `${r.where} ${r.differs ?? ''}`.toLowerCase();
      expect(/same (result|as bioedit)|identical to bioedit|equals? bioedit|better than bioedit|compatible with bioedit/.test(text), r.bioedit).toBe(false);
    }
  });
  it('is written in plain English with no characters of another script', () => {
    for (const r of BIOEDIT_MAP) expect(/[\u0400-\u04ff\u0590-\u08ff\u3040-\u9fff]/.test(`${r.bioedit} ${r.where} ${r.differs ?? ''}`), r.bioedit).toBe(false);
  });
});

describe('BioEdit names lead to commands', () => {
  it('the command search can be given a BioEdit name', () => {
    const a = aliasesByCommand();
    expect(a.get('gaps-copy')).toContain('Degap');
    expect(a.get('sort-rows')?.some((n) => n.startsWith('Sort'))).toBe(true);
    expect(a.get('analysis')?.length).toBeGreaterThan(10);
  });
  it('a row is found by its name, by its place and by its difference, in any case', () => {
    expect(filterMap(BIOEDIT_MAP, 'DEGAP').map((r) => r.bioedit)).toEqual(['Degap']);
    expect(filterMap(BIOEDIT_MAP, 'makeblastdb').map((r) => r.bioedit)).toEqual(['Create local BLAST database']);
    expect(filterMap(BIOEDIT_MAP, 'saves over its source').length).toBeGreaterThan(0);
    expect(filterMap(BIOEDIT_MAP, '').length).toBe(BIOEDIT_MAP.length);
    expect(filterMap(BIOEDIT_MAP, 'zzzz-nothing')).toEqual([]);
  });
});
