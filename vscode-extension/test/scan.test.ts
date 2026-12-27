import assert from 'node:assert/strict';
import { posix, win32 } from 'node:path';
import { test } from 'node:test';
import {
  changedSinceScan, faultsByLine, foldersAbove, isFaultId, isSameFile, lineTitle, OPERATOR_LABELS, outermostFolder, readSummary, replayCommand, scanStart, SUMMARY_SCHEMA_VERSION,
} from '../src/scan.ts';
import type { ProofSummary } from '../src/scan.ts';
import { summarizeProof } from '../../src/proof/plan.ts';
import { OPERATORS } from '../../src/proof/operators.ts';
import { shortHash } from '../../src/util/normalize.ts';
import * as engine from '../../src/types.ts';
import type { MutantOutcome, MutantResult, TestRef } from '../../src/types.ts';

const ref = (title: string, file = 'tests/shop.spec.ts', line = 5): TestRef => ({ testId: `${file}:${line}:${title}`, title, file, line });

function result(name: string, outcome: MutantOutcome, survivors: TestRef[], killers: TestRef[] = [], durationMs = 1000): MutantResult {
  return {
    mutant: { id: shortHash(name), operator: 'blank-strings', method: 'GET', pattern: `http://localhost:4173/api/${name}`, tests: [...survivors, ...killers] },
    outcome, survivors, killers, durationMs,
  };
}

/** Through JSON, as the extension gets it. */
function summaryOf(results: MutantResult[], startedAt?: number): ProofSummary {
  const read = readSummary(JSON.stringify(summarizeProof(results, { startedAt })));
  assert.ok('summary' in read, 'the engine writes summaries the extension reads');
  return read.summary;
}

test('stays in step with the engine: schema version, fault names, fault ids', () => {
  assert.equal(SUMMARY_SCHEMA_VERSION, engine.SUMMARY_SCHEMA_VERSION);
  assert.deepEqual(OPERATOR_LABELS, Object.fromEntries(Object.values(OPERATORS).map((o) => [o.id, o.label])));
  for (let i = 0; i < 2000; i++) assert.ok(isFaultId(shortHash(`GET http://localhost/api/${i}|http-500`)));
});

test('a fault id that Proofline did not write is refused', () => {
  for (const id of ['', '1abc23', '1abc2345', '1ABC234', '1abc23;', 'a && rm', '1abc234\n', '--all12', '$(x)abc', undefined, 7, ['1abc234']]) {
    assert.equal(isFaultId(id), false, JSON.stringify(id));
  }
});

test('a summary it cannot vouch for is a problem that says what to do', () => {
  const problem = (text: string) => {
    const read = readSummary(text);
    assert.ok('problem' in read, text);
    return read.problem;
  };
  const good = summarizeProof([result('cart', 'survived', [ref('a')])]);
  assert.match(problem('{"schemaVersion": 1, "gen'), /not valid JSON.*npx proofline scan/);
  assert.match(problem('null'), /another Proofline version.*npx proofline scan/);
  assert.match(problem(JSON.stringify({ ...good, schemaVersion: undefined })), /another Proofline version.*npx proofline scan/);
  assert.match(problem(JSON.stringify({ ...good, schemaVersion: '1' })), /another Proofline version/);
  assert.match(problem(JSON.stringify({ ...good, schemaVersion: 2 })), /schema version 2 .*Update the Proofline Lens extension/);
  assert.match(problem(JSON.stringify({ schemaVersion: 1, generatedAt: good.generatedAt })), /incomplete.*npx proofline scan/);
  assert.match(problem(JSON.stringify({ ...good, generatedAt: 'x' })), /incomplete/);
  for (const startedAt of ['garbage', 5, null, { toString: 1, valueOf: 1 }]) assert.match(problem(JSON.stringify({ ...good, startedAt })), /incomplete/);
  const [slipped] = good.results;
  assert.match(problem(JSON.stringify({ ...good, results: undefined })), /incomplete/);
  assert.match(problem(JSON.stringify({ ...good, results: {} })), /incomplete/);
  for (const bad of [
    { outcome: 'survived' }, { ...slipped, killers: undefined }, { ...slipped, survivors: [null] }, { ...slipped, survivors: [{ ...ref('a'), file: 1 }] },
    { ...slipped, survivors: [{ ...ref('a'), line: 0 }] }, { ...slipped, killers: [{ ...ref('a'), line: 1.5 }] }, { ...slipped, mutant: { ...slipped!.mutant, pattern: 1 } },
  ]) assert.match(problem(JSON.stringify({ ...good, results: [bad] })), /incomplete/, JSON.stringify(bad));
  assert.ok('summary' in readSummary(`\uFEFF${JSON.stringify(good)}`));
});

