import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alreadyFailing, applyRecheck, replayTargets, weakestFirst, baselineTextHashes, flakyInBaseline, notRunResult, timeLeftNote, withinBudget, isInfrastructureEndpoint, stableBaseline, pathOf, skippedEndpoints, skippedNote, judgeMutant, plannedResult, planMutants, proofHeadline, recheckTargets, summarizeProof } from '../src/proof/plan.ts';
import { renderReport } from '../src/report/html.ts';
import { receiversStillShown } from '../src/proof/inject.ts';
import { renderMarkdown } from '../src/report/markdown.ts';
import type { MutantHitRecord, TestNetworkRecord } from '../src/types.ts';

const ref = (id: string) => ({ testId: id, title: id, file: 'a.spec.ts', line: 1 });
const baseline: TestNetworkRecord[] = [
  { ...ref('t1'), status: 'passed', endpoints: [{ key: 'GET http://h/api/p', method: 'GET', pattern: 'http://h/api/p', json: true }] },
  { ...ref('t2'), status: 'failed', endpoints: [{ key: 'GET http://h/api/q', method: 'GET', pattern: 'http://h/api/q', json: true }] },
];

test('planMutants skips tests that failed the baseline', () => {
  const m = planMutants(baseline);
  assert.equal(m.length, 5);
  assert.ok(m.every((x) => x.pattern === 'http://h/api/p'));
});

test('planMutants never targets infrastructure transports, and exclude drops suite endpoints', () => {
  const ep = (path: string) => ({ key: `GET http://h${path}`, method: 'GET', pattern: `http://h${path}`, json: true });
  const rec: TestNetworkRecord = {
    ...ref('t1'),
    status: 'passed',
    endpoints: [ep('/socket.io'), ep('/sockjs-node/info'), ep('/__vite_ping'), ep('/main.abc.hot-update.json'), ep('/api/test/reset'), ep('/api/socket-status')],
  };
  const patterns = [...new Set(planMutants([rec], { exclude: ['/api/test/'] }).map((m) => new URL(m.pattern).pathname))];
  assert.deepEqual(patterns, ['/api/socket-status']);
  const skipped = skippedEndpoints([rec], ['/api/test/']);
  assert.deepEqual(skipped.infrastructure.map(pathOf), ['/__vite_ping', '/main.abc.hot-update.json', '/socket.io', '/sockjs-node/info']);
  assert.deepEqual(skipped.excluded.map(pathOf), ['/api/test/reset']);
  assert.deepEqual(skippedEndpoints([rec], ['/api/test/'], ['/api/socket']).excluded, []);
  assert.deepEqual(skippedEndpoints([{ ...rec, status: 'failed' }], ['/api/test/']), { infrastructure: [], excluded: [] });
  assert.equal(skippedNote({ infrastructure: ['http://h/socket.io'], excluded: ['http://h/api/test/reset', 'http://h/api/test/seed'] }),
    ' Skipped infrastructure: 1 endpoint (/socket.io). Excluded by --exclude or ignoreEndpoints: 2 endpoints (/api/test/reset, /api/test/seed).');
  assert.equal(skippedNote({ infrastructure: [], excluded: [] }), '');
  assert.equal(pathOf('null/socket.io'), 'null/socket.io');
  assert.equal(isInfrastructureEndpoint('http://h/api/products'), false);
});

