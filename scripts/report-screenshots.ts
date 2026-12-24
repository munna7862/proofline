/**
 * Draws the report screenshots used in the README and docs from the committed sample report.
 *
 *   npm run screenshots   -> docs/images/*.png
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, type Locator, type Page } from 'playwright-core';

const DOCS = fileURLToPath(new URL('../docs/', import.meta.url));
const OUT = join(DOCS, 'images');

/** One picture from the top of the first element to the bottom of the last. */
async function shoot(page: Page, name: string, first: Locator, last: Locator, pad = 16): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, 0)); // boxes are relative to the viewport, the clip to the page
  const a = await first.boundingBox();
  const b = await last.boundingBox();
  if (!a || !b) throw new Error(`${name}: an element is missing from the sample report`);
  await page.screenshot({
    path: join(OUT, `${name}.png`),
    fullPage: true,
    clip: { x: 0, y: Math.max(0, a.y - pad), width: page.viewportSize()!.width, height: b.y + b.height - a.y + 2 * pad },
  });
  console.log(`docs/images/${name}.png`);
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 }, deviceScaleFactor: 2, colorScheme: 'light' });
  await page.goto(pathToFileURL(join(DOCS, 'sample-report', 'index.html')).href);
  await shoot(page, 'report-overview', page.locator('.top'), page.locator('#fix-first'));
  await page.locator('.filter[data-filter="survived"]').click();
  if (!(await page.locator('#proof .table-wrap').last().locator('tbody tr').first().isVisible())) {
    throw new Error('the fault filter hid the Test strength rows');
  }
  await shoot(page, 'fault-check', page.locator('#proof > h2'), page.locator('#proof .table-wrap').first(), 8);
  const home = page.locator('.view').filter({ has: page.getByRole('heading', { name: '/', exact: true }) });
  await shoot(page, 'ui-coverage', home, home, 6); // 6: the gap to the next view is 12
} finally {
  await browser.close();
}
