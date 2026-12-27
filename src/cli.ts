#!/usr/bin/env node
/**
 * proofline <command>
 *
 *   report                     rebuild the HTML report from .proofline/raw
 *   merge <dir>...             combine coverage records from CI shards, then rebuild the report
 *   scan [opts] [-- pw args]   fault check: baseline run, then one targeted run per injected fault
 *   replay <mutantId> [--all]  re-run one fault headed: the tests that stayed green (--all: every test)
 *   check [--min-coverage N] [--min-proof N]   CI gate, exits 1 below thresholds
 *   init                       print the two lines to add to your project
 *
 * Zero runtime dependencies on purpose: node:util parseArgs, node:child_process.
 */
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { aggregateCoverage } from './coverage/aggregate.ts';
import { loadConfig, loadCoverageConfig, scanExcludes } from './config.ts';
import { applyRecheck, replayTargets, baselineTextHashes, flakyInBaseline, notRunResult, timeLeftNote, withinBudget, judgeMutant, stableBaseline, plannedResult, planMutants, proofHeadline, recheckTargets, pathOf, skippedEndpoints, skippedNote, summarizeProof } from './proof/plan.ts';
import { DEFAULT_OPERATORS, OPERATORS } from './proof/operators.ts';
import { loadSummaries, writeReport } from './report/write.ts';
import { displayPath, paths, readJsonDir, resetDir } from './util/store.ts';
import { MergeError, mergeCoverage, resolveSource, sameFolder } from './util/merge.ts';
import type { MutantHitRecord, MutantResult, OperatorId, TestCoverageRecord, TestNetworkRecord, TestRef } from './types.ts';

const argv = process.argv.slice(2);
const dashDash = argv.indexOf('--');
const own = dashDash === -1 ? argv : argv.slice(0, dashDash);
const passThrough = dashDash === -1 ? [] : argv.slice(dashDash + 1);
const [command, ...rest] = own;

function playwrightCommand(): { cmd: string; prefix: string[]; shell: boolean } {
  // Resolve the project's own Playwright so versions always match. Works on Windows without .cmd shims.
  try {
    const req = createRequire(join(process.cwd(), 'package.json'));
    const cli = req.resolve('@playwright/test/cli');
    return { cmd: process.execPath, prefix: [cli], shell: false };
  } catch {
    return { cmd: process.platform === 'win32' ? 'npx.cmd' : 'npx', prefix: ['playwright'], shell: process.platform === 'win32' };
  }
}

function runPlaywright(args: string[], env: Record<string, string>, inherit = false): number {
  const pw = playwrightCommand();
  // Results come back through files, so output is never read. 'pipe' would buffer it and
  // crash with ENOBUFS once a chatty webServer passes spawnSync's 1 MB limit.
  const res = spawnSync(pw.cmd, [...pw.prefix, 'test', ...args], {
    stdio: inherit ? 'inherit' : 'ignore',
    env: { ...process.env, ...env },
    shell: pw.shell,
  });
  if (res.error) throw res.error;
  return res.status ?? 1;
}

function cmdReport(): void {
  let options: ReturnType<typeof loadCoverageConfig>;
  try {
    options = loadCoverageConfig();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
    return;
  }
  const records = readJsonDir<TestCoverageRecord>(paths.coverage);
  const coverage = records.length ? aggregateCoverage(records, options) : undefined;
  // With no records, an older coverage summary would be shown as if it were current.
  const empty = `No coverage records in ${displayPath(paths.coverage)}, so this report shows no UI coverage. Run your Playwright tests first.`;
  if (!records.length) console.error(`[proofline] ${empty}`);
  const file = coverage ? writeReport({ coverage }) : writeReport({ clearCoverage: true }, undefined, [empty]);
  console.log(`Report: ${displayPath(file)}`);
}

