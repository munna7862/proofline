/**
 * Ground truth for "no visible effect" (S6-T1): both tests leave a real gap, so their faults
 * must stay "slipped through".
 *  - The preferences form is filled from GET /api/prefs; the test never checks the value.
 *  - The welcome greeting from GET /api/greeting is on a page the test leaves before it ends.
 */
import { test, expect } from 'proofline-pw/playwright';

test('preferences page opens', async ({ page }) => {
  await page.goto('/prefs');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'yes');
  await expect(page.getByRole('heading', { name: 'Preferences' })).toBeVisible();
});

test('welcome leads on', async ({ page }) => {
  await page.goto('/welcome');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'yes');
  await page.getByRole('link', { name: 'Continue' }).click();
  await expect(page.getByText('All set')).toBeVisible();
});
