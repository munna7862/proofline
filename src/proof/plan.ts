import { shortHash } from '../util/normalize.ts';
import { DEFAULT_OPERATORS, OPERATORS } from './operators.ts';
import { SUMMARY_SCHEMA_VERSION } from '../types.ts';
import type {
  Mutant,
  MutantHitRecord,
  MutantResult,
  OperatorId,
  ProofSummary,
  TestNetworkRecord,
  TestRef,
} from '../types.ts';

export interface PlanOptions {
  operators?: OperatorId[];
  /** Hard cap on mutants. Selection is deterministic (see capMutants), never random. */
  maxMutants?: number;
  /** Only endpoints whose pattern includes one of these substrings */
  include?: string[];
  /** Skip endpoints whose pattern includes one of these substrings (`--exclude`, `ignoreEndpoints`). Infrastructure transports are always skipped. */
  exclude?: string[];
}

/**
 * Development and realtime transports the app's own code never calls directly: socket
 * polling and hot-reload channels. Breaking them tests nothing the user wrote.
 */
export const INFRASTRUCTURE_PATHS: RegExp[] = [
  /\/socket\.io(?:\/|$)/,
  /\/sockjs-node(?:\/|$)/,
  /\/__vite/,
  /\/@vite\//,
  /\/__webpack_hmr(?:\/|$)/,
  /\/_next\/webpack-hmr(?:\/|$)/,
  /\.hot-update\./,
];

/** The path of an endpoint pattern (origin + normalized path), or the pattern itself if it is not a URL. */
export function pathOf(pattern: string): string {
  try {
    return new URL(pattern).pathname;
  } catch {
    return pattern;
  }
}

/** True when an endpoint pattern (origin + normalized path, no trailing slash) is a known infrastructure transport. */
export function isInfrastructureEndpoint(pattern: string): boolean {
  const path = pathOf(pattern);
  return INFRASTRUCTURE_PATHS.some((p) => p.test(path));
}

/**
 * Distinct endpoint patterns that passing baseline tests called but the planner skips, sorted:
 * infrastructure transports, and endpoints matching an exclude substring. Shown on the scan line
 * so the fault check's reach stays visible.
 */
export function skippedEndpoints(baseline: TestNetworkRecord[], exclude: string[] = [], include: string[] = []): { infrastructure: string[]; excluded: string[] } {
  const infrastructure = new Set<string>();
  const excluded = new Set<string>();
  for (const rec of baseline) {
    if (rec.status && rec.status !== 'passed') continue;
    for (const ep of rec.endpoints) {
      if (isInfrastructureEndpoint(ep.pattern)) infrastructure.add(ep.pattern);
      else if ((!include.length || include.some((s) => ep.pattern.includes(s))) && exclude.some((s) => ep.pattern.includes(s))) excluded.add(ep.pattern);
    }
  }
  return { infrastructure: [...infrastructure].sort(), excluded: [...excluded].sort() };
}

/** The scan line's note on skipped endpoints, empty when nothing was skipped. */
export function skippedNote(skipped: { infrastructure: string[]; excluded: string[] }): string {
  const part = (list: string[], what: string) =>
    `${what} ${list.length} ${list.length === 1 ? 'endpoint' : 'endpoints'} (${list.map(pathOf).join(', ')})`;
  const parts = [
    ...(skipped.infrastructure.length ? [part(skipped.infrastructure, 'Skipped infrastructure:')] : []),
    ...(skipped.excluded.length ? [part(skipped.excluded, 'Excluded by --exclude or ignoreEndpoints:')] : []),
  ];
  return parts.length ? ` ${parts.join('. ')}.` : '';
}

/**
 * Tests whose result differs between baseline runs (S6-T2), or that are missing from one of them:
 * flaky before any fault, so they never judge one. Sorted by title.
 */
