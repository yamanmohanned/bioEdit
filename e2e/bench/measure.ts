import { cpus, platform, release, totalmem } from 'node:os';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { root } from '../launch.js';
import type { Session } from '../launch.js';

export interface Stats { n: number; min: number; median: number; p95: number; max: number }
export function stats(values: number[]): Stats {
  const v = [...values].sort((a, b) => a - b);
  const q = (p: number) => v[Math.min(v.length - 1, Math.max(0, Math.ceil(p * v.length) - 1))] as number;
  return { n: v.length, min: v[0] as number, median: q(0.5), p95: q(0.95), max: v[v.length - 1] as number };
}

const rawPath = join(root, 'docs', 'benchmarks', 'raw.json');
export function record(key: string, value: unknown): void {
  mkdirSync(join(root, 'docs', 'benchmarks'), { recursive: true });
  const cur = existsSync(rawPath) ? (JSON.parse(readFileSync(rawPath, 'utf8')) as Record<string, unknown>) : {};
  cur[key] = value;
  writeFileSync(rawPath, JSON.stringify(cur, null, 2) + '\n');
}

export function hardware(): Record<string, unknown> {
  const c = cpus();
  return {
    measuredAt: new Date().toISOString(),
    os: `${platform()} ${release()}`,
    cpu: c[0]?.model ?? 'unknown',
    logicalCores: c.length,
    memoryGiB: Math.round((totalmem() / 2 ** 30) * 10) / 10,
    node: process.version,
    display: process.env['DISPLAY'] ? 'virtual X display (Xvfb), software rendering (--disable-gpu)' : 'unknown',
    container: 'cloud container; not a user workstation',
  };
}

export async function versions(s: Session): Promise<Record<string, string | undefined>> {
  return s.app.evaluate(() => process.versions as unknown as Record<string, string | undefined>).then((v) => ({ electron: v['electron'], chrome: v['chrome'], node: v['node'] }));
}

/** Sum of the working sets of every Electron process, in MiB (sampled; Linux reports no true peak). */
export async function workingSetMiB(s: Session): Promise<number> {
  const kb = await s.app.evaluate(({ app }) => app.getAppMetrics().reduce((a, m) => a + (m.memory?.workingSetSize ?? 0), 0));
  return Math.round((kb / 1024) * 10) / 10;
}
