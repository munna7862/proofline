# Sprint 8: Launch 0.1

**Goal:** Proofline 0.1 is public, installable from npm, documented on GitHub Pages, and backed by a real findings write-up from a public Playwright suite (Phase 3 exit, `docs/MASTER_PLAN.md`).
- Anyone can install Proofline from npm without packing a local tarball.
- The README and GitHub Pages site show the current report (UI coverage, fault check, no-visible-effect triage, test strength, replay) with real screenshots and a 60-second quickstart video.
- A respectful findings write-up from a public suite is shared with its maintainers first, then published alongside launch posts.

**Capacity:** 14 hours (7 days × 2 h). Planned: 11 h + 3 h buffer.

## Decisions needed (founder)

| Task | Decision | Recommendation |
|---|---|---|
| S8-T1 | Unscoped `proofline` on npm belongs to an unrelated package (`README.md`). Founder picked **`proofline-pw`** (2026-12-05). | Done: `package.json`, exports, `src/cli.ts`, `demo/`, `README.md`, and docs updated to `proofline-pw` before `npm publish`. |
| S8-T3 | Which public Playwright repository to feature in the launch write-up, and maintainer sign-off before publishing. | Start from the verified trial findings (shared privately with maintainers first per `docs/GO_TO_MARKET.md`), never mocking the project. |

## Tasks

- [ ] **S8-T1 npm publish & GitHub release (3 h)** — 0.1.0 published 2026-12-05; consumer smoke test runs in CI on Windows and Linux at the minimum versions. **Left (founder):** publish 0.1.1, then create the releases: `v0.1.0` on `73d75d7` (the commit npm's 0.1.0 was built from) and `v0.1.1` on the published commit.
  Accept:
  - Package name clash resolved (`docs/RISKS.md`) and `package.json`, `README.md`, `examples/github-actions.yml`, `src/cli.ts` (`init`) updated if renamed.
  - Clean tarball consumer smoke test passes on Windows and Linux with the declared minimum `@playwright/test` (`1.45.0`) and Node (`22.18+`).
  - `0.1.0` published to npm; GitHub release `v0.1.0` tagged with changelog and `npm run verify` green.

- [ ] **S8-T2 Sample report, screenshots & GitHub Pages docs (3 h)** — sample report current, screenshots and `docs/quickstart.html` in place. **Left (founder):** turn on Pages (`main`, `/docs`), record the 60-second video, then link the site from `README.md` and the repo description.
  Accept:
  - `docs/sample-report/index.html` refreshed from the current demo run (replaces the Sprint 1 sample).
  - Real report screenshots and a 60-second quickstart video (OBS) added to `README.md`.
  - GitHub Pages docs live and linked from `README.md` and the repo description.

- [ ] **S8-T3 Public suite findings write-up (2.5 h)** — drafted outside this repository from the logged trial results: Epic Stack for what a strong suite catches (19 of 19, nothing slipped), and our own Buggy Books for the gaps. **Left (founder):** re-run the Buggy Books faults it quotes, show the Epic Stack part to its maintainers, then publish.
  Accept:
  - Findings write-up drafted from a public Playwright suite run (leading with what the suite already catches, then real gaps with `replay` verification).
  - Shared privately with the repo maintainers before publication (`docs/GO_TO_MARKET.md`).

- [ ] **S8-T4 Launch posts & suite-check outreach (1.5 h)** — posts drafted. **Left (founder):** publish them and log the first feedback.
  Accept:
  - Published on LinkedIn, dev.to, `r/QualityAssurance`, `r/softwaretesting`, and Playwright community channels.
  - Free 15-minute suite-check calls offered; first feedback logged.

- [ ] **S8-T5 Sprint close & Sprint 9 plan (1 h)** — [SPRINT_09.md](SPRINT_09.md) drafted. **Left:** launch metrics in `STATUS.md` once the posts are out.
  Accept:
  - `STATUS.md` records Phase 3 exit metrics (stars / downloads / outreach replies) and `SPRINT_09.md` (VS Code Lens) is drafted.

**Total: 11 h**

## Risks this sprint
- **Package rename churn.** Updating `proofline-pw/playwright` and `proofline-pw/reporter` across docs, `init`, and CI examples must happen together before publishing so first-time users never hit broken imports.
- **Public write-up reception.** Always lead with strengths, verify every slipped fault with `replay`, and give maintainers a chance to review before publishing.
