import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { CoverageSummary, TestCoverageRecord } from '../src/types.ts';

const CLI = resolve('src/cli.ts');
const REPORTER = pathToFileURL(resolve('src/playwright/reporter.ts')).href;

test('scan survives a Playwright run that prints more than 1 MB (chatty webServer)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proofline-cli-'));
  try {
    writeFileSync(join(dir, 'package.json'), '{"name":"fixture","private":true}');
    const pw = join(dir, 'node_modules', '@playwright', 'test');
    mkdirSync(pw, { recursive: true });
    writeFileSync(join(pw, 'package.json'), '{"name":"@playwright/test","version":"0.0.0"}');
    // Fake runner: 2 MB of server log lines on stdout and stderr, no test records.
    writeFileSync(join(pw, 'cli.js'), "const l = 'x'.repeat(1023) + '\\n'; for (let i = 0; i < 2048; i++) { process.stdout.write(l); process.stderr.write(l); }");

    const env = { ...process.env };
    delete env.PROOFLINE_DIR;
    const res = spawnSync(process.execPath, [CLI, 'scan'], { cwd: dir, encoding: 'utf8', env });
    assert.doesNotMatch(res.stderr, /ENOBUFS/);
    assert.match(res.stderr, /Baseline run 1 recorded no tests/);
    assert.equal(res.status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('report and the Playwright reporter share the project coverage file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proofline-config-'));
  try {
    const env = { ...process.env };
    delete env.PROOFLINE_DIR;
    env.PROOFLINE_MODE = 'coverage';
    const config = join(dir, 'proofline.config.json');
    writeFileSync(config, '\uFEFF' + JSON.stringify({
      ignoreViews: ['Skip view'],
      ignoreElements: ['File skip'],
      viewRules: [
        { pattern: '^/settings$', name: 'Account settings' },
        { pattern: '^/private/', name: 'Skip view' },
      ],
    }));
    const control = (name: string) => ({ tag: 'button', role: 'button', name, key: `button|${name}|`, path: 'button' });
    const record: TestCoverageRecord = {
      testId: 'sample', title: 'Sample', file: 'sample.spec.ts', line: 1, status: 'passed',
      views: ['/settings', '/private/console'],
      inventory: {
        '/settings': [control('Save'), control('File skip'), control('Manual skip')],
        '/private/console': [control('Debug')],
      },
      interactions: { '/settings': ['button|Save|'] },
    };
    const raw = join(dir, '.proofline', 'raw', 'coverage');
    mkdirSync(raw, { recursive: true });
    writeFileSync(join(raw, 'sample.json'), JSON.stringify(record));
    const report = join(dir, '.proofline', 'report', 'coverage-summary.json');
    const read = () => JSON.parse(readFileSync(report, 'utf8')) as CoverageSummary;
    const run = (args: string[]) => spawnSync(process.execPath, args, { cwd: dir, env, encoding: 'utf8' });
    const reporter = (options = {}) => run([
      '--input-type=module', '--eval',
      `const { default: Reporter } = await import(${JSON.stringify(REPORTER)}); await new Reporter(${JSON.stringify(options)}).onEnd();`,
    ]);
    const cli = run([CLI, 'report']);
    assert.equal(cli.status, 0, cli.stderr);
    const summary = read();
    assert.equal(summary.schemaVersion, 1);
    assert.equal(summary.tested, 1);
    assert.equal(summary.total, 2);
    assert.deepEqual(summary.views.map(({ view }) => view), ['Account settings']);
    assert.deepEqual(summary.views[0]!.elements.map(({ name }) => name).sort(), ['Manual skip', 'Save']);

    const standard = reporter();
    assert.equal(standard.status, 0, standard.stderr);
    assert.deepEqual({ ...read(), generatedAt: summary.generatedAt }, summary);
    const override = reporter({ ignoreElements: ['Manual skip'] });
    assert.equal(override.status, 0, override.stderr);
    assert.deepEqual(read().views[0]!.elements.map(({ name }) => name).sort(), ['File skip', 'Save']);

    const previous = readFileSync(report, 'utf8');
    writeFileSync(config, JSON.stringify({ viewRules: [{ pattern: '[', name: 'Invalid' }] }));
    const malformed = run([CLI, 'report']);
    assert.equal(malformed.status, 2);
    assert.match(malformed.stderr, /viewRules\[0\]\.pattern is not a valid regular expression/);
    assert.equal(readFileSync(report, 'utf8'), previous);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('summaries from another schema version are ignored: report rebuilds, check fails, replay explains', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proofline-schema-'));
  try {
    const env = { ...process.env };
    delete env.PROOFLINE_DIR;
    const run = (args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, env, encoding: 'utf8' });
    const reportDir = join(dir, '.proofline', 'report');
    mkdirSync(reportDir, { recursive: true });
    // An S1-era coverage summary (no schemaVersion, no neverEnabled) and an old proof summary.
    writeFileSync(join(reportDir, 'coverage-summary.json'), JSON.stringify({ generatedAt: 'x', tests: 1, score: 90, tested: 9, total: 10, views: [] }));
    // The stale proof summary holds fault "abc", so replay finds it only if the version check is skipped.
    const mutant = { id: 'abc', operator: 'http-500', method: 'GET', pattern: 'http://h/api/x', tests: [] };
    writeFileSync(join(reportDir, 'proof-summary.json'), JSON.stringify({
      generatedAt: 'x', score: 95, killed: 19, survived: 1, results: [{ mutant, outcome: 'killed', survivors: [], killers: [], durationMs: 1 }],
    }));

    const report = run(['report']);
    assert.equal(report.status, 0, report.stderr);
    assert.match(report.stderr, /Ignored \.proofline\/report\/proof-summary\.json: schema version missing, this Proofline reads 1\. Run "npx proofline scan" to rebuild it\./);
    const html = readFileSync(join(reportDir, 'index.html'), 'utf8');
    assert.doesNotMatch(html, /95%|19 caught/);

    const check = run(['check', '--min-proof', '0']);
    assert.equal(check.status, 1);
    assert.match(check.stdout, /Fault check: no valid summary, run "npx proofline scan" first \(min 0%\): FAIL/);
    assert.match(check.stderr, /Ignored \.proofline\/report\/proof-summary\.json/);

    const replay = run(['replay', 'abc']);
    assert.equal(replay.status, 2);
    assert.match(replay.stderr, /Ignored \.proofline\/report\/proof-summary\.json/);
    assert.match(replay.stderr, /Fault "abc" not found/);

    // A truncated file is ignored the same way instead of crashing the command.
    writeFileSync(join(reportDir, 'proof-summary.json'), '{"generatedAt": "x", "score"');
    const truncated = run(['report']);
    assert.equal(truncated.status, 0, truncated.stderr);
    assert.match(truncated.stderr, /Ignored \.proofline\/report\/proof-summary\.json: not valid JSON\. Run "npx proofline scan" to rebuild it\./);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the report names missing data at the top instead of showing stale numbers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proofline-notice-'));
  try {
    const env = { ...process.env };
    delete env.PROOFLINE_DIR;
    const run = (args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, env, encoding: 'utf8' });
    const reportDir = join(dir, '.proofline', 'report');
    mkdirSync(reportDir, { recursive: true });
    // A current-version coverage summary from an earlier run, but no raw records any more.
    writeFileSync(join(reportDir, 'coverage-summary.json'), JSON.stringify({
      schemaVersion: 1, generatedAt: 'x', tests: 1, testsExcluded: 0, score: 77, tested: 7, total: 9, neverEnabled: 0, views: [],
    }));
    writeFileSync(join(reportDir, 'proof-summary.json'), JSON.stringify({ generatedAt: 'x', score: 95, killed: 19, survived: 1, results: [] }));
    const report = run(['report']);
    assert.equal(report.status, 0, report.stderr);
    assert.match(report.stderr, /No coverage records in \.proofline\/raw\/coverage/);
    assert.equal(existsSync(join(reportDir, 'coverage-summary.json')), false, 'stale coverage summary removed');
    const html = readFileSync(join(reportDir, 'index.html'), 'utf8');
    assert.match(html, /<div class="notices" role="note"><p>No coverage records in \.proofline\/raw\/coverage, so this report shows no UI coverage/);
    assert.match(html, /<p>Ignored \.proofline\/report\/proof-summary\.json: schema version missing/);
    assert.doesNotMatch(html, /77%|95%/);
    assert.match(readFileSync(join(reportDir, 'summary.md'), 'utf8'), /> No coverage records in/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a coverage run that records nothing clears the earlier coverage summary and says so', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proofline-empty-run-'));
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, PROOFLINE_MODE: 'coverage' };
    delete env.PROOFLINE_DIR;
    const reportDir = join(dir, '.proofline', 'report');
    mkdirSync(reportDir, { recursive: true });
    writeFileSync(join(reportDir, 'coverage-summary.json'), JSON.stringify({
      schemaVersion: 1, generatedAt: 'x', tests: 1, testsExcluded: 0, score: 77, tested: 7, total: 9, neverEnabled: 0, views: [],
    }));
    const run = spawnSync(process.execPath, [
      '--input-type=module', '--eval',
      `const { default: Reporter } = await import(${JSON.stringify(REPORTER)}); const r = new Reporter(); r.onBegin(); await r.onEnd();`,
    ], { cwd: dir, env, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /No coverage recorded in this run/);
    assert.equal(existsSync(join(reportDir, 'coverage-summary.json')), false);
    assert.match(readFileSync(join(reportDir, 'index.html'), 'utf8'), /<div class="notices" role="note"><p>No coverage recorded in this run/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a report with a fault check but no coverage says why the coverage section is missing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proofline-nocov-'));
  try {
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.PROOFLINE_DIR;
    const WRITE = pathToFileURL(resolve('src/report/write.ts')).href;
    const PLAN = pathToFileURL(resolve('src/proof/plan.ts')).href;
    const run = spawnSync(process.execPath, [
      '--input-type=module', '--eval',
      `const { writeReport } = await import(${JSON.stringify(WRITE)}); const { summarizeProof } = await import(${JSON.stringify(PLAN)}); writeReport({ proof: summarizeProof([]) });`,
    ], { cwd: dir, env, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.match(readFileSync(join(dir, '.proofline', 'report', 'index.html'), 'utf8'), /No UI coverage summary yet/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('init prints the published proofline-pw imports and reporter', () => {
  const res = spawnSync(process.execPath, [CLI, 'init'], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /from 'proofline-pw\/playwright'/);
  assert.match(res.stdout, /\['proofline-pw\/reporter'\]/);
});
