/** Reads scan summaries from disk. No `vscode` import, so node:test can check it. */
import { existsSync, readFileSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { changedSinceScan, faultsByLine, foldersAbove, readSummary, REPORT_PATH, SUMMARY_PATH } from './scan.ts';
import type { LineFaults, ReadResult } from './scan.ts';

/** What the lens shows for one open file. */
export interface FileFaults {
  /** The folder the scan ran in: it holds `.proofline`. */
  scanFolder: string;
  /** Empty when the file changed since the scan. */
  lines: LineFaults[];
  outOfDate: boolean;
  /** When the scan finished, as an ISO date. */
  scannedAt: string;
}

/** A write still in progress looks like broken JSON; a file this fresh gets a second look before anyone is told. */
const SETTLE_MS = 2000;

export class ScanFiles {
  private cache = new Map<string, { stamp: string; read: ReadResult }>();
  private told = new Map<string, string>();
  private onProblem: (file: string, problem: string) => void;
  private onUnsettled: (retryInMs: number) => void;

  /** `onProblem` runs once for each unreadable summary, and again only after the file changed. */
  constructor(onProblem: (file: string, problem: string) => void, onUnsettled: (retryInMs: number) => void) {
    this.onProblem = onProblem;
    this.onUnsettled = onUnsettled;
  }

  /** The newest scan that ran this file's tests, from the folders above it up to the workspace folder. */
  faultsOf(file: string, workspaceFolder: string, hasUnsavedEdits = false): FileFaults | undefined {
    let newest: FileFaults | undefined;
    for (const scanFolder of foldersAbove(file, workspaceFolder)) {
      const read = this.read(path.join(scanFolder, ...SUMMARY_PATH));
      if (!read || 'problem' in read) continue;
      const { summary } = read;
      if (newest && Date.parse(newest.scannedAt) >= Date.parse(summary.generatedAt)) continue;
      const lines = faultsByLine(summary, scanFolder, file);
      if (!lines.length) continue;
      const outOfDate = hasUnsavedEdits || changedSinceScan(summary, modifiedAt(file) ?? Infinity);
      newest = { scanFolder, lines: outOfDate ? [] : lines, outOfDate, scannedAt: summary.generatedAt };
    }
    return newest;
  }

  private read(file: string): ReadResult | undefined {
    let stamp: string;
    let text: string;
    let age: number;
    try {
      const { mtimeMs, size } = statSync(file);
      stamp = `${mtimeMs}:${size}`;
      age = Date.now() - mtimeMs;
      const cached = this.cache.get(file);
      if (cached?.stamp === stamp) return this.tell(file, stamp, cached.read, age);
      text = readFileSync(file, 'utf8');
    } catch {
      // Not there, or gone between the two calls: no scan, nothing to say.
      this.cache.delete(file);
      return undefined;
    }
    const read = readSummary(text);
    this.cache.set(file, { stamp, read });
    return this.tell(file, stamp, read, age);
  }

  private tell(file: string, stamp: string, read: ReadResult, age: number): ReadResult {
    if (!('problem' in read) || this.told.get(file) === stamp) return read;
    if (read.invalidJson && age >= 0 && age < SETTLE_MS) {
      this.onUnsettled(SETTLE_MS - age);
      return read;
    }
    this.told.set(file, stamp);
    this.onProblem(file, read.problem);
    return read;
  }
}

export const reportIn = (scanFolder: string): string => path.join(scanFolder, ...REPORT_PATH);

/** The report nearest to a file, from its own folder up to the workspace folder. */
export function nearestReport(file: string, workspaceFolder: string): string | undefined {
  return foldersAbove(file, workspaceFolder).map(reportIn).find((report) => existsSync(report));
}

function modifiedAt(file: string): number | undefined {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return undefined;
  }
}
