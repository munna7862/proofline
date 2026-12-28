/**
 * Engine calibration: runs the whole Proofline engine against the demo shop
 * WITHOUT the Playwright test runner, then checks the numbers against demo/expected.json.
 *
 *   node scripts/calibrate.ts            (exit 0 = engine agrees with ground truth)
 *
 * Why this exists: the runner adapter is thin; the engine is where bugs hide.
 * This script is the engine's own test. It runs in CI on every commit.
 * The "tests" below mirror the Playwright suite in demo/tests/.
 */
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { attachCoverage, CoverageRecorder, flushCoverage } from '../src/coverage/collector.ts';
import { aggregateCoverage } from '../src/coverage/aggregate.ts';
import { parseCoverageConfig } from '../src/config.ts';
import { injectMutant, NetworkRecorder, receiversStillShown, visibleTextHash } from '../src/proof/inject.ts';
import { applyRecheck, baselineTextHashes, flakyInBaseline, judgeMutant, plannedResult, planMutants, recheckTargets, stableBaseline, summarizeProof } from '../src/proof/plan.ts';
import { renderReport } from '../src/report/html.ts';
import { renderMarkdown } from '../src/report/markdown.ts';
import { startShop } from '../demo/shop/server.ts';
import { ensureDir } from '../src/util/store.ts';
import { checkArtifactPrivacy, compareWithGroundTruth, loadGroundTruth, type GroundTruth } from './ground-truth.ts';
import { writeFileSync } from 'node:fs';
import type { MutantHitRecord, MutantResult, TestCoverageRecord, TestNetworkRecord, TestRef } from '../src/types.ts';

const BASE = 'http://localhost:4173';
const OUT = process.env.CALIBRATION_OUT ?? '.proofline-calibration';

