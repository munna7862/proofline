# Sprint backlog (draft; refine with /plan-sprint each week)

## Sprint 2: Coverage accuracy (week 2)
Planned in [SPRINT_02.md](SPRINT_02.md): id normalization, link-click rule, phantom elements, already-failing endpoints, trial re-run, S1-T5 carry-over. Done; results in STATUS.md "Sprint 2 demo".

## Sprint 3: Spot-check passes on epic-stack (week 3)
Planned in [SPRINT_03.md](SPRINT_03.md): prepack build, devtools exclusion, route-transition bleed, toasts and repeated lists, flaky catches as "unstable", trial re-run, S1-T5 carry-over.
Decision D-1 option B approved 2026-10-04: Phase 1 exit moves to week 4, later sprints move one week.

## Sprint 4: Trial numbers a QA lead can be shown (week 4)
Planned in [SPRINT_04.md](SPRINT_04.md): focus guards, per-run names, pointer-down menus, learned `:param` rework, passing tests only, nested links and renamed fields, trial re-run, trial write-up for the leads. Founder approved 2026-10-05: Phase 1 exit moves to week 5, later sprints move one week.

## Sprint 5: Phase 1 close-out (week 5)
Planned in [SPRINT_05.md](SPRINT_05.md).
- [x] Same-origin iframes in the agent, with demo pages and ground truth
- [x] Open shadow roots in the agent, with demo pages and ground truth
- [x] `proofline.config.json` with ignoreViews, ignoreElements, and viewRules
- [x] Default infrastructure endpoint excludes for `/socket.io` and suite `/api/test/*` backdoors (S5-T1)
- [x] `proofline merge` for CI shards (S5-T2)
- [x] S3-6 views with inventory but no visitors (S5-T3)
- [x] S3-10 `schemaVersion` on both summaries (S5-T4, ADR-007)

## Sprint 6: Trustworthy fault results (week 6)
Planned and completed in [SPRINT_06.md](SPRINT_06.md). Phase 1 closed 2026-11-29 (see STATUS.md).
- [x] "No visible effect" triage + ground truth in demo (`S6-T1`)
- [x] Baseline twice + flaky-in-baseline exclusion (`S6-T2`)
- [x] Deterministic round-robin `--max-mutants` ordered by dependent tests (`S6-T3`)
- [x] `--budget` time limit and minutes-left estimate (`S6-T4`; `--concurrency` stayed out to avoid shared-state flakiness)
- [x] Trial capped scans (`--max-mutants 20`) on Buggy Books and Epic Stack (`S6-T5`)

## Sprint 7: Report and CI polish (week 7)
Planned and completed in [SPRINT_07.md](SPRINT_07.md). Phase 2 closed 2026-12-05 (see STATUS.md).
- [x] `proofline report` with no raw coverage records clears the stale coverage summary and says so (S7-T3)
- [x] Say in the HTML report and Markdown when a summary was ignored (ADR-007) (S7-T3)
- [x] Per-test strength table in the report (S7-T1)
- [x] `replay` defaults to survivors only (S7-T2)
- [x] GitHub Actions example + job summary (S7-T4, examples/github-actions.yml)
- [x] README pass (`mergeTests`, string-reporter note, Git Bash leading-slash note, current status/results), STATUS, BACKLOG, Sprint 8 drafted (`S7-T5`); real screenshots and the 60-second quickstart video moved into Sprint 8 (`S8-T2`, done).

## Sprint 8: Launch 0.1 (week 8)
Planned in [SPRINT_08.md](SPRINT_08.md).
- [x] npm publish as `proofline-pw` (0.1.0, 2026-12-05)
- [x] Consumer smoke test in CI on Windows and Linux at the minimum versions
- [x] Sample report, screenshots, quickstart page, changelog
- [x] 0.1.1 on npm, GitHub releases `v0.1.0` and `v0.1.1`, GitHub Pages, 60-second and two-minute demo videos (2026-12-26)
- [ ] Findings write-up from a public suite, shared privately with maintainers first, then the launch posts (founder; drafts ready)

## Sprint 9: VS Code Lens
Planned and closed in [SPRINT_09.md](SPRINT_09.md) (2026-12-27).
- [x] Compile and run in a real VS Code, on the demo scan and in the oldest supported version
- [x] The lens checks `schemaVersion` (ADR-007) and hides numbers for a file changed since the scan
- [x] Replay in PowerShell, cmd, Git Bash and bash; "Open report" with several folders
- [x] `.vsix` built, installed and run in CI on Windows and Linux
- [ ] Install the `.vsix` by hand on Windows 11 (founder)

## Sprint 10: The lens in both stores
Drafted in [SPRINT_10.md](SPRINT_10.md).
- Release 0.1.2, publish to the VS Code Marketplace and Open VSX, then add the store links to the README and the website
- After it, a week or two after the launch posts (S8-T4): a post about the extension on its own (founder)

## Sprints 11–14: First revenue
- PR baseline gate, history, offline license keys, payments, onboarding call script, first 3 paying teams

## Backlog (Phase 2+)
- Lens: a scan in a folder beside the tests (`npx proofline scan` run from a sibling folder) or in a custom `PROOFLINE_DIR` is not found; add when a user reports it
- Shared header/nav on 3+ views as one "Shared" view; S3-7 "Destination reached another way" copy (moved from Sprint 7: changes the denominator, needs trial evidence)
- Virtualized lists built from plain elements inflate the denominator (needs approval: inventory rule). Tried 2026-12-27 on a made-up page with 1,000 rows, 12 in the page at a time, one button each with its own name. Rows as `li` count as one control ("in list (24 seen)"), which is right, and the code treats `tr` and `role="row"` the same way. With plain `div` rows the count depends on how tests scroll: one test that jumps down once gives 24 controls (1 tested), two such tests 36, four 24, and one test that scrolls in five steps 12, because the per-test grouping catches some of the rows. Proposal: treat three or more siblings with the same structure whose names change while the page scrolls as one list. Demo page and ground truth with it
- Menus that open with CSS `:hover` alone can lose links (needs approval: adds controls to the denominator). Tried the same day: a test hovers, waits and clicks "Sale"; "New arrivals" beside it is not listed as untouched, because nothing in the page's structure changed and the agent did not look again before the click left the page. Hovering without leaving the page lists both. Proposal: also look at the page on every trusted click, before the click acts. That sees the open menu and needs no timer. Demo page and ground truth with it
- Turbo-stream aware body operators for React Router/Remix `.data` (S2 candidate #8). The limitation is documented in the README and quickstart since 2026-12-27; build it when a user on such an app asks
- Learned `:param` for API endpoints (per-user endpoints reached) and stop-on-first-failure fault run option (unscheduled items from Sprint 6 draft)
- End each test faster (needs approval: can change the denominator on some suites). `npm run overhead` on 2026-12-27: 372 ms added per test on average, most of it a fixed 300 ms wait after each test for late messages; a test that ends right after a route change inside the app also waits out the 600 ms hold. Tried without the fixed wait: ask the page whether every message has arrived, and wait out a second route change that happens during the hold. That adds 92 ms per test, and calibration matched the ground truth in 5 of 5 runs (without the second part it lost 1 control of 152). What it gives up: a control that the app draws in the 300 ms after a test's last step, for example from an answer still on its way, no longer counts. The demo shop answers at once, so it cannot show that cost. Proposal: take it, once two runs each on Buggy Books and Epic Stack, old against new, show the same denominators or an explained difference
- S3-9 never-enabled list flicker between runs: accepted as is (outside the score); revisit if a user reports it
- 5 more validation conversations: follow S1-T5 replies, no fixed sprint
