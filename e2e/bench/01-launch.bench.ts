import { expect } from '@playwright/test';
import { join } from 'node:path';
import { describe, it } from 'vitest';
import { cleanup, launch, makeWork } from '../launch.js';
import { hardware, record, stats, versions } from './measure.js';

/** Time from starting the program to an enabled Open action. Includes the test harness attaching to the window. */
async function once(profile: string, work: string): Promise<{ ms: number; v?: Record<string, string | undefined> }> {
  const t0 = performance.now();
  const s = await launch({ profile, work });
  const open = s.page.getByTestId('empty-open');
  await open.waitFor({ state: 'visible' });
  await expect(open).toBeEnabled();
  const ms = performance.now() - t0;
  const v = await versions(s);
  await s.close();
  return { ms, v };
}

describe('cold launch with no case', () => {
  it('7 launches with a new profile each, then 7 with an existing profile', async () => {
    const fresh: number[] = [];
    let v: Record<string, string | undefined> | undefined;
    for (let i = 0; i < 7; i++) {
      const work = makeWork('sstudio-bench-');
      const r = await once(join(work, 'p'), work);
      fresh.push(r.ms);
      v = r.v;
      cleanup(work);
    }
    const work = makeWork('sstudio-bench-');
    const profile = join(work, 'p');
    await once(profile, work); // creates the profile; not counted
    const existing: number[] = [];
    for (let i = 0; i < 7; i++) existing.push((await once(profile, work)).ms);
    cleanup(work);
    record('environment', { ...hardware(), runtime: v });
    record('launch', { unit: 'ms', newProfile: { values: fresh, ...stats(fresh) }, existingProfile: { values: existing, ...stats(existing) }, note: 'Time from spawning the program to an enabled Open button, measured by the test harness; includes its attach overhead. The operating-system file cache was warm after the first run.' });
  });
});
