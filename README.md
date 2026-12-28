# Proofline

[![ci](https://github.com/munna7862/proofline/actions/workflows/ci.yml/badge.svg)](https://github.com/munna7862/proofline/actions/workflows/ci.yml)

Proofline checks whether your Playwright tests would actually catch a broken app. Code coverage tells you what your tests ran; Proofline tells you what they would notice.

- **UI coverage**: which buttons, links and inputs your tests interact with, page by page. Only passing tests count.
- **Fault check**: Proofline breaks each API call your tests depend on (server error, network failure, empty result, wrong numbers, missing text), re-runs only the tests that make that call, and lists the tests that stay green while the app is broken.

Everything runs on your machine or CI runner, and Proofline makes no network calls of its own. In GitHub Actions, it also adds its results to the job summary, which anyone who can open the run can read. That includes page paths and names of untouched controls and, after a fault check, API paths and test names.

Watch it: [60 seconds](https://munna7862.github.io/proofline/#demo) or [every step in two minutes](https://munna7862.github.io/proofline/quickstart.html#demo).

Broken APIs that no test noticed, with the tests that stayed green and an id to replay each one:

![Fault check table filtered to the 7 faults that slipped through on the demo shop, each with its endpoint, fault, test and replay id](https://raw.githubusercontent.com/munna7862/proofline/main/docs/images/fault-check.png)

Controls on a page that no passing test touched:

![UI coverage of the demo shop's home page: 2 of 7 elements touched, with Subscribe, About us, Cart, Returns policy and Email listed as never touched](https://raw.githubusercontent.com/munna7862/proofline/main/docs/images/ui-coverage.png)

Both come from the [sample report](docs/sample-report/index.html) on this repository's demo shop.

Coverage uses labels and field metadata for contenteditable controls, keeps draft text private when an editor becomes read-only, and omits destinations of links inside draft content. View URLs omit query parameters, including in hash routes. If you generated a coverage report with an older build, rerun your Playwright tests to regenerate its raw records and report before sharing.

Visible same-origin frames contribute UI coverage. URL-backed frames use their own view paths. Inline frames use the embedding path at load and a positional suffix such as `#frame-2`. Cross-origin and opaque sandboxed frames are outside UI coverage.

Coverage includes controls in open shadow roots, including nested roots. Controls with the same label in separate roots retain their own coverage rows.

## Status

On npm as [`proofline-pw`](https://www.npmjs.com/package/proofline-pw) since 2026-12-05 ([releases](https://github.com/munna7862/proofline/releases)). The plain `proofline` package on npm is unrelated. Early release: options and report layout may still change between 0.x versions ([CHANGELOG.md](CHANGELOG.md)).

- Phase 0 (foundations) and Phase 1 (UI coverage on real suites) are done: the engine runs end to end in the real Playwright runner, matches `demo/expected.json` in CI, and handles SPAs, same-origin iframes, open shadow roots, repeated lists, and CI shard merges.
- Phase 2 (trustworthy fault check & report polish) is done: baseline-twice flaky filtering, "no visible effect" triage, deterministic round-robin `--max-mutants`, `--budget`, per-test strength table, survivor-only `replay`, and stale-summary notices.
- Verified on two public Playwright suites (`--max-mutants 20`): [buggy-books](https://github.com/munna7862/buggy-books) (`33.1%`, 46 of 139 UI coverage; `85%`, 17 of 20 faults caught, 3 slipped, 3 tests failing in the baseline excluded; 2026-12-26) and epic-stack (`31.5%`, 74 of 235 UI coverage; `100%`, 19 of 19 faults caught, 1 not reached; 2026-12-05).
- Phase 3 (launch) is under way: the npm package, GitHub releases, [website](https://munna7862.github.io/proofline/) and demo videos are out. Next are a findings write-up from the two suites above and the launch posts, then the VS Code extension (Phase 4): it shows what each test caught above the test, runs in VS Code on Windows and Linux, and is not in the stores yet ([`vscode-extension/`](vscode-extension/README.md)).

`docs/STATUS.md` logs every verified task and its result. The roadmap is in `docs/MASTER_PLAN.md`.

## Tech stack

- TypeScript (ESM), Node.js 22.18+ (runs `.ts` scripts directly with Node's type stripping)
- Playwright Test as a peer dependency (`>=1.45`), `playwright-core` for calibration
- `node:test` for unit tests
- GitHub Actions

## Use it in a Playwright project

1. Install it next to `@playwright/test` (1.45 or newer) on Node.js 22.18 or newer:
   ```bash
   npm i -D proofline-pw
   ```
2. Change the import in your tests:
   ```ts
   import { test, expect } from 'proofline-pw/playwright';
   ```
3. Add the reporter in `playwright.config.ts` (if your config sets a string like `reporter: 'html'`, wrap it as `[['html'], ['proofline-pw/reporter']]`):
   ```ts
   reporter: [['list'], ['proofline-pw/reporter']],
   ```
4. Run:
   ```bash
   npx playwright test                                   # UI coverage -> .proofline/report/index.html
   npx proofline report                                  # rebuild report from .proofline/raw (clears stale coverage if empty)
   npx proofline scan                                    # adds the fault check
   npx proofline replay <id>                             # watch the tests that stayed green with one fault, headed (--all: every test)
   npx proofline check --min-coverage 50 --min-proof 70  # CI gate, exits 1 below the thresholds or without a valid summary
   ```

From 0.1.2 on, recording UI coverage adds about 0.1 seconds to each test, and up to 0.6 seconds more when a test ends right after a route change (100 short tests on a GitHub runner, `npm run overhead`, 2026-12-27). Set `PROOFLINE_MODE=off` for a run without it.

`npx proofline init` prints these steps. The `proofline` command comes with `proofline-pw`, so run it inside a project that has it installed; anywhere else `npx proofline` would fetch the unrelated npm package. If you already have custom fixtures, merge them:

```ts
import { mergeTests } from '@playwright/test';
import { test as proofline } from 'proofline-pw/playwright';
import { test as mine } from './fixtures';
export const test = mergeTests(mine, proofline);
```

Keep that in its own file and import `test` from it in your specs.

Coverage reports group three or more different labels at the same control location in a view as “per test (N seen)” when each label appears in exactly one test. Labels seen by multiple tests keep their own entries.

When Proofline learns a per-test URL parameter, views such as `/users/:param` and `/users/:param/notes` use the same parameter position. Top-level paths such as `/help` and `/tips` keep their names.

### Optional settings

The Playwright reporter, `npx proofline report` and `npx proofline scan` read `proofline.config.json` from the working directory. `scan` stops with exit code 2 if the file is invalid.

```json
{
  "ignoreViews": ["/internal/status"],
  "ignoreElements": ["link|Privacy policy|"],
  "viewRules": [
    { "pattern": "^/help(?:/faq)?$", "name": "Help center" }
  ]
}
```

- `viewRules` match normalized view paths in file order. The first match names the report view and takes precedence over learned parameters. Views and link destinations with the same resulting name are grouped.
- `ignoreViews` drop exact view names after grouping. `ignoreElements` drop controls whose coverage keys contain one of the listed strings.
- Arrays passed directly to the Playwright reporter take precedence over the corresponding file settings. Run `npx proofline report` to apply file changes to existing raw coverage.
- `ignoreEndpoints` lists endpoint substrings that `npx proofline scan` never breaks, such as a suite's own test backdoors: `"ignoreEndpoints": ["/api/test/"]`. It adds to `--exclude`. A trailing slash keeps the entry inside that folder (`/api/test` alone would also match `/api/testimonials`), but then a bare `/api/test` endpoint is not matched. Both match a substring of the endpoint as Proofline records it: origin plus path, without the query string or a trailing slash, with ids replaced (`/api/orders/42` is `/api/orders/:id`). Because the origin is included, a short entry such as `api` also matches `https://api.example.com`.
- Development and realtime transports are always skipped, and `--include` does not bring them back: paths with a `/socket.io`, `/sockjs-node`, `/__webpack_hmr` or `/_next/webpack-hmr` segment, paths containing `/__vite` or `/@vite/`, and `.hot-update.` files. The scan line names every skipped and excluded endpoint.

### Fault check results

- **Caught**: at least one test failed while the API was broken. **Slipped through**: the response changed and every test that received it passed. Score = caught / (caught + slipped through).
- **No visible effect**: the response changed, every test passed, and every one ended on exactly the page text and form values it ended on without the fault, still on the page that received the change. The app may not show that data at all, so it is outside the score. Changes shown only in images, charts (canvas), attributes or styles are not seen, so the report lists the tests that received each of these faults for you to check. Only a hash of the page is kept.
- **Only JSON gets wrong data.** Empty result, wrong numbers and missing text need a response with a JSON content type. An API that answers in another format still gets the server error and the network failure, so the score says nothing about wrong data from that API. That includes the `.data` requests of React Router 7 and Remix (turbo-stream).
- The report's **Test strength** table lists every test that received a caught or slipped fault, weakest first: faults received, caught, slipped through.
- **Unstable** and **not applicable** faults and run errors are listed, **not reached** and **not run** (scan budget used up) are counted, and all of them stay outside the score.

### Fault check options

`npx proofline scan [options] [-- playwright args]`:

- `--baseline-runs N` (default 2): runs the baseline N times, so the default adds one full run of the suite to every scan. A test whose result differs between runs (passed, failed or skipped) is flaky before any fault: it judges no fault, the report lists it, and endpoints only flaky tests call get no fault. A test that fails on a cold server and passes once it is warm counts as flaky too. Use `--baseline-runs 1` to skip the check.
- `--max-mutants N` (default 60): keeps N faults, starting with the endpoints most tests depend on and giving every endpoint one fault before any gets a second. The same baseline always gets the same faults.
- `--budget <minutes>`: stops starting new faults once the scan has run this long (baseline included). Faults it did not start are "not run", counted and outside the score. Each progress line estimates the minutes left.
- `--operators http-500,network-fail,...`, `--include <substring>`, `--exclude <substring>` (repeatable), `--workers N` (default 2), `--min-proof N` (exit 1 below N%).
- **Windows Git Bash note:** drop the leading slash in `--include notes` or `--exclude api/test/` (Git Bash rewrites leading-slash arguments into Windows paths), or prefix `MSYS_NO_PATHCONV=1`.

### GitHub Actions

[`examples/github-actions.yml`](examples/github-actions.yml) is a complete workflow: sharded coverage on every pull request, merged into one report and gated with `check`, plus a nightly fault check with a cap and a time budget. The report job's summary is the merged total; each shard's own summary covers only that shard. Proofline must be a devDependency of your project. Copy it to `.github/workflows/` and adjust the marked lines.

### Sharded CI

Each Playwright shard writes its own `.proofline/` folder. Upload each one, download them all into one job, then merge:

```yaml
# in each shard job, after `npx playwright test --shard=${{ matrix.shard }}/4`
- uses: actions/upload-artifact@v4
  with:
    name: proofline-${{ matrix.shard }}
    path: .proofline/
    include-hidden-files: true   # .proofline is a hidden folder; without this the artifact is empty

# in the merge job
- uses: actions/download-artifact@v4
  with:
    pattern: proofline-*
    path: shards
- run: npx proofline merge shards/proofline-*
```

`merge` replaces `.proofline/raw/coverage/` with exactly the shards' coverage records and rebuilds the report, so records from an earlier run in that folder are not counted. It checks everything before writing and stops, naming the folders, when a shard has no records (it probably crashed; pass `--allow-empty` if it legitimately ran no Proofline tests), a record is not valid JSON, or two shards hold different records for the same test (the same test ran in two jobs; merge one run at a time). Fault checks are not merged: run `npx proofline scan` in one job.

## Develop

```bash
npm install
npx playwright install chromium
npm run verify       # typecheck + unit tests + engine calibration on the demo shop
npm run demo         # coverage on the demo suite in the real runner
npm run demo:scan    # fault check on the demo suite
npm run demo:check   # compare real-runner results with demo/expected.json
npm run demo:merge   # run the demo suite as two shards, merge them, compare with demo/expected.json
npm run screenshots  # redraw docs/images from docs/sample-report
npm run test:host    # in vscode-extension/, after npm install there: the extension in a real VS Code
npm run overhead     # how much time UI coverage adds to 100 short tests
npm run shop         # start the demo shop on its own
```

To try an unreleased build in another project, run `npm pack` here (it builds `dist/` first) and install the resulting `proofline-pw-<version>.tgz` there.

## Project structure

```
src/
  cli.ts               proofline report | merge | scan | replay | check | init
  playwright/          test fixture and reporter (the public entry points)
  page/agent.ts        in-browser agent that inventories elements and records interactions
  coverage/            collector and aggregation into per-view coverage
  proof/               network recorder, fault operators, injection, planning and scoring
  report/              HTML and Markdown reports
demo/                  demo shop, its Playwright suite and expected results (npm workspace)
scripts/               calibration and ground-truth checks
test/                  unit tests (node:test)
vscode-extension/      VS Code extension: what each test caught, above the test
docs/                  architecture, decisions, master plan, sprints, status log
```

`docs/ARCHITECTURE.md` explains how the adapter, coverage engine and proof engine fit together.

## CI

`.github/workflows/ci.yml` runs on every pull request and on `main`:

1. `npm run verify`: typecheck, unit tests and engine calibration.
2. `npm run demo` and `npm run demo:scan`: Proofline run against its own demo suite.
3. `npm run demo:check`: the real-runner results must match `demo/expected.json`.
4. `npm run screenshots`: the report's fault filter works in a real browser.
5. `npm test` and `npm run smoke` on Linux and Windows with Node.js 22.18.0: a fresh project installs the packed tarball next to `@playwright/test` 1.45.0 and runs coverage, `scan` and `check` in the current Chromium.
6. `npm run test:host` in `vscode-extension/`: the extension in a real VS Code, on the demo scan (Linux), in the oldest supported version (Linux) and in the current one (Windows). The packed `.vsix` is installed and run in the last two as well, and kept as the `proofline-lens-vsix` artifact.

The HTML reports are uploaded as the `proofline-report` artifact.

## Working with AI agents

Claude Code reads `CLAUDE.md`; other agents read `AGENTS.md` or `GEMINI.md`. Start with `AGENTS.md`, then `docs/MASTER_PLAN.md` and the current sprint in `docs/sprints/`.

## License

MIT