export function flakyInBaseline(runs: TestNetworkRecord[][]): TestRef[] {
  if (runs.length < 2) return [];
  const byTest = new Map<string, { ref: TestRef; statuses: (string | undefined)[] }>();
  runs.forEach((run, i) => {
    for (const rec of run) {
      const entry = byTest.get(rec.testId) ?? { ref: { testId: rec.testId, title: rec.title, file: rec.file, line: rec.line }, statuses: Array(runs.length).fill('missing') };
      // Failing the same way or another way is still failing: only pass/fail/skip differences count.
      entry.statuses[i] = rec.status === 'passed' || rec.status === 'skipped' ? rec.status : 'failed';
      byTest.set(rec.testId, entry);
    }
  });
  return [...byTest.values()]
    .filter(({ statuses }) => new Set(statuses).size > 1)
    .map(({ ref }) => ref)
    .sort((a, b) => byCodePoint(a.title, b.title) || byCodePoint(a.testId, b.testId));
}

/** Locale-independent order, so the same suite plans the same faults on every machine. */
const byCodePoint = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The first baseline run with flaky tests marked, so planning and judging skip them. */
export function stableBaseline(runs: TestNetworkRecord[][], flaky: TestRef[] = flakyInBaseline(runs)): TestNetworkRecord[] {
  const ids = new Set(flaky.map((t) => t.testId));
  return (runs[0] ?? []).map((rec) => (ids.has(rec.testId) ? { ...rec, status: 'flaky' } : rec));
}

/** Faults that turn a response into a failure. On an endpoint that already fails they change nothing. */
const FAILURE_OPERATORS = new Set<OperatorId>(['http-500', 'network-fail']);

/** Reason text when every baseline response was an error, else undefined. Mixed endpoints are still faulted. */
export function alreadyFailing(statuses: number[]): string | undefined {
  if (!statuses.length || statuses.some((s) => s < 400)) return undefined;
  return `already failing in baseline (${[...new Set(statuses)].sort((a, b) => a - b).join(', ')})`;
}

/** The result for a mutant the planner already ruled out, so the scan loop can skip running it. */
export function plannedResult(mutant: Mutant): MutantResult | undefined {
  if (!mutant.notApplicable) return undefined;
  return { mutant, outcome: 'not-applicable', reason: mutant.notApplicable, survivors: [], killers: [], durationMs: 0 };
}

/** Baseline records -> mutants. Only tests that PASSED the baseline are used. */
export function planMutants(baseline: TestNetworkRecord[], opts: PlanOptions = {}): Mutant[] {
  const operators = opts.operators ?? DEFAULT_OPERATORS;
  const byEndpoint = new Map<
    string,
    { method: string; pattern: string; json: boolean; tests: TestRef[]; statuses: Set<number>; statusKnown: boolean }
  >();

  for (const rec of baseline) {
    if (rec.status && rec.status !== 'passed') continue;
    const ref: TestRef = { testId: rec.testId, title: rec.title, file: rec.file, line: rec.line };
    for (const ep of rec.endpoints) {
      if (isInfrastructureEndpoint(ep.pattern)) continue;
      if (opts.include?.length && !opts.include.some((s) => ep.pattern.includes(s))) continue;
      if (opts.exclude?.some((s) => ep.pattern.includes(s))) continue;
      const entry = byEndpoint.get(ep.key) ?? {
        method: ep.method,
        pattern: ep.pattern,
        json: false,
        tests: [],
        statuses: new Set<number>(),
        statusKnown: true,
      };
      entry.json ||= ep.json;
      // A record without statuses (older baseline) makes the endpoint's status unknown: never n/a.
      if (ep.statuses?.length) for (const s of ep.statuses) entry.statuses.add(s);
      else entry.statusKnown = false;
      if (!entry.tests.some((t) => t.testId === ref.testId)) entry.tests.push(ref);
      byEndpoint.set(ep.key, entry);
    }
  }

  const mutants: Mutant[] = [];
  for (const [key, ep] of byEndpoint) {
    const failing = alreadyFailing(ep.statusKnown ? [...ep.statuses] : []);
    for (const opId of operators) {
      const op = OPERATORS[opId];
      if (op.needsJson && !ep.json) continue;
      const mutant: Mutant = {
        id: shortHash(`${key}|${opId}`),
        operator: opId,
        method: ep.method,
        pattern: ep.pattern,
        tests: ep.tests,
      };
      if (failing && FAILURE_OPERATORS.has(opId)) mutant.notApplicable = failing;
      mutants.push(mutant);
    }
  }
  const chosen = opts.maxMutants ? capMutants(mutants, opts.maxMutants, operators) : mutants;
  return chosen.sort((a, b) => a.pattern.localeCompare(b.pattern) || a.operator.localeCompare(b.operator));
}

