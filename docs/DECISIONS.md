# Architecture decisions

## ADR-001: Runtime injection through context.route, not source mutation
Context: research tools mutate app source and redeploy, which takes hours and needs source access.
Decision: inject faults at the network layer during the test run.
Consequences: works on any app without a build; cannot fault server-side logic directly. Fine for v1.

## ADR-002: File-based IPC through .proofline/
Context: Playwright runs tests in worker processes and often across CI shards.
Decision: each worker writes one JSON file per test; the reporter/CLI reads the folder.
Consequences: robust to crashes, parallelism and sharding (upload/download the folder). Slight disk I/O.

## ADR-003: Zero runtime dependencies
Context: enterprise security reviews count dependencies.
Decision: only node: built-ins at runtime. @playwright/test is a peer dependency.

## ADR-004: Node 22.18+ runs TypeScript directly in development
Decision: erasable TypeScript only; `tsc` builds dist/ for publishing because Node does not strip types inside node_modules.

## ADR-005: Open core boundary
Decision: anything one developer needs on a laptop is free (MIT). Anything a team needs to govern quality over time (PR baseline gate, history, hosted dashboard, SSO, support) is paid.
Superseded 2027-01-02: there is no paid tier. Proofline is a personal project and everything in it is free (MIT).

## ADR-006: MIT license for the core
Decision: MIT keeps adoption friction at zero. Pro code lives in a separate private package.
Updated 2027-01-02: there is no Pro code; MIT covers everything.

## ADR-007: Versioned summary files
Context: an S1 coverage-summary.json on disk crashed `scan` after every fault had run (S2-T5). Patching old shapes on load (`upgradeCoverage`) does not scale.
Decision: both summaries carry `schemaVersion` (`SUMMARY_SCHEMA_VERSION` in src/types.ts, now 1). Readers ignore a summary with a missing or different version and print one line on stderr naming the file and how to rebuild it. A summary that is not valid JSON is ignored the same way. `check` fails when a summary is missing or ignored, even at `--min-coverage 0`. `scripts/calibrate.ts` writes summaries without `writeReport` and relies on `aggregateCoverage` and `summarizeProof` setting the field; `demo:check` reads them through `acceptSummary`. Bump the version on any field change the renderer cannot tolerate; readers never migrate old files.
Consequences: after an upgrade the user re-runs the tests or `scan` once. Stale data is never shown or gated on. External readers (the VS Code lens) should check the field.

## ADR-008: Development tools of the VS Code extension
Context: the extension has to be compiled against the VS Code API, run in a real VS Code in CI, and packed into a `.vsix`. None of that ships to users.
Decision: `vscode-extension/` has its own `package.json` and lockfile with three Microsoft packages as dev dependencies: `@types/vscode`, kept at the oldest VS Code in `engines` so a newer API fails to compile; `@vscode/test-electron`, which downloads VS Code for the tests; and `@vscode/vsce`, which packs the `.vsix`. The extension has no runtime dependencies and `proofline-pw` still has none (ADR-003).
Consequences: about 150 packages, almost all from `vsce`, are installed only in `vscode-extension/` and in CI. `npm install` in the repository root does not install them. `@vscode/test-electron` stays at 3.x while the repository develops on Node 22, because 4.x needs Node 24.
