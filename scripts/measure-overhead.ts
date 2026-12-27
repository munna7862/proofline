/**
 * How much time does Proofline add to a Playwright suite? Runs one made-up suite of 100 short tests
 * on the demo shop with Proofline recording UI coverage and with PROOFLINE_MODE=off, in turn, and
 * compares the time each test took.
 *
 *   npm run overhead                    3 rounds of 100 tests, 2 workers
 *   npm run overhead -- --rounds 5 --workers 1
 *
 * The time is Playwright's own per test: fixtures, body and teardown. The tests are short on purpose,
 * so the added milliseconds matter, not the percentage: a real test takes several seconds.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { rounds: { type: 'string', default: '3' }, workers: { type: 'string', default: '2' } } });
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// Inside the repository, so that the generated tests find proofline-pw and @playwright/test.
const DIR = join(ROOT, '.overhead');
const rounds = Number(values.rounds);
if (!Number.isInteger(rounds) || rounds < 1) throw new Error(`--rounds must be a whole number of at least 1, got "${values.rounds}".`);
/** Windows can hold a file for a moment after the web server stops. */
const remove = (path: string) => rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
const PORT = 4183;

/** What the tests do, ten of each. Everything they look for is there when the page has loaded: a retry would drown the difference. */
const KINDS: Record<string, string> = {
  'shop page': `await page.goto('/'); await page.getByPlaceholder('Search products').fill('kurta'); await expect(page.getByRole('list', { name: 'Products' })).toContainText('kurta');`,
  'static page': `await page.goto('/about'); await expect(page.locator('body')).toContainText('About us');`,
  'menu': `await page.goto('/settings/menu'); await expect(page.locator('body')).toBeVisible();`,
  'list of links': `await page.goto('/community'); await expect(page.getByRole('link').first()).toBeVisible();`,
  'form': `await page.goto('/checkout/form'); await page.getByRole('button', { name: 'Proceed to checkout' }).click(); await expect(page.locator('#selection')).toHaveText('Checkout selected');`,
  'route change': `await page.goto('/help'); await page.getByRole('button', { name: 'Open FAQ' }).click(); await expect(page).toHaveURL(/faq/);`,
  'shadow roots': `await page.goto('/components'); await expect(page.locator('#preferences')).toBeVisible();`,
  'three pages': `for (const p of ['/', '/about', '/returns']) { await page.goto(p); await expect(page.locator('body')).toBeVisible(); }`,
  'frames': `await page.goto('/embedded'); await expect(page.locator('body')).toBeVisible();`,
  '1,000 controls, 20 updates': `await page.route('**/big', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><ul>' + Array.from({ length: 1000 }, (_, i) => '<li><button>Item ' + i + '</button></li>').join('') + '</ul><p id=n>0</p>' }));
    await page.goto('/big');
    await page.evaluate(async () => { for (let i = 1; i <= 20; i++) { document.querySelector('#n')!.textContent = String(i); await new Promise((r) => setTimeout(r, 25)); } });
    await expect(page.locator('#n')).toHaveText('20');`,
};

interface Suite { suites?: Suite[]; specs?: { title: string; ok: boolean; tests: { results: { duration: number; error?: { message?: string } }[] }[] }[] }

