import type { CoverageSummary, ProofSummary } from '../types.ts';
import { OPERATORS } from '../proof/operators.ts';
import { weakestFirst } from '../proof/plan.ts';
import { endpointLabel, REACHED_BY_URL } from './html.ts';

/** Short Markdown for $GITHUB_STEP_SUMMARY or a PR comment. Keep it under ~40 lines. */
/** A table cell: a pipe in a test title would end the cell. */
const cell = (s: string) => s.replace(/\|/g, '\\|');

export function renderMarkdown(c?: CoverageSummary, p?: ProofSummary, notices: string[] = []): string {
  const lines: string[] = ['## Proofline', ''];
  for (const n of notices) lines.push(`> ${n}`, '');
  if (c) {
    const na = c.neverEnabled ? `, ${c.neverEnabled} not applicable (never enabled)` : '';
    lines.push(`**UI coverage ${Math.round(c.score)}%** · ${c.tested} of ${c.total} interactive elements touched by ${c.tests} tests${na}`);
    if (c.testsExcluded) lines.push('', `${c.testsExcluded} ${c.testsExcluded === 1 ? 'test' : 'tests'} failed; their coverage is not counted.`);
  }
  if (p) {
    const judged = p.killed + p.survived;
    const na = (p.noVisibleEffect ? `, ${p.noVisibleEffect} no visible effect` : '') + (p.notRun ? `, ${p.notRun} not run (scan budget used up)` : '') + (p.unstable ? `, ${p.unstable} unstable (flaky test)` : '') + (p.notApplicable ? `, ${p.notApplicable} not applicable` : '');
    lines.push(`**Fault check ${judged ? `${Math.round(p.score)}%` : 'n/a'}** · ${p.killed} of ${judged} injected faults caught${na}`);
    if (p.flakyInBaseline?.length) {
      lines.push('', `${p.flakyInBaseline.length} ${p.flakyInBaseline.length === 1 ? 'test was' : 'tests were'} flaky in the baseline and judged no fault: ${p.flakyInBaseline.slice(0, 10).map((t) => t.title).join(', ')}${p.flakyInBaseline.length > 10 ? ` and ${p.flakyInBaseline.length - 10} more` : ''}.`);
    }
  }
  lines.push('');

  const slipped = p?.results.filter((r) => r.outcome === 'survived') ?? [];
  if (slipped.length) {
    lines.push('### Faults no test noticed', '', '| Endpoint | Fault | Tests that stayed green | Replay |', '|---|---|---|---|');
    for (const r of slipped.slice(0, 10)) {
      lines.push(
        `| \`${endpointLabel(r)}\` | ${OPERATORS[r.mutant.operator].label} | ${r.survivors.map((t) => cell(t.title)).join('<br>')} | \`npx proofline replay ${r.mutant.id}\` |`,
      );
    }
    if (slipped.length > 10) lines.push('', `…and ${slipped.length - 10} more in the HTML report.`);
    lines.push('');
  }

  const strength = [...(p?.testStrength ?? [])].filter((t) => t.faults > 0).sort(weakestFirst);
  if (strength.length) {
    lines.push('### Weakest tests', '', '| Test | Faults received | Caught | Slipped through |', '|---|---|---|---|');
    for (const t of strength.slice(0, 5)) lines.push(`| ${cell(t.test.title)} | ${t.faults} | ${t.caught} | ${t.faults - t.caught} |`);
    if (strength.length > 5) lines.push('', `…and ${strength.length - 5} more in the HTML report.`);
    lines.push('');
  }

  const invisible = p?.results.filter((r) => r.outcome === 'no-visible-effect') ?? [];
  if (invisible.length) {
    lines.push('### No visible effect', '', 'Outside the score. The response changed, but every test that received it ended on the same page text as in the baseline: the app may not show this data. Check that this is right.', '');
    for (const r of invisible.slice(0, 5)) lines.push(`- \`${endpointLabel(r)}\` ${OPERATORS[r.mutant.operator].label}. Replay: \`npx proofline replay ${r.mutant.id}\``);
    if (invisible.length > 5) lines.push(`- …and ${invisible.length - 5} more in the HTML report.`);
    lines.push('');
  }

  const unstable = p?.results.filter((r) => r.outcome === 'unstable') ?? [];
  if (unstable.length) {
    lines.push('### Unstable: caught only by a flaky test', '', 'Outside the score. The test that failed with the fault passed when re-run with it.', '');
    for (const r of unstable.slice(0, 5)) {
      lines.push(`- \`${endpointLabel(r)}\` ${OPERATORS[r.mutant.operator].label}: ${r.reason}. Replay: \`npx proofline replay ${r.mutant.id}\``);
    }
    if (unstable.length > 5) lines.push(`- …and ${unstable.length - 5} more in the HTML report.`);
    lines.push('');
  }

  const ruledOut = p?.results.filter((r) => r.outcome === 'not-applicable' && r.mutant.notApplicable) ?? [];
  if (ruledOut.length) {
    lines.push('### Not applicable', '');
    for (const r of ruledOut.slice(0, 5)) lines.push(`- \`${endpointLabel(r)}\` ${OPERATORS[r.mutant.operator].label}: ${r.reason}`);
    if (ruledOut.length > 5) lines.push(`- …and ${ruledOut.length - 5} more in the HTML report.`);
    lines.push('');
  }

  const gaps = c?.views.filter((v) => v.tested < v.total).slice(0, 5) ?? [];
  if (gaps.length) {
    lines.push('### Least-covered views', '');
    let byUrl = false;
    for (const v of gaps) {
      const names = v.elements
        .filter((e) => !e.tested)
        .slice(0, 4)
        .map((e) => (e.seen ? `${e.role} ${e.name}` : e.name || e.role) + (e.reachedByUrl ? ' †' : ''));
      byUrl ||= names.some((n) => n.endsWith(' †'));
      lines.push(`- \`${v.view}\`: ${v.tested}/${v.total} touched. Untouched: ${names.join(', ')}`);
    }
    if (byUrl) lines.push('', `† ${REACHED_BY_URL}.`);
  }
  return lines.join('\n') + '\n';
}
