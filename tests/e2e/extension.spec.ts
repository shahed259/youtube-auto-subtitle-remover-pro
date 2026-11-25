import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const VIEWS = ['Overview', 'Videos', 'Review', 'Jobs', 'Reports', 'Settings', 'Diagnostics'];

/** Settings lives in the header; everything else in the navigation bar. */
const tab = (page: Page, name: string) =>
  (name === 'Settings' ? page : page.getByRole('navigation', { name: 'Main' })).getByRole(
    'button',
    {
      name,
      exact: true,
    },
  );

async function open(page: Page, view: string) {
  if (view !== 'Diagnostics') return tab(page, view).click();
  await tab(page, 'Overview').click();
  await page.getByRole('button', { name: 'Open diagnostics' }).click();
  await page.getByRole('heading', { name: 'Diagnostics' }).waitFor();
}

/** Puts real content in every view. */
async function auditDemo(panel: Page) {
  await loadDemo(panel);
  await panel.getByRole('button', { name: 'Audit 2,500 videos' }).click();
  await expect(panel.getByText('Audit complete')).toBeVisible({ timeout: 60_000 });
}

async function loadDemo(panel: Page) {
  await panel.getByRole('button', { name: 'Load demo data' }).click();
  await expect(panel.getByText('Demo data loaded.')).toBeVisible();
}

test('loads in Chrome, opens from the toolbar, and starts locked', async ({ ext }) => {
  expect(await ext.worker.evaluate(() => chrome.sidePanel.getPanelBehavior())).toEqual({
    openPanelOnActionClick: true,
  });
  await expect(ext.panel.getByText('Audit only')).toBeVisible();
  await expect(ext.panel.getByText('Removal locked')).toBeVisible();
  await expect(ext.panel.getByText(/^YouTube Studio is not open\./)).toBeVisible();
  expect(ext.problems).toEqual([]);
});

test('bundles exactly one copy of React', () => {
  const dir = resolve(import.meta.dirname, '../../test-dist/assets');
  const code = readdirSync(dir)
    .filter((file) => file.endsWith('.js'))
    .map((file) => readFileSync(join(dir, file), 'utf8'))
    .join('');
  // React assigns this hook once per copy.
  expect(code.match(/.useDebugValue ?=/g)).toHaveLength(1);
});

