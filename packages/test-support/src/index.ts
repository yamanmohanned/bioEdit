import { FINDING_SCHEMA_VERSION, type CheckName, type ReviewProvider, type ReviewSnapshot } from '@seqstudio/application';

/**
 * A scripted provider for exercising the review mechanism. It is labelled "Test fixture" wherever it appears.
 * It does not look at the data in any meaningful way, so a passing test says the mechanism works and nothing else.
 */
export type FixtureScript = 'a01-substitution' | 'overlap' | 'hang' | 'invalid' | 'throws' | 'slow';

const base = {
  id: 'test-fixture' as const,
  kind: 'test-fixture' as const,
  label: 'Test fixture',
  version: 'fixture-1',
  note: 'Scripted answers for tests. Not a trained model.',
};

function substitutionFindings(snap: ReviewSnapshot, replacement: string, count = 1) {
  const findings = [];
  for (const rec of snap.records) {
    for (let c = 0; c < rec.row.length && findings.length < count; c++) {
      if ((rec.row[c] ?? '').toUpperCase() !== 'N') continue;
      findings.push({
        recordId: rec.id, space: 'alignment' as const, start: c, end: c + 1,
        title: `Scripted suggestion at column ${c + 1}`,
        observation: 'Scripted observation for the review test.',
        explanation: 'This answer is scripted by a test fixture. It is not derived from the data.',
        limitations: 'Test fixture only. It says nothing about the sequence.',
        action: { kind: 'propose' as const, operation: { kind: 'overwrite' as const, recordId: rec.id, start: c, text: replacement } },
      });
    }
  }
  return findings;
}

export function createFixtureProvider(script: FixtureScript = 'a01-substitution', options: { delayMs?: number } = {}): ReviewProvider {
  return {
    ...base,
    async run(snap: ReviewSnapshot, _checks: readonly CheckName[], signal: AbortSignal): Promise<unknown> {
      const wait = (ms: number) => new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, ms);
        signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('cancelled')); }, { once: true });
      });
      switch (script) {
        case 'a01-substitution':
          return { schema: FINDING_SCHEMA_VERSION, findings: substitutionFindings(snap, 'C') };
        case 'overlap': {
          const a = substitutionFindings(snap, 'C');
          const b = substitutionFindings(snap, 'A');
          return { schema: FINDING_SCHEMA_VERSION, findings: [...a, ...b] };
        }
        case 'hang':
          await new Promise<void>(() => undefined);
          return null;
        case 'slow':
          await wait(options.delayMs ?? 200);
          return { schema: FINDING_SCHEMA_VERSION, findings: substitutionFindings(snap, 'C') };
        case 'invalid':
          return { schema: 'something-else', findings: 'not a list' };
        case 'throws':
          throw new Error('provider crashed');
      }
    },
  };
}
export * from './synthetic.js';
export * from './unicode.js';
