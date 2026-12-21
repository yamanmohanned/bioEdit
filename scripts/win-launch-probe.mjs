// Diagnostic for the Windows workflow: starts a packaged program the way the end-to-end tests do (Playwright) and says what happened.
// Usage: node scripts/win-launch-probe.mjs <exe> <profile-dir> [file]
import { _electron as electron } from 'playwright-core';
const [exe, profile, file] = process.argv.slice(2);
const args = ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', `--user-data-dir=${profile}`, ...(file ? [file] : [])];
const t0 = Date.now();
const say = (m) => console.log(`  ${m}`);
// a probe never hangs the workflow: after 75 s it reports and ends the process
setTimeout(() => { say('TIMED OUT after 75 s'); process.exit(2); }, 75000).unref();
process.on('unhandledRejection', (e) => { say(`FAILED to start after ${Date.now() - t0} ms: ${String(e?.message ?? e).split('\n').slice(0, 4).join(' | ')}`); process.exit(3); });
let app;
try {
  app = await electron.launch({ executablePath: exe, args, env: { ...process.env, NODE_NO_WARNINGS: '1', ELECTRON_ENABLE_LOGGING: '1' } });
  const logs = [];
  app.process().stderr?.on('data', (d) => logs.push(String(d)));
  app.process().stdout?.on('data', (d) => logs.push(String(d)));
  const page = await app.firstWindow();
  const seen = [];
  page.on('console', (m) => seen.push(`${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => seen.push(`pageerror: ${e.message}`));
  try {
    await page.waitForSelector('[data-testid=app]', { timeout: 20000 });
    say(`launched and drawn in ${Date.now() - t0} ms`);
  } catch {
    const body = await page.evaluate(() => document.body?.innerText?.slice(0, 300) ?? '').catch(() => '(page not readable)');
    say(`NOT DRAWN after ${Date.now() - t0} ms; url ${page.url()}; page text "${body.replace(/\s+/g, ' ')}"`);
    say(`page messages: ${seen.slice(0, 6).join(' || ') || '(none)'}`);
    say(`program output: ${logs.join('').replace(/\s+/g, ' ').slice(0, 600) || '(none)'}`);
  }
} catch (e) {
  say(`FAILED to start after ${Date.now() - t0} ms: ${String(e.message).split('\n').slice(0, 8).join(' | ')}`);
}
if (app) await Promise.race([app.close().catch(() => undefined), new Promise((r) => setTimeout(r, 8000))]);
process.exit(0);
