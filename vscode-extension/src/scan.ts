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
interface Result {
  mutant: { id: string; operator: string; method: string; pattern: string };
  outcome: string;
  survivors: TestRef[];
  killers: TestRef[];
  durationMs?: number;
}

/** The part of proof-summary.json the lens uses. */
export interface ProofSummary {
  generatedAt: string;
  startedAt?: string;
  results: Result[];
}

/** A summary that can be shown, or why it cannot and what to do about it. */
export type ReadResult = { summary: ProofSummary } | { problem: string; invalidJson?: boolean };

const RESCAN = 'Run "npx proofline scan" to rebuild it.';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isDate = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
const isTest = (v: unknown): boolean =>
  isRecord(v) && typeof v.testId === 'string' && typeof v.file === 'string' && typeof v.line === 'number' && Number.isInteger(v.line) && v.line >= 1;
const areTests = (v: unknown): boolean => Array.isArray(v) && v.every(isTest);

function isResult(v: unknown): boolean {
  return isRecord(v) && typeof v.outcome === 'string' && areTests(v.survivors) && areTests(v.killers) && isRecord(v.mutant) &&
    [v.mutant.id, v.mutant.operator, v.mutant.method, v.mutant.pattern].every((s) => typeof s === 'string');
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
    return { problem: `it comes from another Proofline version (this extension reads schema version ${SUMMARY_SCHEMA_VERSION}). Update proofline-pw, then run "npx proofline scan" to rebuild it.` };
  }
  const complete = isDate(raw.generatedAt) && (raw.startedAt === undefined || isDate(raw.startedAt)) &&
    Array.isArray(raw.results) && raw.results.every(isResult);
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

/** The workspace folder to search up to: the outermost one, since a window can also have a folder inside another open. */
export function outermostFolder(file: string, workspaceFolders: readonly string[], p: path.PlatformPath = path): string | undefined {
  return workspaceFolders.filter((folder) => foldersAbove(file, folder, p).length).sort((a, b) => a.length - b.length)[0];
}

/** True when a path in the summary, relative to the folder the scan ran in, is exactly this file. */
export function isSameFile(file: string, scanFolder: string, summaryFile: string, p: path.PlatformPath = path): boolean {
  // path.relative compares as the platform does: without case on Windows, with case elsewhere.
  return p.relative(p.resolve(scanFolder, summaryFile), file) === '';
}

/**
 * When the scan began: no later than its end minus the time its faults took. Summaries from 0.1.1 and
 * older have no `startedAt`, so for them an edit made during the baseline runs goes unseen.
 */
export function scanStart(summary: ProofSummary): number {
  const faultsRan = summary.results.reduce((sum, r) => sum + (typeof r.durationMs === 'number' && r.durationMs > 0 ? r.durationMs : 0), 0);
  const latest = Date.parse(summary.generatedAt) - faultsRan;
  return summary.startedAt === undefined ? latest : Math.min(latest, Date.parse(summary.startedAt));
}

/**
 * True when a file changed after the scan began: its lines may have moved, so no number can be placed.
 * A file edited while the scan ran is as untrustworthy as one edited after it.
 */
export function changedSinceScan(summary: ProofSummary, changedAtMs: number): boolean {
  return changedAtMs > scanStart(summary);
}

/** Shown once per file in place of every number when `changedSinceScan`. */
export const OLD_SCAN_TITLE = 'Proofline: scan is older than this file';

/** The faults of one line of a test file. */
export interface LineFaults {
  /** 1-based, as Playwright counts. */
  line: number;
  /** Faults that made at least one test on this line fail, as the report counts a catch. */
  caught: number;
  /** Faults that reached a test on this line, each counted once. */
  faults: number;
  /** Tests on this line that a fault reached: more than one for a loop or several Playwright projects. */
  tests: number;
  /** A fault that no test on this line noticed, to replay. */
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

/** "GET /api/cart, Missing text". The summary is only a file, so nothing in it may smuggle in icons or line breaks. */
function describe({ mutant }: Result): string {
  let where = mutant.pattern;
  try {
    where = new URL(where).pathname;
  } catch {
    /* not a URL: show it as it is */
  }
  const fault = Object.hasOwn(OPERATOR_LABELS, mutant.operator) ? OPERATOR_LABELS[mutant.operator] : mutant.operator;
  const text = `${mutant.method} ${where}, ${fault}`.replace(/[\u0000-\u001f\u007f]+/g, ' ').replaceAll('$(', '(');
  return text.length > 120 ? `${text.slice(0, 119)}…` : text;
}

/** Per line of one test file, in line order: the faults that reached its tests and how many they caught. */
export function faultsByLine(summary: ProofSummary, scanFolder: string, file: string, p: path.PlatformPath = path): LineFaults[] {
  const sameFile = new Map<string, boolean>();
  const here = (t: TestRef) => {
    let same = sameFile.get(t.file);
    if (same === undefined) sameFile.set(t.file, (same = isSameFile(file, scanFolder, t.file, p)));
    return same;
  };
  const lines = new Map<number, { caught: number; faults: number; tests: Set<string>; missed?: Result }>();
  for (const r of summary.results) {
    if (r.outcome !== 'killed' && r.outcome !== 'survived') continue;
    const caughtOn = new Set(r.killers.filter(here).map((t) => t.line));
    for (const t of [...r.killers, ...r.survivors].filter(here)) {
      if (!lines.has(t.line)) lines.set(t.line, { caught: 0, faults: 0, tests: new Set() });
      lines.get(t.line)!.tests.add(t.testId);
    }
    for (const line of new Set([...caughtOn, ...r.survivors.filter(here).map((t) => t.line)])) {
      const entry = lines.get(line)!;
      entry.faults++;
      if (caughtOn.has(line)) entry.caught++;
      // A fault that slipped past the whole suite comes before one that another test caught.
      else if (isFaultId(r.mutant.id) && (!entry.missed || (entry.missed.outcome === 'killed' && r.outcome === 'survived'))) entry.missed = r;
    }
  }
  return [...lines].sort(([a], [b]) => a - b).map(([line, { caught, faults, tests, missed }]) => ({
    line, caught, faults, tests: tests.size, ...(missed ? { missed: { id: missed.mutant.id, what: describe(missed) } } : {}),
  }));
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

/**
 * What to type in a terminal to replay a fault, undefined for an id Proofline did not write: ids come
 * from a file and end up in a shell. `--no-install` keeps npx from fetching the unrelated `proofline`
 * package where `proofline-pw` is not installed. On Windows, `npx.cmd` works in PowerShell, cmd and Git
 * Bash; plain `npx` is a script there, which Windows PowerShell blocks by default on a client PC.
 * Limit: a local Windows window whose default terminal is a WSL shell cannot run `npx.cmd`.
 */
export function replayCommand(id: unknown, platform: NodeJS.Platform = process.platform): string | undefined {
  return isFaultId(id) ? `${platform === 'win32' ? 'npx.cmd' : 'npx'} --no-install proofline replay ${id}` : undefined;
}
