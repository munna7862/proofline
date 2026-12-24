# Sprint 9: VS Code Lens (draft)

**Goal:** someone writing a Playwright test sees, above it, how many faults it caught in the last scan and can replay one it missed (first half of Phase 4, `docs/MASTER_PLAN.md`).
- The extension in `vscode-extension/` compiles and runs in VS Code against a real `proofline scan` result.
- It never shows numbers it cannot trust: an old or unreadable summary, or a file edited since the scan, is said, not hidden.
- A `.vsix` installs on Windows and Linux.

**Capacity:** 14 hours (7 days × 2 h). Planned: 11 h + 3 h buffer.

**Starting point:** the extension is a skeleton that has never been run. From reading the code: it does not check `schemaVersion` (ADR-007), it matches files by path ending (so `tests/shop.spec.ts` also matches `e2e/tests/shop.spec.ts`), it reads only the first workspace folder when opening the report, and `publisher` is a placeholder.

## Decisions needed (founder)

| Task | Decision | Recommendation |
|---|---|---|
| S9-T1 | Dev dependencies for the extension: `@types/vscode` and `@vscode/vsce`. | Yes, both only in `vscode-extension/`. The published package keeps zero runtime dependencies. |
| S9-T2 | What the lens says when the test file changed after the scan. | "Scan is older than this file" in place of the numbers. Line numbers may have moved, so the numbers could sit above the wrong test. |
| S9-T4 | Publisher id, and accounts on the VS Code Marketplace and Open VSX. | Founder creates both. Needed only for publishing (Sprint 10). |

## Tasks

- [ ] **S9-T0 Launch feedback first (1 h)**
  Accept: every issue and reply from the 0.1 launch is answered or logged in `BACKLOG.md`; a wrong number in someone's report goes ahead of this sprint.

- [ ] **S9-T1 Compile and run (2 h)**
  Accept: `npm run compile` passes in CI; the lens shows on the demo suite in an Extension Development Host after `npm run demo:scan`.

- [ ] **S9-T2 Numbers the lens can stand behind (4 h)**
  Accept:
  - Matching a summary to an open file moves to a pure function without `vscode` imports, with `node:test` unit tests: exact path from the folder that holds `.proofline`, Windows paths, two files with the same ending, monorepo subfolders.
  - A summary with another `schemaVersion`, or invalid JSON, shows one message on how to rebuild it.
  - A test file newer than the scan shows the agreed message instead of numbers.

- [ ] **S9-T3 Replay and open report (2 h)**
  Accept: "replay one it missed" runs the replay in the folder that holds `.proofline`, in PowerShell, cmd and bash; "Open report" works with several workspace folders.

- [ ] **S9-T4 Package (2 h)**
  Accept: icon, README with a screenshot, a `.vsix` built in CI and installed by hand on Windows; publishing steps for both stores written down.

**Total: 11 h**

## Risks this sprint
- **Launch replies take the time.** S9-T0 comes first on purpose. If it runs over, S9-T4 moves to Sprint 10.
- **Numbers over the wrong test.** Lines move as people edit. The lens stays silent or says so rather than guess (AGENTS.md rule 7).
