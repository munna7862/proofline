import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { nearestReport, reportIn, ScanFiles } from '../src/files.ts';
import { SUMMARY_PATH } from '../src/scan.ts';
import { summarizeProof } from '../../src/proof/plan.ts';
import { shortHash } from '../../src/util/normalize.ts';

const HOUR = 3_600_000;

function workspace(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'pf-files-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file: string, text: string, ageMs = 0) => {
    const full = join(root, file);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
    const at = new Date(Date.now() - ageMs);
    utimesSync(full, at, at);
    return full;
  };
  /** One fault that the test at `line` of `file` (relative to the scan folder) missed. */
  const scan = (folder: string, file: string, line: number, endedAgoMs: number) => {
    const test = { testId: file, title: 't', file, line };
    const mutant = { id: shortHash('x'), operator: 'http-500' as const, method: 'GET', pattern: 'http://localhost/api', tests: [test] };
    const summary = summarizeProof([{ mutant, outcome: 'survived', survivors: [test], killers: [], durationMs: 10 }]);
    return write(join(folder, ...SUMMARY_PATH), JSON.stringify({ ...summary, generatedAt: new Date(Date.now() - endedAgoMs).toISOString() }), HOUR);
  };
  const problems: string[] = [];
  const retries: number[] = [];
  return { root, write, scan, problems, retries, scans: new ScanFiles((_, p) => problems.push(p), (ms) => retries.push(ms)) };
}

test('the newest scan of a file wins, whichever folder it ran in', (t) => {
  const { root, write, scan, scans } = workspace(t);
  const spec = write('web/tests/a.spec.ts', '', 5 * HOUR);
  assert.equal(scans.faultsOf(spec, root), undefined);
  scan('web', 'tests/a.spec.ts', 3, 2 * HOUR);
  assert.deepEqual(scans.faultsOf(spec, root)!.lines.map((l) => l.line), [3]);
  scan('.', 'web/tests/a.spec.ts', 9, HOUR);
  assert.equal(scans.faultsOf(spec, root)!.scanFolder, root);
  assert.deepEqual(scans.faultsOf(spec, root)!.lines.map((l) => l.line), [9]);
  scan('.', 'web/tests/other.spec.ts', 9, HOUR);
  assert.equal(scans.faultsOf(spec, root)!.scanFolder, join(root, 'web'), 'a newer scan without this file says nothing about it');
});

test('no numbers for a file that changed since the scan, on disk or in the editor', (t) => {
  const { root, write, scan, scans } = workspace(t);
  const spec = write('tests/a.spec.ts', '', 5 * HOUR);
  scan('.', 'tests/a.spec.ts', 3, 2 * HOUR);
  assert.equal(scans.faultsOf(spec, root)!.outOfDate, false);
  assert.deepEqual([scans.faultsOf(spec, root, true)!.outOfDate, scans.faultsOf(spec, root, true)!.lines], [true, []]);
  write('tests/a.spec.ts', '', HOUR);
  assert.deepEqual([scans.faultsOf(spec, root)!.outOfDate, scans.faultsOf(spec, root)!.lines], [true, []]);
});

test('an unreadable summary is reported once, and again after it changed', (t) => {
  const { root, write, scans, problems, retries } = workspace(t);
  const spec = write('tests/a.spec.ts', '', 5 * HOUR);
  const summary = join(...SUMMARY_PATH);
  write(summary, '{}', HOUR);
  for (let i = 0; i < 3; i++) assert.equal(scans.faultsOf(spec, root), undefined);
  assert.equal(problems.length, 1);
  write(summary, '{"schemaVersion": 9}', HOUR);
  scans.faultsOf(spec, root);
  assert.equal(problems.length, 2);
  assert.match(problems[1]!, /schema version 9/);
  assert.deepEqual(retries, []);
});

test('a summary that is still being written is looked at again before anyone is told', (t) => {
  const { root, write, scans, problems, retries } = workspace(t);
  const spec = write('tests/a.spec.ts', '', 5 * HOUR);
  const summary = join(...SUMMARY_PATH);
  write(summary, '{"schemaVersion": 1, ');
  scans.faultsOf(spec, root);
  assert.deepEqual(problems, []);
  assert.ok(retries.length === 1 && retries[0]! > 0 && retries[0]! <= 2000);
  write(summary, '{"schemaVersion": 1, ', 3000);
  scans.faultsOf(spec, root);
  assert.match(problems.join(), /not valid JSON/);
});

test('the report nearest to a file, up to the workspace folder', (t) => {
  const { root, write } = workspace(t);
  const spec = write('web/tests/a.spec.ts', '');
  assert.equal(nearestReport(spec, root), undefined);
  write('.proofline/report/index.html', '');
  assert.equal(nearestReport(spec, root), reportIn(root));
  write('web/.proofline/report/index.html', '');
  assert.equal(nearestReport(spec, root), reportIn(join(root, 'web')));
  assert.equal(nearestReport(spec, join(root, 'web', 'tests')), undefined);
});