test('tests whose baseline result differs between runs are flaky and plan no fault', () => {
  const ep = { key: 'GET http://h/api/banner', method: 'GET', pattern: 'http://h/api/banner', json: true };
  const run = (statuses: Record<string, string>): TestNetworkRecord[] =>
    Object.entries(statuses).map(([id, status]) => ({ ...ref(id), status, endpoints: id === 'flaky' ? [ep] : baseline[0]!.endpoints }));
  const runs = [run({ steady: 'passed', flaky: 'passed', broken: 'failed', gone: 'passed' }), run({ steady: 'passed', flaky: 'failed', broken: 'timedOut' })];
  // "gone" did not record in the second run: it counts as flaky too. A test failing both times is not
  // flaky, even when it fails differently (failed, then timedOut).
  assert.deepEqual(flakyInBaseline(runs).map((t) => t.testId), ['flaky', 'gone']);
  assert.deepEqual(flakyInBaseline([runs[0]!]), []);
  const stable = stableBaseline(runs);
  assert.deepEqual(stable.map((r) => `${r.testId}:${r.status}`), ['steady:passed', 'flaky:flaky', 'broken:failed', 'gone:flaky']);
  assert.ok(planMutants(stable).every((m) => m.pattern !== 'http://h/api/banner'));
  const proof = summarizeProof([], { flakyInBaseline: flakyInBaseline(runs) });
  assert.deepEqual(proof.flakyInBaseline?.map((t) => t.testId), ['flaky', 'gone']);
  assert.equal(summarizeProof([]).flakyInBaseline, undefined);
  assert.match(renderMarkdown(undefined, proof), /2 tests were flaky in the baseline and judged no fault: flaky, gone\./);
  assert.match(renderReport({ project: 'p', proof }), /2 tests were flaky in the baseline and judged no fault: flaky, gone/);
});

test('a capped plan spreads faults over endpoints, most-depended-on first, deterministically', () => {
  const ep = (path: string, method = 'GET') => ({ key: `${method} http://h${path}`, method, pattern: `http://h${path}`, json: true });
  const rec = (id: string, paths: string[]): TestNetworkRecord => ({ ...ref(id), status: 'passed', endpoints: paths.map((p) => ep(p)) });
  // /api/b is used by three tests, /api/c by two, /api/a by one.
  const records = [rec('t1', ['/api/a', '/api/b', '/api/c']), rec('t2', ['/api/b', '/api/c']), rec('t3', ['/api/b'])];
  const label = (ms: ReturnType<typeof planMutants>) => ms.map((m) => `${new URL(m.pattern).pathname} ${m.operator}`);
  assert.deepEqual(label(planMutants(records, { maxMutants: 4 })), [
    '/api/a http-500', '/api/b http-500', '/api/b network-fail', '/api/c http-500',
  ]);
  // The same input in another order gives the same faults.
  assert.deepEqual(label(planMutants([...records].reverse(), { maxMutants: 4 })), label(planMutants(records, { maxMutants: 4 })));
  // Equal dependents: pattern order, then method.
  const tie = [rec('u1', ['/api/y', '/api/x'])];
  assert.deepEqual(label(planMutants(tie, { maxMutants: 2 })), ['/api/x http-500', '/api/y http-500']);
  // A cap above the total returns everything; operators follow the requested order.
  assert.equal(planMutants(records, { maxMutants: 99 }).length, 15);
  assert.deepEqual(label(planMutants(records, { maxMutants: 2, operators: ['blank-strings', 'http-500'] })), ['/api/b blank-strings', '/api/c blank-strings']);
  // An endpoint that always fails in the baseline gets a runnable fault first, not a not-applicable one.
  const failing: TestNetworkRecord = { ...ref('t4'), status: 'passed', endpoints: [{ ...ep('/api/z'), statuses: [401] }] };
  assert.deepEqual(label(planMutants([failing], { maxMutants: 1 })), ['/api/z empty-json']);
});

test('planMutants skips body operators for non-JSON endpoints and respects the cap', () => {
  const m = planMutants([{ ...baseline[0], endpoints: [{ ...baseline[0].endpoints[0], json: false }] }], { maxMutants: 1 });
  assert.equal(m.length, 1);
  assert.ok(['http-500', 'network-fail'].includes(m[0].operator));
});