// ---- tiny assertion helpers (the real suite uses Playwright's expect) ----
async function eventually(check: () => Promise<boolean>, what: string, timeout = 2000): Promise<void> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out waiting for: ${what}`);
}
const textOf = (page: Page, sel: string) => page.locator(sel).first().textContent({ timeout: 500 });

type DemoTest = TestRef & { start?: string; expectFail?: boolean; body: (page: Page) => Promise<void> };
/** Invocations of the flaky tips test; reset before the normal run, like tips.spec.ts's counter file. */
let tipRuns = 0;
/** Baseline invocations of the banner test, like banner.spec.ts's counter: every second one fails. */
let bannerRuns = 0;
const tests: DemoTest[] = [
  {
    testId: 'shadow-components', title: 'uses preferences inside open shadow roots',
    file: 'demo/tests/components.spec.ts', line: 3, start: '/components',
    body: async (page) => {
      const panel = page.locator('#preferences');
      const preference = panel.getByRole('textbox', { name: 'Preference name' });
      await preference.fill('ProoflineShadowInputMarker', { timeout: 2000 });
      if (await preference.inputValue() !== 'ProoflineShadowInputMarker') throw new Error('preference value');
      await panel.getByRole('button', { name: 'Apply', exact: true }).click({ timeout: 2000 });
      await panel.getByText('Preferences applied').waitFor({ timeout: 2000 });
      await page.getByRole('button', { name: 'Open security' }).click({ timeout: 2000 });
      const security = panel.locator('#security');
      await security.getByLabel('Proof document').setInputFiles({
        name: 'ProoflineShadowFilenameMarker.txt', mimeType: 'text/plain', buffer: Buffer.from('synthetic proof'),
      }, { timeout: 2000 });
      await security.getByRole('button', { name: 'Apply' }).waitFor({ timeout: 2000 });
      const backup = page.locator('#backup');
      await backup.getByRole('textbox', { name: 'Backup note' }).fill('ProoflineShadowDraftMarker', { timeout: 2000 });
      await page.getByRole('button', { name: 'Preview backup' }).click({ timeout: 2000 });
      if (await textOf(page, '#backup-preview #draft') !== 'ProoflineShadowDraftMarker') throw new Error('draft preview');
      await page.getByRole('button', { name: 'Lock backup' }).click({ timeout: 2000 });
      if (await backup.locator('#draft').getAttribute('contenteditable') !== 'false') throw new Error('backup not locked');
      await backup.getByRole('button', { name: 'Apply', exact: true }).waitFor({ timeout: 2000 });
      await page.getByRole('button', { name: 'Import component' }).click({ timeout: 2000 });
      const imported = page.getByRole('button', { name: 'Use imported component' });
      await imported.click({ timeout: 2000 });
      if (!(await imported.isDisabled())) throw new Error('imported component unused');
      const secondBoard = page.locator('[data-board="second"]');
      await secondBoard.getByRole('button', { name: 'Apply' }).click({ timeout: 2000 });
      if (await secondBoard.getAttribute('class') !== 'active') throw new Error('second board inactive');
      await page.getByRole('button', { name: 'Prepend board' }).click({ timeout: 2000 });
      await page.getByRole('button', { name: 'Refresh', exact: true }).waitFor({ timeout: 2000 });
    },
  },
  {
    testId: 'shadow-idle-board', title: 'saves the idle board',
    file: 'demo/tests/components.spec.ts', line: 41, start: '/components/styles',
    body: async (page) => {
      const save = page.getByRole('button', { name: 'Save board' });
      await save.click({ timeout: 2000 });
      if (!(await save.isDisabled())) throw new Error('board not saved');
    },
  },
  {
    testId: 'shadow-active-board', title: 'sees the same board with its active style',
    file: 'demo/tests/components.spec.ts', line: 48, start: '/components/styles?active',
    body: async (page) => {
      if (await page.locator('x-board').getAttribute('class') !== 'active') throw new Error('board not active');
      await page.getByRole('button', { name: 'Save board' }).waitFor({ timeout: 2000 });
    },
  },
  {
    testId: 'd1', title: 'draft editor accepts text without using it as a control label',
    file: 'demo/tests/drafts.spec.ts', line: 3, start: '/settings/drafts#/editor?draft=ProoflineRouteMarker',
    body: async (page) => {
      await page.locator('#note').fill('ProoflineEditorMarker', { timeout: 2000 });
      await page.locator('#plain-note').fill('ProoflinePlainEditorMarker', { timeout: 2000 });
      await page.getByRole('button', { name: 'Reject' }).click({ timeout: 2000 });
      await page.getByRole('button', { name: 'Lock draft' }).click({ timeout: 2000 });
      if ((await page.locator('#note').getAttribute('contenteditable')) !== 'false') throw new Error('draft unlocked');
      await page.locator('#preview').click({ timeout: 2000 });
    },
  },
  {
    testId: 't1', title: 'shows products with prices', file: 'demo/tests/shop.spec.ts', line: 15,
    body: async (page) => {
      await eventually(async () => (await page.locator('#products li').count()) === 3, '3 products');
      await eventually(async () => (await textOf(page, '#products'))!.includes('Cotton kurta ₹899'), 'kurta price');
      await eventually(async () => (await textOf(page, '#products'))!.includes('Steel tiffin box ₹499'), 'tiffin price');
    },
  },
  {
    testId: 't2', title: 'adds a product to the cart', file: 'demo/tests/shop.spec.ts', line: 22,
    body: async (page) => {
      await page.locator('#products li', { hasText: 'Steel tiffin box' }).getByRole('button', { name: 'Add to cart' }).click({ timeout: 2000 });
      await eventually(async () => (await textOf(page, '[data-testid=cart-link]')) === 'Cart (1)', 'cart count 1');
      await eventually(async () => (await textOf(page, '#total')) === '₹499', 'total 499');
    },
  },
  {
    testId: 't3', title: 'search box accepts input', file: 'demo/tests/shop.spec.ts', line: 28,
    body: async (page) => {
      if ((await page.title()) !== 'Demo Shop') throw new Error('title');
      await page.getByPlaceholder('Search products').fill('kurta', { timeout: 2000 });
    },
  },
  // demo/tests/profiles.spec.ts: per-user pages and a cuid URL (view normalization)
  {
    testId: 'p1', title: 'profile shows the username', file: 'demo/tests/profiles.spec.ts', line: 12, start: '/users/asha_rao',
    body: async (page) => {
      await eventually(async () => (await textOf(page, 'h1')) === 'asha_rao', 'username heading');
      await page.goto(`${BASE}/users/asha_rao/notes`);
      if ((await page.title()) !== 'User notes') throw new Error('user notes title');
      await page.goto(`${BASE}/users/asha_rao/notes/new`);
      if ((await page.title()) !== 'New note') throw new Error('new note title');
    },
  },
  {
    testId: 'p2', title: 'follow button toggles', file: 'demo/tests/profiles.spec.ts', line: 21, start: '/users/ben_okafor',
    body: async (page) => {
      await page.getByRole('button', { name: 'Follow' }).click({ timeout: 2000 });
      await eventually(async () => (await page.locator('#follow').getAttribute('aria-pressed')) === 'true', 'following');
      await page.goto(`${BASE}/users/ben_okafor/notes`);
      if ((await page.title()) !== 'User notes') throw new Error('user notes title');
    },
  },
  {
    testId: 'p3', title: 'profile and note open', file: 'demo/tests/profiles.spec.ts', line: 30, start: '/users/chen_li',
    body: async (page) => {
      if ((await page.title()) !== 'Profile') throw new Error('title');
      await page.goto(`${BASE}/users/chen_li/notes`);
      if ((await page.title()) !== 'User notes') throw new Error('user notes title');
      await page.goto(`${BASE}/notes/cmusge6wr0004pndce18dw4iq`);
      if ((await page.title()) !== 'Note') throw new Error('note title');
    },
  },
  // demo/tests/user-links.spec.ts: three per-test labels and a shared label at the same path
  ...['asha_rao', 'ben_okafor', 'chen_li'].map((user): DemoTest => ({
    testId: `links-${user}`, title: `shows links for ${user}`, file: 'demo/tests/user-links.spec.ts', line: 4,
    start: `/users/links?user=${user}`,
    body: async (page) => {
      const notes = page.getByRole('link', { name: `${user}'s notes` });
      await notes.waitFor({ timeout: 2000 });
      await page.getByRole('link', { name: 'Back to shop' }).waitFor({ timeout: 2000 });
      if (user === 'asha_rao') {
        await page.getByRole('link', { name: 'Cart help' }).waitFor({ timeout: 2000 });
        await notes.click({ timeout: 2000 });
      }
    },
  })),
  // demo/tests/avatar.spec.ts: busy-state button and an unlabelled file input (no phantom elements)
  {
    testId: 'a1', title: 'avatar upload saves', file: 'demo/tests/avatar.spec.ts', line: 10, start: '/settings/avatar',
    body: async (page) => {
      await page.locator('input[type=file]').setInputFiles({ name: 'avatar.png', mimeType: 'image/png', buffer: Buffer.from('png') }, { timeout: 2000 });
      await page.getByRole('button', { name: 'Upload' }).click({ timeout: 2000 });
      await eventually(async () => (await textOf(page, '#status')) === 'Avatar saved', 'avatar saved');
      await eventually(async () => page.getByRole('button', { name: 'Upload' }).isEnabled(), 'upload enabled again');
    },
  },
  // demo/tests/fast-flow.spec.ts: shared navigation on a fast intermediate view.
  {
    testId: 'flow', title: 'completes a fast intermediate view',
    file: 'demo/tests/fast-flow.spec.ts', line: 3, start: '/flow/start',
    body: async (page) => {
      await page.getByRole('button', { name: 'Start flow' }).click({ timeout: 2000 });
      await page.getByRole('button', { name: 'Continue flow' }).click({ timeout: 2000 });
      await eventually(async () => (await textOf(page, 'main')) === 'Flow complete', 'flow complete');
      await eventually(async () => new URL(page.url()).pathname === '/flow/end', 'flow final view');
    },
  },
  {
    testId: 'bootstrap', title: 'waits for the app to finish bootstrapping',
    file: 'demo/tests/fast-flow.spec.ts', line: 11, start: '/bootstrap/start',
    body: async (page) => {
      await eventually(async () => new URL(page.url()).pathname === '/bootstrap/ready', 'bootstrap ready');
      await page.getByRole('button', { name: 'Working' }).waitFor({ timeout: 2000 });
    },
  },
  {
    testId: 'automatic-flow', title: 'starts an automatic transition as the test ends',
    file: 'demo/tests/fast-flow.spec.ts', line: 17, start: '/flow/auto',
    body: async (page) => {
      await page.getByRole('button', { name: 'Start quick flow' }).click({ timeout: 2000 });
    },
  },
  {
    testId: 'quick-form', title: 'submits a quick form on the first keystroke',
    file: 'demo/tests/fast-flow.spec.ts', line: 22, start: '/quick/start',
    body: async (page) => {
      await page.getByRole('button', { name: 'Begin quick form' }).click({ timeout: 2000 });
      await page.getByRole('textbox', { name: 'Code' }).fill('1', { timeout: 2000 });
      await eventually(async () => (await textOf(page, 'main')) === 'Quick form done', 'quick form done');
      await eventually(async () => new URL(page.url()).pathname === '/quick/done', 'quick form final view');
    },
  },
  {
    testId: 'hop', title: 'loads a new page straight after two fast views',
    file: 'demo/tests/fast-flow.spec.ts', line: 30, start: '/hop/start',
    body: async (page) => {
      await page.getByRole('button', { name: 'Begin hop' }).click({ timeout: 2000 });
      await page.getByRole('button', { name: 'Next hop' }).click({ timeout: 2000 });
      await eventually(async () => (await textOf(page, 'main')) === 'Hop end', 'hop end');
      await eventually(async () => new URL(page.url()).pathname === '/hop/end', 'hop final view');
    },
  },
  {
    testId: 'exit', title: 'logs out from the cart',
    file: 'demo/tests/fast-flow.spec.ts', line: 38, start: '/exit/cart',
    body: async (page) => {
      await page.getByRole('button', { name: 'Logout' }).click({ timeout: 2000 });
      await eventually(async () => (await textOf(page, 'main')) === 'Please log in', 'logged out');
      await eventually(async () => new URL(page.url()).pathname === '/exit/login', 'login view');
    },
  },
  {
    testId: 'early', title: 'opens details rendered before the URL changes',
    file: 'demo/tests/fast-flow.spec.ts', line: 45, start: '/early/list',
    body: async (page) => {
      await page.getByRole('button', { name: 'Open details' }).click({ timeout: 2000 });
      await page.getByRole('button', { name: 'Detail action' }).waitFor({ timeout: 2000 });
      await eventually(async () => new URL(page.url()).pathname === '/early/details', 'details view');
    },
  },
  {
    testId: 'later', title: 'opens a summary rendered before an awaited URL change',
    file: 'demo/tests/fast-flow.spec.ts', line: 52, start: '/later/list',
    body: async (page) => {
      await page.getByRole('button', { name: 'Open summary' }).click({ timeout: 2000 });
      await page.getByRole('button', { name: 'Summary action' }).waitFor({ timeout: 2000 });
      await eventually(async () => new URL(page.url()).pathname === '/later/summary', 'summary view');
    },
  },
  {
    testId: 'relabel', title: 'moves to the code step of a wizard',
    file: 'demo/tests/fast-flow.spec.ts', line: 59, start: '/relabel/start',
    body: async (page) => {
      await page.getByRole('textbox', { name: 'Email' }).fill('a', { timeout: 2000 });
      await page.getByRole('button', { name: 'Continue' }).click({ timeout: 2000 });
      await page.getByText('Enter the code').waitFor({ timeout: 2000 });
      await eventually(async () => new URL(page.url()).pathname === '/relabel/code', 'code view');
    },
  },
  {
    testId: 'linger', title: 'leaves a middle view while an old panel lingers',
    file: 'demo/tests/fast-flow.spec.ts', line: 67, start: '/linger/start',
    body: async (page) => {
      await page.getByRole('button', { name: 'Go to middle' }).click({ timeout: 2000 });
      await page.getByText('Linger done').waitFor({ timeout: 2000 });
      await eventually(async () => (await page.getByRole('button', { name: 'Old panel' }).count()) === 0, 'old panel gone');
      await eventually(async () => new URL(page.url()).pathname === '/linger/end', 'linger end view');
    },
  },
  // demo/tests/embedded.spec.ts: routed and inline same-origin frames.
  {
    testId: 'embedded', title: 'uses same-origin embedded controls',
    file: 'demo/tests/embedded.spec.ts', line: 3, start: '/embedded',
    body: async (page) => {
      const saved = page.frameLocator('[title="Saved panel"]');
      await saved.getByRole('button', { name: 'Save panel' }).click({ timeout: 2000 });
      await saved.getByText('Saved', { exact: true }).waitFor({ timeout: 2000 });
      await page.getByRole('button', { name: 'Update saved panel' }).click({ timeout: 2000 });
      const close = saved.getByRole('button', { name: 'Close panels' });
      await close.click({ timeout: 2000 });
      if (!(await close.isDisabled())) throw new Error('saved panel was not closed');
      await saved.frameLocator('[title="Saved options"]').getByRole('button').waitFor({ timeout: 2000 });
      const note = page.frameLocator('[title="Note panel"]').getByRole('textbox', { name: 'Panel note' });
      await note.fill('ProoflineFrameInputMarker', { timeout: 2000 });
      if (await note.inputValue() !== 'ProoflineFrameInputMarker') throw new Error('note value');
      const backup = page.frameLocator('[title="Backup panel"]');
      await backup.getByRole('textbox', { name: 'Panel note' }).waitFor({ timeout: 2000 });
      await backup.frameLocator('[title="Review panel"]').getByRole('button', { name: 'Review note' }).waitFor({ timeout: 2000 });
      const written = page.frameLocator('[title="Written panel"]');
      const confirm = written.getByRole('button', { name: 'Confirm note' });
      await confirm.click({ timeout: 2000 });
      if (!(await confirm.isDisabled())) throw new Error('note was not confirmed');
      await written.frameLocator('[title="Written options"]').getByRole('button').waitFor({ timeout: 2000 });
      await page.frameLocator('[title="Blob panel"]').getByRole('button').waitFor({ timeout: 2000 });
      await page.frameLocator('[title="Other origin"]').getByRole('button').waitFor({ timeout: 2000 });
      await page.getByRole('button', { name: 'Show status panel' }).click({ timeout: 2000 });
      const clearStatus = page.frameLocator('[title="Status panel"]').getByRole('button', { name: 'Clear status' });
      await clearStatus.waitFor({ timeout: 2000 });
      await page.waitForFunction(() => document.querySelector<HTMLDetailsElement>('#status')?.open === false, undefined, { timeout: 2000 });
      const compact = page.getByRole('checkbox', { name: 'Compact mode' });
      await compact.check({ timeout: 2000 });
      await page.locator('#compact-panel').waitFor({ timeout: 2000 });
      await page.frameLocator('#compact-panel').getByRole('button').waitFor({ timeout: 2000 });
      await eventually(async () => !(await compact.isChecked()), 'compact panel closed');
    },
  },
  {
    testId: 'embedded-settings', title: 'saves settings inside an inline frame',
    file: 'demo/tests/embedded.spec.ts', line: 37, start: '/embedded/settings',
    body: async (page) => {
      const save = page.frameLocator('[title="Frame settings"]').getByRole('button', { name: 'Save settings' });
      await save.click({ timeout: 2000 });
      if (!(await save.isDisabled())) throw new Error('settings were not saved');
    },
  },
  {
    testId: 'embedded-preview', title: 'opens frame settings after visiting a preview',
    file: 'demo/tests/embedded.spec.ts', line: 44, start: '/embedded/preview',
    body: async (page) => {
      await page.frameLocator('[title="Preview"]').getByRole('button', { name: 'Close preview' }).waitFor({ timeout: 2000 });
      await page.getByRole('button', { name: 'Open settings' }).click({ timeout: 2000 });
      await eventually(async () => new URL(page.url()).pathname === '/embedded/settings', 'frame settings route');
      const save = page.frameLocator('[title="Frame settings"]').getByRole('button', { name: 'Save settings' });
      await save.waitFor({ timeout: 2000 });
      await page.goBack();
      await page.getByRole('button', { name: 'Open settings' }).click({ timeout: 2000 });
      await save.waitFor({ timeout: 2000 });
    },
  },
  // demo/tests/help.spec.ts: the old view lingers after a client-side route change (no route bleed)
  {
    testId: 'h1', title: 'faq feedback is thanked', file: 'demo/tests/help.spec.ts', line: 11, start: '/help',
    body: async (page) => {
      await page.getByRole('button', { name: 'Open FAQ' }).click({ timeout: 2000 });
      await page.getByRole('button', { name: 'Was this helpful?' }).click({ timeout: 2000 });
      await eventually(async () => (await textOf(page, '#thanks')) === 'Thanks', 'thanks');
      // Still inside the agent's 600 ms hold: the click must count on /help/faq.
      await page.getByRole('link', { name: 'Help home' }).click({ timeout: 2000 });
      await eventually(async () => new URL(page.url()).pathname === '/help', 'back on help home');
    },
  },
  // demo/tests/checkout.spec.ts: nested controls and a field whose label arrives after load
  {
    testId: 'checkout', title: 'uses nested checkout controls and the renamed password field',
    file: 'demo/tests/checkout.spec.ts', line: 3, start: '/checkout/form',
    body: async (page) => {
      await page.getByRole('button', { name: 'Proceed to checkout' }).click({ timeout: 2000 });
      await eventually(async () => (await textOf(page, '#selection')) === 'Checkout selected', 'checkout selected');
      await page.getByRole('button', { name: 'Edit', exact: true }).click({ timeout: 2000 });
      await eventually(async () => (await textOf(page, '#selection')) === 'Editing options', 'editing options');
      await page.getByLabel('Password').fill('ProoflineCheckoutValueMarker', { timeout: 2000 });
      await page.locator('#checkout-password').evaluate(async (input: HTMLInputElement) => {
        input.type = 'submit';
        await new Promise((resolve) => setTimeout(resolve, 350));
        input.type = 'password';
      });
      await page.getByRole('textbox', { name: 'Draft note' }).fill('ProoflineCheckoutNoteMarker', { timeout: 2000 });
      await page.getByRole('textbox', { name: 'Order note' }).waitFor({ timeout: 2000 });
    },
  },
  // demo/tests/menu.spec.ts: modal menu and disclosure triggers receive pointerdown without a click
  {
    testId: 'm1', title: 'opens the user menu on pointerdown and selects an item',
    file: 'demo/tests/menu.spec.ts', line: 3, start: '/settings/menu',
    body: async (page) => {
      const trigger = page.getByRole('button', { name: 'User menu' });
      await trigger.locator('span').click({ timeout: 2000 });
      const item = page.getByRole('menuitem', { name: 'Settings' });
      await item.waitFor({ timeout: 2000 });
      if ((await trigger.getAttribute('data-clicked')) === 'true') throw new Error('menu trigger received click');
      await item.click({ timeout: 2000 });
      await eventually(async () => (await textOf(page, '#selection')) === 'Settings selected', 'settings selected');
      for (const name of ['Show details', 'Ordinary button', 'Disabled menu']) {
        await page.getByText(name, { exact: true }).hover({ timeout: 2000 });
        await page.mouse.down();
        await page.mouse.move(0, 0);
        await page.mouse.up();
      }
      await page.locator('#details').waitFor({ timeout: 2000 });
      await page.getByRole('button', { name: 'Synthetic trigger' }).dispatchEvent('pointerdown', {}, { timeout: 2000 });
    },
  },
  // demo/tests/community.spec.ts: generated list items count once; toasts are not elements
  {
    testId: 'c1', title: 'joining greets and a post opens', file: 'demo/tests/community.spec.ts', line: 11, start: '/community',
    body: async (page) => {
      await page.getByRole('button', { name: 'Join community' }).click({ timeout: 2000 });
      await eventually(async () => (await textOf(page, '#toasts'))!.startsWith('Welcome'), 'welcome toast');
      await page.locator('#posts a').nth(2).click({ timeout: 2000 });
      await eventually(async () => (await textOf(page, '#reading'))!.startsWith('Reading'), 'reading a post');
    },
  },
  // demo/tests/tips.spec.ts: fails on its second invocation only (the first fault run on /api/tips)
  {
    testId: 'f1', title: 'tip of the day loads', file: 'demo/tests/tips.spec.ts', line: 30, start: '/tips',
    body: async (page) => {
      const n = ++tipRuns;
      await eventually(async () => (await page.locator('#tip').getAttribute('data-state')) === 'ok', 'tip loaded');
      if (n === 2) throw new Error('flaky: fails on its second invocation only (demo)');
    },
  },
  // demo/tests/visible.spec.ts: real gaps that must not be triaged as "no visible effect"
  {
    testId: 'v1', title: 'preferences page opens', file: 'demo/tests/visible.spec.ts', line: 9, start: '/prefs',
    body: async (page) => {
      await eventually(async () => (await page.locator('body').getAttribute('data-ready')) === 'yes', 'prefs loaded');
      await page.getByRole('heading', { name: 'Preferences' }).waitFor({ timeout: 2000 });
    },
  },
  {
    testId: 'v2', title: 'welcome leads on', file: 'demo/tests/visible.spec.ts', line: 15, start: '/welcome',
    body: async (page) => {
      await eventually(async () => (await page.locator('body').getAttribute('data-ready')) === 'yes', 'greeting loaded');
      await page.getByRole('link', { name: 'Continue' }).click({ timeout: 2000 });
      await page.getByText('All set').waitFor({ timeout: 2000 });
    },
  },
  // demo/tests/banner.spec.ts: flaky in the baseline (fails on every second baseline run)
  {
    testId: 'b1', title: 'sale banner shows', file: 'demo/tests/banner.spec.ts', line: 28, start: '/banner',
    body: async (page) => {
      const n = ++bannerRuns;
      await eventually(async () => (await textOf(page, '#banner'))!.startsWith('Winter sale'), 'banner shown');
      if (n % 2 === 0) throw new Error('flaky: fails on every second baseline run (demo)');
    },
  },
  // demo/tests/outage.spec.ts: fails after visiting a page nobody else visits (its coverage is not counted)
  {
    testId: 'o1', title: 'outage page shows recovery', file: 'demo/tests/outage.spec.ts', line: 10, start: '/outage', expectFail: true,
    body: async (page) => {
      await eventually(async () => (await textOf(page, 'h1')) === 'Recovered', 'recovery heading', 500);
    },
  },
];

