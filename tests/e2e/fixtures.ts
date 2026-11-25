import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  test as base,
  chromium,
  type BrowserContext,
  type Page,
  type Worker,
} from '@playwright/test';

const dist = resolve(import.meta.dirname, '../../test-dist');

export interface Extension {
  context: BrowserContext;
  worker: Worker;
  panel: Page;
  /** Console errors, uncaught exceptions and CSP violations seen in the panel. */
  problems: string[];
}

async function launch(profile: string): Promise<Extension> {
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    viewport: { width: 360, height: 800 },
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  });
  await context.route(/^https?:/, (route) => route.abort());
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const panel = await context.newPage();
  const problems: string[] = [];
  panel.on('pageerror', (error) => problems.push(String(error)));
  panel.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  await panel.goto(new URL('/sidepanel.html', worker.url()).href);
  return { context, worker, panel, problems };
}

/** A throwaway Chromium profile with the production build loaded. No Google account, no network. */
export const test = base.extend<{
  profile: string;
  ext: Extension;
  /** Closes the browser and opens it again on the same profile. */
  restartBrowser: () => Promise<Extension>;
}>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
  profile: async ({}, use) => {
    const profile = mkdtempSync(join(tmpdir(), 'asr-ext-'));
    await use(profile);
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  },
  ext: async ({ profile }, use) => {
    const extension = await launch(profile);
    await use(extension);
    await extension.context.close();
  },
  restartBrowser: async ({ profile, ext }, use) => {
    let current = ext;
    await use(async () => {
      await current.context.close();
      current = await launch(profile);
      return current;
    });
    if (current !== ext) await current.context.close();
  },
});

export async function killWorker({ context, panel }: Extension): Promise<void> {
  const cdp = await context.newCDPSession(panel);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await cdp.detach();
}

export { expect } from '@playwright/test';
