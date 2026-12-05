# Sprint 7: Report and CI polish

**Goal:** a QA lead can act on the report without reading docs, and a team can run Proofline in CI from one copied file.
- The report shows every test's strength (faults it received, caught, let through), weakest first.
- `replay` shows the tests that stayed green, which is what a lead wants to watch.
- The report never shows stale data silently: an ignored summary and a rebuild with no records are both said in the report.
- A complete GitHub Actions workflow (coverage, sharded merge, scan, gate, job summary, artifacts) is in the repo and the README.

**Capacity:** 14 hours (7 days × 2 h). Planned: 9 h + 5 h buffer.

## Decisions (founder pre-approved 2026-11-29: "complete the project without any questions")

| Task | Decision | Recommendation |
|---|---|---|
| S7-T1 | The fault check section gets a "Test strength" table: per test, faults that reached it, caught, slipped through, weakest first. Markdown shows the five weakest. Report layout change. | Yes. The data already exists (`testStrength`); today only three tests surface in "Fix these first". |
| S7-T2 | `replay <id>` runs only the tests that stayed green with that fault (its survivors); `--all` runs every test the fault was planned for. Faults without survivors run all. | Yes. Watching the green test is the point of a replay. |
| S7-T3 | The HTML and Markdown say when a summary was ignored (ADR-007) and when `report` found no raw coverage records; `report` with no records removes the stale coverage summary instead of showing it. Report layout change. | Yes. Honest numbers: stale data is never shown without a note. |
| S7-T4 | `examples/github-actions.yml`: sharded coverage, `proofline merge`, `scan --budget`, `check`, job summary and artifacts (with `include-hidden-files`). Docs only. | Yes. |
| Cut | Shared header/nav view across 3+ views (changes the denominator) moves to the Phase 2+ backlog. | Needs trial evidence first. |

## Tasks

- [x] **S7-T1 Test strength table (2 h)** — HTML table and Markdown top five; unit tests.
- [x] **S7-T2 Replay the tests that stayed green (1 h)** — `replay` targets survivors by default, `--all` for every planned test; unit test of the target choice; README.
- [x] **S7-T3 No silent stale data in the report (2 h)** — notices for ignored summaries and empty rebuilds; stale coverage summary removed; unit and CLI tests.
- [x] **S7-T4 GitHub Actions example (2 h)** — `examples/github-actions.yml` and a README section; the repository's own CI unchanged.
- [ ] **S7-T5 Sprint close (2 h)** — README pass for the new commands and results, STATUS, BACKLOG, Sprint 8 drafted.

**Total: 9 h**