/**
 * The faults a capped scan runs (S6-T3): endpoints that more tests depend on first (then by
 * pattern and method), one operator per endpoint per round in the given operator order, with
 * faults already known to be not applicable last, until the cap. Deterministic, and every endpoint gets a fault before any gets a second one.
 */
export function capMutants(mutants: Mutant[], max: number, operators: OperatorId[] = DEFAULT_OPERATORS): Mutant[] {
  const byEndpoint = new Map<string, Mutant[]>();
  for (const m of mutants) {
    const key = `${m.method} ${m.pattern}`;
    byEndpoint.set(key, [...(byEndpoint.get(key) ?? []), m]);
  }
  const rank = (op: OperatorId) => (operators.indexOf(op) + operators.length + 1) % (operators.length + 1);
  const queues = [...byEndpoint.values()]
    // Faults already known to be not applicable cost nothing but would take a slot: they come last.
    .map((list) => [...list].sort((a, b) => Number(!!a.notApplicable) - Number(!!b.notApplicable) || rank(a.operator) - rank(b.operator) || byCodePoint(a.operator, b.operator)))
    .sort((a, b) => b[0]!.tests.length - a[0]!.tests.length || byCodePoint(a[0]!.pattern, b[0]!.pattern) || byCodePoint(a[0]!.method, b[0]!.method));
  const chosen: Mutant[] = [];
  for (let round = 0; chosen.length < max; round++) {
    let added = false;
    for (const queue of queues) {
      if (chosen.length >= max) break;
      const m = queue[round];
      if (m) {
        chosen.push(m);
        added = true;
      }
    }
    if (!added) break;
  }
  return chosen;
}

/**
 * Each test's visible-text hash at the end of the baseline, when it is the same in every
 * baseline run (S6-T1). A test whose end text changes from run to run (a clock, a random tip)
 * has no entry, so its faults are never triaged as "no visible effect".
 */
export function baselineTextHashes(runs: TestNetworkRecord[][]): Map<string, string> {
  const hashes = new Map<string, string>();
  const unstable = new Set<string>();
  for (const run of runs) {
    for (const rec of run) {
      if (rec.status !== 'passed' || !rec.textHash) {
        unstable.add(rec.testId);
        continue;
      }
      const prev = hashes.get(rec.testId);
      if (prev !== undefined && prev !== rec.textHash) unstable.add(rec.testId);
      hashes.set(rec.testId, rec.textHash);
    }
  }
  for (const id of unstable) hashes.delete(id);
  return hashes;
}

/**
 * Decide the outcome of one mutant from the per-test hit records. With baseline text hashes, a
 * fault that would slip through is "no visible effect" when every test that received the changed
 * response ended on exactly the page text it ended on in the baseline (S6-T1).
 */
