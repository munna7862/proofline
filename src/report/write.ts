import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { displayPath, ensureDir, paths } from '../util/store.ts';
import { renderReport } from './html.ts';
import { renderMarkdown } from './markdown.ts';
import { SUMMARY_SCHEMA_VERSION } from '../types.ts';
import type { CoverageSummary, ProofSummary } from '../types.ts';

const COVERAGE_FILE = () => join(paths.report, 'coverage-summary.json');
const PROOF_FILE = () => join(paths.report, 'proof-summary.json');

const REBUILD = {
  coverage: 'Run your Playwright tests to rebuild it.',
  proof: 'Run "npx proofline scan" to rebuild it.',
};

/**
 * A summary read from disk, or the reason it is ignored (ADR-007). A summary with a missing or
 * different schema version came from another Proofline and is never shown or gated on.
 */
export function acceptSummary<T extends { schemaVersion?: unknown }>(
  raw: unknown,
  file: string,
  kind: keyof typeof REBUILD,
): { summary?: T; skipped?: string } {
  const version = raw && typeof raw === 'object' ? (raw as { schemaVersion?: unknown }).schemaVersion : undefined;
  if (version === SUMMARY_SCHEMA_VERSION) return { summary: raw as T };
  const found = version === undefined ? 'schema version missing' : `schema version ${String(JSON.stringify(version)).slice(0, 20)}`;
  return { skipped: ignored(file, `${found}, this Proofline reads ${SUMMARY_SCHEMA_VERSION}`, kind) };
}

const ignored = (file: string, why: string, kind: keyof typeof REBUILD) =>
  `[proofline] Ignored ${displayPath(file)}: ${why}. ${REBUILD[kind]}`;

function readIf<T extends { schemaVersion?: unknown }>(file: string, kind: keyof typeof REBUILD, warn: (line: string) => void): T | undefined {
  if (!existsSync(file)) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    // A truncated or hand-edited file is treated like one from another version.
    warn(ignored(file, 'not valid JSON', kind));
    return undefined;
  }
  const { summary, skipped } = acceptSummary<T>(raw, file, kind);
  if (skipped) warn(skipped);
  return summary;
}

/** Both summaries on disk that this Proofline can read. Skipped files are named on stderr. */
export function loadSummaries(warn: (line: string) => void = (line) => console.error(line)): { coverage?: CoverageSummary; proof?: ProofSummary } {
  return {
    coverage: readIf<CoverageSummary>(COVERAGE_FILE(), 'coverage', warn),
    proof: readIf<ProofSummary>(PROOF_FILE(), 'proof', warn),
  };
}

/**
 * Save whichever summary changed, then re-render the combined report from both. `clearCoverage`
 * removes a coverage summary left from an earlier run (a rebuild found no records). Every summary
 * that is missing for a reason is named at the top of the report, not only on stderr.
 */
export function writeReport(
  update: { coverage?: CoverageSummary; proof?: ProofSummary; clearCoverage?: boolean },
  project = basename(process.cwd()),
  notices: string[] = [],
): string {
  ensureDir(paths.report);
  if (update.clearCoverage) rmSync(COVERAGE_FILE(), { force: true });
  // aggregateCoverage and summarizeProof set the version too; stamping here keeps every written file current.
  const versioned = <T extends object>(summary: T) => JSON.stringify({ ...summary, schemaVersion: SUMMARY_SCHEMA_VERSION }, null, 2);
  if (update.coverage) writeFileSync(COVERAGE_FILE(), versioned(update.coverage));
  if (update.proof) writeFileSync(PROOF_FILE(), versioned(update.proof));
  const shown = [...notices];
  const { coverage, proof } = loadSummaries((line) => {
    console.error(line);
    shown.push(line.replace(/^\[proofline\] /, ''));
  });
  if (proof && !coverage && !shown.some((n) => /coverage/i.test(n))) {
    shown.push('No UI coverage summary yet: run your Playwright tests with the Proofline reporter to add it.');
  }
  const htmlPath = join(paths.report, 'index.html');
  writeFileSync(htmlPath, renderReport({ project, coverage, proof, notices: shown }));
  writeFileSync(join(paths.report, 'summary.md'), renderMarkdown(coverage, proof, shown));
  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      writeFileSync(process.env.GITHUB_STEP_SUMMARY, renderMarkdown(coverage, proof, shown), { flag: 'a' });
    } catch {
      /* not fatal */
    }
  }
  return htmlPath;
}
