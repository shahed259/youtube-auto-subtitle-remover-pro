import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test as base, chromium, expect, type BrowserContext, type Page } from '@playwright/test';

/**
 * The browser connection, with the real extension in a real browser. The Studio page is a blank
 * stand-in, so this shows how Chrome behaves and nothing about YouTube.
 */
const built = resolve(import.meta.dirname, '../../test-dist');
const CHANNEL = `UC${'a'.repeat(22)}`;
const URL_CHANNEL = `https://studio.youtube.com/channel/${CHANNEL}/videos`;
const HTML = '<!doctype html><html><head></head><body>stand-in</body></html>';

interface Rig {
  context: BrowserContext;
  studio: Page;
  /** Chrome's own extensions page, used as a person would. */
  reloadExtension: () => Promise<void>;
  /** Replaces the files on disk under the loaded extension by another build of it. */
  replaceFiles: (build: string) => void;
  openPanel: () => Promise<Page>;
  stopWorker: (panel: Page) => Promise<void>;
}

const test = base.extend<{ rig: Rig }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
  rig: async ({}, use) => {
    const folder = mkdtempSync(join(tmpdir(), 'asr-build-'));
    const profile = mkdtempSync(join(tmpdir(), 'asr-ext-'));
    cpSync(built, folder, { recursive: true });
    const context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      viewport: { width: 360, height: 1_500 },
      args: [`--disable-extensions-except=${folder}`, `--load-extension=${folder}`],
    });
    await context.route(/^https?:/, (route) =>
      route.request().url().startsWith('https://studio.youtube.com/')
        ? route.fulfill({ contentType: 'text/html', body: HTML })
        : route.abort(),
    );
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const id = new URL(worker.url()).host;
    const extensions = await context.newPage();
    await extensions.goto('chrome://extensions');
    await extensions.evaluate(`chrome.developerPrivate.updateProfileConfiguration({
      inDeveloperMode: true,
    })`);
    const studio = await context.newPage();
    const state = () =>
      extensions.evaluate(
        `chrome.developerPrivate.getExtensionInfo(${JSON.stringify(id)}).then((i) => i.state)`,
      );

    await use({
      context,
      studio,
      reloadExtension: async () => {
        await extensions.evaluate(
          `chrome.developerPrivate.reload(${JSON.stringify(id)}, { failQuietly: true })`,
        );
        await expect.poll(state).toBe('ENABLED');
      },
      replaceFiles: (build) => {
        const { build: current } = /build:(?<q>[`"'])(?<build>[0-9a-f]{8})\k<q>/.exec(
          readFileSync(join(folder, 'studio.js'), 'utf8'),
        )?.groups as { build: string };
        const panel = /assets\/sidepanel-[\w-]+\.js/.exec(
          readFileSync(join(folder, 'sidepanel.html'), 'utf8'),
        )?.[0];
        if (!panel) throw new Error('No panel script.');
        for (const file of ['studio.js', 'background.js', panel]) {
          const text = readFileSync(join(folder, file), 'utf8');
          if (!text.includes(current)) throw new Error(`${file} does not carry its build.`);
          writeFileSync(join(folder, file), text.replaceAll(current, build));
        }
      },
      openPanel: async () => {
        const panel = await context.newPage();
        await panel.goto(`chrome-extension://${id}/sidepanel.html`);
        await panel.getByRole('button', { name: 'Open diagnostics' }).click();
        await expect(panel.getByRole('heading', { name: 'Diagnostics' })).toBeVisible();
        await studio.bringToFront();
        return panel;
      },
      stopWorker: async (panel) => {
        const cdp = await context.newCDPSession(panel);
        await cdp.send('ServiceWorker.enable');
        await cdp.send('ServiceWorker.stopAllWorkers');
        await cdp.detach();
      },
    });
    await context.close();
    for (const dir of [profile, folder]) {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  },
});

const FACTS = [
  'Studio tab detected',
  'Host permission granted',
  'Content script registered',
  'Content script connected',
  'Page address available',
  'Page route detected',
];
const row = (panel: Page, label: string) =>
  panel.getByRole('listitem').filter({ has: panel.getByText(label, { exact: true }) });

/** One letter per fact, in order: y for OK, n for Unavailable. */
async function facts(panel: Page): Promise<string> {
  const letters: string[] = [];
  for (const label of FACTS) {
    const text = (await row(panel, label).textContent()) ?? '';
    letters.push(text.endsWith('OK') ? 'y' : text.endsWith('Unavailable') ? 'n' : '?');
  }
  return letters.join('');
}

async function expectFacts(panel: Page, expected: string): Promise<void> {
  await expect.poll(() => facts(panel)).toBe(expected);
  // However the browser connection fares, nothing about the account follows from it.
  await expect(panel.getByText('NOT VERIFIED', { exact: true })).toHaveCount(7);
  await expect(row(panel, 'Caption inspection available')).toContainText('Off');
}
const checkAgain = (panel: Page) => panel.getByRole('button', { name: 'Check again' }).click();

test('a tab opened after the extension connects', async ({ rig }) => {
  await rig.studio.goto(URL_CHANNEL);
  const panel = await rig.openPanel();
  await expectFacts(panel, 'yyyyyy');
  await expect(row(panel, 'Page route detected')).toContainText('/channel/…/videos');
  await expect(panel.getByText(CHANNEL)).toHaveCount(0);
  await panel.screenshot({ path: 'test-results/shots/connection-ok.png', fullPage: true });
});