export function judgeMutant(mutant: Mutant, allHits: MutantHitRecord[], durationMs: number, baselineText?: Map<string, string>): MutantResult {
  // A fault run targets file:line, which can also run other tests (another Playwright project,
  // tests generated in a loop). Only the planned tests judge: a flaky or failing-baseline test never does.
  const planned = new Set(mutant.tests.map((t) => t.testId));
  const hits = allHits.filter((h) => planned.has(h.testId));
  const relevant = hits.filter((h) => h.hit);
  if (hits.length === 0) {
    return { mutant, outcome: 'error', survivors: [], killers: [], durationMs };
  }
  if (relevant.length === 0) {
    return { mutant, outcome: 'not-reached', survivors: [], killers: [], durationMs };
  }
  if (!relevant.some((h) => h.changed)) {
    return { mutant, outcome: 'not-applicable', reason: 'no data of that kind in the response', survivors: [], killers: [], durationMs };
  }
  const ref = (h: MutantHitRecord): TestRef => ({ testId: h.testId, title: h.title, file: h.file, line: h.line });
  const killers = relevant.filter((h) => h.status !== 'passed' && h.status !== 'skipped').map(ref);
  const receivers = relevant.filter((h) => h.status === 'passed' && h.changed);
  const survivors = receivers.map(ref);
  if (!killers.length && baselineText && receivers.length &&
      receivers.every((h) => h.textHash !== undefined && h.textHash === baselineText.get(h.testId))) {
    return {
      mutant, outcome: 'no-visible-effect', survivors, killers, durationMs,
      reason: 'every test that received it ended on the same page text as in the baseline',
    };
  }
  return {
    mutant,
    outcome: killers.length > 0 ? 'killed' : 'survived',
    survivors,
    killers,
    durationMs,
  };
}

/** A fault caught by this many tests or fewer has its killers re-run once to rule out a flaky catch. */
export const RECHECK_MAX_KILLERS = 2;

/**
 * The tests to re-run once with the same fault (retries 0) before trusting a catch:
 * the killers of a fault caught by 1 or 2 tests. Faults caught by 3+ tests are not
 * re-checked (cost); every other outcome needs no re-run.
 */
export function recheckTargets(result: MutantResult): TestRef[] {
  if (result.outcome !== 'killed' || result.killers.length > RECHECK_MAX_KILLERS) return [];
  return result.killers;
}

/**
 * Applies the re-run of the killers (founder rule S3-T4). If any killer passed with the same
 * fault still active, the catch was a flaky failure: the fault is "unstable", outside the score.
 * A re-run that recorded nothing (crash, no results) leaves the catch as it was.
 */
export function applyRecheck(result: MutantResult, rerun: MutantHitRecord[]): MutantResult {
  const killerIds = new Set(recheckTargets(result).map((t) => t.testId));
  const passed = rerun.filter((h) => killerIds.has(h.testId) && h.status === 'passed');
  if (!passed.length) return result;
  const names = [...new Set(passed.map((h) => `"${h.title}"`))].sort().join(', ');
  return { ...result, outcome: 'unstable', reason: `flaky test: ${names} passed on re-run` };
}

/** The result for a planned fault the scan did not start because its time budget ran out (S6-T4). */
export function notRunResult(mutant: Mutant, budgetMinutes: number): MutantResult {
  return { mutant, outcome: 'not-run', reason: `scan budget of ${budgetMinutes} min used up`, survivors: [], killers: [], durationMs: 0 };
}

/** True when the next fault may start: no budget, or time left in it. */
export function withinBudget(startedAt: number, budgetMinutes: number | undefined, now = Date.now()): boolean {
  return budgetMinutes === undefined || now - startedAt < budgetMinutes * 60_000;
}

/**
 * The progress estimate after `done` of `total` faults: the average time per fault run so far
 * times the faults left, capped at the budget left, rounded up to whole minutes. Empty until one
 * fault has run.
 */
export function timeLeftNote(done: number, total: number, elapsedMs: number, budgetLeftMs?: number): string {
  if (done <= 0 || done >= total || elapsedMs <= 0) return '';
  // With a budget, the scan stops when it runs out, whatever is left to do.
  const estimate = Math.min((elapsedMs / done) * (total - done), budgetLeftMs ?? Infinity);
  const minutes = Math.max(1, Math.ceil(estimate / 60_000));
  return `, about ${minutes} min left`;
}

