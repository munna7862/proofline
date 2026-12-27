/**
 * What the lens may say about a scan, without any `vscode` import so node:test can check it.
 * The rule (AGENTS.md rule 7): numbers appear only when they still belong to the line they sit on.
 */
import * as path from 'node:path';

/** The summary version this extension reads (ADR-007). A test keeps it equal to src/types.ts. */
export const SUMMARY_SCHEMA_VERSION = 1;

/** Where a scan writes its summary, inside the folder `proofline scan` ran in. */
export const SUMMARY_PATH = ['.proofline', 'report', 'proof-summary.json'];
export const REPORT_PATH = ['.proofline', 'report', 'index.html'];

interface TestRef { testId: string; title: string; file: string; line: number }
interface Strength { test: TestRef; faults: number; caught: number }
interface Result {
  mutant: { id: string; operator: string; method: string; pattern: string };
  outcome: string;
  survivors: TestRef[];
  durationMs?: number;
}

/** The part of proof-summary.json the lens uses. */
export interface ProofSummary {
  generatedAt: string;
  startedAt?: string;
  testStrength: Strength[];
  results: Result[];
}

/** A summary that can be shown, or why it cannot and what to do about it. */
export type ReadResult = { summary: ProofSummary } | { problem: string; invalidJson?: boolean };

const RESCAN = 'Run "npx proofline scan" to rebuild it.';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isTest = (v: unknown): boolean => isRecord(v) && typeof v.testId === 'string' && typeof v.file === 'string' && isCount(v.line) && v.line >= 1;

function isStrength(v: unknown): boolean {
  return isRecord(v) && isTest(v.test) && isCount(v.faults) && isCount(v.caught) && v.caught <= v.faults;
}

function isResult(v: unknown): boolean {
  return isRecord(v) && typeof v.outcome === 'string' && Array.isArray(v.survivors) && v.survivors.every(isTest) &&
    isRecord(v.mutant) && [v.mutant.id, v.mutant.operator, v.mutant.method, v.mutant.pattern].every((s) => typeof s === 'string');
}

/** Reads the text of proof-summary.json. Anything this extension cannot vouch for is a problem, never a guess. */
export function readSummary(text: string): ReadResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { problem: `it is not valid JSON. ${RESCAN}`, invalidJson: true };
  }
  const version = isRecord(raw) ? raw.schemaVersion : undefined;
  if (typeof version === 'number' && version > SUMMARY_SCHEMA_VERSION) {
    return { problem: `it has schema version ${version} and this extension reads ${SUMMARY_SCHEMA_VERSION}. Update the Proofline Lens extension.` };
  }
  if (!isRecord(raw) || version !== SUMMARY_SCHEMA_VERSION) {
    return { problem: `it comes from another Proofline version (this extension reads schema version ${SUMMARY_SCHEMA_VERSION}). ${RESCAN}` };
  }
  const complete = typeof raw.generatedAt === 'string' && Number.isFinite(Date.parse(raw.generatedAt)) &&
    Array.isArray(raw.testStrength) && raw.testStrength.every(isStrength) && Array.isArray(raw.results) && raw.results.every(isResult);
  if (!complete) return { problem: `it is incomplete. ${RESCAN}` };
  return { summary: raw as unknown as ProofSummary };
}

/** The folders that may hold the `.proofline` of a file: its own, then each parent, up to the workspace folder. */
export function foldersAbove(file: string, workspaceFolder: string, p: path.PlatformPath = path): string[] {
  const inside = p.relative(workspaceFolder, file);
  if (!inside || inside === '..' || inside.startsWith(`..${p.sep}`) || p.isAbsolute(inside)) return [];
  const folders: string[] = [];
  for (let dir = p.dirname(file); ; dir = p.dirname(dir)) {
    folders.push(dir);
    if (p.relative(workspaceFolder, dir) === '' || p.dirname(dir) === dir) return folders;
  }
}

