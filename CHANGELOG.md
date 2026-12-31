# Changelog

Versions follow [semver](https://semver.org/). While Proofline is 0.x, a minor version may change options or the report layout.

## 0.1.2

- UI coverage adds about 0.1 seconds to a test instead of 0.3 to 0.4 (100 short tests on a GitHub runner; more on larger apps, or when a test ends right after a route change): Proofline no longer waits a fixed time after each test. Controls and pages that appear only after a test's last step may no longer be listed. On apps that draw late, the total can fall and the score rise.
- When a test ends while its page is still loading or changing route, Proofline now waits for it, up to 1.2 seconds, so the controls there are counted.
- `proofline scan` records when it started (`startedAt` in `proof-summary.json`), so the VS Code extension can tell that a test file changed since.

## 0.1.1

- Fixed: the report's fault filters (Slipped through, Caught and so on) also emptied the Test strength table, and did nothing on a phone-width screen.
- Fixed: "Fix these first" said "1 elements".
- The README on npm shows the published install command, and the package links to its repository and issue tracker.

## 0.1.0 (2026-12-05)

First public release, on npm as `proofline-pw`.

- **UI coverage:** which buttons, links and inputs the passing tests touch, page by page, in single-page apps, same-origin iframes, open shadow roots and repeated lists.
- **Fault check** (`proofline scan`): five faults per API (server error, network failure, empty result, wrong numbers, missing text), re-running only the tests that call it. The baseline runs twice, and a test whose result differs judges nothing.
- **Triage:** faults that change nothing visible, flaky catches, and faults never reached stay outside the score.
- **Report:** one offline HTML file with the test strength table, plus a Markdown summary for the GitHub Actions job summary.
- **Commands:** `report`, `merge` (CI shards), `scan`, `replay`, `check` (CI gate) and `init`.
- Needs Node.js 22.18 or newer and `@playwright/test` 1.45 or newer. No runtime dependencies.
