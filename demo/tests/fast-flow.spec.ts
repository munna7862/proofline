import { test, expect } from 'proofline-pw/playwright';

test('completes a fast intermediate view', async ({ page }) => {
  await page.goto('/flow/start');
  await page.getByRole('button', { name: 'Start flow' }).click();
  await page.getByRole('button', { name: 'Continue flow' }).click();
  await expect(page.getByText('Flow complete')).toBeVisible();
  await expect(page).toHaveURL(/\/flow\/end$/);
});

test('waits for the app to finish bootstrapping', async ({ page }) => {
  await page.goto('/bootstrap/start');
  await expect(page).toHaveURL(/\/bootstrap\/ready$/);
  await expect(page.getByRole('button', { name: 'Working' })).toBeVisible();
});

test('starts an automatic transition as the test ends', async ({ page }) => {
  await page.goto('/flow/auto');
  await page.getByRole('button', { name: 'Start quick flow' }).click();
});

test('submits a quick form on the first keystroke', async ({ page }) => {
  await page.goto('/quick/start');
  await page.getByRole('button', { name: 'Begin quick form' }).click();
  await page.getByRole('textbox', { name: 'Code' }).fill('1');
  await expect(page.getByText('Quick form done')).toBeVisible();
  await expect(page).toHaveURL(/\/quick\/done$/);
});

test('loads a new page straight after two fast views', async ({ page }) => {
  await page.goto('/hop/start');
  await page.getByRole('button', { name: 'Begin hop' }).click();
  await page.getByRole('button', { name: 'Next hop' }).click();
  await expect(page.getByText('Hop end')).toBeVisible();
  await expect(page).toHaveURL(/\/hop\/end$/);
});

test('logs out from the cart', async ({ page }) => {
  await page.goto('/exit/cart');
  await page.getByRole('button', { name: 'Logout' }).click();
  await expect(page.getByText('Please log in')).toBeVisible();
  await expect(page).toHaveURL(/\/exit\/login$/);
});

test('opens details rendered before the URL changes', async ({ page }) => {
  await page.goto('/early/list');
  await page.getByRole('button', { name: 'Open details' }).click();
  await expect(page.getByRole('button', { name: 'Detail action' })).toBeVisible();
  await expect(page).toHaveURL(/\/early\/details$/);
});

test('opens a summary rendered before an awaited URL change', async ({ page }) => {
  await page.goto('/later/list');
  await page.getByRole('button', { name: 'Open summary' }).click();
  await expect(page.getByRole('button', { name: 'Summary action' })).toBeVisible();
  await expect(page).toHaveURL(/\/later\/summary$/);
});

test('moves to the code step of a wizard', async ({ page }) => {
  await page.goto('/relabel/start');
  await page.getByRole('textbox', { name: 'Email' }).fill('a');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Enter the code')).toBeVisible();
  await expect(page).toHaveURL(/\/relabel\/code$/);
});

test('leaves a middle view while an old panel lingers', async ({ page }) => {
  await page.goto('/linger/start');
  await page.getByRole('button', { name: 'Go to middle' }).click();
  await expect(page.getByText('Linger done')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Old panel' })).toHaveCount(0);
  await expect(page).toHaveURL(/\/linger\/end$/);
});
