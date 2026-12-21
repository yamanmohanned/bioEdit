// Diagnostic for the Windows workflow: starts a packaged program the way the end-to-end tests do (Playwright) and says what happened.
// Usage: node scripts/win-launch-probe.mjs <exe> <profile-dir> [file]
import { _electron as electron } from 'playwright-core';
const [exe, profile, file] = process.argv.slice(2);
const args = ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', `--user-data-dir=${profile}`, ...(file ? [file] : [])];
const t0 = Date.now();
// a probe never hangs the workflow: after 75 s it reports and ends the process
setTimeout(() => { console.log('  TIMED OUT after 75 s'); process.exit(2); }, 75000).unref();
try {
  const app = await electron.launch({ executablePath: exe, args, env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid=app]', { timeout: 30000 });
  console.log(`  launched and drawn in ${Date.now() - t0} ms`);
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]);
} catch (e) {
  console.log(`  FAILED after ${Date.now() - t0} ms: ${String(e.message).split('\n').slice(0, 8).join(' | ')}`);
}
process.exit(0);
