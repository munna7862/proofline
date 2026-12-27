/**
 * Checks the REAL Playwright runner against demo/expected.json.
 *
 *   npm run demo && npm run demo:scan && node scripts/check-demo-scan.ts
 *
 * Calibration proves the engine; this proves the adapter (fixture, reporter, CLI scan loop)
 * reports the same outcomes when Playwright drives the demo suite.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkArtifactPrivacy, compareWithGroundTruth, loadGroundTruth } from './ground-truth.ts';
import { acceptSummary } from '../src/report/write.ts';
import type { CoverageSummary, ProofSummary } from '../src/types.ts';

const REPORT = new URL('../demo/.proofline/report/', import.meta.url);
const failures: string[] = [];

// Read like the report does: a summary the report would ignore (no or another schema version) fails here.
function read<T extends { schemaVersion?: unknown }>(name: string, kind: 'coverage' | 'proof'): T | undefined {
  const file = new URL(name, REPORT);
  if (!existsSync(file)) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    failures.push(`demo/.proofline/report/${name} is not valid JSON`);
    return undefined;
  }
  const { summary, skipped } = acceptSummary<T>(raw, fileURLToPath(file), kind);
  if (skipped) failures.push(skipped);
  return summary;
}

const coverage = read<CoverageSummary>('coverage-summary.json', 'coverage');
const proof = read<ProofSummary>('proof-summary.json', 'proof');
if (proof) {
  // The VS Code lens needs to know when the scan began, before its baseline (S9-T2).
  const faultsRan = proof.results.reduce((sum, r) => sum + r.durationMs, 0);
  const latest = Date.parse(proof.generatedAt) - faultsRan;
  if (!(Date.parse(proof.startedAt ?? '') < latest)) failures.push(`proof-summary.json startedAt "${proof.startedAt}" is not before the first fault ran`);
}
if (!coverage) failures.push('missing demo/.proofline/report/coverage-summary.json (run `npm run demo` first)');
if (!proof) failures.push('missing demo/.proofline/report/proof-summary.json (run `npm run demo:scan` first)');
const expected = loadGroundTruth();
failures.push(...compareWithGroundTruth(expected, coverage, proof));

const artifacts: Record<string, string> = {};
for (const name of ['coverage-summary.json', 'proof-summary.json', 'index.html', 'summary.md']) {
  const file = new URL(name, REPORT);
  if (existsSync(file)) artifacts[name] = readFileSync(file, 'utf8');
  else if (name === 'index.html' || name === 'summary.md') failures.push(`missing report/${name}`);
}
const rawCoverage = new URL('../raw/coverage/', REPORT);
const records = existsSync(rawCoverage) ? readdirSync(rawCoverage).filter((name) => name.endsWith('.json')) : [];
if (!records.length) failures.push('missing raw coverage records (run `npm run demo` first)');
for (const name of records) {
  artifacts[`raw/coverage/${name}`] = readFileSync(new URL(name, rawCoverage), 'utf8');
}
failures.push(...checkArtifactPrivacy(expected, artifacts));

if (coverage && proof) {
  console.log(`Real runner: UI coverage ${coverage.tested}/${coverage.total} | Fault check ${proof.killed} caught, ${proof.survived} slipped, ${proof.noVisibleEffect ?? 0} no visible effect, ${proof.unstable ?? 0} unstable, ${proof.notApplicable} n/a`);
}
if (failures.length) {
  console.error('\nDEMO SCAN CHECK FAILED\n- ' + failures.join('\n- '));
  process.exit(1);
}
console.log('Demo scan check passed: real runner matches demo/expected.json');
