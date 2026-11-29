# Sprint 6: Trustworthy fault results

**Goal:** `proofline scan` results a QA lead would trust and act on (Phase 2 exit, docs/phases/PHASE_2_FAULT_CHECK.md).
- A fault whose changed response never changes what the page shows is "no visible effect", outside the score, instead of "slipped through".
- Tests that are flaky in the baseline are found by running it twice, listed, and never used to judge a fault.
- `--max-mutants` keeps the faults that matter: endpoints that more tests depend on first, spread across endpoints, deterministic.
- `--budget` bounds a scan's wall time, and the progress line shows time remaining.

**Capacity:** 14 hours (7 days × 2 h). Planned: 12 h + 2 h buffer.

**Demo at the end:** the demo scan with the new outcomes and the ground truth, then a capped scan (`--max-mutants 20`) on both trial suites compared with the Sprint 4 scans.

## Decisions (founder pre-approved 2026-11-29: "complete the project without any questions")

| Task | Decision | Recommendation |
|---|---|---|
| S6-T1 | Each test records a hash of the page's visible text when it ends, in the baseline and in every fault run. A fault that would be "survived" is "no visible effect" when every test that received the changed response ended with the same visible text as in its baseline. Outside the score, listed. Only a hash is stored, never the text. Changes scoring. | Yes. Phase 2 deliverable 3. A response nobody shows is not a gap the suite can be blamed for. |
| S6-T2 | `scan --baseline-runs 2` (default 2) runs the baseline twice; a test whose status differs between runs is "flaky in baseline": excluded from planning and judging, listed in the report. Changes which tests judge faults. | Yes. Phase 2 deliverable 2. It also explains S4-8's not-reached flips. |
| S6-T3 | `--max-mutants N` picks faults round-robin over endpoints ordered by dependent tests (most first, then pattern), operators in a fixed order. Deterministic. Changes which faults a capped scan runs. | Yes. Today the cap takes the alphabetically first endpoints. |
| S6-T4 | `--budget <minutes>` stops starting new faults once the budget is spent; unrun faults are "not run", outside the score, counted. The progress line shows faults left and an estimate. | Yes. Phase 2 deliverable 4. `--concurrency` stays out: shared app state (the demo cart) makes parallel fault runs flaky. |

## Tasks

- [ ] **S6-T1 "No visible effect" triage (4 h)**
  Accept:
  - Baseline and fault records carry `textHash` (SHA-256 of normalized visible text at test end); nothing else from the page.
  - `judgeMutant` returns `no-visible-effect` for a would-be survivor whose receiving tests all match their baseline hash.
  - Summary, HTML, Markdown and headline show the count, outside the score.
  - Demo: an endpoint the shop fetches but never shows; its body faults are `no-visible-effect` in demo/expected.json.
  - Unit tests; calibration before/after line.

- [x] **S6-T2 Baseline twice (2.5 h)**
  Accept:
  - `--baseline-runs` (default 2); tests whose status differs are excluded and listed as "flaky in baseline".
  - Unit test of the comparison; a demo test that fails on every second baseline run is caught by it in calibration and in the real scan (the tips test is flaky only in fault runs, so it stays "unstable").

- [x] **S6-T3 Deterministic, spread-out fault cap (1.5 h)**
  Accept:
  - `planMutants` with `maxMutants` orders endpoints by dependent tests, then pattern, and takes operators round-robin.
  - Unit test.

- [ ] **S6-T4 Scan budget and progress estimate (2 h)**
  Accept:
  - `--budget <minutes>`; unrun faults are `not-run`, counted and listed, outside the score.
  - Progress line `[i/n] ... about M min left`.
  - Unit tests for the budget decision and estimate.

- [ ] **S6-T5 Sprint demo: capped scans on both trial suites (2 h)**
  Accept:
  - `npx proofline scan --max-mutants 20` on Buggy Books and Epic Stack with this package; STATUS table against the Sprint 4 scans, every number with its denominator.

**Total: 12 h**

**Order:** S6-T3 (smallest, no new outcome), S6-T2, S6-T1, S6-T4, S6-T5.

## Risks this sprint
- **Hiding real gaps as "no visible effect".** A changed value that renders identically (rounded price) is a real but invisible gap. The report lists these faults so a lead can check them; the score excludes them like "not applicable".
- **Longer scans.** Baseline twice adds one full run. The budget and the cap keep it bounded.
