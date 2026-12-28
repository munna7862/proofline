# Risks and mitigations

| Risk | Likelihood | Mitigation |
|---|---|---|
| Microsoft, Cypress or a funded startup ships the same thing | Medium | Ship fast, build an audience, focus on the fault check (harder to copy well), stay local-first for enterprises |
| Noise: faults that change nothing visible show as "slipped through" | High | "No visible effect" triage (Phase 2); clear wording; replay for every item |
| Long scan times on large suites | High | Targeted reruns only, `--max-mutants`, `--budget`, concurrency, CI shards |
| Flaky tests distort scores | Medium | Retries 0 for faults, baseline twice, flaky-in-baseline excluded and listed |
| Suites with custom fixtures | High | `mergeTests` recipe; adapter stays tiny |
| Apps that fetch data server-side | Medium | Documented limit; resilience module and API-level operators later |
| Name or trademark clash | Low | Check npm, GitHub, domain and trademark databases before launch |