function cmdMerge(): void {
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { 'allow-empty': { type: 'boolean' } } });
  if (!positionals.length) {
    console.error('Usage: proofline merge [--allow-empty] <dir>...   (each a .proofline folder or its raw/ folder, one per CI shard)');
    process.exit(2);
  }
  // Check the config before writing anything, so an invalid file never leaves a half-done merge.
  try {
    loadCoverageConfig();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  let result: ReturnType<typeof mergeCoverage>;
  try {
    const sources = positionals.map(resolveSource).filter((s) => !sameFolder(s.coverage, paths.coverage));
    if (!sources.length) throw new MergeError('Nothing to merge: every folder given is the target itself.');
    result = mergeCoverage(sources, paths.coverage, { allowEmpty: values['allow-empty'] });
  } catch (error) {
    if (!(error instanceof MergeError)) throw error;
    console.error(error.message);
    process.exit(2);
  }
  for (const s of result.perSource) console.log(`   ${displayPath(resolve(s.given))}: ${plural(s.records, 'record')}`);
  const notes = [
    ...(result.identical ? [`${result.identical} identical ${result.identical === 1 ? 'copy' : 'copies'} counted once`] : []),
    ...(result.replaced ? [`replaced ${plural(result.replaced, 'earlier record')}`] : []),
  ];
  console.log(`Merged ${plural(result.copied, 'coverage record')} into ${displayPath(paths.coverage)}${notes.length ? ` (${notes.join('; ')})` : ''}. Fault checks are not merged: run "npx proofline scan" in one job.`);
  if (loadSummaries(() => {}).proof) {
    console.log(`The report still shows the fault check from the last scan in ${displayPath(paths.root)}, not from these shards.`);
  }
  cmdReport();
}

/** Up to 10 quoted titles, then how many more. */
function listTitles(tests: TestRef[]): string {
  const shown = tests.slice(0, 10).map((t) => `"${t.title}"`).join(', ');
  return tests.length > 10 ? `${shown} and ${tests.length - 10} more` : shown;
}

/** Endpoints that only flaky tests call get no fault; say which, so the fault check's reach stays visible. */
function onlyFlakyNote(baseline: TestNetworkRecord[]): string {
  const stable = new Set(baseline.filter((r) => r.status === 'passed').flatMap((r) => r.endpoints.map((e) => e.key)));
  const only = [...new Set(baseline.filter((r) => r.status === 'flaky').flatMap((r) => r.endpoints).filter((e) => !stable.has(e.key)).map((e) => `${e.method} ${pathOf(e.pattern)}`))].sort();
  return only.length ? `. ${only.length} ${only.length === 1 ? 'endpoint only they call gets' : 'endpoints only they call get'} no fault: ${only.join(', ')}` : '';
}