/**
 * The tests `replay` runs (S7-T2): the ones that stayed green with the fault, which is what a
 * lead wants to watch; every planned test with `all`, or when none stayed green.
 */
export function replayTargets(result: MutantResult, all = false): TestRef[] {
  return !all && result.survivors.length ? result.survivors : result.mutant.tests;
}

type Strength = { test: TestRef; faults: number; caught: number };

/** Weakest test first: lowest share caught, then most faults, then title, file, line, id. Deterministic. */
export function weakestFirst(a: Strength, b: Strength): number {
  const cmp = (x: string | number, y: string | number) => (x < y ? -1 : x > y ? 1 : 0);
  return a.caught / a.faults - b.caught / b.faults || b.faults - a.faults || cmp(a.test.title, b.test.title) ||
    cmp(a.test.file, b.test.file) || cmp(a.test.line, b.test.line) || cmp(a.test.testId, b.test.testId);
}

/** One-line CLI result. A score over zero judged faults is meaningless, so it reads "n/a" instead of 0%. */
export function proofHeadline(p: ProofSummary): string {
  const na = (p.noVisibleEffect ? `, ${p.noVisibleEffect} no visible effect` : '') + (p.notRun ? `, ${p.notRun} not run (budget)` : '') + (p.unstable ? `, ${p.unstable} unstable` : '') + (p.notApplicable ? `, ${p.notApplicable} not applicable` : '');
  if (p.killed + p.survived === 0) return `Fault check n/a (0 judged)${na}.`;
  return `Fault check ${Math.round(p.score)}%: ${p.killed} caught, ${p.survived} slipped through${na}.`;
}

export function summarizeProof(results: MutantResult[], extra: { flakyInBaseline?: TestRef[]; startedAt?: number } = {}): ProofSummary {
  const count = (o: MutantResult['outcome']) => results.filter((r) => r.outcome === o).length;
  const killed = count('killed');
  const survived = count('survived');

  const weak = new Map<string, { test: TestRef; survivedFaults: number }>();
  for (const r of results) {
    // A fault nobody could see is not one a test let through.
    if (r.outcome === 'no-visible-effect') continue;
    for (const t of r.survivors) {
      const entry = weak.get(t.testId) ?? { test: t, survivedFaults: 0 };
      entry.survivedFaults++;
      weak.set(t.testId, entry);
    }
  }

  const strength = new Map<string, { test: TestRef; faults: number; caught: number }>();
  for (const r of results) {
    if (r.outcome !== 'killed' && r.outcome !== 'survived') continue;
    for (const t of r.killers) {
      const e = strength.get(t.testId) ?? { test: t, faults: 0, caught: 0 };
      e.faults++;
      e.caught++;
      strength.set(t.testId, e);
    }
    for (const t of r.survivors) {
      const e = strength.get(t.testId) ?? { test: t, faults: 0, caught: 0 };
      e.faults++;
      strength.set(t.testId, e);
    }
  }

  return {
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    ...(extra.startedAt === undefined ? {} : { startedAt: new Date(extra.startedAt).toISOString() }),
    score: killed + survived ? Math.round((killed / (killed + survived)) * 1000) / 10 : 0,
    killed,
    survived,
    unstable: count('unstable'),
    noVisibleEffect: count('no-visible-effect'),
    notRun: count('not-run'),
    notReached: count('not-reached'),
    notApplicable: count('not-applicable'),
    errors: count('error'),
    results,
    weakestTests: [...weak.values()].sort((a, b) => b.survivedFaults - a.survivedFaults),
    testStrength: [...strength.values()].sort(weakestFirst),
    ...(extra.flakyInBaseline?.length ? { flakyInBaseline: extra.flakyInBaseline } : {}),
  };
}
