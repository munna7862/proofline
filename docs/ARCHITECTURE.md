# Architecture

```
            your Playwright tests
                    │  import { test } from 'proofline-pw/playwright'
                    ▼
   ┌──────────── adapter (src/playwright) ─────────────┐
   │ auto fixture: picks mode from PROOFLINE_MODE      │
   │ reporter: builds coverage report at end of run    │
   └───────┬──────────────────────┬────────────────────┘
           │ BrowserContext        │ BrowserContext
           ▼                       ▼
   coverage engine           proof engine
   page/agent.ts (browser)   inject.ts: NetworkRecorder (baseline)
   collector.ts              inject.ts: injectMutant (context.route)
   aggregate.ts              plan.ts: plan, judge, score
           │                       │
           └──────► .proofline/raw/*.json ◄──────┘   (one file per test; works across workers and shards)
                            │
                            ▼
                  report/ (HTML, Markdown, JSON)  ◄── cli.ts (report | merge | scan | replay | check | init)
```

## Modes (PROOFLINE_MODE)

| Mode | Set by | Fixture does | Output |
|---|---|---|---|
| coverage (default) | normal `npx playwright test` | page agent records inventory + trusted interactions | raw/coverage/<testId>.json |
| record | `proofline scan` step 1 | records fetch/xhr endpoints and whether they return JSON | raw/network/<testId>.json |
| mutant | `proofline scan` step 2, `replay` | injects one fault, records hit/changed + final status | raw/mutants/<id>/<testId>.json |
| off | user | nothing | nothing |

## Scoring rules

