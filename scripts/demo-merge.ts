/**
 * Checks `proofline merge` on the REAL Playwright runner: the demo suite runs as two shards,
 * each into its own folder, then the merged coverage must match demo/expected.json exactly
 * like a single run does.
 *
 *   npm run demo:merge
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareWithGroundTruth, loadGroundTruth } from './ground-truth.ts';
import type { CoverageSummary } from '../src/types.ts';

const DEMO = fileURLToPath(new URL('../demo/', import.meta.url));
const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const playwright = createRequire(join(DEMO, 'package.json')).resolve('@playwright/test/cli');
const root = mkdtempSync(join(tmpdir(), 'proofline-demo-merge-'));
const failures: string[] = [];

try {
  const counts: number[] = [];
  const shards = ['1/2', '2/2'].map((shard, i) => {
    const dir = join(root, `shard-${i + 1}`);
    // The suite passes as a whole (its one failing test is marked test.fail()), so each shard must too.
    const run = spawnSync(process.execPath, [playwright, 'test', `--shard=${shard}`, '--reporter=dot'], {
      cwd: DEMO, encoding: 'utf8', env: { ...process.env, PROOFLINE_DIR: dir },
    });
    if (run.error || run.status !== 0) {
      failures.push(`shard ${shard} exited ${run.status ?? run.error?.message}:\n${(run.stdout + run.stderr).trim().slice(-2000)}`);
    }
    const coverage = join(dir, 'raw', 'coverage');
    counts.push(existsSync(coverage) ? readdirSync(coverage).filter((f) => f.endsWith('.json')).length : 0);
    return dir;
  });
  if (counts.some((n) => n === 0)) failures.push(`a shard recorded nothing: ${counts.join(' and ')} records`);

  const target = join(root, 'merged');
  const merged = spawnSync(process.execPath, [CLI, 'merge', ...shards], {
    cwd: DEMO, encoding: 'utf8', env: { ...process.env, PROOFLINE_DIR: target },
  });
  process.stdout.write(merged.stdout);
  if (merged.status !== 0) failures.push(`proofline merge exited ${merged.status}: ${merged.stderr.trim()}`);
  else {
    // Each test runs in exactly one shard: no duplicates, and the shards add up to the whole suite.
    if (/identical cop/.test(merged.stdout)) failures.push('the shards overlapped: some records appeared in both');
    const coverage = JSON.parse(readFileSync(join(target, 'report', 'coverage-summary.json'), 'utf8')) as CoverageSummary;
    const recorded = coverage.tests + coverage.testsExcluded;
    if (counts[0]! + counts[1]! !== recorded) failures.push(`shards recorded ${counts.join(' + ')} records, the merged report counts ${recorded}`);
    failures.push(...compareWithGroundTruth(loadGroundTruth(), coverage, undefined));
    console.log(`Merged shards (${counts.join(' + ')} records): UI coverage ${coverage.tested}/${coverage.total} from ${coverage.tests} tests`);
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}

if (failures.length) {
  console.error('\nDEMO MERGE CHECK FAILED\n- ' + failures.join('\n- '));
  process.exit(1);
}
console.log('Demo merge check passed: two merged shards match demo/expected.json');
