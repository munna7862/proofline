# Sprint 8: Launch 0.1

**Goal:** Proofline 0.1 is public, installable from npm, documented on GitHub Pages, and backed by a real findings write-up from a public Playwright suite (Phase 3 exit, `docs/MASTER_PLAN.md`).
- Anyone can install Proofline from npm without packing a local tarball.
- The README and GitHub Pages site show the current report (UI coverage, fault check, no-visible-effect triage, test strength, replay) with real screenshots and a 60-second quickstart video.
- A respectful findings write-up from a public suite is shared with its maintainers first, then published alongside launch posts.

**Capacity:** 14 hours (7 days × 2 h). Planned: 11 h + 3 h buffer.

## Decisions needed (founder)

| Task | Decision | Recommendation |
|---|---|---|
| S8-T1 | Unscoped `proofline` on npm belongs to an unrelated package (`README.md`). Pick the published npm package name (e.g. `@proofline/cli` or `proofline-pw`) and confirm `package.json` `name` / exports / docs. | Check npm & trademark availability first (`docs/RISKS.md`), then pick one name and update all imports (`<name>/playwright`, `<name>/reporter`) in one commit before `npm publish`. |
| S8-T3 | Which public Playwright repository to feature in the launch write-up, and maintainer sign-off before publishing. | Start from the verified trial findings (shared privately with maintainers first per `docs/GO_TO_MARKET.md`), never mocking the project. |

## Tasks

- [ ] **S8-T1 npm publish & GitHub release (3 h)**
  Accept:
  - Package name clash resolved (`docs/RISKS.md`) and `package.json`, `README.md`, `examples/github-actions.yml`, `src/cli.ts` (`init`) updated if renamed.
  - Clean tarball consumer smoke test passes on Windows and Linux with the declared minimum `@playwright/test` (`1.45.0`) and Node (`22.18+`).
  - `0.1.0` published to npm; GitHub release `v0.1.0` tagged with changelog and `npm run verify` green.

- [ ] **S8-T2 Sample report, screenshots & GitHub Pages docs (3 h)**
  Accept:
  - `docs/sample-report/index.html` refreshed from the current demo run (replaces the Sprint 1 sample).
  - Real report screenshots and a 60-second quickstart video (OBS) added to `README.md`.
  - GitHub Pages docs live and linked from `README.md` and the repo description.

- [ ] **S8-T3 Public suite findings write-up (2.5 h)**
  Accept:
  - Findings write-up drafted from a public Playwright suite run (leading with what the suite already catches, then real gaps with `replay` verification).
  - Shared privately with the repo maintainers before publication (`docs/GO_TO_MARKET.md`).

- [ ] **S8-T4 Launch posts & suite-check outreach (1.5 h)**
  Accept:
  - Published on LinkedIn, dev.to, `r/QualityAssurance`, `r/softwaretesting`, and Playwright community channels.
  - Free 15-minute suite-check calls offered; first feedback logged.

- [ ] **S8-T5 Sprint close & Sprint 9 plan (1 h)**
  Accept:
  - `STATUS.md` records Phase 3 exit metrics (stars / downloads / outreach replies) and `SPRINT_09.md` (VS Code Lens) is drafted.

**Total: 11 h**

## Risks this sprint
- **Package rename churn.** Updating `proofline/playwright` and `proofline/reporter` across docs, `init`, and CI examples must happen together before publishing so first-time users never hit broken imports.
- **Public write-up reception.** Always lead with strengths, verify every slipped fault with `replay`, and give maintainers a chance to review before publishing.