**UI coverage**
- Interactive element = link, button, input, select, textarea, summary, contenteditable, ARIA widget roles, positive tabindex. Hidden elements are ignored.
- Identity = role + accessible name (digits replaced by #) + test id, per view. Controls in open shadow roots also include their host scope. Repeated rows with the same identity count once. Form fields and contenteditable controls use label and field metadata such as `name`, `id` or placeholder. Draft text stays out of control labels after an observed editor becomes read-only. Explicitly noneditable controls inside an editor keep their labels. Coverage omits destinations of links inside draft content.
- Repeated list items: 3+ elements with the same role and tag at the same place inside sibling list items (`li`, `[role=listitem]`, `tr`, `[role=row]`) whose identities differ (a note title, a generated name) count as one element, shown as "in list (N seen)". It is tested when any item was.
- Virtualized lists without list markup: rows of plain elements (3+ siblings with the same tag and first class) count the same way when the page keeps only the rows near the screen. The agent recognizes such a list by the size it reserves for the rows it leaves out: an inline height, minimum height or padding on the box around the rows (or around their moving wrapper), or an empty spacer with an inline height, at least a screen more than the rows in the page, with the rows filling the part that shows. One look at one screen is enough; no test has to scroll. The list is then named for that view, and its rows count as one list in every test, also in a test that saw too few rows to tell. Cards, pages of results, infinite scroll, placeholders, panels side by side, scattered items and boxes stretched by their layout reserve nothing and keep their own rows. Known limits: an ordinary box that keeps an inline height at least a screen taller than the three or more rows filling the screen in it (a grid that holds its height while it is filtered) is taken for such a list. Not recognized: a size set in a stylesheet, lists that scroll sideways only, a list less than a screen longer than what it renders, a list no test brought on screen, and lists scaled by a transform. Rows whose first class differs count as separate lists.
- Per-test names: after list grouping, three or more different names at the same path, DOM position, tag and role in a view count as one element when each name appears in exactly one test. Positions use a unique ID in the display path as an anchor when available. Reports show "per test (N seen)" and mark the group tested when any member was touched. Moving controls, separate siblings, and names seen by multiple tests retain their own rows. Path-only grouping is supported when all coverage for a display path comes from older records.
- Not app elements: anything inside known dev-only overlays (TanStack Devtools, react-router-devtools, TanStack Query devtools) or inside a toast / live region (`role=status`, `role=alert`, `aria-live`, Sonner's toaster) is never inventoried.
- Not applicable, never enabled = an element no test ever saw enabled (only `disabled` or inside `aria-busy="true"`, such as a "Processing..." label). Listed per view in the report, outside the score. Seen enabled once, or interacted with, it is scored.
- Tested = a trusted click, double-click, context-menu, input or change event on an interactive element or its descendant. A trusted `pointerdown` also counts when the closest interactive element has `aria-haspopup` or `aria-expanded` and is enabled under HTML's native disabled-state rules. File inputs also count on untrusted input/change because Playwright's `setInputFiles` dispatches those untrusted. Visiting a link's destination alone leaves the link untested and marked "Destination visited by URL, link never clicked".
- A trusted interaction also credits the closest enclosing link or button when the interacted control is its only visible interactive descendant in the inventory. When a form field or editable control on a view gains a new label, coverage keeps its latest identity and the interactions already recorded for that field.
- On a fast intermediate SPA view, held controls can be inventoried when they were visible at departure through `pushState` or `replaceState` and the same nodes remain visible in the same place once a later view settles: the same header or navigation landmark, or otherwise the same parent. When a navigation to another document (`page.goto`, a reload, a link) starts before any later view settles, they are checked at `beforeunload` instead. Several fast views in a row are each checked once a later view settles or at `beforeunload`, and a control whose label changed since departure stays out. This covers persistent layout outside landmarks, such as a footer theme switch. Old-view leftovers that unmount before the following view settles stay out. At `beforeunload` there is no wait, so a leftover still visible when the navigation starts is kept, and a navigation that never unloads the page (a download, a 204, or one cancelled because a `beforeunload` prompt was dismissed, which Playwright does by default) confirms pending departures early. The inventory preserves the control as it appeared on the intermediate view.
- A trusted interaction first runs any pending inventory scan, so a view's visible controls are recorded as they were when the test acted, even when the app leaves the view before the next scheduled scan. Controls held after a route change still wait for the hold.
- A `pushState` or `replaceState` call that moves to another view first runs any pending inventory scan for the view being left, so new controls the view showed shortly before the app left it (a header re-rendered after logout) are recorded on it. A history call that stays on the same view (a search query, a filter) runs no extra scan. Left out of that scan:
  - controls the app added in the current task, including changes delivered before an awaited `pushState` in that task, because a router that renders the next view before pushing its URL does both in one task;
  - controls whose own text or `<label for>` text changed in the current task, and form fields whose label would change for the view being left;
  - controls carried over from the previous view whose view has not had its settle scan yet; they keep the departure check above.
  Attribute changes on `html` and `body` (scroll locks, route classes), comment nodes (framework anchors) and text added outside any control or label do not count as changes to any control. Not covered: a button relabelled in the same task through `aria-labelledby` text elsewhere on the page. A busy label set one task or more before the URL change (such as "Signing in...") is recorded on the view being left. Back and forward navigation (`popstate`) reports the URL only after it has changed, so it gets no such scan.
- View = path with ids, uuids and hashes normalized (numbers and cuid/cuid2/nanoid/ulid shapes become `:id`). For hash routers, only the route path is kept. URLs that differ only in query parameters or route anchors share the same view. At aggregation, three or more values from different single-test views with the same parent and suffix establish a `:param` position. The first segment of a path or hash route qualifies only if its decoded value contains a digit or at least 20 characters. Learned positions apply to the user's own page and deeper views under the same parent. Destinations linked from multiple tests retain their literal view. A branch whose root is visited by multiple tests retains its literal name unless it supplied qualifying examples.
- Same-origin URL-backed frames use their own paths. Inline frames use the embedding view and a numbered position.
- Optional `viewRules` in `proofline.config.json` name normalized views and link destinations before learned parameters are applied. The first matching rule wins. View and control ignores apply to the resulting report views.
- Only passing tests count: a record whose status is set and is not `passed` adds no views, inventory or interactions (the rule the fault check already uses). A record with no status, from an older Proofline, still counts. `CoverageSummary.testsExcluded` holds the number, and the report, Markdown and reporter line say "N tests failed; their coverage is not counted".
- A view's visitors are the passing tests that reported the view or inventoried controls on it, so every reported view has at least one visitor. A link to such a view counts as "Destination visited by URL".
- Score = tested / total, across all visited views, from passing tests only.

**Fault check**
- Faults are planned only for endpoints that tests which PASSED the baseline called.
- The baseline runs twice by default (`--baseline-runs`). A test whose result differs between the runs, or that recorded nothing in one of them, is "flaky in the baseline": it plans and judges no fault, and the report lists it.
- Development and realtime transports are never fault targets: paths with a `/socket.io`, `/sockjs-node`, `/__webpack_hmr` or `/_next/webpack-hmr` segment, paths containing `/__vite` or `/@vite/`, and `.hot-update.` files (`src/proof/plan.ts` INFRASTRUCTURE_PATHS). Endpoints whose pattern (origin + normalized path) contains a `--exclude` or `ignoreEndpoints` substring are skipped too. The scan line names both kinds, so the fault check's reach stays visible.
- One fault = one endpoint × one operator. Only tests that called that endpoint run.
- `--max-mutants N` (default 60) keeps N faults: endpoints that more tests depend on first (then pattern and method), one operator per endpoint per round in operator order (500, network failure, empty result, wrong numbers, missing text) with faults already known to be not applicable last, so every endpoint gets a runnable fault before any gets a second. Deterministic for the same baseline.
- Only the tests a fault was planned for judge it: a fault run targets `file:line`, which can also run other tests (another project, tests generated in a loop), and their results are ignored.
- Killed = at least one of those tests failed while the fault was active.
- Survived = the fault changed a response and every test that received it passed.
- No visible effect = it would have survived, but every test that received the changed response ended on exactly the visible page text it ended on in the baseline. Each baseline and fault run stores a 16-character SHA-256 prefix of what every open page shows at test end (after afterEach hooks): the visible text of every frame plus form field values and checkbox state, never the text itself. A fault run is not hashed when a frame that received the changed response has since navigated or closed (the test, or a logout in afterEach, left the page). A test whose end hash differs between baseline runs, is empty, or is missing is never triaged. Not covered: changes visible only in canvas, images, attributes or styles, or rendered after the test ends; those can be triaged as no visible effect, so the report lists the receiving tests to check. Outside the score, listed in the report.
- Unstable = killed by only 1 or 2 tests, and at least one of them passed when re-run once with the same fault (retries 0): a flaky failure, not a catch. Faults killed by 3+ tests are not re-run.
- `--budget <minutes>` stops starting faults once the scan (baseline included) has run that long; the rest are "not run".
- Not reached / not applicable / no visible effect / not run / unstable / error are shown but excluded from the score.
- Score = killed / (killed + survived).

## Summary files
- `coverage-summary.json` and `proof-summary.json` carry `schemaVersion` (ADR-007). A summary with a missing or different version is ignored with a one-line message on stderr, never shown in the report and never passed by `check`.

## Known limits (see RISKS.md)
- Requests made by Node (`request` fixture) are not injected, only browser fetch/xhr.
- Tests that create their own contexts with `browser.newContext()` are not covered yet.
- Server-side rendering that fetches data on the server cannot be faulted from the browser.