/**
 * Lists that keep only the rows near the screen in the page, built from plain divs (/archive). Whether and
 * however the tests scroll, each such list is one control, and the look-alikes beside them keep their own rows.
 */
async function checkVirtualLists(browser: Browser, expected: NonNullable<GroundTruth['virtualLists']>): Promise<string[]> {
  type Body = (page: Page) => Promise<void>;
  const words = (n: number) => String(n).split('').map((d) => 'zero one two three four five six seven eight nine'.split(' ')[Number(d)]).join(' ');
  const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click({ timeout: 2000 });
  const LISTS = { '#orders': 'Order', '#messages': 'Message', '#history': 'Visit', '#list': 'Part' };
  const scrollTo = (page: Page, id: string, top: number) => page.locator(id).evaluate((el, y) => { el.scrollTop = y; }, top);
  const lookAlikes: Body = async (page) => {
    await scrollTo(page, '#posts', 200);
    await press(page, 'Next page');
    await page.getByRole('button', { name: 'Result six' }).waitFor({ timeout: 2000 });
  };
  const jump = (n: number): Body => async (page) => {
    for (const [id, name] of Object.entries(LISTS)) {
      await scrollTo(page, id, n * 40);
      await press(page, `${name} ${words(n)}`);
    }
    await lookAlikes(page);
  };
  const stay: Body = async (page) => {
    for (const name of Object.values(LISTS)) await press(page, `${name} two`);
  };
  const { lists, separate, tested, feed, layout, inline } = expected;
  const whole = { controls: [...lists, ...separate], tested: [...lists, ...tested] };
  const ways: Record<string, { path: string; bodies: Body[]; controls: string[]; tested: string[] }> = {
    'one jump': { path: '/archive', bodies: [jump(500)], ...whole },
    'two tests that jump': { path: '/archive', bodies: [jump(300), jump(700)], ...whole },
    'five steps': { path: '/archive', bodies: [async (page) => {
      for (let step = 1; step <= 5; step++) {
        for (const id of Object.keys(LISTS)) await scrollTo(page, id, step * 4000);
        await page.waitForTimeout(300);
      }
      for (const name of Object.values(LISTS)) await press(page, `${name} five zero zero`);
      await lookAlikes(page);
    }], ...whole },
    'the mouse wheel': { path: '/archive', bodies: [async (page) => {
      for (const id of Object.keys(LISTS)) {
        await page.locator(id).hover();
        for (let turn = 0; turn < 4; turn++) await page.mouse.wheel(0, 700);
        await page.waitForTimeout(400);
        await page.locator(`${id} button`).nth(6).click({ timeout: 2000 });
      }
      await lookAlikes(page);
    }], ...whole },
    'one test that scrolls, one that does not': { path: '/archive', bodies: [jump(500), stay], ...whole },
    'one test that does not scroll, one that does': { path: '/archive', bodies: [stay, jump(500)], ...whole },
    // Nothing is clicked away or added here, so fewer look-alikes are seen.
    'no scrolling': { path: '/archive', bodies: [stay], tested: lists,
      controls: [...lists, ...separate.filter((key) => !/Winter|Result (four|five|six)|Post (nine|one [a-z]+)/.test(key))] },
    'the window, no scrolling': { path: '/archive/feed', bodies: [(page) => press(page, 'Story two')], controls: feed, tested: feed.slice(0, 1) },
    'the window, one jump': { path: '/archive/feed', bodies: [async (page) => {
      await page.evaluate(() => window.scrollTo(0, 20_000));
      await press(page, 'Story five zero two');
    }], controls: feed, tested: feed.slice(0, 1) },
    'tall boxes that are no lists': { path: '/archive/layout', bodies: [async (page) => {
      await page.evaluate(() => {
        window.scrollTo(0, 900);
        document.body.append('.');
      });
      await page.waitForTimeout(300);
      await page.evaluate(() => window.scrollTo(0, 0));
      await press(page, 'Save profile');
    }], controls: layout, tested: layout.slice(0, 1) },
    'inline sizes that reserve nothing': { path: '/archive/inline', bodies: [async (page) => {
      await press(page, 'Entry two');
      for (const id of ['tiles', 'panels', 'loading']) {
        await page.locator(`#${id}`).evaluate((el) => {
          el.scrollIntoView();
          // Anything the page adds makes Proofline look again.
          el.append(' block');
        });
        await page.waitForTimeout(300);
      }
    }], controls: inline, tested: inline.slice(0, 1) },
  };
  const failures: string[] = [];
  for (const [way, { path, bodies, ...wanted }] of Object.entries(ways)) {
    const records: TestCoverageRecord[] = [];
    for (const [i, body] of bodies.entries()) {
      const ctx = await browser.newContext();
      const cov = new CoverageRecorder();
      await attachCoverage(ctx, cov);
      const page = await ctx.newPage();
      await page.goto(`${BASE}${path}`);
      await body(page);
      await flushCoverage(ctx);
      await ctx.close();
      records.push(cov.toRecord({ testId: `${way} ${i}`, title: `${way} ${i}`, file: 'archive', line: 1, status: 'passed' }));
    }
    const elements = aggregateCoverage(records).views.find(({ view }) => view === path)?.elements ?? [];
    for (const [what, keys, got] of [['controls', wanted.controls, elements], ['tested', wanted.tested, elements.filter((el) => el.tested)]] as const) {
      const found = got.map(({ key }) => key);
      const missing = keys.filter((key) => !found.includes(key));
      const extra = found.filter((key) => !keys.includes(key));
      if (missing.length || extra.length) failures.push(`virtual lists, ${way}: ${what} missing [${missing.join(', ')}], not expected [${extra.join(', ')}]`);
    }
  }
  return failures;
}