test('reported by a user: the extension is reloaded under an open Studio tab', async ({ rig }) => {
  await rig.studio.goto(URL_CHANNEL);
  await rig.reloadExtension();
  const panel = await rig.openPanel();
  // Only the script is missing. The address comes from Chrome and is still there.
  await expectFacts(panel, 'yyynyy');
  await expect(row(panel, 'Content script connected')).toContainText('reload the tab');
  await panel.screenshot({ path: 'test-results/shots/connection-no-script.png', fullPage: true });

  await rig.studio.reload();
  await expectFacts(panel, 'yyyyyy');
  expect(await rig.studio.content()).toContain('stand-in');

  // And again, so one reload is not just luck.
  await panel.close();
  await rig.reloadExtension();
  const again = await rig.openPanel();
  await expectFacts(again, 'yyynyy');
  await rig.studio.reload();
  await expectFacts(again, 'yyyyyy');
});

test('files replaced under a loaded extension are noticed, and no check is claimed', async ({
  rig,
}) => {
  await rig.studio.goto(URL_CHANNEL);
  rig.replaceFiles('deadbeef');
  const panel = await rig.openPanel(); // New files, old background.
  await expect(panel.getByText('No check could be made')).toBeVisible();
  await expectFacts(panel, 'nnnnnn');
  await panel.getByRole('button', { name: 'Overview' }).click();
  await expect(panel.getByText(/are different builds/)).toBeVisible();
  await panel.close();

  await rig.reloadExtension();
  await rig.studio.reload();
  await expectFacts(await rig.openPanel(), 'yyyyyy');
});

test('follows a refresh, in-page navigation, and going back', async ({ rig }) => {
  const { studio } = rig;
  await studio.goto(URL_CHANNEL);
  const panel = await rig.openPanel();
  await expectFacts(panel, 'yyyyyy');
  await studio.reload();
  await expectFacts(panel, 'yyyyyy');

  await studio.evaluate(() => history.pushState({}, '', '/video/abcdefghi_-/edit'));
  await expect(row(panel, 'Page route detected')).toContainText('/video/…/edit');
  await expectFacts(panel, 'yyyyyy');
  await studio.evaluate(() => history.replaceState({}, '', '/'));
  await expectFacts(panel, 'yyyyyn');

  await studio.goto('https://studio.youtube.com/video/abcdefghi_-/translations');
  await expect(row(panel, 'Page route detected')).toContainText('/video/…/translations');
  await studio.goBack();
  await expectFacts(panel, 'yyyyyn');
  await studio.goForward();
  await expect(row(panel, 'Page route detected')).toContainText('/video/…/translations');
  await expectFacts(panel, 'yyyyyy');
});

test('notices a tab that is left, or closed', async ({ rig }) => {
  await rig.studio.goto(URL_CHANNEL);
  const panel = await rig.openPanel();
  await expectFacts(panel, 'yyyyyy');
  await panel.bringToFront();
  await expectFacts(panel, 'nyynnn');
  await expect(row(panel, 'Studio tab detected')).toContainText('not in front');
  await rig.studio.bringToFront();
  await expectFacts(panel, 'yyyyyy');
  await rig.studio.close();
  await expectFacts(panel, 'nyynnn');
  await checkAgain(panel);
  await expect(row(panel, 'Studio tab detected')).toContainText('is not open');
});

test('works after Chrome has stopped the background', async ({ rig }) => {
  await rig.studio.goto(URL_CHANNEL);
  const panel = await rig.openPanel();
  await expectFacts(panel, 'yyyyyy');
  for (let i = 0; i < 3; i += 1) {
    await rig.stopWorker(panel);
    await rig.studio.evaluate((n) => history.pushState({}, '', `/video/abcdefghi_${n}/edit`), i);
    await checkAgain(panel);
    await expectFacts(panel, 'yyyyyy');
    await expect(row(panel, 'Page route detected')).toContainText('/video/…/edit');
  }
});

test('a frozen tab does not hold the check up for ever', async ({ rig }) => {
  await rig.studio.goto(URL_CHANNEL);
  const panel = await rig.openPanel();
  await expectFacts(panel, 'yyyyyy');
  // Held by the debugger until released, as when a tab hangs.
  const cdp = await rig.context.newCDPSession(rig.studio);
  await cdp.send('Debugger.enable');
  const paused = new Promise((resolve) => cdp.once('Debugger.paused', resolve));
  const held = cdp.send('Runtime.evaluate', { expression: 'debugger' });
  await paused;
  await checkAgain(panel);
  await expect(row(panel, 'Content script connected')).toContainText('did not answer in time');
  expect(await facts(panel)).toBe('yyynyy');

  await cdp.send('Debugger.resume');
  await held;
  await cdp.detach();
  await checkAgain(panel);
  await expectFacts(panel, 'yyyyyy');
});

test('never changes the Studio page, and keeps the ID out of the saved file', async ({ rig }) => {
  await rig.studio.goto(URL_CHANNEL);
  const before = await rig.studio.content();
  const panel = await rig.openPanel();
  await expectFacts(panel, 'yyyyyy');
  const [download] = await Promise.all([
    panel.waitForEvent('download'),
    panel.getByRole('button', { name: 'Save diagnostics' }).click(),
  ]);
  const text = readFileSync(await download.path(), 'utf8');
  expect(text).not.toContain(CHANNEL);
  expect(JSON.parse(text)).toMatchObject({
    liveReadAllowed: false,
    problem: null,
    connection: { state: 'connected', route: '/channel/…/videos', script: 'connected' },
  });
  expect(await rig.studio.content()).toBe(before);
  expect(rig.studio.url()).toBe(URL_CHANNEL);
});
