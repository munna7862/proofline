/**
 * Runs the extension in a real VS Code:
 *   1. on made-up projects whose summaries come from Proofline's own code (several folders in one window)
 *   2. with demo/ opened as the folder, on the result of a real `npm run demo:scan`
 *   3. with --vsix, installed from the packed file like a user has it, in place of 1 and 2
 *
 *   npm run test:host                      1 and 2; stops if the demo was not scanned
 *   npm run test:host -- --skip-demo       only the first
 *   npm run test:host -- --vsix <file>     only the installed extension
 *   npm run test:host -- --vscode 1.90.0   another VS Code version (default: stable)
 *   npm run screenshot                     redraws docs/images/vscode-lens.png from the demo scan (Linux, ImageMagick,
 *                                          under xvfb-run -a -s "-screen 0 1280x800x24")
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, existsSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runTests, runVSCodeCommand } from '@vscode/test-electron';
import { summarizeProof } from '../../../src/proof/plan.ts';
import { shortHash } from '../../../src/util/normalize.ts';
import type { MutantOutcome, MutantResult, TestRef } from '../../../src/types.ts';

const { values } = parseArgs({
  options: {
    'skip-demo': { type: 'boolean' },
    vsix: { type: 'string' },
    screenshot: { type: 'string' },
    vscode: { type: 'string', default: 'stable' },
  },
});
const EXTENSION = fileURLToPath(new URL('../..', import.meta.url));
const DEMO = fileURLToPath(new URL('../../../demo', import.meta.url));
// The long form of the path: Windows runners report a short 8.3 temp folder.
const work = realpathSync.native(mkdtempSync(join(tmpdir(), 'pf-lens-')));

const SCANNED = Date.now() - 60_000;
const BEFORE = new Date(SCANNED - 3_600_000);

function write(file: string, text: string, modified?: Date): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  if (modified) utimesSync(file, modified, modified);
}

/** A test file with tests on lines 3 and 7, last edited before the scan. */
const spec = (file: string) => write(file, `import { test } from 'proofline-pw/playwright';

test('cart', async ({ page }) => {
  await page.goto('/cart');
});

test('menu', async ({ page }) => {
  await page.goto('/');
});
`, BEFORE);

const ref = (title: string, file: string, line: number): TestRef => ({ testId: `${file}-${line}`, title, file, line });

function fault(name: string, outcome: MutantOutcome, survivors: TestRef[], killers: TestRef[] = []): MutantResult {
  return {
    mutant: { id: shortHash(name), operator: 'blank-strings', method: 'GET', pattern: `http://localhost:4173/api/${name}`, tests: [...survivors, ...killers] },
    outcome, survivors, killers, durationMs: 1000,
  };
}

function scan(folder: string, results: MutantResult[], change: object = {}): void {
  const report = join(folder, '.proofline', 'report');
  write(join(report, 'proof-summary.json'), JSON.stringify({ ...summarizeProof(results, { startedAt: SCANNED }), ...change }));
  write(join(report, 'index.html'), '<!doctype html><title>Proofline report</title>');
}

