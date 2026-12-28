/** Shared data contracts. Every file Proofline writes to disk uses these shapes. */

/**
 * Version of coverage-summary.json and proof-summary.json (ADR-007). Bump it on any field change
 * the renderer cannot tolerate; readers ignore a summary with another version instead of migrating it.
 */
export const SUMMARY_SCHEMA_VERSION = 1;

export interface ElementInfo {
  /** Stable key within a view: role|name|testid */
  key: string;
  tag: string;
  role: string;
  name: string;
  testId?: string;
  /** Normalized destination view for links */
  href?: string;
  /** Short CSS path, for humans to locate the element */
  path: string;
  /** Structural position within the display path. Null means multiple positions were observed. */
  position?: string | null;
  /** Seen only while `disabled` or inside `aria-busy="true"` (a busy label such as "Processing..."). */
  disabled?: boolean;
  /** Inside a list item: the list's path plus the element's path within its item. Same value = siblings. */
  list?: string;
  /** Inside 3+ alike plain siblings: the value `list` would have if they were list items, per level of such siblings. Counts as a list only when `virtualLists` names one. */
  rows?: string[];
  /** How many distinct list items or per-test names collapsed into this element. */
  seen?: number;
}

export type AgentMessage =
  | { type: 'view'; view: string }
  | { type: 'inventory'; view: string; elements: (ElementInfo & { nodeId?: string })[] }
  | { type: 'rename'; view: string; nodeId: string; element: ElementInfo }
  /** The elements with this value in `rows` belong to a list that keeps only the rows near the screen in the page. */
  | { type: 'virtual-list'; view: string; list: string }
  | { type: 'interaction'; view: string; key: string; event: string; nodeId?: string };

/** Everything one test touched. Written per test to .proofline/raw/coverage/<testId>.json */
export interface TestCoverageRecord {
  testId: string;
  title: string;
  file: string;
  line: number;
  status?: string;
  views: string[];
  inventory: Record<string, ElementInfo[]>;
  interactions: Record<string, string[]>; // view -> element keys
  /** view -> `rows` values of lists that keep only the rows near the screen in the page (virtualized lists). */
  virtualLists?: Record<string, string[]>;
}

export interface ElementCoverage extends ElementInfo {
  tested: boolean;
  testedBy: string[];
  /** Untested link whose destination view some test opened another way (page.goto, redirect). */
  reachedByUrl?: boolean;
}

export interface ViewCoverage {
  view: string;
  visitedBy: string[];
  elements: ElementCoverage[];
  tested: number;
  total: number;
  /** Not applicable, never enabled: seen only while disabled or busy. Outside the score, shown in the report. */
  neverEnabled: ElementInfo[];
}

export interface CoverageSummary {
  schemaVersion: typeof SUMMARY_SCHEMA_VERSION;
  generatedAt: string;
  tests: number;
  /** Tests that did not pass; their coverage is not counted. */
  testsExcluded: number;
  score: number; // 0..100
  tested: number;
  total: number;
  /** Elements outside the score because no test ever saw them enabled. */
  neverEnabled: number;
  views: ViewCoverage[];
  untestedLinks: { href: string; from: string[] }[];
}

/** One API endpoint a test called during the baseline run. */
export interface EndpointUse {
  key: string; // "GET http://host/api/products"
  method: string;
  pattern: string; // origin + normalized path
  json: boolean;
  /** Distinct HTTP status codes seen in baseline, sorted. Status only, never bodies. */
  statuses?: number[];
}

export interface TestRef {
  testId: string;
  title: string;
  file: string;
  line: number;
}

export interface TestNetworkRecord extends TestRef {
  status?: string;
  endpoints: EndpointUse[];
  /** Hash of the visible page text when the test ended (S6-T1). Only the hash, never the text. */
  textHash?: string;
}

export type OperatorId = 'http-500' | 'network-fail' | 'empty-json' | 'shift-numbers' | 'blank-strings';

export interface Mutant {
  id: string;
  operator: OperatorId;
  method: string;
  pattern: string;
  /** Tests that called this endpoint during baseline; only these run for this mutant. */
  tests: TestRef[];
  /** Set by the planner when the fault cannot change anything; such a mutant is never run. */
  notApplicable?: string;
}

export type MutantOutcome = 'killed' | 'survived' | 'no-visible-effect' | 'unstable' | 'not-reached' | 'not-applicable' | 'not-run' | 'error';

export interface MutantResult {
  mutant: Mutant;
  outcome: MutantOutcome;
  /** Why the fault is not applicable or unstable; shown next to it in the report. */
  reason?: string;
  /** Tests that stayed green while the fault was active: the actionable list. */
  survivors: TestRef[];
  killers: TestRef[];
  durationMs: number;
}

/** What the fixture writes per test during a mutant run. */
export interface MutantHitRecord extends TestRef {
  mutantId: string;
  hit: boolean;
  changed: boolean;
  /** Hash of the visible page text when the test ended, as in TestNetworkRecord. */
  textHash?: string;
  status: string;
}

export interface ProofSummary {
  schemaVersion: typeof SUMMARY_SCHEMA_VERSION;
  generatedAt: string;
  /** When the scan began, before its baseline. A test file edited later may have moved its lines. Absent in older summaries. */
  startedAt?: string;
  score: number; // killed / (killed + survived), 0..100
  killed: number;
  survived: number;
  /** Caught only by a test that passed when re-run with the same fault: flaky, outside the score. */
  unstable: number;
  /** Changed a response, every receiving test passed, and none ended on different page text (S6-T1). Outside the score. Absent in older summaries. */
  noVisibleEffect?: number;
  /** Planned but not started because the scan budget ran out (S6-T4). Outside the score. Absent in older summaries. */
  notRun?: number;
  notReached: number;
  notApplicable: number;
  errors: number;
  results: MutantResult[];
  /** Tests ranked by how many faults they let through */
  weakestTests: { test: TestRef; survivedFaults: number }[];
  /** Per test: faults that reached it and how many made it fail. Feeds the VS Code lens. */
  testStrength: { test: TestRef; faults: number; caught: number }[];
  /** Tests whose result differed between baseline runs: never used to plan or judge a fault. */
  flakyInBaseline?: TestRef[];
}
