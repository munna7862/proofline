# Sprint 5: Phase 1 close-out

**Goal:** Phase 1's exit criteria are all met: coverage runs on two public Playwright repos (done in Sprint 4), SPA, iframes and repeated lists are handled (done), and shard merge works.
- Infrastructure endpoints are never fault targets by default, and suites can exclude their own test backdoors.
- `proofline merge` combines `.proofline/raw` from several CI jobs into one report.
- Every view in the report has at least one recorded visitor (S3-6).
- Both summaries carry a schema version, and an old file is ignored with a message instead of crashing a command (S3-10).

**Capacity:** 14 hours (7 days × 2 h). Planned: 10 h + 4 h buffer.

**Demo at the end:** `npm run demo` in two halves written to two directories, `proofline merge` of both, and the merged report matching a single run's numbers.

## Decisions (founder pre-approved 2026-11-29: "complete the project without any questions")

| Task | Decision | Recommendation |
|---|---|---|
| S5-T1 | Endpoints whose path matches a known development or realtime transport are skipped by the planner: `/socket.io`, `/sockjs-node`, `/__webpack_hmr` and `/_next/webpack-hmr` path segments, paths containing `/__vite` or `/@vite/`, and `.hot-update.` files. `proofline.config.json` gains `ignoreEndpoints` (substrings), merged with `--exclude`. Changes which faults are planned. | Yes. Breaking a hot-reload or socket transport tests nothing the user wrote, and S1 trials showed it adds noise. |
| S5-T2 | `proofline merge <dir>...` copies each directory's `raw/` records into the working `.proofline/raw/`, refuses two different records with the same name, and rebuilds the report. No new scoring. | Yes. Raw records are already one file per test, so merging is a copy. |
| S5-T3 | A test that recorded inventory on a view counts as a visitor of that view. Changes `visitedBy` only, never the score. | Yes. A view without visitors in the report is a contradiction a user would notice. |
| S5-T4 | Both summaries gain `schemaVersion: 1`. `loadSummaries` ignores a summary with a missing or different version and prints which file it skipped. Data contract change (architect). | Yes. It turns the S2-T5 crash class into a message. |

## Tasks

- [x] **S5-T1 Default infrastructure endpoint excludes (2 h)**
  Accept:
  - `planMutants` skips the default infrastructure patterns, plus `ignoreEndpoints` from `proofline.config.json` and `--exclude`.
  - The scan line says how many endpoints were skipped as infrastructure.
  - Demo: the shop home page polls `/socket.io/?EIO=4&transport=polling`; ground truth has no fault for it.
  - Unit tests in `test/plan.test.ts` and `test/config.test.ts`; README documents `ignoreEndpoints`.

- [ ] **S5-T2 `proofline merge` for CI shards (3 h)**
  Accept:
  - `proofline merge <dir>...` accepts `.proofline` directories (or their `raw/` folders), copies coverage, network and mutant records into `.proofline/raw/`, and rebuilds the report.
  - Two records with the same name and different content stop the merge with both paths named; identical copies are fine.
  - Unit test with temporary directories; CLI help and README updated; Windows paths work.
  - Demo check: two half runs merged equal one full run (`npm run demo:merge`).

- [x] **S5-T3 Every reported view has a visitor (1.5 h)**
  Accept:
  - `aggregateCoverage` counts a test with inventory on a view as its visitor.
  - Unit test; calibration unchanged (or explained).

- [x] **S5-T4 Summary schema version (2 h)**
  Accept:
  - `schemaVersion: 1` on `CoverageSummary` and `ProofSummary`, written by `writeReport`.
  - `loadSummaries` skips a missing or different version with a one-line message naming the file; `scan`, `report`, `replay` and `check` keep working.
  - Unit tests for both cases.

- [ ] **S5-T5 Phase 1 close-out (1.5 h)**
  Accept:
  - STATUS.md records Phase 1 exit against each criterion with evidence.
  - MASTER_PLAN and BACKLOG updated; Sprint 6 drafted.

**Total: 10 h**

**Order:** S5-T1 (done first, no contract change), then S5-T4 (contract change before new writers), S5-T3, S5-T2, S5-T5.

## Risks this sprint
- **Merging hides a shard that failed.** A missing directory or one with no records is reported by name, never skipped silently.
- **Over-broad excludes.** The defaults match only transport paths; an app endpoint named like `/api/socket-status` is not matched.