async function runTest(ctx: BrowserContext, t: DemoTest): Promise<string> {
  await fetch(`${BASE}/api/reset`, { method: 'POST' });
  const page = await ctx.newPage();
  try {
    await page.goto(BASE + (t.start ?? ''));
    await t.body(page);
    return 'passed';
  } catch {
    return 'failed';
  }
}

/**
 * What the last scan of a test must still see, and how long it may take. Separate from the demo
 * suite: these pages belong to no test there, so they never enter its numbers.
 */
async function checkEndOfTest(browser: Browser): Promise<string[]> {
  const failures: string[] = [];
  const check = async (what: string, view: string, control: string, act: (page: Page) => Promise<void>) => {
    const ctx = await browser.newContext();
    const cov = new CoverageRecorder();
    await attachCoverage(ctx, cov);
    const page = await ctx.newPage();
    await act(page);
    const started = Date.now();
    await flushCoverage(ctx);
    const took = Date.now() - started;
    await ctx.close();
    const record = cov.toRecord({ testId: what, title: what, file: '', line: 1 });
    const seen = record.inventory[view]?.map((e) => e.name) ?? [];
    if (!record.views.includes(view) || !seen.includes(control)) failures.push(`end of a test, ${what}: "${control}" on ${view} is missing, got [${seen.join(', ')}]`);
    if (took > 1700) failures.push(`end of a test, ${what}: took ${took} ms`);
  };
  await check('clock frozen by the test', '/help/faq', 'Was this helpful?', async (page) => {
    await page.clock.setFixedTime(new Date());
    await page.goto(`${BASE}/help`);
    await page.getByRole('button', { name: 'Open FAQ' }).click();
  });
  await check('last click loads a page that is not complete yet', '/slow', 'Late button', async (page) => {
    await page.goto(`${BASE}/about`);
    await page.evaluate(() => { location.href = '/slow'; });
    await page.waitForURL(`${BASE}/slow`, { waitUntil: 'commit' });
  });
  return failures;
}