test('only a half-written file is marked as invalid JSON, so the lens can wait for the rest', () => {
  const half = readSummary('{"schemaVersion": 1, "gen');
  assert.ok('problem' in half && half.invalidJson);
  const old = readSummary('{}');
  assert.ok('problem' in old && !old.invalidJson);
});

test('a file matches by its exact path from the folder the scan ran in', () => {
  assert.ok(isSameFile('/work/app/tests/shop.spec.ts', '/work/app', 'tests/shop.spec.ts', posix));
  assert.ok(!isSameFile('/work/app/e2e/tests/shop.spec.ts', '/work/app', 'tests/shop.spec.ts', posix));
  assert.ok(!isSameFile('/work/app/tests/shop.spec.ts', '/work/app', 'shop.spec.ts', posix));
  assert.ok(!isSameFile('/work/app/tests/Shop.spec.ts', '/work/app', 'tests/shop.spec.ts', posix));
});

test('Windows paths match whatever the drive letter case, with the summary written in forward slashes', () => {
  assert.ok(isSameFile('c:\\work\\app\\tests\\shop.spec.ts', 'C:\\work\\app', 'tests/shop.spec.ts', win32));
  assert.ok(!isSameFile('c:\\work\\app\\e2e\\tests\\shop.spec.ts', 'C:\\work\\app', 'tests/shop.spec.ts', win32));
  assert.ok(!isSameFile('d:\\work\\app\\tests\\shop.spec.ts', 'C:\\work\\app', 'tests/shop.spec.ts', win32));
});

test('looks for a scan in every folder from the file up to the workspace folder, and no further', () => {
  assert.deepEqual(foldersAbove('/work/mono/packages/web/tests/a.spec.ts', '/work/mono', posix),
    ['/work/mono/packages/web/tests', '/work/mono/packages/web', '/work/mono/packages', '/work/mono']);
  assert.deepEqual(foldersAbove('c:\\mono\\web\\a.spec.ts', 'C:\\mono', win32), ['c:\\mono\\web', 'c:\\mono']);
  assert.deepEqual(foldersAbove('/a.spec.ts', '/', posix), ['/']);
  assert.deepEqual(foldersAbove('/elsewhere/a.spec.ts', '/work/mono', posix), []);
  assert.deepEqual(foldersAbove('d:\\a.spec.ts', 'C:\\mono', win32), []);
});

test('with a folder open inside another, the search goes up to the outer one', () => {
  assert.equal(outermostFolder('/repo/web/tests/a.spec.ts', ['/repo/web', '/other', '/repo'], posix), '/repo');
  assert.equal(outermostFolder('c:\\repo\\web\\a.spec.ts', ['C:\\repo\\web', 'C:\\repo'], win32), 'C:\\repo');
  assert.equal(outermostFolder('/elsewhere/a.spec.ts', ['/repo'], posix), undefined);
});

test('two test files with the same ending never share numbers', () => {
  const inTests = ref('shop', 'tests/shop.spec.ts', 5);
  const inE2e = ref('shop', 'e2e/tests/shop.spec.ts', 5);
  const s = summaryOf([result('cart', 'killed', [inTests], [inE2e])]);
  const counts = (file: string) => faultsByLine(s, '/app', file, posix).map((l) => `${l.caught}/${l.faults}`);
  assert.deepEqual(counts('/app/tests/shop.spec.ts'), ['0/1']);
  assert.deepEqual(counts('/app/e2e/tests/shop.spec.ts'), ['1/1']);
  assert.deepEqual(counts('/app/shop.spec.ts'), []);
});

