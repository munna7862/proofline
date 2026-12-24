/**
 * Clean tarball consumer smoke test against the minimum declared @playwright/test (1.45.0).
 * Packs proofline-pw, installs the tarball in an isolated temp project, and runs coverage + scan + check.
 * The page and its one test are fixed, so the exact results are asserted, not just the exit codes.
 * The browser is this repo's current Chromium, not the older one Playwright 1.45.0 would download.
 *
 *   npm run smoke
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const npmShell = process.platform === 'win32';
/** npm.cmd and npx.cmd need a shell, which splits unquoted paths at spaces. */
const arg = (path: string) => (npmShell ? `"${path}"` : path);
const work = mkdtempSync(join(tmpdir(), 'proofline-smoke-'));
const packDir = join(work, 'pack');
const appDir = join(work, 'app');

function run(cmd: string, args: string[], cwd: string, shell = false, env: NodeJS.ProcessEnv = process.env): string {
  const res = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    shell,
    env,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} exited ${res.status}:\n${res.stdout}\n${res.stderr}`);
  }
  return res.stdout;
}

function expectText(output: string, text: string): void {
  if (!output.includes(text)) throw new Error(`Expected "${text}" in the output:\n${output}`);
}

try {
  mkdirSync(packDir, { recursive: true });
  mkdirSync(join(appDir, 'tests'), { recursive: true });

  const packed = run(npmCmd, ['pack', '--pack-destination', arg(packDir)], ROOT, npmShell).trim().split(/\r?\n/).pop()!;
  const tarball = join(packDir, packed);
  const executablePath = chromium.executablePath();

  writeFileSync(join(appDir, 'package.json'), JSON.stringify({
    name: 'proofline-smoke-consumer',
    version: '1.0.0',
    private: true,
    type: 'module',
  }, null, 2));

  writeFileSync(join(appDir, 'server.mjs'), `import { createServer } from 'node:http';
const html = \`<!doctype html><html><body>
  <button id="load">Load</button>
  <button id="unused">Unused</button>
  <p id="status">idle</p>
  <script>
    document.getElementById('load').addEventListener('click', async () => {
      const res = await fetch('/api/status');
      if (!res.ok) { document.getElementById('status').textContent = 'error'; return; }
      const data = await res.json();
      document.getElementById('status').textContent = data.label;
    });
  </script>
</body></html>\`;
const server = createServer((req, res) => {
  if (req.url === '/api/status') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ label: 'ready' }));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(html);
});
server.listen(4189, '127.0.0.1', () => console.log('smoke server listening'));
`);

  writeFileSync(join(appDir, 'playwright.config.ts'), `import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests',
  reporter: [['list'], ['proofline-pw/reporter']],
  use: {
    baseURL: 'http://127.0.0.1:4189',
    launchOptions: { executablePath: ${JSON.stringify(executablePath)} },
  },
  webServer: {
    command: 'node server.mjs',
    url: 'http://127.0.0.1:4189/',
    reuseExistingServer: true,
  },
});
`);

  writeFileSync(join(appDir, 'tests', 'smoke.spec.ts'), `import { test, expect } from 'proofline-pw/playwright';
test('loads status on click', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Load' }).click();
  await expect(page.locator('#status')).toHaveText('ready');
});
`);

  run(npmCmd, ['install', '--no-audit', '--no-fund', '@playwright/test@1.45.0', arg(tarball)], appDir, npmShell);

  const env = { ...process.env };
  delete env.PROOFLINE_DIR;
  const pwCli = join(appDir, 'node_modules', '@playwright', 'test', 'cli.js');
  const plCli = join(appDir, 'node_modules', 'proofline-pw', 'dist', 'cli.js');

  const cov = run(process.execPath, [pwCli, 'test'], appDir, false, env);
  process.stdout.write(cov);
  expectText(cov, 'UI coverage 50% (1/2 elements');
  const scan = run(process.execPath, [plCli, 'scan', '--max-mutants', '5'], appDir, false, env);
  process.stdout.write(scan);
  expectText(scan, '3 caught, 0 slipped through, 2 not applicable');
  // Through npx, as the README says, so a broken bin entry or Windows shim fails here too.
  const check = run(npxCmd, ['--no-install', 'proofline', 'check', '--min-coverage', '50', '--min-proof', '100'], appDir, npmShell, env);
  process.stdout.write(check);
  console.log('Consumer smoke test passed (Playwright 1.45.0)');
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
