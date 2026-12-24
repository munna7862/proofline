import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregateCoverage } from '../src/coverage/aggregate.ts';
import { renderMarkdown } from '../src/report/markdown.ts';
import { renderReport } from '../src/report/html.ts';
import { acceptSummary } from '../src/report/write.ts';
import type { ProofSummary, TestCoverageRecord } from '../src/types.ts';

const el = (role: string, name: string, href?: string) => ({ key: `${role}|${name}|`, tag: 'x', role, name, href, path: 'x' });
const recs: TestCoverageRecord[] = [
  { testId: 'a', title: 'A', file: 'f', line: 1, views: ['/'], inventory: { '/': [el('link', 'About', '/about'), el('button', 'Buy')] }, interactions: {} },
  { testId: 'b', title: 'B', file: 'f', line: 2, views: ['/about'], inventory: {}, interactions: {} },
];

test('reports say when a link was reached by URL but never clicked', () => {
  const c = aggregateCoverage(recs);
  const md = renderMarkdown(c);
  assert.match(md, /About †/);
  assert.match(md, /† Destination visited by URL, link never clicked\./);
  assert.doesNotMatch(md, /Buy †/);
  assert.match(renderReport({ project: 'p', coverage: c }), /Destination visited by URL, link never clicked/);
});

test('reports list never-enabled elements as not applicable, outside the score', () => {
  const c = aggregateCoverage([
    { testId: 'a', title: 'A', file: 'f', line: 1, views: ['/'], inventory: { '/': [el('button', 'Buy'), { ...el('button', 'Processing...'), disabled: true }] }, interactions: {} },
  ]);
  const html = renderReport({ project: 'p', coverage: c });
  assert.match(html, /Not applicable: never enabled/);
  assert.match(html, /0 of 1 interactive elements touched by 1 tests, 1 not applicable \(never enabled\)/);
  assert.match(renderMarkdown(c), /0 of 1 interactive elements touched by 1 tests, 1 not applicable \(never enabled\)/);
});

test('summaries carry a schema version, and a summary from another version is ignored with a message', () => {
  const c = aggregateCoverage(recs);
  assert.equal(c.schemaVersion, 1);
  assert.deepEqual(acceptSummary(JSON.parse(JSON.stringify(c)), 'coverage-summary.json', 'coverage'), { summary: JSON.parse(JSON.stringify(c)) });
  const old = JSON.parse(JSON.stringify(c));
  delete old.schemaVersion;
  const missing = acceptSummary(old, 'coverage-summary.json', 'coverage');
  assert.equal(missing.summary, undefined);
  assert.match(missing.skipped!, /Ignored coverage-summary\.json: schema version missing, this Proofline reads 1\. Run your Playwright tests to rebuild it\./);
  const newer = acceptSummary({ ...old, schemaVersion: 2 }, 'proof-summary.json', 'proof');
  assert.equal(newer.summary, undefined);
  assert.match(newer.skipped!, /schema version 2, this Proofline reads 1\. Run "npx proofline scan" to rebuild it\./);
  assert.match(acceptSummary(null, 'x.json', 'proof').skipped!, /schema version missing/);
});

test('reports show repeated list items as one element with how many were seen', () => {
  const item = (name: string) => ({ ...el('link', name, '/post'), list: 'ul#posts > li > a' });
  const c = aggregateCoverage([
    { testId: 'a', title: 'A', file: 'f', line: 1, views: ['/'], inventory: { '/': [item('Jayde post'), item('Ola post'), item('Kim post'), el('button', 'Join')] }, interactions: { '/': ['button|Join|'] } },
  ]);
  assert.equal(c.total, 2);
  assert.match(renderMarkdown(c), /link in list \(3 seen\)/);
  assert.match(renderReport({ project: 'p', coverage: c }), /<span class="role">link<\/span> in list \(3 seen\)/);
});

test('reports show grouped per-test names with how many were seen', () => {
  const c = aggregateCoverage(['Asha', 'Ben', 'Chen'].map((name) => ({
    testId: name, title: name, file: 'f', line: 1, views: ['/'],
    inventory: { '/': [el('link', name, '/profile')] }, interactions: {},
  })));
  assert.match(renderMarkdown(c), /link per test \(3 seen\)/);
  assert.match(renderReport({ project: 'p', coverage: c }), /<span class="role">link<\/span> per test \(3 seen\)/);
});

test('reports retain the visited destination note for grouped untouched links with one destination', () => {
  const c = aggregateCoverage(['Asha', 'Ben', 'Chen'].map((name) => ({
    testId: name, title: name, file: 'f', line: 1, views: ['/', '/profile'],
    inventory: { '/': [el('link', name, '/profile')] }, interactions: {},
  })));
  assert.match(renderMarkdown(c), /link per test \(3 seen\) †/);
  assert.match(renderReport({ project: 'p', coverage: c }), /Destination visited by URL, link never clicked/);
  assert.equal(c.views[0]!.elements[0]!.href, '/profile');
});

test('the fault filter only targets fault rows, so the Test strength table stays readable', () => {
  const ref = { testId: 'a', title: 'A', file: 'f', line: 1 };
  const html = renderReport({
    project: 'p',
    proof: { schemaVersion: 1, generatedAt: '', killed: 1, survived: 0, unstable: 0, notReached: 0, notApplicable: 0, errors: 0, score: 100, weakestTests: [],
      results: [{ mutant: { id: 'm1', operator: 'http-500', method: 'GET', pattern: 'http://x/api/a', tests: [ref] }, outcome: 'killed', survivors: [], killers: [ref], durationMs: 1 }],
      testStrength: [{ test: ref, faults: 1, caught: 1 }] } as unknown as ProofSummary,
  });
  const strength = html.slice(html.indexOf('<h3>Test strength</h3>'));
  assert.match(html, /<tr data-outcome="killed">/);
  assert.match(html, /tr\[hidden\]\{display:none\}/); // phone width sets tr{display:block}, which beats the hidden attribute
  assert.match(strength, /<tr><td data-label="Test">A /); // a strength row carries no data-outcome
  assert.match(html, /querySelectorAll\('tr\[data-outcome\]'\)/);
  assert.doesNotMatch(html, /querySelectorAll\('tbody tr'\)/);
});

test('"Fix these first" counts one untouched element in the singular', () => {
  const c = aggregateCoverage([
    { testId: 'a', title: 'A', file: 'f', line: 1, views: ['/'], inventory: { '/': [el('button', 'Buy')] }, interactions: {} },
  ]);
  assert.match(renderReport({ project: 'p', coverage: aggregateCoverage(recs) }), /has 2 elements no test touches, starting with /);
  assert.match(renderReport({ project: 'p', coverage: c }), /has 1 element no test touches, starting with Buy\./);
});