function cmdScan(): void {
  const { values } = parseArgs({
    args: rest,
    options: {
      'max-mutants': { type: 'string', default: '60' },
      operators: { type: 'string' },
      include: { type: 'string', multiple: true },
      exclude: { type: 'string', multiple: true },
      workers: { type: 'string', default: '2' },
      'baseline-runs': { type: 'string', default: '2' },
      budget: { type: 'string' },
      'min-proof': { type: 'string' },
    },
  });
  const operators = (values.operators?.split(',').map((s) => s.trim()) ?? DEFAULT_OPERATORS) as OperatorId[];
  for (const op of operators) if (!OPERATORS[op]) throw new Error(`Unknown operator "${op}". Known: ${Object.keys(OPERATORS).join(', ')}`);
  let ignoreEndpoints: string[];
  try {
    ignoreEndpoints = loadConfig().ignoreEndpoints;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }

  // Every numeric option is checked before the baseline, which can take many minutes.
  const maxMutants = Number(values['max-mutants']);
  if (!Number.isInteger(maxMutants) || maxMutants < 1) {
    console.error(`--max-mutants must be a whole number of at least 1, got "${values['max-mutants']}".`);
    process.exit(2);
  }
  const budget = values.budget === undefined ? undefined : Number(values.budget);
  if (budget !== undefined && !(budget > 0)) {
    console.error(`--budget must be a number of minutes above 0, got "${values.budget}".`);
    process.exit(2);
  }
  const scanStarted = Date.now();
  const baselineRuns = Number(values['baseline-runs']);
  if (!Number.isInteger(baselineRuns) || baselineRuns < 1) {
    console.error(`--baseline-runs must be a whole number of at least 1, got "${values['baseline-runs']}".`);
    process.exit(2);
  }
  // The baseline runs twice by default: a test whose result differs is flaky before any fault.
  const runs: TestNetworkRecord[][] = [];
  for (let run = 1; run <= baselineRuns; run++) {
    console.log(`1/3 Baseline run${baselineRuns > 1 ? ` ${run} of ${baselineRuns}` : ''}: recording which APIs each test depends on…`);
    resetDir(paths.network);
    runPlaywright(['--reporter=dot', '--retries=0', `--workers=${values.workers}`, ...passThrough], { PROOFLINE_MODE: 'record' });
    const records = readJsonDir<TestNetworkRecord>(paths.network);
    if (!records.length) {
      // An empty run (web server did not start, crash) would make every test look flaky.
      console.error(`Baseline run ${run} recorded no tests. Check that the app starts and that tests import { test } from "proofline-pw/playwright".`);
      process.exit(2);
    }
    runs.push(records);
  }
  const flaky = flakyInBaseline(runs);
  const baseline = stableBaseline(runs, flaky);
  const baselineText = baselineTextHashes(runs);
  if (flaky.length) {
    console.log(`   ${flaky.length} ${flaky.length === 1 ? 'test was' : 'tests were'} flaky in the baseline and will not judge any fault: ${listTitles(flaky)}${onlyFlakyNote(baseline)}`);
  }
  const passing = baseline.filter((b) => b.status === 'passed');
  if (!passing.length) {
    console.error('No passing tests recorded. Check that tests import { test } from "proofline-pw/playwright" and pass on their own.');
    process.exit(2);
  }

  const exclude = scanExcludes(values.exclude, ignoreEndpoints);
  const mutants = planMutants(baseline, {
    operators,
    maxMutants,
    include: values.include,
    exclude,
  });
  const skipped = skippedNote(skippedEndpoints(baseline, exclude, values.include));
  console.log(`2/3 Planned ${mutants.length} faults across ${new Set(mutants.map((m) => m.pattern)).size} endpoints for ${passing.length} passing tests.${skipped}`);

  const results: MutantResult[] = [];
  // The budget counts from the start of the scan, baseline runs included.
  const faultsStarted = Date.now();
  let faultsRun = 0;
  const toRun = mutants.filter((m) => !plannedResult(m)).length;
  mutants.forEach((m, i) => {
    const path = pathOf(m.pattern);
    const planned = plannedResult(m);
    if (!planned && !withinBudget(scanStarted, budget)) {
      results.push(notRunResult(m, budget!));
      console.log(`   [${i + 1}/${mutants.length}] ${m.method} ${path} ${OPERATORS[m.operator].label}: not run, scan budget of ${budget} min used up`);
      return;
    }
    if (planned) {
      results.push(planned);
      console.log(`   [${i + 1}/${mutants.length}] ${m.method} ${path} ${OPERATORS[m.operator].label}: not applicable, ${planned.reason}`);
      return;
    }
    const started = Date.now();
    const runFault = (tests: TestRef[]) => {
      resetDir(paths.mutant(m.id));
      const targets = [...new Set(tests.map((t) => `${t.file}:${t.line}`))];
      runPlaywright(['--reporter=dot', '--retries=0', `--workers=${values.workers}`, ...passThrough, ...targets], {
        PROOFLINE_MODE: 'mutant',
        PROOFLINE_MUTANT: JSON.stringify(m),
      });
      return readJsonDir<MutantHitRecord>(paths.mutant(m.id));
    };
    let result = judgeMutant(m, runFault(m.tests), 0, baselineText);
    // A catch by 1 or 2 tests is re-run once with the same fault: a flaky failure is not a catch.
    const recheck = recheckTargets(result);
    if (recheck.length) result = applyRecheck(result, runFault(recheck));
    result = { ...result, durationMs: Date.now() - started };
    results.push(result);
    faultsRun++;
    const left = timeLeftNote(faultsRun, toRun, Date.now() - faultsStarted, budget === undefined ? undefined : budget * 60_000 - (Date.now() - scanStarted));
    console.log(`   [${i + 1}/${mutants.length}] ${m.method} ${path} ${OPERATORS[m.operator].label}: ${result.outcome}${result.outcome === 'unstable' || result.outcome === 'no-visible-effect' ? ` (${result.reason})` : ''}${left}`);
  });

  const proof = summarizeProof(results, { flakyInBaseline: flaky, startedAt: scanStarted });
  const file = writeReport({ proof });
  console.log(`3/3 ${proofHeadline(proof)}`);
  console.log(`Report: ${displayPath(file)}`);
  if (values['min-proof'] && proof.score < Number(values['min-proof'])) {
    console.error(`Fault check ${proof.score}% is below --min-proof ${values['min-proof']}`);
    process.exit(1);
  }
}