test('counts match the report, and the fault to replay is one this test stayed green with', () => {
  const a = ref('a', 'tests/shop.spec.ts', 20);
  const b = ref('b', 'tests/shop.spec.ts', 5);
  const results = [
    result('menu', 'killed', [a], [b]),
    result('cart', 'survived', [a]),
    result('user', 'killed', [], [a, b]),
    result('hidden', 'no-visible-effect', [b]),
    result('tips', 'unstable', [a], [b]),
  ];
  const lines = faultsByLine(summaryOf(results), '/app', '/app/tests/shop.spec.ts', posix);
  assert.deepEqual(lines, [
    { line: 5, caught: 2, faults: 2, tests: 1 },
    { line: 20, caught: 1, faults: 3, tests: 1, missed: { id: shortHash('cart'), what: 'GET /api/cart, Missing text' } },
  ]);
  for (const s of summarizeProof(results).testStrength) {
    const line = lines.find((l) => l.line === s.test.line)!;
    assert.deepEqual([line.caught, line.faults], [s.caught, s.faults], `the report's Test strength table says the same for ${s.test.title}`);
  }
  const onlyOthersCaught = summaryOf([result('menu', 'killed', [a], [b])]);
  assert.equal(faultsByLine(onlyOthersCaught, '/app', '/app/tests/shop.spec.ts', posix).at(-1)?.missed?.id, shortHash('menu'));
});

test('a fault with a foreign id is counted but not offered for replay', () => {
  const s = summaryOf([result('cart', 'survived', [ref('a')])]);
  s.results[0]!.mutant.id = 'x; rm -rf /';
  assert.deepEqual(faultsByLine(s, '/app', '/app/tests/shop.spec.ts', posix), [{ line: 5, caught: 0, faults: 1, tests: 1 }]);
});

test('text from the summary cannot add icons or line breaks to the lens', () => {
  const s = summaryOf([result('cart', 'survived', [ref('a')])]);
  Object.assign(s.results[0]!.mutant, { operator: 'constructor', method: 'GET\n$(flame)', pattern: `not a url ${'x'.repeat(500)}` });
  const what = faultsByLine(s, '/app', '/app/tests/shop.spec.ts', posix)[0]!.missed!.what;
  assert.match(what, /^GET \(flame\) not a url x+…$/);
  assert.equal(what.length, 120);
});

test('several tests on one line (a loop, or Playwright projects) share its faults, each counted once', () => {
  const [chromium, firefox, webkit] = [ref('chromium'), ref('firefox'), ref('webkit')];
  const s = summaryOf([
    result('cart', 'killed', [], [chromium, firefox, webkit]),
    result('menu', 'killed', [webkit], [chromium, firefox]),
    result('user', 'survived', [chromium, firefox, webkit]),
  ]);
  const [line] = faultsByLine(s, '/app', '/app/tests/shop.spec.ts', posix);
  assert.equal(lineTitle(line!), 'Proofline: caught 2 of 3 faults (3 tests on this line)');
  assert.equal(line!.missed!.id, shortHash('user'));
  assert.equal(lineTitle({ line: 1, caught: 0, faults: 1, tests: 1 }), 'Proofline: caught 0 of 1 fault');
});

test('a file edited after the scan began, or while it ran, is out of date', () => {
  const at = Date.parse('2026-12-27T10:00:00.000Z');
  const s = summaryOf([], at);
  assert.equal(scanStart(s), at);
  assert.equal(changedSinceScan(s, at - 1), false);
  assert.equal(changedSinceScan(s, at + 1), true);
});

test('without startedAt, or with one that cannot be right, the time the faults took is the limit', () => {
  const results = [result('a', 'survived', [ref('a')], [], 60_000), result('b', 'survived', [ref('a')], [], 30_000), result('c', 'error', [], [], -5)];
  const old = summaryOf(results);
  assert.equal(scanStart(old), Date.parse(old.generatedAt) - 90_000);
  const future = summaryOf(results, Date.parse('2999-01-01'));
  assert.equal(scanStart(future), Date.parse(future.generatedAt) - 90_000);
});

test('the replay command holds nothing but an id Proofline wrote', () => {
  assert.equal(replayCommand('1abc234', 'linux'), 'npx --no-install proofline replay 1abc234');
  assert.equal(replayCommand('1abc234', 'darwin'), 'npx --no-install proofline replay 1abc234');
  assert.equal(replayCommand('1abc234', 'win32'), 'npx.cmd --no-install proofline replay 1abc234');
  for (const id of ['1abc234; rm -rf /', '1abc234 --all', '', undefined]) assert.equal(replayCommand(id), undefined);
});
