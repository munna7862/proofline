# Master Plan: Proofline

**One line:** Proofline proves your Playwright tests work. It shows which UI your tests touch, then breaks your APIs on purpose and lists the tests that stay green anyway.

**Status (January 2027):** Proofline is a personal project, not a product for sale. There are no paid features, licence keys, payments, launch posts or outreach planned.

**Capacity:** 2 hours a day, about 14 hours a week. Every estimate below assumes that.
**Budget:** ₹0. Every tool in the build, test and launch path is free (see guide, "Zero-cost stack").

## Why this, why now

- AI now writes a large share of tests. Teams can no longer tell a real test from one that only clicks around. Proofline answers that with evidence, not opinion.
- Cypress offers UI Coverage, which shows that "what did my tests touch" is a real question. Playwright users have no equivalent.
- E2E mutation testing exists only as research prototypes. There is no product a QA lead can run in one command.

## Phases

| Phase | Weeks | Goal | Exit criteria |
|---|---|---|---|
| 0. Foundations and validation | 1 | Starter runs on your machine; 10+ QA leads have seen a sample report | `npm run verify` green locally; 10 DMs sent; waitlist live |
| 1. UI coverage, real world | 1–3 | Coverage works on real suites, not just the demo | Runs on 2 public Playwright repos; SPA, iframes and repeated lists handled; shard merge works. **Met 2026-11-29** (STATUS.md, "Phase 1 exit") |
| 2. Fault check, real world | 3–5 | `proofline scan` gives trustworthy results on real suites | Scan finishes under 20 min on a 100-test suite with defaults; "no visible effect" triage cuts noise; replay works |
| 3. Launch 0.1 | 6 | Public, installable, findable | npm package published; README + docs site on GitHub Pages |
| 4. VS Code Lens | 7–8 | Findings show up where people write tests | Extension on VS Code Marketplace and Open VSX; lens shows "caught X of Y faults" with replay |
| 5. Later ideas | Month 4+ | Grow the engine when I want to | PR gate against the main-branch baseline, resilience score, WebdriverIO adapter |

## Phase details

### Phase 0: Foundations and validation (week 1)
- Verify the starter on your machine (Sprint 1, tasks 1–3).
- Decide the name after checking npm, GitHub and a trademark search. "Proofline" is a working name.

### Phase 1: UI coverage, real world (weeks 1–3)
- Run on two public Playwright repos with real backends. Log every miss in docs/STATUS.md.
- Handle: shadow DOM (open roots), same-origin iframes, virtualized lists, elements that appear only after hover.
- Config file `proofline.config.json` (optional): ignoreViews, ignoreElements, view grouping rules.
- `proofline merge` for sharded CI: combine `.proofline/raw` from several jobs.

### Phase 2: Fault check, real world (weeks 3–5)
- Baseline twice (`--baseline-runs 2`) and drop tests that are flaky in baseline.
- "No visible effect" triage: snapshot visible text at end of each test in baseline and mutant runs; if identical, label the fault "no visible effect" instead of "slipped through". This removes most noise.
- Time budget (`--budget 15m`) and parallel mutants (`--concurrency 2`).
- DOM operators (optional): hide an element, disable a button.

### Phase 3: Launch 0.1 (week 6)
- `npm publish`, GitHub release, docs site on GitHub Pages.

### Phase 4: VS Code Lens (weeks 7–8)
- Ship vscode-extension/ to VS Code Marketplace and Open VSX (both free to publish).
- Lens text: "Caught 0 of 8 faults · replay one it missed". Free.

### Phase 5: Later ideas (month 4+)
- PR gate against the main-branch baseline ("this PR added 3 untested buttons") and trend history, free like the rest.
- Resilience score: same injection engine, different question: does the app show a useful error, a retry, no blank screens?
- WebdriverIO adapter (engine stays unchanged; adapter attaches via CDP).

## Success metrics

| By | Metric |
|---|---|
| Week 6 | Published; 100 GitHub stars or 300 weekly npm downloads |