async function main() {
  const server = await startShop(4173);
  const browser = await chromium.launch();
  const failures: string[] = [];
  try {
    // ---- Phase A: normal run -> UI coverage + network baseline ----
    const coverageRecords: TestCoverageRecord[] = [];
    const baseline: TestNetworkRecord[] = [];
    tipRuns = 0;
    bannerRuns = 0;
    for (const t of tests) {
      const ctx = await browser.newContext();
      const cov = new CoverageRecorder();
      const net = new NetworkRecorder();
      await attachCoverage(ctx, cov);
      net.attach(ctx);
      const status = await runTest(ctx, t);
      await flushCoverage(ctx);
      const textHash = await visibleTextHash(ctx);
      await ctx.close();
      const { testId, title, file, line } = t;
      const ref = { testId, title, file, line };
      coverageRecords.push(cov.toRecord({ ...ref, status }));
      baseline.push({ ...ref, status, endpoints: net.endpoints(), ...(textHash ? { textHash } : {}) });
      if (status !== 'passed' && !t.expectFail) failures.push(`baseline: "${t.title}" should pass but ${status}`);
    }
    const coverage = aggregateCoverage(coverageRecords);

    // Second baseline run, network only, like `scan --baseline-runs 2`: tests whose result differs are flaky.
    const secondRun: TestNetworkRecord[] = [];
    tipRuns = 0;
    for (const t of tests) {
      const ctx = await browser.newContext();
      const net = new NetworkRecorder();
      net.attach(ctx);
      const status = await runTest(ctx, t);
      const textHash = await visibleTextHash(ctx);
      await ctx.close();
      const { testId, title, file, line } = t;
      secondRun.push({ testId, title, file, line, status, endpoints: net.endpoints(), ...(textHash ? { textHash } : {}) });
    }
    const flaky = flakyInBaseline([baseline, secondRun]);
    const stable = stableBaseline([baseline, secondRun], flaky);
    const baselineText = baselineTextHashes([baseline, secondRun]);

    // ---- Phase B: fault check ----
    const mutants = planMutants(stable);
    const results: MutantResult[] = [];
    for (const m of mutants) {
      const planned = plannedResult(m);
      if (planned) {
        results.push(planned);
        continue;
      }
      const started = Date.now();
      const runFault = async (refs: TestRef[]) => {
        const hits: MutantHitRecord[] = [];
        for (const ref of refs) {
          const t = tests.find((x) => x.testId === ref.testId)!;
          const ctx = await browser.newContext();
          const state = await injectMutant(ctx, m);
          const status = await runTest(ctx, t);
          const textHash = receiversStillShown(state) ? await visibleTextHash(ctx) : undefined;
          await ctx.close();
          hits.push({ ...ref, mutantId: m.id, hit: state.hit, changed: state.changed, status, ...(textHash ? { textHash } : {}) });
        }
        return hits;
      };
      let result = judgeMutant(m, await runFault(m.tests), 0, baselineText);
      const recheck = recheckTargets(result);
      if (recheck.length) result = applyRecheck(result, await runFault(recheck));
      results.push({ ...result, durationMs: Date.now() - started });
    }
    const proof = summarizeProof(results, { flakyInBaseline: flaky });

    // ---- Write the report exactly as users will see it ----
    ensureDir(`${OUT}/report`);
    const artifacts = {
      'index.html': renderReport({ project: 'demo-shop', coverage, proof }),
      'summary.md': renderMarkdown(coverage, proof),
      'coverage-summary.json': JSON.stringify(coverage, null, 2),
      'proof-summary.json': JSON.stringify(proof, null, 2),
    };
    for (const [name, content] of Object.entries(artifacts)) {
      writeFileSync(`${OUT}/report/${name}`, content);
    }

    failures.push(...await checkEndOfTest(browser));

    // ---- Compare with ground truth ----
    const expected = loadGroundTruth();
    failures.push(...compareWithGroundTruth(expected, coverage, proof));
    if (expected.virtualLists) failures.push(...await checkVirtualLists(browser, expected.virtualLists));
    const configured = expected.configuredCoverage;
    if (configured) {
      const result = aggregateCoverage(coverageRecords, parseCoverageConfig(configured.options));
      if (result.tested !== configured.tested || result.total !== configured.total) {
        failures.push(`configured coverage: expected ${configured.tested}/${configured.total}, got ${result.tested}/${result.total}`);
      }
      const excluded = result.views.filter(({ view }) => configured.excludedViews.includes(view));
      if (excluded.length) failures.push(`configured coverage: unexpected views ${excluded.map(({ view }) => view).join(', ')}`);
      const group = result.views.find(({ view }) => view === configured.groupedView.name);
      const keys = group?.elements.map(({ key }) => key).sort() ?? [];
      if (JSON.stringify(keys) !== JSON.stringify([...configured.groupedView.elements].sort())) {
        failures.push(`configured coverage: unexpected controls in "${configured.groupedView.name}"`);
      }
    }
    failures.push(...checkArtifactPrivacy(expected, {
      ...artifacts,
      'raw coverage records': JSON.stringify(coverageRecords),
    }));

    console.log(`UI coverage ${coverage.score}% (${coverage.tested}/${coverage.total}) | Fault check ${proof.score}% (${proof.killed} caught, ${proof.survived} slipped, ${proof.noVisibleEffect ? `${proof.noVisibleEffect} no visible effect, ` : ''}${proof.unstable ? `${proof.unstable} unstable, ` : ''}${proof.notApplicable} n/a)`);
    console.log(`Report: ${OUT}/report/index.html`);
  } finally {
    await browser.close();
    server.close();
  }

  if (failures.length) {
    console.error('\nCALIBRATION FAILED\n- ' + failures.join('\n- '));
    process.exit(1);
  }
  console.log('Calibration passed: engine matches demo/expected.json');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
