import { createHash } from 'node:crypto';
import type { BrowserContext, Frame, Request, Response } from 'playwright-core';
import { endpointKey, normalizePath } from '../util/normalize.ts';
import { OPERATORS } from './operators.ts';
import type { EndpointUse, Mutant } from '../types.ts';

const API_TYPES = new Set(['fetch', 'xhr']);

function patternOf(rawUrl: string): string {
  const u = new URL(rawUrl);
  return `${u.origin}${normalizePath(u.pathname)}`;
}

/** Baseline mode: remember which API endpoints the test depends on. */
export class NetworkRecorder {
  private uses = new Map<string, EndpointUse>();

  attach(context: BrowserContext): void {
    context.on('response', (resp: Response) => this.onResponse(resp));
  }

  private onResponse(resp: Response): void {
    const req: Request = resp.request();
    if (!API_TYPES.has(req.resourceType())) return;
    const key = endpointKey(req.method(), req.url());
    const json = (resp.headers()['content-type'] ?? '').includes('json');
    const prev = this.uses.get(key);
    const statuses = [...new Set([...(prev?.statuses ?? []), resp.status()])].sort((a, b) => a - b);
    this.uses.set(key, {
      key,
      method: req.method().toUpperCase(),
      pattern: patternOf(req.url()),
      json: Boolean(prev?.json || json),
      statuses,
    });
  }

  endpoints(): EndpointUse[] {
    return [...this.uses.values()].sort((a, b) => a.key.localeCompare(b.key));
  }
}

export interface InjectionState {
  hit: boolean;
  changed: boolean;
  /** Frames that received a changed response, with their URL at that moment (S6-T1). */
  receivers?: { frame: Frame; url: string }[];
}

/**
 * True when every frame that received a changed response is still open on the URL it had
 * then. A test (or an afterEach hook) that navigated away or closed the page ends on a page
 * the changed data never reached, so its end text proves nothing about what the app showed.
 */
export function receiversStillShown(state: InjectionState): boolean {
  return (state.receivers ?? []).every(({ frame, url }) => !frame.isDetached() && frame.url() === url);
}

/**
 * Mutant mode: rewrite matching responses at runtime. The app's source code is never
 * touched, which is what makes this usable on any web app without a build step.
 */
export async function injectMutant(context: BrowserContext, mutant: Mutant): Promise<InjectionState> {
  const state: InjectionState = { hit: false, changed: false };
  const op = OPERATORS[mutant.operator];

  await context.route(
    (url) => {
      try {
        return patternOf(url.toString()) === mutant.pattern;
      } catch {
        return false;
      }
    },
    async (route) => {
      const req = route.request();
      if (req.method().toUpperCase() !== mutant.method || !API_TYPES.has(req.resourceType())) {
        return route.fallback();
      }
      state.hit = true;

      const noteReceiver = () => {
        try {
          const frame = req.frame();
          (state.receivers ??= []).push({ frame, url: frame.url() });
        } catch {
          // A service worker request has no frame: there is no page to compare, so never triage.
          (state.receivers ??= []).push({ frame: { isDetached: () => true, url: () => '' } as unknown as Frame, url: '' });
        }
      };

      if (op.id === 'http-500') {
        state.changed = true;
        noteReceiver();
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Injected by Proofline (http-500)' }),
        });
      }
      if (op.id === 'network-fail') {
        state.changed = true;
        noteReceiver();
        return route.abort('failed');
      }

      const response = await route.fetch();
      const text = await response.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return route.fulfill({ response, body: text });
      }
      const mutated = op.mutate?.(parsed);
      if (mutated === undefined) return route.fulfill({ response, body: text });
      state.changed = true;
      noteReceiver();
      return route.fulfill({ response, body: JSON.stringify(mutated) });
    },
  );

  return state;
}

/**
 * A short hash of what every open page shows when a test ends (S6-T1): the visible text of
 * every frame, plus the values of form fields and the state of checkboxes, which visible text
 * leaves out. Only the hash is kept, never the text. Undefined when nothing could be read in
 * time or every page is empty (closed, blank): then nothing is compared.
 */
export async function visibleTextHash(context: BrowserContext, timeoutMs = 2000): Promise<string | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const frames = context.pages().filter((p) => !p.isClosed()).flatMap((p) => p.frames());
    const read = Promise.all(frames.map((f) => f.evaluate(() => {
      const parts = [document.body ? document.body.innerText : ''];
      // Hidden inputs (CSRF tokens, nonces) change on every load and are never shown; passwords are not compared.
      for (const el of document.querySelectorAll('input:not([type=hidden]):not([type=password]), textarea, select')) {
        if (el instanceof HTMLSelectElement) {
          parts.push([...el.selectedOptions].map((o) => o.value).join(','));
          continue;
        }
        const field = el as HTMLInputElement;
        parts.push(field.type === 'checkbox' || field.type === 'radio' ? String(field.checked) : field.value);
      }
      return parts.join(' | ');
    }).catch(() => '')));
    const timeout = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), timeoutMs); });
    const texts = await Promise.race([read, timeout]);
    if (!texts) return undefined;
    const normalized = texts.map((t) => t.replace(/\s+/g, ' ').trim()).join('\n');
    if (!normalized.replace(/[\s|]/g, '')) return undefined;
    return createHash('sha256').update(normalized).digest('hex').slice(0, 16);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
