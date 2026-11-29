import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { MergeError, mergeCoverage, resolveSource, sameFolder } from '../src/util/merge.ts';
import type { CoverageSummary, TestCoverageRecord } from '../src/types.ts';

const CLI = resolve('src/cli.ts');

const record = (id: string, button: string, tested = false): TestCoverageRecord => ({
  testId: id, title: id, file: 'a.spec.ts', line: 1, status: 'passed', views: ['/'],
  inventory: { '/': [{ key: `button|${button}|`, tag: 'button', role: 'button', name: button, path: 'button' }] },
  interactions: tested ? { '/': [`button|${button}|`] } : {},
});

/** A shard's `.proofline` folder with the given raw files (path under raw/ -> JSON or raw text). */
function shard(root: string, name: string, files: Record<string, unknown>): string {
  const dir = join(root, name);
  mkdirSync(join(dir, 'raw', 'coverage'), { recursive: true });
  for (const [rel, data] of Object.entries(files)) {
    const file = join(dir, 'raw', ...rel.split('/'));
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  }
  return dir;
}

test('merge replaces the target coverage with exactly the shards\' records', () => {
  const root = mkdtempSync(join(tmpdir(), 'proofline-merge-'));
  try {
    const a = shard(root, 'a', { 'coverage/t1.json': record('t1', 'Buy'), 'network/t1.json': { testId: 't1' } });
    const b = shard(root, 'b', { 'coverage/t2.json': record('t2', 'Sell'), 'coverage/t1.json': record('t1', 'Buy') });
    // An earlier local run left a record for a test the shards do not have, and a changed t2.
    const target = join(shard(root, 'out', { 'coverage/old.json': record('old', 'Gone'), 'coverage/t2.json': record('t2', 'Old label') }), 'raw', 'coverage');
    // A raw/ folder is accepted as well as its .proofline parent.
    const result = mergeCoverage([resolveSource(a), resolveSource(join(b, 'raw'))], target);
    assert.deepEqual(result, { copied: 2, identical: 1, replaced: 2, perSource: [{ given: a, records: 1 }, { given: join(b, 'raw'), records: 2 }] });
    assert.deepEqual(readdirSync(target).sort(), ['t1.json', 't2.json']);
    assert.deepEqual(JSON.parse(readFileSync(join(target, 't2.json'), 'utf8')), record('t2', 'Sell'));
    // Network and fault records are not merged: the fault check is not sharded.
    assert.equal(existsSync(join(root, 'out', 'raw', 'network', 't1.json')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('merge stops before writing when shards conflict, a record is invalid, or a shard is empty', () => {
  const root = mkdtempSync(join(tmpdir(), 'proofline-merge-'));
  try {
    const a = shard(root, 'a', { 'coverage/t1.json': record('t1', 'Buy') });
    const b = shard(root, 'b', { 'coverage/t1.json': record('t1', 'Sell'), 'coverage/t9.json': record('t9', 'Nine') });
    const target = join(shard(root, 'out', { 'coverage/keep.json': record('keep', 'Keep') }), 'raw', 'coverage');
    const untouched = () => assert.deepEqual(readdirSync(target), ['keep.json']);

    assert.throws(() => mergeCoverage([resolveSource(a), resolveSource(b)], target), (e: unknown) =>
      e instanceof MergeError && /nothing was copied/.test(e.message) && /ran in two jobs/.test(e.message) && /t1\.json/.test(e.message));
    untouched();

    const broken = shard(root, 'broken', { 'coverage/t3.json': '{"testId": "t3", "views"' });
    assert.throws(() => mergeCoverage([resolveSource(a), resolveSource(broken)], target), /Not valid JSON[\s\S]*t3\.json/);
    untouched();

    const empty = shard(root, 'empty', {});
    assert.throws(() => mergeCoverage([resolveSource(a), resolveSource(empty)], target), /No records in: .*empty.*--allow-empty/);
    untouched();
    assert.equal(mergeCoverage([resolveSource(a), resolveSource(empty)], target, { allowEmpty: true }).copied, 1);
    assert.throws(() => mergeCoverage([resolveSource(empty)], target, { allowEmpty: true }), /No shard has any coverage records/);
    assert.deepEqual(readdirSync(target), ['t1.json']);

    assert.throws(() => resolveSource(join(root, 'missing')), /Not a folder/);
    mkdirSync(join(root, 'plain'));
    assert.throws(() => resolveSource(join(root, 'plain')), /No coverage records/);
    assert.equal(sameFolder(join(a, 'raw', 'coverage'), join(a, 'raw', '.', 'coverage')), true);
    assert.equal(sameFolder(join(a, 'raw', 'coverage'), target), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('proofline merge rebuilds one coverage report from two shards', () => {
  const root = mkdtempSync(join(tmpdir(), 'proofline-merge-cli-'));
  try {
    shard(root, 'shard-1', { 'coverage/t1.json': record('t1', 'Buy', true) });
    shard(root, 'shard-2', { 'coverage/t2.json': record('t2', 'Sell'), 'coverage/t3.json': record('t3', 'Sell') });
    const env = { ...process.env };
    delete env.PROOFLINE_DIR;
    const run = (args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: root, env, encoding: 'utf8' });
    const merged = run(['merge', 'shard-1', 'shard-2']);
    assert.equal(merged.status, 0, merged.stderr);
    assert.match(merged.stdout, /shard-1: 1 record\n/);
    assert.match(merged.stdout, /shard-2: 2 records/);
    assert.match(merged.stdout, /Merged 3 coverage records into \.proofline\/raw\/coverage\. Fault checks are not merged/);
    const summary = JSON.parse(readFileSync(join(root, '.proofline', 'report', 'coverage-summary.json'), 'utf8')) as CoverageSummary;
    assert.deepEqual([summary.tests, summary.tested, summary.total], [3, 1, 2]);

    // The target itself is never a source, and an earlier scan's fault check is called out.
    writeFileSync(join(root, '.proofline', 'report', 'proof-summary.json'), JSON.stringify({ schemaVersion: 1, generatedAt: 'x', score: 1, killed: 0, survived: 0, unstable: 0, notReached: 0, notApplicable: 0, errors: 0, results: [], weakestTests: [], testStrength: [] }));
    const again = run(['merge', 'shard-1', 'shard-2', '.proofline']);
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /replaced 3 earlier records/);
    assert.match(again.stdout, /still shows the fault check from the last scan/);

    const usage = run(['merge']);
    assert.equal(usage.status, 2);
    assert.match(usage.stderr, /Usage: proofline merge/);
    const missing = run(['merge', 'nope']);
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /Not a folder: nope/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
