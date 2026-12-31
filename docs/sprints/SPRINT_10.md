# Sprint 10: The lens in both stores (draft)

**Goal:** anyone can install Proofline Lens from the VS Code Marketplace and Open VSX, and gets correct numbers with the `proofline-pw` that is on npm (Phase 4 exit, `docs/MASTER_PLAN.md`).
- The extension is live in both stores under one publisher id.
- `proofline-pw` 0.1.2 is on npm, so a scan says when it began.
- The README and the website show the extension and how to install it.

**Capacity:** 14 hours (7 days × 2 h). Planned: 8.5 h + 5.5 h buffer, because launch replies (S8-T4) come first when they arrive.

**Starting point:** `proofline-lens` 0.1.0 is built, tested and packed by CI (Sprint 9), not published. It reads the summaries of 0.1.1 from npm (checked with that package's own code, not yet in a full scan). With 0.1.1 it cannot see a file edited during the scan's two baseline runs; the `startedAt` field that closes this gap is on `main` and needs a release. Store steps: [PUBLISHING_LENS.md](../PUBLISHING_LENS.md).

## Decisions needed (founder)

| Task | Decision | Recommendation |
|---|---|---|
| S10-T2 | The publisher id. It is part of the extension's address and cannot be changed after it is created. | `munna7862`, the same name as on GitHub, unless you want a product name such as `proofline` and it is free in both stores. |
| S10-T1 | Whether 0.1.2 goes out before the extension. | Yes. It is small (`startedAt` and the shorter wait after each test) and closes that gap. |

## Tasks

- [ ] **S10-T0 Launch feedback first (1.5 h)**
  Accept: every issue and reply is answered or logged in `BACKLOG.md`; a wrong number in someone's report goes ahead of this sprint. If the posts are still not out at the close, that is written down and the task moves on.

- [ ] **S10-T1 Release 0.1.2 (1 h)**
  Accept: version and changelog raised; `npm run verify` and the consumer smoke tests green; published to npm with a GitHub release `v0.1.2` (founder); a scan in the demo-video bookshop writes `startedAt`.

- [ ] **S10-T2 VS Code Marketplace (2 h, founder at the keyboard)**
  Accept: "Proofline Lens" and the publisher id searched in both stores first; the `.vsix` installed by hand on Windows 11 in a project with `proofline-pw` from npm, and both lenses clicked (left from S9-T4); publisher created; 0.1.0 uploaded; installed from the store on Windows; the page shows icon, screenshot and working links.

- [ ] **S10-T3 Open VSX (1 h, founder at the keyboard)**
  Accept: account, publisher agreement and namespace; the same `.vsix` published; installed from there in Antigravity.

- [ ] **S10-T4 Say that it exists (1.5 h)**
  Accept: README, landing page and quickstart name the extension with the screenshot and both store links; `proofline init` and the end of a scan stay as they are.

- [ ] **S10-T5 Sprint close (1.5 h)**
  Accept: `STATUS.md` records the Phase 4 exit; Sprint 11 (PR baseline gate, first revenue) drafted with the questions to answer in the calls first.

**Total: 8.5 h**

## Demo at the end
Install the extension from the store on a clean Windows user, open the bookshop from the demo video, click "Replay one it missed".

## Risks this sprint
- **A store holds or rejects the upload.** The Marketplace checks every upload, and Open VSX shows a namespace as unverified until it is claimed. Upload early in the week; CI keeps the `.vsix` for 90 days meanwhile.
- **The name is taken.** Neither store was searched for "Proofline Lens" yet, which is why S10-T2 starts with that.
- **People install the extension without the CLI.** It then shows nothing. The README says what to install first; if that is not enough, a short "no scan yet" hint is the next step.
