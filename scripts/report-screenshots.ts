/**
 * Draws the report screenshots used in the README and docs from the committed sample report.
 *
 *   npm run screenshots   -> docs/images/*.png
 *
 * It also checks the report's fault filter in a real browser, so CI runs it too.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, type Locator, type Page } from 'playwright-core';

const DOCS = fileURLToPath(new URL('../docs/', import.meta.url));
const OUT = join(DOCS, 'images');
const WIDTH = 1000;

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

/** With "Slipped through" chosen, exactly those faults show and Test strength keeps its rows. */
async function checkFilter(page: Page, width: number): Promise<void> {
  const button = await page.locator('.filter[data-filter="survived"]').innerText();
  const expected = Number(/\((\d+)\)/.exec(button)?.[1]);
  const shown = await page.locator('tr[data-outcome]').filter({ visible: true }).count();
  const strength = await page.locator('h3:text-is("Test strength") ~ .table-wrap tbody tr').filter({ visible: true }).count();
  if (shown !== expected || strength === 0) {
    throw new Error(`fault filter at ${width}px: ${shown} faults shown, ${expected} expected; ${strength} Test strength rows shown`);
  }
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: 800 }, deviceScaleFactor: 2, colorScheme: 'light' });
  await page.goto(pathToFileURL(join(DOCS, 'sample-report', 'index.html')).href);
  await shoot(page, 'report-overview', page.locator('.top'), page.locator('#fix-first'));
  await page.locator('.filter[data-filter="survived"]').click();
  for (const width of [600, WIDTH]) { // phone layout, then the layout of the pictures
    await page.setViewportSize({ width, height: 800 });
    await checkFilter(page, width);
  }
  await shoot(page, 'fault-check', page.locator('#proof > h2'), page.locator('#proof .table-wrap').first(), 8);
  const home = page.locator('.view').filter({ has: page.getByRole('heading', { name: '/', exact: true }) });
  await shoot(page, 'ui-coverage', home, home, 6); // 6: the gap to the next view is 12
} finally {
  await browser.close();
}