test('the built content script contains no network, cookie or page-changing code', () => {
  // Extension CSP does not apply to content scripts, so check the shipped file itself.
  const code = readFileSync(resolve(import.meta.dirname, '../../test-dist/studio.js'), 'utf8');
  expect(code).not.toMatch(
    /fetch|XMLHttpRequest|WebSocket|sendBeacon|cookie|localStorage|document\.|\.click\(|eval|Function\(/,
  );
  expect(code.length).toBeLessThan(4_000);
});

test('handles 2,500 videos with search, filters and virtual scrolling', async ({ ext }) => {
  const { panel } = ext;
  await loadDemo(panel);
  await expect(panel.getByText('2,500 videos, none inspected yet')).toBeVisible();

  await tab(panel, 'Videos').click();
  await expect(panel.getByText('2,500 of 2,500 videos')).toBeVisible();
  expect(await panel.getByRole('listitem').count()).toBeLessThan(60);

  const list = panel.getByRole('region', { name: 'Video list' });
  await list.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(panel.getByText(/#2500$/)).toBeVisible();

  await panel.getByRole('searchbox').fill('mock:video-000123');
  await expect(panel.getByText('1 of 2,500 videos')).toBeVisible();
  await expect(panel.getByText(/#124$/)).toBeVisible();

  await panel.getByRole('searchbox').fill('zzzz');
  await expect(panel.getByText('No matches')).toBeVisible();
  await panel.getByRole('searchbox').fill('');
  await panel.getByRole('combobox').selectOption('not-inspected');
  await expect(panel.getByText('2,500 of 2,500 videos')).toBeVisible();
  expect(ext.problems).toEqual([]);
});

test('emergency stop latches across reload and needs two clicks to release', async ({ ext }) => {
  const { panel } = ext;
  await panel.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(panel.getByText('Emergency stop is engaged.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Load demo data' })).toBeDisabled();

  await panel.reload();
  await expect(panel.getByText('Emergency stop is engaged.')).toBeVisible();

  await panel.getByRole('button', { name: 'Release' }).click();
  await expect(panel.getByText('Allow operations to run again?')).toBeVisible();
  await panel.getByRole('button', { name: 'Confirm release' }).click();
  await expect(panel.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Load demo data' })).toBeEnabled();
});

test('data and settings survive a service worker restart', async ({ ext }) => {
  const { panel, context } = ext;
  await loadDemo(panel);
  await tab(panel, 'Settings').click();
  await panel.getByRole('combobox').selectOption('debug');
  await expect(panel.getByText('Setting saved.')).toBeVisible();

  const cdp = await context.newCDPSession(panel);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await panel.reload();

  await expect(panel.getByText('2,500 videos, none inspected yet')).toBeVisible();
  await tab(panel, 'Settings').click();
  await expect(panel.getByRole('combobox')).toHaveValue('debug');
  await panel.getByRole('button', { name: 'Remove demo data' }).click();
  await expect(panel.getByText('Demo data removed.')).toBeVisible();
});

test('keeps panels in two windows in sync', async ({ ext }) => {
  const second = await ext.context.newPage();
  await second.goto(ext.panel.url());
  await second.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(ext.panel.getByText('Emergency stop is engaged.')).toBeVisible();
});

test('the browser blocks all network egress from extension code', async ({ ext }) => {
  const attempt = async () => {
    try {
      await fetch('https://www.youtube.com/', { mode: 'no-cors' });
      return 'allowed';
    } catch (error) {
      return String(error);
    }
  };
  await ext.context.unroute(/^https?:/);
  const violation = ext.panel.evaluate(
    () =>
      new Promise((done) => {
        document.addEventListener('securitypolicyviolation', (e) => done(e.effectiveDirective));
      }),
  );
  expect(await ext.panel.evaluate(attempt)).toContain('Failed to fetch');
  expect(await violation).toBe('connect-src');
  expect(await ext.worker.evaluate(attempt)).toContain('Failed to fetch');
});

test('reports Studio page context without altering the page', async ({ ext }) => {
  const { context, panel } = ext;
  const channelId = `UC${'a'.repeat(22)}`;
  // A blank local stand-in. It proves the messaging path only, not Studio compatibility.
  const html = '<!doctype html><html><head></head><body>stand-in</body></html>';
  await context.route('https://studio.youtube.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: html }),
  );
  const studio = await context.newPage();
  await studio.goto(`https://studio.youtube.com/channel/${channelId}/videos/upload`);
  await studio.bringToFront();

  await expect(panel.getByText('Connected', { exact: true })).toBeVisible();
  await expect(panel.getByText('Address only', { exact: true })).toBeVisible();
  await expect(panel.getByText(/Address of a channel page: \/channel\/…\/videos/)).toBeVisible();
  await expect(panel.getByText('NOT VERIFIED', { exact: true })).toBeVisible();
  // Not shown until asked for, so a screenshot does not name the channel.
  await expect(panel.getByText(channelId)).toBeHidden();
  await panel.getByRole('button', { name: 'Show ID in address' }).click();
  await expect(panel.getByText(channelId)).toBeVisible();
  await panel.screenshot({ path: 'test-results/shots/studio-connected.png', fullPage: true });
  expect(await studio.evaluate(() => document.documentElement.outerHTML)).toBe(
    html.replace('<!doctype html>', ''),
  );

  // Studio is a single-page app: navigation does not reload the document.
  await studio.evaluate(() => history.pushState({}, '', '/video/abcdefghi_-/translations'));
  await expect(panel.getByText(/Address of a video page: \/video\/…\/translations/)).toBeVisible();
  await expect(panel.getByText('abcdefghi_-')).toBeVisible();
  expect(ext.problems).toEqual([]);
});

test('tells apart every way of not being connected to Studio', async ({ ext }) => {
  const { context, panel, worker } = ext;
  const check = panel.getByRole('button', { name: 'Check YouTube Studio connection' });
  await expect(panel.getByText('Not connected', { exact: true })).toBeVisible();
  await context.route('https://studio.youtube.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><body>stand-in</body>' }),
  );
  const studio = await context.newPage();
  await studio.goto('https://studio.youtube.com/');
  await expect(panel.getByText(/Address with no channel or video ID/)).toBeVisible();

  await panel.bringToFront();
  await expect(panel.getByText(/open, but not in front/)).toBeVisible();
  await studio.bringToFront();
  await expect(panel.getByText('Connected', { exact: true })).toBeVisible();

  // Stands in for Chrome's own switch, which a test cannot reach.
  await worker.evaluate(() => {
    chrome.permissions.contains = () => Promise.resolve(false);
  });
  await check.click();
  await expect(panel.getByText(/Chrome is not letting this extension see/)).toBeVisible();
  await expect(panel.getByText('Address only', { exact: true })).toBeHidden();
  await panel.getByRole('button', { name: 'Open diagnostics' }).click();
  await expect(panel.getByText('Blocked', { exact: true })).toBeVisible();
  await panel.screenshot({ path: 'test-results/shots/studio-blocked.png', fullPage: true });
});

test('asks for a reload when the tab was open before the extension', async ({ ext }) => {
  const { context, panel, worker } = ext;
  await context.route('https://studio.youtube.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><body>stand-in</body>' }),
  );
  const studio = await context.newPage();
  await studio.goto('https://studio.youtube.com/');
  await studio.bringToFront();
  await expect(panel.getByText('Connected', { exact: true })).toBeVisible();
  // As if no content script were there to answer.
  await worker.evaluate(() => {
    chrome.tabs.sendMessage = () => Promise.reject(new Error('Receiving end does not exist.'));
  });
  await panel.getByRole('button', { name: 'Check YouTube Studio connection' }).click();
  await expect(panel.getByText(/Save any work there and reload the tab/)).toBeVisible();
  await expect(panel.getByText('Address only', { exact: true })).toBeVisible();
  await expect(panel.getByText('NOT VERIFIED', { exact: true })).toBeVisible();
});

test('has no detectable accessibility problems in any view', async ({ ext }) => {
  const { panel } = ext;
  test.setTimeout(120_000);
  await auditDemo(panel);
  for (const view of VIEWS) {
    await open(panel, view);
    const { violations } = await new AxeBuilder({ page: panel }).analyze();
    expect(violations.map((v) => `${view}: ${v.id}: ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
  }
  await tab(panel, 'Videos').click();
  await panel.getByRole('combobox').selectOption('failed');
  await panel.getByRole('listitem').first().getByRole('button').click();
  const detail = await new AxeBuilder({ page: panel }).analyze();
  expect(detail.violations.map((v) => v.id)).toEqual([]);
  await panel.screenshot({ path: 'test-results/shots/360-Detail.png' });
});

for (const width of [280, 360, 720]) {
  test(`fits a ${width}px panel without horizontal scrolling`, async ({ ext }) => {
    const { panel } = ext;
    await panel.setViewportSize({ width, height: 800 });
    test.setTimeout(120_000);
    await auditDemo(panel);
    for (const view of VIEWS) {
      await open(panel, view);
      const overflow = await panel.evaluate(() =>
        [document.documentElement, ...document.querySelectorAll('main, header, header *')].some(
          // Truncated text is deliberate; anything else spilling out is a defect.
          (el) =>
            el.clientWidth > 0 &&
            el.scrollWidth > el.clientWidth &&
            !el.classList.contains('truncate'),
        ),
      );
      expect(overflow, `${view} at ${width}px`).toBe(false);
      await panel.waitForTimeout(250);
      await panel.screenshot({ path: `test-results/shots/${width}-${view}.png` });
    }
  });
}