test('a fault whose receiving tests end on their baseline page text has no visible effect', () => {
  const rec = (id: string, textHash?: string, status = 'passed'): TestNetworkRecord => ({ ...ref(id), status, endpoints: [], ...(textHash ? { textHash } : {}) });
  // t3 ends on different text in the two baseline runs (a clock), t4 has no hash, t5 failed.
  const text = baselineTextHashes([
    [rec('t1', 'aa'), rec('t2', 'bb'), rec('t3', 'c1'), rec('t4'), rec('t5', 'ee', 'failed')],
    [rec('t1', 'aa'), rec('t2', 'bb'), rec('t3', 'c2'), rec('t4'), rec('t5', 'ee', 'failed')],
  ]);
  assert.deepEqual([...text.entries()].sort(), [['t1', 'aa'], ['t2', 'bb']]);

  const m = { ...planMutants(baseline)[0]!, tests: ['t1', 't2', 't3', 't4'].map(ref) };
  const hit = (id: string, textHash: string | undefined, status = 'passed', changed = true): MutantHitRecord =>
    ({ ...ref(id), mutantId: m.id, hit: true, changed, status, ...(textHash ? { textHash } : {}) });
  const nve = judgeMutant(m, [hit('t1', 'aa'), hit('t2', 'bb')], 0, text);
  assert.equal(nve.outcome, 'no-visible-effect');
  assert.match(nve.reason!, /same page text as in the baseline/);
  // Any receiving test that ended on other text, or whose baseline text is unknown, keeps it a slip.
  assert.equal(judgeMutant(m, [hit('t1', 'aa'), hit('t2', 'changed')], 0, text).outcome, 'survived');
  assert.equal(judgeMutant(m, [hit('t1', 'aa'), hit('t3', 'c1')], 0, text).outcome, 'survived');
  assert.equal(judgeMutant(m, [hit('t1', 'aa'), hit('t4', undefined)], 0, text).outcome, 'survived');
  assert.equal(judgeMutant(m, [hit('t1', 'aa')], 0).outcome, 'survived', 'no baseline text: no triage');
  // A catch stays a catch, and a test that did not receive a change does not count.
  assert.equal(judgeMutant(m, [hit('t1', 'aa', 'failed')], 0, text).outcome, 'killed');
  assert.equal(judgeMutant(m, [hit('t1', 'aa'), hit('t2', 'zz', 'passed', false)], 0, text).outcome, 'no-visible-effect');

  const slipped = judgeMutant(m, [hit('t1', 'aa'), hit('t2', 'changed')], 0, text);
  const s = summarizeProof([nve, slipped]);
  assert.equal(s.noVisibleEffect, 1);
  assert.equal(s.survived, 1);
  assert.deepEqual(s.weakestTests.map((w) => [w.test.testId, w.survivedFaults]), [['t1', 1], ['t2', 1]]);
  assert.equal(proofHeadline(s), 'Fault check 0%: 0 caught, 1 slipped through, 1 no visible effect.');
  assert.match(renderMarkdown(undefined, s), /### No visible effect/);
  assert.match(renderReport({ project: 'p', proof: s }), /No visible effect \(1\)/);
});

test('only the tests a fault was planned for judge it', () => {
  const m = planMutants(baseline)[0]!;
  const hit = (id: string, status: string): MutantHitRecord => ({ ...ref(id), mutantId: m.id, hit: true, changed: true, status });
  // t9 ran at the same file:line (another project, a loop) and failed: it must not count as a catch.
  const r = judgeMutant(m, [hit('t1', 'passed'), hit('t9', 'failed')], 0);
  assert.equal(r.outcome, 'survived');
  assert.deepEqual(r.killers, []);
  assert.deepEqual(r.survivors.map((t) => t.testId), ['t1']);
  assert.equal(judgeMutant(m, [hit('t9', 'failed')], 0).outcome, 'error');
});

test('judgeMutant outcomes', () => {
  const m = planMutants(baseline)[0];
  const hit = (status: string, h = true, c = true): MutantHitRecord => ({ ...ref('t1'), mutantId: m.id, hit: h, changed: c, status });
  assert.equal(judgeMutant(m, [hit('failed')], 0).outcome, 'killed');
  assert.equal(judgeMutant(m, [hit('passed')], 0).outcome, 'survived');
  assert.equal(judgeMutant(m, [hit('passed', false)], 0).outcome, 'not-reached');
  assert.equal(judgeMutant(m, [hit('passed', true, false)], 0).outcome, 'not-applicable');
  assert.equal(judgeMutant(m, [], 0).outcome, 'error');
});

test('summarizeProof scores only killed and survived', () => {
  const m = planMutants(baseline)[0];
  const r1 = judgeMutant(m, [{ ...ref('t1'), mutantId: m.id, hit: true, changed: true, status: 'failed' }], 0);
  const r2 = judgeMutant(m, [{ ...ref('t1'), mutantId: m.id, hit: false, changed: false, status: 'passed' }], 0);
  const s = summarizeProof([r1, r2]);
  assert.equal(s.score, 100);
  assert.equal(s.notReached, 1);
});

const withStatuses = (id: string, statuses: number[] | undefined): TestNetworkRecord => ({
  ...ref(id),
  status: 'passed',
  endpoints: [{ key: 'POST http://h/api/refresh', method: 'POST', pattern: 'http://h/api/refresh', json: true, statuses }],
});

test('alreadyFailing: only when every baseline status is an error', () => {
  assert.equal(alreadyFailing([401]), 'already failing in baseline (401)');
  assert.equal(alreadyFailing([500, 401, 401]), 'already failing in baseline (401, 500)');
  assert.equal(alreadyFailing([200, 401]), undefined);
  assert.equal(alreadyFailing([304]), undefined);
  assert.equal(alreadyFailing([]), undefined);
});

test('planMutants marks 500 and network failure n/a on an endpoint that already fails, body faults still run', () => {
  const m = planMutants([withStatuses('t1', [401]), withStatuses('t2', [403])]);
  const na = m.filter((x) => x.notApplicable).map((x) => x.operator).sort();
  assert.deepEqual(na, ['http-500', 'network-fail']);
  assert.equal(m.find((x) => x.operator === 'http-500')!.notApplicable, 'already failing in baseline (401, 403)');
  assert.equal(m.length, 5);
});

test('planMutants still faults mixed or unknown endpoints', () => {
  assert.ok(planMutants([withStatuses('t1', [401]), withStatuses('t2', [200])]).every((x) => !x.notApplicable));
  assert.ok(planMutants([withStatuses('t1', [401]), withStatuses('t2', undefined)]).every((x) => !x.notApplicable));
  // A failing test's 200 does not count: only passing tests are used.
  const failedOk = { ...withStatuses('t2', [200]), status: 'failed' };
  assert.equal(planMutants([withStatuses('t1', [401]), failedOk]).filter((x) => x.notApplicable).length, 2);
});

test('plannedResult: ruled-out faults are n/a with a reason, out of the score and off the weakest-test list', () => {
  const [m] = planMutants([withStatuses('t1', [401])], { operators: ['http-500'] });
  const r = plannedResult(m)!;
  assert.equal(r.outcome, 'not-applicable');
  assert.equal(r.reason, 'already failing in baseline (401)');
  assert.equal(plannedResult(planMutants(baseline)[0]), undefined);
  const s = summarizeProof([r]);
  assert.equal(s.notApplicable, 1);
  assert.deepEqual(s.weakestTests, []);
  assert.equal(proofHeadline(s), 'Fault check n/a (0 judged), 1 not applicable.');
});

test('proofHeadline shows the score once something was judged', () => {
  const m = planMutants(baseline)[0];
  const killed = judgeMutant(m, [{ ...ref('t1'), mutantId: m.id, hit: true, changed: true, status: 'failed' }], 0);
  assert.equal(proofHeadline(summarizeProof([killed])), 'Fault check 100%: 1 caught, 0 slipped through.');
});

test('report and Markdown show the reason next to the n/a fault and n/a instead of 0%', () => {
  const [m] = planMutants([withStatuses('t1', [401])], { operators: ['network-fail'] });
  const proof = summarizeProof([plannedResult(m)!]);
  const html = renderReport({ project: 'x', proof });
  assert.match(html, /<code>POST \/api\/refresh<\/code> Network failure: <span class="muted">already failing in baseline \(401\)<\/span>/);
  assert.match(html, /<p class="score-value">n\/a<\/p>/);
  const md = renderMarkdown(undefined, proof);
  assert.match(md, /\*\*Fault check n\/a\*\* · 0 of 0 injected faults caught, 1 not applicable/);
  assert.match(md, /- `POST \/api\/refresh` Network failure: already failing in baseline \(401\)/);
});

const caughtBy = (...ids: string[]) => {
  const m = { ...planMutants(baseline)[0]!, tests: [...ids, 'green'].map(ref) };
  const hits = ids.map((id): MutantHitRecord => ({ ...ref(id), mutantId: m.id, hit: true, changed: true, status: 'failed' }));
  return judgeMutant(m, [...hits, { ...ref('green'), mutantId: m.id, hit: true, changed: true, status: 'passed' }], 0);
};
const rerun = (r: ReturnType<typeof caughtBy>, statuses: Record<string, string>): MutantHitRecord[] =>
  Object.entries(statuses).map(([id, status]) => ({ ...ref(id), mutantId: r.mutant.id, hit: true, changed: true, status }));

test('a fault caught by 1 test whose killer passes on re-run is unstable, outside the score', () => {
  const r = caughtBy('k1');
  assert.deepEqual(recheckTargets(r).map((t) => t.testId), ['k1']);
  const after = applyRecheck(r, rerun(r, { k1: 'passed' }));
  assert.equal(after.outcome, 'unstable');
  assert.equal(after.reason, 'flaky test: "k1" passed on re-run');
  const s = summarizeProof([after, { ...caughtBy('x'), outcome: 'killed' }]);
  assert.equal(s.unstable, 1);
  assert.equal(s.score, 100, 'unstable is not judged');
  assert.equal(proofHeadline(s), 'Fault check 100%: 1 caught, 0 slipped through, 1 unstable.');
  assert.match(renderMarkdown(undefined, s), /Unstable: caught only by a flaky test/);
  assert.match(renderMarkdown(undefined, s), /npx proofline replay/);
  assert.match(renderReport({ project: 'p', proof: s }), /Unstable: flaky test/);
});

test('2 killers, one flaky: unstable; both fail again: still caught', () => {
  const r = caughtBy('k1', 'k2');
  assert.equal(recheckTargets(r).length, 2);
  assert.equal(applyRecheck(r, rerun(r, { k1: 'failed', k2: 'passed' })).outcome, 'unstable');
  assert.equal(applyRecheck(r, rerun(r, { k1: 'failed', k2: 'failed' })).outcome, 'killed');
  assert.equal(applyRecheck(r, []).outcome, 'killed', 'a re-run that recorded nothing changes nothing');
});

test('3+ killers, survived and n/a faults are not re-checked', () => {
  assert.deepEqual(recheckTargets(caughtBy('k1', 'k2', 'k3')), []);
  const r = caughtBy();
  assert.equal(r.outcome, 'survived');
  assert.deepEqual(recheckTargets(r), []);
});

test('a fault run is compared only while the frames that received the change still show it', () => {
  const frame = (url: string, detached = false) => ({ isDetached: () => detached, url: () => url });
  const state = (receivers: { frame: ReturnType<typeof frame>; url: string }[]) =>
    ({ hit: true, changed: true, receivers }) as unknown as Parameters<typeof receiversStillShown>[0];
  assert.equal(receiversStillShown(state([{ frame: frame('http://h/a'), url: 'http://h/a' }])), true);
  assert.equal(receiversStillShown(state([{ frame: frame('http://h/b'), url: 'http://h/a' }])), false, 'navigated away');
  assert.equal(receiversStillShown(state([{ frame: frame('http://h/a', true), url: 'http://h/a' }])), false, 'page closed');
  assert.equal(receiversStillShown({ hit: false, changed: false }), true, 'nothing received');
});

test('a scan budget stops new faults once used up, and the estimate counts the faults left', () => {
  assert.equal(withinBudget(0, undefined, 10 * 60_000), true, 'no budget');
  assert.equal(withinBudget(0, 15, 14 * 60_000), true);
  assert.equal(withinBudget(0, 15, 15 * 60_000), false);
  assert.equal(timeLeftNote(0, 10, 0), '');
  assert.equal(timeLeftNote(2, 10, 60_000), ', about 4 min left');
  assert.equal(timeLeftNote(9, 10, 9 * 1000), ', about 1 min left');
  assert.equal(timeLeftNote(10, 10, 60_000), '', 'nothing left');
  assert.equal(timeLeftNote(2, 200, 60_000, 5 * 60_000), ', about 5 min left', 'capped at the budget left');

  const m = planMutants(baseline)[0]!;
  const notRun = notRunResult(m, 15);
  assert.equal(notRun.outcome, 'not-run');
  assert.equal(notRun.reason, 'scan budget of 15 min used up');
  const caught = judgeMutant(m, [{ ...ref('t1'), mutantId: m.id, hit: true, changed: true, status: 'failed' }], 0);
  const s = summarizeProof([caught, notRun]);
  assert.equal(s.notRun, 1);
  assert.equal(s.score, 100, 'not run is outside the score');
  assert.equal(proofHeadline(s), 'Fault check 100%: 1 caught, 0 slipped through, 1 not run (budget).');
  assert.match(renderMarkdown(undefined, s), /1 not run \(scan budget used up\)/);
  assert.match(renderReport({ project: 'p', proof: s }), /1 not run \(scan budget used up\)/);
});

test('replay runs the tests that stayed green, or every planned test with --all', () => {
  const m = { ...planMutants(baseline)[0]!, tests: ['t1', 't2'].map(ref) };
  const hit = (id: string, status: string): MutantHitRecord => ({ ...ref(id), mutantId: m.id, hit: true, changed: true, status });
  const slipped = judgeMutant(m, [hit('t1', 'passed'), hit('t2', 'failed')], 0);
  assert.deepEqual(replayTargets(slipped).map((t) => t.testId), ['t1']);
  assert.deepEqual(replayTargets(slipped, true).map((t) => t.testId), ['t1', 't2']);
  const caught = judgeMutant(m, [hit('t1', 'failed'), hit('t2', 'failed')], 0);
  assert.deepEqual(replayTargets(caught).map((t) => t.testId), ['t1', 't2'], 'nothing stayed green: run all');
});

test('the report lists every test\'s strength, weakest first', () => {
  const m = { ...planMutants(baseline)[0]!, tests: ['strong', 'weak'].map(ref) };
  const hit = (id: string, status: string): MutantHitRecord => ({ ...ref(id), mutantId: m.id, hit: true, changed: true, status });
  const s = summarizeProof([judgeMutant(m, [hit('strong', 'failed'), hit('weak', 'passed')], 0), judgeMutant({ ...m, id: 'm2' }, [hit('strong', 'failed'), hit('weak', 'passed')], 0)]);
  const html = renderReport({ project: 'p', proof: s });
  assert.match(html, /<h3>Test strength<\/h3>/);
  assert.ok(html.indexOf('>weak <') < html.indexOf('>strong <'), 'weakest first');
  assert.match(html, /<td data-label="Faults received">2<\/td><td data-label="Caught">0<\/td><td data-label="Slipped through">2<\/td>/);
  const md = renderMarkdown(undefined, s);
  assert.match(md, /### Weakest tests/);
  assert.match(md, /\| weak \| 2 \| 0 \| 2 \|\n\| strong \| 2 \| 2 \| 0 \|/);
});

test('weakest-first order breaks every tie deterministically, and table cells escape pipes', () => {
  const s = (title: string, file: string, line: number, faults: number, caught: number) =>
    ({ test: { testId: `${title}${file}${line}`, title, file, line }, faults, caught });
  const list = [s('loads', 'b.spec.ts', 1, 2, 1), s('loads', 'a.spec.ts', 9, 2, 1), s('loads', 'a.spec.ts', 3, 2, 1), s('cart | checkout', 'c.spec.ts', 1, 4, 0)];
  assert.deepEqual([...list].sort(weakestFirst).map((t) => `${t.test.title}@${t.test.file}:${t.test.line}`),
    ['cart | checkout@c.spec.ts:1', 'loads@a.spec.ts:3', 'loads@a.spec.ts:9', 'loads@b.spec.ts:1']);
  const m = { ...planMutants(baseline)[0]!, tests: [ref('x')].map((t) => ({ ...t, title: 'cart | checkout' })) };
  const md = renderMarkdown(undefined, summarizeProof([judgeMutant(m, [{ ...m.tests[0]!, mutantId: m.id, hit: true, changed: true, status: 'passed' }], 0)]));
  assert.match(md, /\| cart \\| checkout \| 1 \| 0 \| 1 \|/);
});

test('a scan summary says when the scan began, so a reader can tell that a test file changed since', () => {
  const at = Date.parse('2026-12-27T10:00:00.000Z');
  assert.equal(summarizeProof([], { startedAt: at }).startedAt, '2026-12-27T10:00:00.000Z');
  assert.equal('startedAt' in summarizeProof([]), false);
});