/** True when a path in the summary, relative to the folder the scan ran in, is exactly this file. */
export function isSameFile(file: string, scanFolder: string, summaryFile: string, p: path.PlatformPath = path): boolean {
  // path.relative compares as the platform does: without case on Windows, with case elsewhere.
  return p.relative(p.resolve(scanFolder, summaryFile), file) === '';
}

/**
 * When the scan began. A file edited while the scan ran is as untrustworthy as one edited after it.
 * Summaries from 0.1.1 and older have no `startedAt`: their faults' run time gives the latest moment
 * the first fault can have started, which leaves only an edit during the baseline unseen.
 */
export function scanStart(summary: ProofSummary): number {
  const started = Date.parse(summary.startedAt ?? '');
  if (Number.isFinite(started)) return started;
  const faultsRan = summary.results.reduce((sum, r) => sum + (typeof r.durationMs === 'number' && r.durationMs > 0 ? r.durationMs : 0), 0);
  return Date.parse(summary.generatedAt) - faultsRan;
}

/** The faults of one line of a test file. */
export interface LineFaults {
  /** 1-based, as Playwright counts. */
  line: number;
  caught: number;
  faults: number;
  /** Tests declared on this line: more than one for a loop or several Playwright projects. */
  tests: number;
  /** A fault this line's tests stayed green with, to replay. */
  missed?: { id: string; what: string };
}

/** The report's fault names. A test keeps them equal to src/proof/operators.ts. */
export const OPERATOR_LABELS: Record<string, string> = {
  'http-500': 'Server error (500)',
  'network-fail': 'Network failure',
  'empty-json': 'Empty result',
  'shift-numbers': 'Wrong numbers (+1)',
  'blank-strings': 'Missing text',
};

function describe(result: Result): string {
  let where = result.mutant.pattern;
  try {
    where = new URL(where).pathname;
  } catch {
    /* not a URL: show it as it is */
  }
  return `${result.mutant.method} ${where}, ${OPERATOR_LABELS[result.mutant.operator] ?? result.mutant.operator}`;
}

/** Per line of one test file, in line order: what its tests caught, summed when a line declares several. */
export function faultsByLine(summary: ProofSummary, scanFolder: string, file: string, p: path.PlatformPath = path): LineFaults[] {
  const byLine = new Map<number, Strength[]>();
  for (const s of summary.testStrength) {
    if (s.faults === 0 || !isSameFile(file, scanFolder, s.test.file, p)) continue;
    byLine.set(s.test.line, [...(byLine.get(s.test.line) ?? []), s]);
  }
  // A fault every test missed comes before one that another test caught.
  const missedBy = (ids: Set<string>, outcome: string) =>
    summary.results.find((r) => r.outcome === outcome && isFaultId(r.mutant.id) && r.survivors.some((t) => ids.has(t.testId)));
  return [...byLine.entries()].sort(([a], [b]) => a - b).map(([line, tests]) => {
    const ids = new Set(tests.map((s) => s.test.testId));
    const missed = missedBy(ids, 'survived') ?? missedBy(ids, 'killed');
    return {
      line,
      caught: tests.reduce((sum, s) => sum + s.caught, 0),
      faults: tests.reduce((sum, s) => sum + s.faults, 0),
      tests: tests.length,
      ...(missed ? { missed: { id: missed.mutant.id, what: describe(missed) } } : {}),
    };
  });
}

/** The lens text. The denominator always shows. */
export function lineTitle(l: LineFaults): string {
  const count = `Proofline: caught ${l.caught} of ${l.faults} ${l.faults === 1 ? 'fault' : 'faults'}`;
  return l.tests > 1 ? `${count} (${l.tests} tests on this line)` : count;
}

/** A fault id as Proofline writes it (`shortHash` in src/util/normalize.ts): seven base-36 characters. */
export function isFaultId(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9a-z]{7}$/.test(id);
}
