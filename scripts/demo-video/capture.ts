/**
 * Runs the real product on the sample bookshop and keeps what the video shows:
 * terminal output, the reports, and the cart with and without the replayed fault.
 *
 *   node scripts/demo-video/capture.ts                 -> .proofline/demo-video/capture/ (about 3 minutes)
 *   node scripts/demo-video/capture.ts --replay-only   -> only the replay, on the scans already there
 */
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const HERE = fileURLToPath(new URL('.', import.meta.url));
const WORK = join(ROOT, '.proofline', 'demo-video');
const OUT = join(WORK, 'capture');
const win = process.platform === 'win32';
const steps: Record<string, string> = {};
const started = Date.now();
const log = (text: string) => console.log(`${Math.round((Date.now() - started) / 1000)}s ${text}`);

function run(cmd: string, args: string[], cwd: string, env: Record<string, string> = {}, okCodes = [0]): Promise<string> {
  return new Promise((done, fail) => {
    const clean: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1', ...env };
    delete clean.FORCE_COLOR;
    delete clean.PROOFLINE_DIR;
    const child = spawn(cmd, args, { cwd, env: clean, shell: win && cmd.endsWith('.cmd') });
    let text = '';
    let errors = '';
    child.stdout.setEncoding('utf8').on('data', (d) => (text += d));
    child.stderr.setEncoding('utf8').on('data', (d) => (errors += d));
    child.on('error', fail);
    child.on('close', (code) => okCodes.includes(code ?? 1) ? done(text) : fail(new Error(`${cmd} ${args.join(' ')} exited ${code}\n${text}\n${errors}`)));
  });
}
/** Saved after every step, so a later failure does not cost another scan. */
const save = (key: string, text: string) => {
  steps[key] = text.replace(/\r/g, '').replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
  writeFileSync(join(OUT, 'steps.json'), JSON.stringify(steps, null, 2));
};
const npm = win ? 'npm.cmd' : 'npm';
const quote = (path: string) => (win ? `"${path}"` : path);
const playwright = (dir: string, port: string, args: string[] = [], env = {}) =>
  run(process.execPath, [join(dir, 'node_modules/@playwright/test/cli.js'), 'test', ...args], dir, { PORT: port, ...env });
const proofline = (dir: string, port: string, args: string[], env = {}, codes = [0]) =>
  run(process.execPath, [join(dir, 'node_modules/proofline-pw/dist/cli.js'), ...args], dir, { PORT: port, ...env }, codes);
const edit = (file: string, from: string, to: string) => {
  const text = readFileSync(file, 'utf8');
  if (!text.includes(from)) throw new Error(`${file}: "${from}" not found`);
  writeFileSync(file, text.replace(from, to));
};
/** The end-of-test screenshot of the cart test. */
const cartShot = (dir: string) => {
  const folder = readdirSync(join(dir, 'test-results')).find((name) => name.includes('cart'));
  if (!folder) throw new Error('no screenshot of the cart test');
  return join(dir, 'test-results', folder, 'test-finished-1.png');
};

const replayOnly = process.argv.includes('--replay-only'); // reuse the scans of the last run
if (replayOnly) Object.assign(steps, JSON.parse(readFileSync(join(WORK, 'capture', 'steps.json'), 'utf8')));
else rmSync(WORK, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
const before = join(WORK, 'before');
const after = join(WORK, 'after');
mkdirSync(OUT, { recursive: true });
const spec = join('tests', 'shop.spec.ts');

// One bookshop per project for the whole run, so no run waits for its server to start and stop.
const servers = ['4190', '4191'].map((port) => spawn(process.execPath, [join(HERE, 'project', 'shop', 'server.mjs')], { env: { ...process.env, PORT: port }, stdio: 'ignore' }));
process.on('exit', () => servers.forEach((server) => server.kill()));
// A taken port would leave the tests running against somebody else's app.
for (const server of servers) server.on('exit', (code) => { if (code !== null) throw new Error(`a bookshop server stopped (exit ${code}); are ports 4190 and 4191 free?`); });

async function scanBoth(): Promise<void> {
  // 1. The project as it was: plain Playwright.
  cpSync(join(HERE, 'project'), before, { recursive: true });
  writeFileSync(join(before, 'package.json'), JSON.stringify({ name: 'bookshop-tests', private: true, type: 'module' }));
  const version = JSON.parse(readFileSync(join(ROOT, 'node_modules/@playwright/test/package.json'), 'utf8')).version;
  const [packed] = await Promise.all([
    run(npm, ['pack', '--pack-destination', quote(WORK)], ROOT),
    run(npm, ['install', '--no-audit', '--no-fund', `@playwright/test@${version}`], before),
  ]);
  log('installed');
  save('plain', await playwright(before, '4190', [], { SHOTS: '1' }));
  cpSync(cartShot(before), join(OUT, 'cart-ok.png'));

  // 2. Install Proofline and make the two changes.
  save('install', await run(npm, ['install', '-D', '--no-audit', '--no-fund', quote(join(WORK, packed.trim().split(/\r?\n/).pop()!))], before));
  edit(join(before, spec), "'@playwright/test'", "'proofline-pw/playwright'");
  edit(join(before, 'playwright.config.ts'), "[['list']]", "[['list'], ['proofline-pw/reporter']]");

  // 3. The same project with the cart test fixed.
  cpSync(before, after, { recursive: true });
  edit(join(after, spec), "'Your cart' })).toBeVisible();\n", `'Your cart' })).toBeVisible();
  await expect(page.getByRole('listitem')).toContainText('Clean Code');
  await expect(page.getByTestId('total')).toHaveText('$30');
`);

  // 4. Coverage, then the fault check. One project at a time, so the times shown are fair ones.
  for (const [dir, port, name] of [[before, '4190', 'before'], [after, '4191', 'after']]) {
    save(`${name}.test`, await playwright(dir, port));
    const start = Date.now();
    save(`${name}.scan`, await proofline(dir, port, ['scan']));
    const seconds = Math.round((Date.now() - start) / 1000);
    if (name === 'before') save('scanTime', seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`);
    save(`${name}.check`, await proofline(dir, port, ['check', '--min-coverage', '20', '--min-proof', '80'], {}, [0, 1]));
    log(`${name} done`);
  }
}
if (!replayOnly) await scanBoth();

// 5. Replay the wrong cart total.
const proof = JSON.parse(readFileSync(join(before, '.proofline', 'report', 'proof-summary.json'), 'utf8'));
const slipped = proof.results.find((r: any) => r.outcome === 'survived' && r.mutant.operator === 'shift-numbers' && r.mutant.pattern.includes('/api/cart'));
if (!slipped) throw new Error('the wrong cart total did not slip through');
save('replayId', slipped.mutant.id);
save('replay', await proofline(before, '4190', ['replay', slipped.mutant.id], { SHOTS: '1' }));
cpSync(cartShot(before), join(OUT, 'cart-broken.png'));

save('specBefore', readFileSync(join(before, spec), 'utf8'));
save('specAfter', readFileSync(join(after, spec), 'utf8'));
servers.forEach((server) => server.kill());
console.log(Object.entries(steps).map(([k, v]) => `### ${k}\n${v}`).join('\n'));