const median = (list: number[]): number => {
  const sorted = [...list].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

function generate(): void {
  remove(DIR);
  mkdirSync(join(DIR, 'tests'), { recursive: true });
  writeFileSync(join(DIR, 'package.json'), '{ "private": true, "type": "module" }');
  writeFileSync(join(DIR, 'playwright.config.ts'), `export default {
  testDir: './tests', fullyParallel: true, retries: 0, reporter: [['json', { outputFile: process.env.OVERHEAD_OUT }]],
  use: { baseURL: 'http://localhost:${PORT}' },
  webServer: { command: 'node ../demo/shop/server.ts', url: 'http://localhost:${PORT}', env: { PORT: '${PORT}' }, reuseExistingServer: false },
};
`);
  Object.entries(KINDS).forEach(([kind, body], i) => {
    writeFileSync(join(DIR, 'tests', `kind-${i}.spec.ts`), `import { test, expect } from 'proofline-pw/playwright';
for (let n = 1; n <= 10; n++) test(\`${kind} \${n}\`, async ({ page }) => {
  ${body}
});
`);
  });
}

/** Milliseconds per test title. */
function run(mode: 'off' | 'coverage'): { tests: Map<string, number>; wall: number } {
  const out = join(DIR, `${mode}.json`);
  const cli = join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js');
  remove(out);
  const started = Date.now();
  const res = spawnSync(process.execPath, [cli, 'test', `--workers=${values.workers}`], {
    cwd: DIR, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, PROOFLINE_MODE: mode, PROOFLINE_DIR: join(DIR, '.proofline'), OVERHEAD_OUT: out },
  });
  const wall = Date.now() - started;
  const tests = new Map<string, number>();
  const walk = (suite: Suite) => {
    for (const spec of suite.specs ?? []) {
      const [result] = spec.tests[0]!.results;
      if (!spec.ok) throw new Error(`"${spec.title}" failed with PROOFLINE_MODE=${mode}: ${result?.error?.message}`);
      tests.set(spec.title, result!.duration);
    }
    suite.suites?.forEach(walk);
  };
  if (res.error) throw res.error;
  if (!existsSync(out)) throw new Error(`Playwright wrote no results (exit ${res.status}):\n${res.stdout}\n${res.stderr}`);
  walk(JSON.parse(readFileSync(out, 'utf8')) as Suite);
  if (tests.size !== 100) throw new Error(`Expected 100 tests, got ${tests.size}:\n${res.stdout}\n${res.stderr}`);
  return { tests, wall };
}

try {
  generate();
  const times = { off: new Map<string, number[]>(), coverage: new Map<string, number[]>() };
  const walls: { off: number[]; coverage: number[] } = { off: [], coverage: [] };
  run('off'); // The first run pays for cold caches; it does not count.
  for (let round = 1; round <= rounds; round++) {
    // Turn the order around each round, so that a machine getting slower or faster hits both sides.
    for (const mode of round % 2 ? (['off', 'coverage'] as const) : (['coverage', 'off'] as const)) {
      const { tests, wall } = run(mode);
      walls[mode].push(wall);
      for (const [title, ms] of tests) times[mode].set(title, [...(times[mode].get(title) ?? []), ms]);
    }
    console.log(`round ${round} of ${rounds}: ${(walls.off.at(-1)! / 1000).toFixed(1)} s without, ${(walls.coverage.at(-1)! / 1000).toFixed(1)} s with Proofline`);
  }
  const perTest = (mode: 'off' | 'coverage', kind?: string) =>
    [...times[mode]].filter(([title]) => !kind || title.startsWith(`${kind} `)).map(([, list]) => median(list));
  const signed = (ms: number) => `${ms < 0 ? '-' : '+'}${Math.abs(Math.round(ms))}`;
  const row = (name: string, kind?: string) => {
    const off = median(perTest('off', kind));
    const on = median(perTest('coverage', kind));
    console.log(`${name.padEnd(28)} ${String(Math.round(off)).padStart(7)} ms ${String(Math.round(on)).padStart(7)} ms ${signed(on - off).padStart(6)} ms`);
  };
  console.log(`\n${'median per test'.padEnd(28)} ${'without'.padStart(10)} ${'with'.padStart(10)} ${'added'.padStart(9)}`);
  for (const kind of Object.keys(KINDS)) row(kind, kind);
  row('all 100 tests');
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const added = mean(perTest('coverage')) - mean(perTest('off'));
  console.log(`\nProofline adds ${Math.round(added)} ms per test on average: ${[1, 5, 10].map((s) => `${(added / s / 10).toFixed(1)}% of a ${s} s test`).join(', ')}.`);
} finally {
  remove(DIR);
}
