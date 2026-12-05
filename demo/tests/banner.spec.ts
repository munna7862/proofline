/**
 * Flaky in the baseline, on purpose and deterministically: in a scan's baseline (record mode)
 * this test fails on every even invocation, so two baseline runs always disagree. Proofline
 * then lists it as "flaky in the baseline" and plans no fault on GET /api/banner, which only
 * this test calls. Any run that is not a baseline run (coverage) starts the count again.
 * The counter lives in demo/.proofline, like tips.spec.ts.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect } from 'proofline-pw/playwright';

const counter = fileURLToPath(new URL('../.proofline/flaky-banner.count', import.meta.url));

function invocation(): number {
  mkdirSync(fileURLToPath(new URL('../.proofline/', import.meta.url)), { recursive: true });
  let n = 0;
  if (process.env.PROOFLINE_MODE === 'record') {
    try {
      n = Number(readFileSync(counter, 'utf8')) + 1;
    } catch {
      n = 1;
    }
  }
  writeFileSync(counter, String(n));
  return n;
}

test('sale banner shows', async ({ page }) => {
  const n = invocation();
  await page.goto('/banner');
  await expect(page.getByText('Winter sale')).toBeVisible();
  if (n > 0 && n % 2 === 0) throw new Error('flaky: fails on every second baseline run (demo)');
});
