/**
 * The guided workflow (Milestone 3, G6) offers no action of its own: every command a step names is a command of the command list and is
 * reachable from a menu or the toolbar, and the workflow itself is in the command list and in the View menu.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const here = join(__dirname, '..', 'src');
const app = readFileSync(join(here, 'App.tsx'), 'utf8');
const shell = readFileSync(join(here, 'components', 'Shell.tsx'), 'utf8');
const panels = readFileSync(join(here, 'components', 'Panels.tsx'), 'utf8');
const service = readFileSync(join(here, '..', '..', '..', 'packages', 'application', 'src', 'pipeline.service.ts'), 'utf8');

function registeredCommands(): Set<string> {
  const start = app.indexOf('const commands: Command[]');
  const end = app.indexOf('].map(({ keysText', start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  return new Set([...app.slice(start, end).matchAll(/\{ id: '([a-z0-9-]+)'/g)].map((m) => m[1] as string));
}

/** The command each step names in the service, read from the text of its step list. */
function stepCommands(): string[] {
  const start = service.indexOf('const STEPS');
  const end = service.indexOf('\n];', start);
  const out = [...service.slice(start, end).matchAll(/command: '([a-z0-9-]+)'/g)].map((m) => m[1] as string);
  expect(out.length).toBeGreaterThanOrEqual(4);
  return [...new Set(out)];
}

describe('guided workflow commands', () => {
  const commands = registeredCommands();

  it('every command that a step names is in the command list', () => {
    for (const c of [...stepCommands(), 'export', 'workflow']) expect(commands.has(c), c).toBe(true);
  });

  it('every command that a step names is reachable from a menu or the toolbar, so no step needs the command search', () => {
    for (const c of [...stepCommands(), 'export', 'workflow']) expect(shell.includes(`onCommand('${c}')`), c).toBe(true);
  });

  it('the panel runs only commands of the list, by their id, and has no action of its own besides marking a step', () => {
    const runs = [...panels.matchAll(/onRun\('([a-z0-9-]+)'\)/g)].map((m) => m[1] as string);
    for (const c of runs) expect(commands.has(c), c).toBe(true);
    expect(panels).toContain("api<PipelineView>('pipeline.set'");
    // the only renderer calls the panel makes are the two of the workflow
    const start = panels.indexOf('export function WorkflowPanel');
    const end = panels.indexOf('const FEATURE_STATUS = ', start);
    const calls = [...panels.slice(start, end).matchAll(/api<[A-Za-z]+>\('([a-z.]+)'/g)].map((m) => m[1]);
    expect([...new Set(calls)].sort()).toEqual(['pipeline.set', 'pipeline.status']);
  });
});

describe('projects command', () => {
  it('is in the command list, in the More menu and on the page of the empty window, and the dialog calls only the channels of projects and of the Cases list', () => {
    expect(registeredCommands().has('projects')).toBe(true);
    expect(shell.includes("onCommand('projects')")).toBe(true);
    expect(shell.includes("openPanel('projects')")).toBe(true);
    const dialog = readFileSync(join(here, 'components', 'ProjectsDialog.tsx'), 'utf8');
    const calls = [...dialog.matchAll(/api<?[A-Za-z\[\]]*>?\('([A-Za-z.]+)'/g)].map((m) => m[1]);
    expect([...new Set(calls)].sort()).toEqual(['projects.addCase', 'projects.create', 'projects.delete', 'projects.get', 'projects.list', 'projects.removeCase', 'projects.rename', 'projects.setMember']);
  });
});