/** Installs a stand-in for proofline-pw whose `proofline` command writes down how it was started. */
function installStandIn(folder: string): void {
  const standIn = join(work, 'stand-in');
  write(join(standIn, 'package.json'), JSON.stringify({ name: 'proofline-pw', version: '0.0.0', bin: { proofline: 'cli.js' } }));
  write(join(standIn, 'cli.js'), `#!/usr/bin/env node
require('node:fs').writeFileSync('replayed.json', JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));
`);
  write(join(folder, 'package.json'), '{ "name": "app", "private": true }');
  const res = spawnSync('npm install --offline --no-audit --no-fund ../stand-in', { cwd: folder, shell: true, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`npm install failed:\n${res.stdout}\n${res.stderr}`);
}

function fixtures(): string {
  const cart = ref('cart', 'tests/shop.spec.ts', 3);
  const menu = ref('menu', 'tests/shop.spec.ts', 7);

  // Two test files with the same ending; only one of them was scanned.
  const app = join(work, 'my app');
  spec(join(app, 'tests', 'shop.spec.ts'));
  spec(join(app, 'e2e', 'tests', 'shop.spec.ts'));
  scan(app, [fault('cart', 'survived', [cart]), fault('user', 'survived', [cart]), fault('menu', 'killed', [], [cart, menu])]);

  installStandIn(app);

  // The scan ran in a package, not at the top of the workspace folder.
  const web = join(work, 'mono', 'packages', 'web');
  spec(join(web, 'tests', 'shop.spec.ts'));
  scan(web, [fault('menu', 'killed', [], [menu])]);

  // `web` is also opened on its own, inside `mono`; this scan ran at the top of `mono`.
  spec(join(work, 'mono', 'packages', 'web', 'top', 'shop.spec.ts'));
  scan(join(work, 'mono'), [fault('cart', 'killed', [], [ref('cart', 'packages/web/top/shop.spec.ts', 3)])]);

  // A report below the top of its folder, which git ignores.
  write(join(work, 'mono', '.gitignore'), '.proofline/\n');
  scan(join(work, 'mono', 'packages', 'api'), []);

  // VS Code cannot open a report under this path in the browser.
  scan(join(work, 'mono', 'c#'), []);

  const old = join(work, 'old');
  spec(join(old, 'tests', 'shop.spec.ts'));
  scan(old, [fault('cart', 'survived', [cart])], { schemaVersion: undefined });

  const broken = join(work, 'broken');
  spec(join(broken, 'tests', 'shop.spec.ts'));
  write(join(broken, '.proofline', 'report', 'proof-summary.json'), '{"schemaVersion": 1, "gen', BEFORE);

  const file = join(work, 'lens.code-workspace');
  write(file, JSON.stringify({ folders: ['my app', 'mono', 'mono/packages/web', 'old', 'broken'].map((path) => ({ path })) }));
  return file;
}

const SUITE = join(EXTENSION, 'out-test', 'suite.js');
const FIXTURES = {
  PROOFLINE_WORK: work,
  PROOFLINE_FIRST_FILE: join(work, 'old', 'tests', 'shop.spec.ts'),
  // The policy of a Windows client PC, where PowerShell runs no scripts. GitHub's runners allow them.
  PSExecutionPolicyPreference: 'Restricted',
};

async function run(name: string, open: string, suite: string, env: Record<string, string>): Promise<void> {
  console.log(`\n== ${name} (VS Code ${values.vscode})`);
  await runTests({
    version: values.vscode,
    extensionDevelopmentPath: EXTENSION,
    extensionTestsPath: SUITE,
    extensionTestsEnv: { PROOFLINE_SUITE: suite, ...env },
    launchArgs: [open, '--disable-extensions', '--disable-workspace-trust', '--user-data-dir', join(work, `user-${suite}`)],
  });
}

async function runInstalled(vsix: string): Promise<void> {
  const extensions = join(work, 'extensions');
  const user = join(work, 'user-installed');
  // An empty extension carries the tests, so the one under test is only the installed one.
  const carrier = join(work, 'carrier');
  write(join(carrier, 'package.json'), JSON.stringify({ name: 'carrier', publisher: 'test', version: '0.0.1', engines: { vscode: '^1.90.0' } }));
  const open = fixtures();
  console.log(`\n== installed from ${vsix} (VS Code ${values.vscode})`);
  const quote = (path: string) => (process.platform === 'win32' ? `"${path}"` : path);
  const { stdout } = await runVSCodeCommand(
    ['--install-extension', quote(vsix), `--extensions-dir=${quote(extensions)}`, `--user-data-dir=${quote(user)}`],
    { version: values.vscode },
  );
  console.log(stdout.trim());
  await runTests({
    version: values.vscode,
    extensionDevelopmentPath: carrier,
    extensionTestsPath: SUITE,
    extensionTestsEnv: { PROOFLINE_SUITE: 'installed', PROOFLINE_EXTENSIONS: extensions, ...FIXTURES },
    launchArgs: [open, '--disable-workspace-trust', `--extensions-dir=${extensions}`, `--user-data-dir=${user}`],
  });
}

/** The demo scan's summary, or a message on how to get one. */
function demoScan(): string {
  const summary = join(DEMO, '.proofline', 'report', 'proof-summary.json');
  if (!existsSync(summary)) throw new Error('demo/ has no scan. Run "npm run demo:scan" in the repository first, or pass --skip-demo.');
  console.log(`Demo scan of ${JSON.parse(readFileSync(summary, 'utf8')).generatedAt}`);
  return DEMO;
}

try {
  if (values.vsix) {
    await runInstalled(resolve(values.vsix));
  } else if (values.screenshot) {
    await run('screenshot of the demo suite', demoScan(), 'screenshot', { PROOFLINE_SCREENSHOT: resolve(values.screenshot), PROOFLINE_FIRST_FILE: join(DEMO, 'tests', 'shop.spec.ts') });
  } else {
    await run('made-up projects', fixtures(), 'fixtures', FIXTURES);
    if (!values['skip-demo']) await run('the demo suite after demo:scan', demoScan(), 'demo', { PROOFLINE_FIRST_FILE: join(DEMO, 'playwright.config.ts') });
  }
  console.log('\nThe extension works in VS Code.');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  try {
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  } catch {
    // Windows can hold a file for a moment after VS Code closes; the temp folder is cleaned up later.
  }
}
