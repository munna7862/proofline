/**
 * Temporary: runs a real suite again and again with Proofline off, the old engine, the new engine, and
 * the new engine plus a wait ("paired"), which records what the old 300 ms wait would still have caught
 * in the very same test run. Prints the scores, the rows that differ, and the time per test.
 *
 *   node compare-engines.ts --suite <dir> --cwd <dir of the playwright config> --engines <dir> --out <dir>
 *        --rounds N --reset "<shell command>" -- <playwright args>
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { aggregateCoverage } from '../src/coverage/aggregate.ts';
import { readJsonDir } from '../src/util/store.ts';
import type { TestCoverageRecord } from '../src/types.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { suite: { type: 'string' }, cwd: { type: 'string' }, engines: { type: 'string' }, out: { type: 'string' }, rounds: { type: 'string', default: '3' }, reset: { type: 'string', default: 'true' } },
});
const { suite, cwd, engines, out } = values as Record<string, string>;
const rounds = Number(values.rounds);
type Variant = 'off' | 'old' | 'new' | 'paired';
const VARIANTS = (process.env.VARIANTS ?? 'off,old,new,paired').split(',') as Variant[];
interface Run { variant: Variant; round: number; records: TestCoverageRecord[]; early: TestCoverageRecord[]; time: Map<string, number>; status: Map<string, string>; wall: number }
interface Suite { title: string; suites?: Suite[]; specs?: { id: string; title: string; file: string; tests: { status: string; results: { duration: number; status: string }[] }[] }[] }

function run(variant: Variant, round: number): Run {
  const reset = spawnSync('bash', ['-c', values.reset!], { cwd: suite, encoding: 'utf8' });
  if (reset.status !== 0) throw new Error(`reset failed: ${reset.stdout}${reset.stderr}`);
  const pkg = join(suite!, 'node_modules', 'proofline-pw');
  rmSync(pkg, { recursive: true, force: true });
  cpSync(join(engines!, variant === 'off' ? 'old' : variant), pkg, { recursive: true });
  const dir = join(out!, `${round}-${variant}`);
  mkdirSync(dir, { recursive: true });
  const json = join(dir, 'results.json');
  const started = Date.now();
  const res = spawnSync('npx', ['playwright', 'test', '--reporter=json', ...positionals], {
    cwd, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024,
    env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: json, PLAYWRIGHT_JSON_OUTPUT_NAME: json, PROOFLINE_DIR: dir, PROOFLINE_MODE: variant === 'off' ? 'off' : 'coverage' },
  });
  const wall = Date.now() - started;
  if (!existsSync(json)) throw new Error(`no results (exit ${res.status}):\n${res.stdout.slice(-4000)}\n${res.stderr.slice(-4000)}`);
  const time = new Map<string, number>();
  const status = new Map<string, string>();
  const walk = (s: Suite) => {
    for (const spec of s.specs ?? []) for (const t of spec.tests) {
      const last = t.results.at(-1);
      if (!last) continue;
      time.set(`${spec.file} › ${spec.title}`, last.duration);
      status.set(`${spec.file} › ${spec.title}`, t.results.length > 1 ? `${last.status} on try ${t.results.length}` : last.status);
    }
    s.suites?.forEach(walk);
  };
  (JSON.parse(readFileSync(json, 'utf8')) as Suite).suites?.forEach(walk);
  const records = readJsonDir<TestCoverageRecord>(join(dir, 'raw', 'coverage'));
  const early = readJsonDir<TestCoverageRecord>(join(dir, 'raw', 'early'));
  const bad = [...status].filter(([, s]) => s !== 'passed');
  const sum = variant === 'off' ? '' : (() => { const c = aggregateCoverage(records); return `  ${c.tested} of ${c.total} (${c.score}%), ${c.tests} tests counted`; })();
  const pre = variant === 'paired' ? (() => { const c = aggregateCoverage(early); return `  before the wait ${c.tested} of ${c.total}`; })() : '';
  console.log(`round ${round} ${variant.padEnd(6)} ${(wall / 1000).toFixed(1).padStart(6)} s${sum}${pre}${bad.length ? `  not a plain pass: ${bad.map(([t, s]) => `${t} [${s}]`).join('; ')}` : ''}`);
  return { variant, round, records, early, time, status, wall };
}

run('off', 0); // cold caches; does not count
const runs: Run[] = [];
for (let round = 1; round <= rounds; round++) {
  for (let i = 0; i < VARIANTS.length; i++) runs.push(run(VARIANTS[(i + round - 1) % VARIANTS.length]!, round));
}

const measured = runs.filter((r) => r.variant !== 'off');
const passedIn = (r: Run) => new Set(r.records.filter((x) => x.status === 'passed').map((x) => x.testId));
const common = measured.map(passedIn).reduce((a, b) => new Set([...a].filter((x) => b.has(x))));
const only = (list: TestCoverageRecord[]) => list.filter((r) => common.has(r.testId));
console.log(`\nTests that passed in every measured run: ${common.size}. Scores on those tests only:`);
const rowsOf = (records: TestCoverageRecord[]) => {
  const c = aggregateCoverage(records);
  return { c, rows: new Map<string, boolean>(c.views.flatMap((v) => v.elements.map((e) => [`${v.view}  ${e.key.replace(/\(\d+ seen\)/, '(N seen)')}`, e.tested] as const))) };
};
const byVariant = new Map<string, ReturnType<typeof rowsOf>[]>();
for (const r of measured) {
  const res = rowsOf(only(r.records));
  byVariant.set(r.variant, [...(byVariant.get(r.variant) ?? []), res]);
  if (r.variant === 'paired') byVariant.set('early', [...(byVariant.get('early') ?? []), rowsOf(only(r.early))]);
}
for (const [v, list] of byVariant) console.log(`${v.padEnd(6)} ${list.map(({ c }) => `${c.tested}/${c.total} (${c.score}%)`).join('  ')}`);

const all = new Set([...byVariant.values()].flat().flatMap(({ rows }) => [...rows.keys()]));
const count = (v: string, row: string) => (byVariant.get(v) ?? []).filter(({ rows }) => rows.has(row)).length;
const tested = (v: string, row: string) => (byVariant.get(v) ?? []).filter(({ rows }) => rows.get(row)).length;
console.log('\nRows that are not in every run (runs that have it / runs where it is tested):');
for (const row of [...all].sort()) {
  const cells = [...byVariant.keys()].map((v) => [count(v, row), tested(v, row)] as const);
  if (cells.every(([n, t]) => n === rounds && t === cells[0]![1])) continue;
  console.log(`  ${cells.map(([n, t], i) => `${[...byVariant.keys()][i]} ${n}/${t}`).join('  ')}  ${row}`);
}

console.log('\nWhat the extra 300 ms added in the same test run (paired runs, every test):');
let late = 0;
for (const r of runs.filter((x) => x.variant === 'paired')) for (const rec of r.records) {
  const before = r.early.find((x) => x.testId === rec.testId);
  if (!before) continue;
  for (const [view, els] of Object.entries(rec.inventory)) {
    const had = new Set((before.inventory[view] ?? []).map((e) => `${e.key}${e.disabled ? ' (disabled)' : ''}`));
    const added = els.map((e) => `${e.key}${e.disabled ? ' (disabled)' : ''}`).filter((k) => !had.has(k));
    if (added.length) { late++; console.log(`  round ${r.round} [${rec.status}] ${rec.title} on ${view}: ${added.slice(0, 12).join(', ')}${added.length > 12 ? `, and ${added.length - 12} more` : ''}`); }
  }
  for (const [view, keys] of Object.entries(rec.interactions)) {
    const extra = keys.filter((k) => !(before.interactions[view] ?? []).includes(k));
    if (extra.length) console.log(`  round ${r.round} INTERACTION ${rec.title} on ${view}: ${extra.join(', ')}`);
  }
  const views = rec.views.filter((v) => !before.views.includes(v));
  if (views.length) console.log(`  round ${r.round} VIEW ${rec.title}: ${views.join(', ')}`);
}
if (!late) console.log('  nothing');

const median = (l: number[]) => { const s = [...l].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const titles = [...runs[0]!.time.keys()].filter((t) => runs.every((r) => r.status.get(t) === 'passed'));
const per = (v: Variant) => titles.map((t) => median(runs.filter((r) => r.variant === v).map((r) => r.time.get(t)!)));
const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length;
const off = per('off');
console.log(`\nTime per test, ${titles.length} tests that passed first time in every run (each test's median over the rounds):`);
for (const v of VARIANTS) {
  const mine = per(v);
  const diff = mine.map((ms, i) => ms - off[i]!);
  console.log(`  ${v.padEnd(6)} mean ${Math.round(mean(mine))} ms, added: mean ${Math.round(mean(diff))} ms, median ${Math.round(median(diff))} ms; whole run ${runs.filter((r) => r.variant === v).map((r) => (r.wall / 1000).toFixed(1)).join(', ')} s`);
}
writeFileSync(join(out!, 'done.txt'), new Date().toISOString());
