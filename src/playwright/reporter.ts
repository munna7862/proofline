/**
 * Playwright reporter. Add to playwright.config.ts:
 *   reporter: [['list'], ['proofline-pw/reporter']]
 *
 * Verified in the real Playwright runner on the demo suite (Sprint 1).
 */
import type { Reporter } from '@playwright/test/reporter';
import { aggregateCoverage, type AggregateOptions } from '../coverage/aggregate.ts';
import { loadCoverageConfig } from '../config.ts';
import { displayPath, paths, readJsonDir, resetDir } from '../util/store.ts';
import { writeReport } from '../report/write.ts';
import type { TestCoverageRecord } from '../types.ts';

export interface ProoflineReporterOptions {
  ignoreViews?: string[];
  ignoreElements?: string[];
}

export default class ProoflineReporter implements Reporter {
  private options: AggregateOptions;
  private active: boolean;

  constructor(options: ProoflineReporterOptions = {}) {
    const mode = (process.env.PROOFLINE_MODE ?? 'coverage').toLowerCase();
    this.active = mode === 'coverage';
    const defaults = this.active ? loadCoverageConfig() : {};
    this.options = {
      ...defaults,
      ignoreViews: options.ignoreViews ?? defaults.ignoreViews,
      ignoreElements: options.ignoreElements ?? defaults.ignoreElements,
    };
  }

  onBegin(): void {
    if (this.active) resetDir(paths.coverage);
  }

  async onEnd(): Promise<void> {
    if (!this.active) return;
    const records = readJsonDir<TestCoverageRecord>(paths.coverage);
    if (!records.length) {
      // Keep no earlier coverage on show as if it came from this run.
      const note = 'No coverage recorded in this run, so this report shows no UI coverage. Did your tests import { test } from "proofline-pw/playwright"?';
      console.log(`[proofline] ${note}`);
      writeReport({ clearCoverage: true }, undefined, [note]);
      return;
    }
    const summary = aggregateCoverage(records, this.options);
    const file = writeReport({ coverage: summary });
    console.log(
      `[proofline] UI coverage ${Math.round(summary.score)}% (${summary.tested}/${summary.total} elements${summary.neverEnabled ? `, ${summary.neverEnabled} not applicable` : ''}${summary.testsExcluded ? `; ${summary.testsExcluded} ${summary.testsExcluded === 1 ? 'test' : 'tests'} failed, their coverage is not counted` : ''}). Report: ${displayPath(file)}`,
    );
  }

  printsToStdio(): boolean {
    return false;
  }
}