function cmdReplay(): void {
  const { values: opts, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { all: { type: 'boolean' } } });
  const id = positionals[0];
  const { proof } = loadSummaries();
  const result = proof?.results.find((r) => r.mutant.id === id);
  if (!result) {
    console.error(`Fault "${id}" not found. Run "proofline scan" first, then copy an id from the report.`);
    process.exit(2);
  }
  const m = result.mutant;
  console.log(`Replaying ${m.method} ${m.pattern} with "${OPERATORS[m.operator].label}" (headed)…`);
  const tests = replayTargets(result, opts.all);
  if (!opts.all && result.survivors.length && result.survivors.length < m.tests.length) console.log(`Running the ${tests.length} ${tests.length === 1 ? 'test that stayed' : 'tests that stayed'} green with this fault; add --all for every test that calls the endpoint.`);
  const targets = [...new Set(tests.map((t) => `${t.file}:${t.line}`))];
  const code = runPlaywright(['--headed', '--retries=0', '--workers=1', ...passThrough, ...targets], {
    PROOFLINE_MODE: 'mutant',
    PROOFLINE_MUTANT: JSON.stringify(m),
  }, true);
  process.exit(code);
}

function cmdCheck(): void {
  const { values } = parseArgs({ args: rest, options: { 'min-coverage': { type: 'string' }, 'min-proof': { type: 'string' } } });
  const { coverage, proof } = loadSummaries();
  let failed = false;
  // A missing or ignored summary never passes the gate, even at min 0, and never prints a made-up 0%.
  if (values['min-coverage']) {
    const ok = coverage !== undefined && coverage.score >= Number(values['min-coverage']);
    console.log(coverage
      ? `UI coverage ${coverage.score}% (min ${values['min-coverage']}%): ${ok ? 'ok' : 'FAIL'}`
      : `UI coverage: no valid summary, run your Playwright tests first (min ${values['min-coverage']}%): FAIL`);
    failed ||= !ok;
  }
  if (values['min-proof']) {
    const ok = proof !== undefined && proof.score >= Number(values['min-proof']);
    console.log(proof
      ? `Fault check ${proof.score}% (min ${values['min-proof']}%): ${ok ? 'ok' : 'FAIL'}`
      : `Fault check: no valid summary, run "npx proofline scan" first (min ${values['min-proof']}%): FAIL`);
    failed ||= !ok;
  }
  process.exit(failed ? 1 : 0);
}

function cmdInit(): void {
  console.log(`Two changes and you're done:

1. In your tests, change the import:
     import { test, expect } from 'proofline-pw/playwright';

2. In playwright.config.ts, add the reporter:
     reporter: [['list'], ['proofline-pw/reporter']],

Then:
  npx playwright test        -> UI coverage report in .proofline/report/index.html
  npx proofline scan         -> adds the fault check
  npx proofline check --min-coverage 50 --min-proof 70   -> CI gate`);
}

const commands: Record<string, () => void> = { report: cmdReport, merge: cmdMerge, scan: cmdScan, replay: cmdReplay, check: cmdCheck, init: cmdInit };
const run = commands[command ?? ''];
if (!run) {
  console.log('Usage: proofline <report|merge|scan|replay|check|init>');
  console.log('The coverage reporter, report and scan read optional proofline.config.json from the working directory; scan exits 2 if it is invalid.');
  process.exit(command ? 2 : 0);
}
run();
